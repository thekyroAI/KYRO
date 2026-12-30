import { describe, expect, it } from "vitest";
import { DEFAULT_HTTP } from "../src/http.js";
import { type DocumentOptions, type ParsedDocument, parseToJson } from "../src/normalize/document.js";
import { normalize, normalizeInput } from "../src/normalize/index.js";
import { normalizeSql } from "../src/normalize/sql.js";
import { buildPayload } from "../src/payload.js";

const config = { http: DEFAULT_HTTP, secUserAgent: null, parse: async (text: string, options: DocumentOptions) => JSON.parse(parseToJson(text, options)) as ParsedDocument };
// Through the published schema too, as every response goes.
const run = async (input: Record<string, unknown>) => buildPayload("/v1/normalize", await normalize(normalizeInput.parse(input), config)) as any;
const refusal = (input: Record<string, unknown>) => normalizeInput.safeParse(input).error?.issues.map((issue) => issue.message).join();

const CSV = "Quarter,Revenue,Margin\n2026-Q1,$1.50,10.00%\n2026-Q2,$12.25,9.50%\n";
const FACTS = { cik: 320193, entityName: "Apple Inc.", facts: { "us-gaap": { Assets: { label: "Assets", units: { USD: [
  { end: "2024-09-28", val: 364980000000, form: "10-K", filed: "2024-11-01", accn: "0000320193-24-000123" }, { end: "2025-09-27", val: 359241000000, form: "10-K", filed: "2025-10-31", accn: "0000320193-25-000079" },
] } } } } };
const RECENT = { accessionNumber: ["0000320193-26-000001", "0000320193-25-000002", "0000320193-25-000001"], form: ["8-K", "10-K", "8-K"], filingDate: ["2026-01-02", "2025-10-31", "2025-05-01"] };

describe("freshness of inline documents", () => {
  const documents = {
    csv: CSV, json: '[{"a":1}]', xml: "<r><row><a>1</a></row><row><a>2</a></row></r>", sql: "INSERT INTO t (a) VALUES (1)", "sec-edgar": JSON.stringify({ cik: "320193", entityName: "Apple Inc.", filings: { recent: RECENT } }),
  };
  for (const [format, content] of Object.entries(documents))
    it(`counts the age of ${format} from its receipt, and says so`, async () => {
      const out = await run({ format, content });
      expect(out).toMatchObject({ sourceType: "inline", isStale: false, observedAt: out.sources[0].fetchedAt, validation: { status: "passed_with_warnings" } });
      expect(out.validation.warnings.map((w: any) => w.code)).toContain("freshness_from_receipt");
    });
  it("takes the time that the caller knows, and is stale if that is long ago", async () => {
    const out = await run({ format: "csv", content: CSV, observedAt: "2026-01-01T00:00:00Z", maxAgeSeconds: 60 });
    expect(out).toMatchObject({ observedAt: "2026-01-01T00:00:00.000Z", isStale: true, validation: { status: "passed" }, request: { observedAt: "2026-01-01T00:00:00Z" } });
    expect(refusal({ format: "csv", url: "https://e.com/x.csv", observedAt: "2026-01-01T00:00:00Z" })).toMatch(/Only valid with content/);
    expect(refusal({ format: "csv", content: CSV, observedAt: "2999-01-01T00:00:00Z" })).toMatch(/future/);
  });
  it("believes the date in a feed", async () => {
    const out = await run({ format: "rss", content: "<rss><channel><title>t</title><item><title>a</title><pubDate>Fri, 02 Jan 2026 10:00:00 GMT</pubDate></item></channel></rss>" });
    expect(out).toMatchObject({ observedAt: "2026-01-02T10:00:00.000Z", isStale: true });
  });
});

describe("fixed-scale decimals", () => {
  it("keeps trailing zeros and gives whole base units", async () => {
    const { data } = await run({ format: "csv", content: CSV });
    expect(data.records).toEqual([{ quarter: "2026-Q1", revenue: "1.50", margin: "10.00" }, { quarter: "2026-Q2", revenue: "12.25", margin: "9.50" }]);
    expect(data.fields.slice(1)).toMatchObject([{ type: "decimal", unit: "USD", decimals: 2, baseUnits: ["150", "1225"] }, { type: "decimal", unit: "percent", decimals: 2, baseUnits: ["1000", "950"] }]);
    expect(data.fields[0]).toMatchObject({ type: "string", decimals: null, baseUnits: null });
  });
  it("does so for JSON numbers, negatives, nulls and mixed scales", async () => {
    const { data } = await run({ format: "json", content: '[{"p":-1.50,"z":0.00},{"p":null,"z":-0.0},{"p":2,"z":1e2}]' });
    expect(data.records).toEqual([{ p: "-1.50", z: "0.00" }, { p: null, z: "0.0" }, { p: "2", z: "100" }]);
    expect(data.fields).toMatchObject([{ decimals: 2, baseUnits: ["-150", null, "200"] }, { decimals: 2, baseUnits: ["0", "0", "10000"] }]);
  });
});

describe("SEC documents", () => {
  it("names the company of either file under either name", async () => {
    expect((await run({ format: "sec-edgar", content: JSON.stringify({ cik: "320193", entityName: "Apple Inc.", filings: { recent: RECENT } }) })).data.company.name).toBe("Apple Inc.");
    expect((await run({ format: "sec-edgar", concept: "us-gaap/Assets", content: JSON.stringify(FACTS) })).data.company.name).toBe("Apple Inc.");
    expect((await run({ format: "sec-edgar", concept: "us-gaap/Assets", content: JSON.stringify({ ...FACTS, entityName: undefined, name: "Apple Inc." }) })).data.company.name).toBe("Apple Inc.");
  });
  it("summarizes filings, from submissions and from company facts", async () => {
    const { data } = await run({ format: "sec-edgar", template: "filing_summary", limit: 1, content: JSON.stringify({ cik: "320193", name: "Apple Inc.", filings: { recent: RECENT } }) });
    expect(data).toMatchObject({ template: "filing_summary", document: "submissions", company: { name: "Apple Inc." }, matchedCount: 3, returnedCount: 1, latest: { form: "8-K", filingDate: "2026-01-02" }, byForm: [{ form: "8-K", count: 2, latestFilingDate: "2026-01-02" }, { form: "10-K", count: 1 }] });
    const facts = (await run({ format: "sec-edgar", template: "filing_summary", content: JSON.stringify(FACTS) })).data;
    expect(facts).toMatchObject({ document: "companyfacts", company: { cik: "0000320193", name: "Apple Inc." }, matchedCount: 2, latest: { accessionNumber: "0000320193-25-000079", reportDate: "2025-09-27", url: "https://www.sec.gov/Archives/edgar/data/320193/000032019325000079/0000320193-25-000079-index.htm" } });
  });
});

describe("templates", () => {
  it("reads news out of a table, and nothing that is not there", async () => {
    const out = await run({ format: "csv", template: "news_feed", content: "Headline,URL,Date,Tags\nOne,https://e.com/1,2026-01-02,a;b\nTwo,https://e.com/2,2026-01-03,\n" });
    expect(out.data).toMatchObject({ format: "csv", template: "news_feed", standard: null, itemCount: 2, updatedAt: "2026-01-03T00:00:00.000Z" });
    expect(out.data.items[0]).toEqual({ id: "https://e.com/1", title: "One", link: "https://e.com/1", summary: null, author: null, publishedAt: "2026-01-02T00:00:00.000Z", categories: ["a", "b"] });
    expect(out.observedAt).toBe("2026-01-03T00:00:00.000Z");
    await expect(run({ format: "csv", template: "news_feed", content: "a,b\n1,2\n" })).rejects.toThrow(/title or headline/);
  });
  it("lists the values of a document, and the pairs of a table with two columns", async () => {
    const json = (await run({ format: "json", template: "key_value", content: '{"a":{"price":1.50,"ok":true},"b":[null,"2026-01-02"]}' })).data;
    expect(json).toMatchObject({ entryCount: 4, entries: [
      { key: "a.price", value: "1.50", type: "decimal", decimals: 2, baseUnits: "150" }, { key: "a.ok", value: true, type: "boolean" }, { key: "b.0", value: null, type: "empty" }, { key: "b.1", value: "2026-01-02", type: "date" }] });
    expect((await run({ format: "csv", template: "key_value", content: "k,v\nEPS,$1.10\nShares,5\n" })).data.entries).toMatchObject([{ key: "EPS", value: "1.10", unit: "USD", baseUnits: "110" }, { key: "Shares", value: "5" }]);
    expect((await run({ format: "csv", template: "key_value", limit: 2, content: "a,b,c\n1,2,3\n4,5,6\n7,8,9\n" })).data).toMatchObject({ entryCount: 9, returnedCount: 2, entries: [{ key: "0.a" }, { key: "0.b" }] });
    expect((await run({ format: "xml", template: "key_value", content: "<r><p>1.0</p></r>" })).data.entries).toMatchObject([{ key: "r.p", value: "1.0" }]);
  });
  it("gives a table under its own name, and refuses a shape that the format cannot have", async () => {
    expect((await run({ format: "csv", template: "financial_table", content: CSV })).data).toMatchObject({ template: "financial_table", recordCount: 2 });
    expect(refusal({ format: "csv", content: CSV, template: "filing_summary" })).toMatch(/needs one of these formats: sec-edgar/);
    expect(refusal({ format: "rss", content: "<a/>", template: "financial_table" })).toMatch(/needs one of/);
  });
});

describe("sql", () => {
  const read = (sql: string, recordPath?: string) => normalizeSql(sql, { limit: 100, recordPath });
  it("reads the rows of INSERT statements as data", async () => {
    const { data } = await run({ format: "sql", content: `-- a dump
      CREATE TABLE IF NOT EXISTS public."Trades" (id bigint PRIMARY KEY, price numeric(10, 2) NOT NULL, note text, CONSTRAINT x CHECK (price > 0));
      BEGIN; INSERT INTO public."Trades" VALUES (1, 1.50, 'it''s; fine'), (2, -2.00::numeric(10,2), NULL); /* ; */
      INSERT INTO trades (id, price, note) VALUES (3, +3, 'x'); COMMIT;` });
    expect(data).toMatchObject({ format: "sql", recordPath: "Trades", recordCount: 3 });
    expect(data.records).toEqual([{ id: "1", price: "1.50", note: "it's; fine" }, { id: "2", price: "-2.00", note: null }, { id: "3", price: "3", note: "x" }]);
    expect(data.fields[1]).toMatchObject({ decimals: 2, baseUnits: ["150", "-200", "300"] });
  });
  it("chooses a table by name, and says which ones it left out", () => {
    const two = "INSERT INTO a VALUES (1); INSERT INTO b VALUES (1), (2);";
    expect(read(two)).toMatchObject({ recordPath: "b", recordCount: 2, warnings: [{ code: "other_tables" }] });
    expect(read(two, "a")).toMatchObject({ recordPath: "a", recordCount: 1, warnings: [] });
    expect(() => read(two, "c")).toThrow(/no rows for the table/);
  });
  it("executes and calculates nothing", () => {
    for (const sql of ["SELECT 1", "DROP TABLE a", "UPDATE a SET b = 1", "DELETE FROM a", "INSERT INTO a SELECT * FROM b", "INSERT INTO a VALUES (now())", "INSERT INTO a VALUES (1 + 1)", "INSERT INTO a VALUES ('a\\'b')",
      "INSERT INTO a VALUES (1) ON CONFLICT DO NOTHING", "INSERT INTO a (x, y) VALUES (1)", "INSERT INTO a VALUES ('open", "/* open", "INSERT INTO a (x, x) VALUES (1, 2)", "", ";"]) expect(() => read(sql), sql).toThrow();
  });
});
