// DATA-01: tables of the same name in two schemas or databases, such as live.balances and test.balances, are two tables.
// Their rows may never be joined, and the signed answer has to say which of them it holds.
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { DEFAULT_HTTP } from "../src/http.js";
import { type DocumentOptions, type ParsedDocument, parseToJson } from "../src/normalize/document.js";
import { normalize, normalizeInput } from "../src/normalize/index.js";
import { normalizeSql } from "../src/normalize/sql.js";
import { buildPayload } from "../src/payload.js";
import { randomNonce, signEnvelope } from "../src/sign.js";
import { hashPayload, signedPart, verifyCanonicalEnvelope } from "../src/verify.js";

const signer = privateKeyToAccount(`0x${"11".repeat(32)}`);
const config = { http: DEFAULT_HTTP, secUserAgent: null, parse: async (text: string, options: DocumentOptions) => JSON.parse(parseToJson(text, options)) as ParsedDocument };
/** The whole way of a response: parsed, checked against the published schema, and signed. */
const signed = async (content: string, more: Record<string, unknown> = {}) => {
  const payload = buildPayload("/v1/normalize", await normalize(normalizeInput.parse({ format: "sql", content, observedAt: new Date().toISOString(), ...more }), config));
  return (await signEnvelope(payload, { chainId: 4663, nonce: randomNonce(), ttlSeconds: 300, payment: null }, signer)) as any;
};
const read = (sql: string, recordPath?: string) => normalizeSql(sql, { limit: 100, recordPath });
const codes = (envelope: any) => envelope.validation.warnings.map((w: any) => w.code);

const LIVE = "INSERT INTO live.balances (owner, amount) VALUES ('alice', 100);";
const TEST = "INSERT INTO test.balances (owner, amount) VALUES ('alice', 999999);";
const [live, test] = [[{ owner: "alice", amount: "100" }], [{ owner: "alice", amount: "999999" }]];

describe("balances of live and of test", () => {
  it("gives only live's for live, whether or not the text has test's too, in either order", async () => {
    for (const content of [LIVE, LIVE + TEST, TEST + LIVE]) {
      const out = await signed(content, { recordPath: "live.balances" });
      expect(out.data).toMatchObject({ recordPath: "live.balances", recordCount: 1, returnedCount: 1, records: live });
      expect(out.validation).toMatchObject({ status: "passed", warnings: [] });
      expect(JSON.stringify(out)).not.toContain("999999");
    }
  });
  it("gives only test's for test, whether or not the text has live's too, in either order", async () => {
    for (const content of [TEST, LIVE + TEST, TEST + LIVE]) {
      const out = await signed(content, { recordPath: "test.balances" });
      expect(out.data).toMatchObject({ recordPath: "test.balances", recordCount: 1, returnedCount: 1, records: test });
      expect(JSON.stringify(out.data)).not.toContain('"100"');
    }
  });
  it("never joins them when none is asked for: it reads one, names it, and names the other as left out", async () => {
    const out = await signed(LIVE + TEST);
    expect(out.data).toMatchObject({ recordPath: "live.balances", recordCount: 1, records: live });
    expect(out.validation.warnings).toEqual([{ code: "other_tables", field: null, message: "Only live.balances was read. Other tables with rows: test.balances. Choose one with recordPath" }]);
  });
  it("refuses a name that fits both, and says what to ask for", () => {
    expect(() => read(LIVE + TEST, "balances")).toThrow(/fits more than one table: live\.balances, test\.balances/);
    expect(read(LIVE, "balances")).toMatchObject({ recordPath: "live.balances", recordCount: 1 });
  });
  it("refuses an environment without balances instead of answering with the other's", () => {
    expect(() => read(TEST, "live.balances")).toThrow(/no rows for the table "live\.balances"\. It has rows for: test\.balances/);
    expect(() => read(LIVE, "test.balances")).toThrow(/no rows for the table "test\.balances"/);
    expect(() => read(LIVE + TEST, "prod.balances")).toThrow(/no rows for the table "prod\.balances"/);
    // The table is there, and empty.
    expect(() => read(`CREATE TABLE live.balances (owner text, amount int); ${TEST}`, "live.balances")).toThrow(/no rows/);
    // The text does not say where these come from.
    expect(() => read("INSERT INTO balances (a) VALUES (1)", "live.balances")).toThrow(/no rows/);
  });
  it("still joins all rows of one table", () => {
    expect(read(`${LIVE}${TEST}INSERT INTO "LIVE"."Balances" (owner, amount) VALUES ('bob', 5);`, "live.balances").records).toEqual([...live, { owner: "bob", amount: "5" }]);
  });
  it("takes the columns of each from its own CREATE TABLE", () => {
    const create = "CREATE TABLE live.balances (owner text, amount int); CREATE TABLE test.balances (amount int, owner text);";
    const rows = "INSERT INTO live.balances VALUES ('alice', 100); INSERT INTO test.balances VALUES (999999, 'alice');";
    expect(read(create + rows, "live.balances").records).toEqual(live);
    expect(read(create + rows, "test.balances").records).toEqual(test);
    // Of test's columns nothing follows for live.
    expect(read("CREATE TABLE test.balances (amount int, owner text); INSERT INTO live.balances VALUES ('alice', 100)").records).toEqual([{ column_1: "alice", column_2: "100" }]);
    expect(read("CREATE TABLE balances (owner text, amount int); INSERT INTO live.balances VALUES ('alice', 100)").records).toEqual(live);
    expect(read(`${create} INSERT INTO balances VALUES ('alice', 100)`).records).toEqual([{ column_1: "alice", column_2: "100" }]);
  });
});

describe("the signed answer", () => {
  it("names the environment in every shape of the answer", async () => {
    const news = "INSERT INTO live.news (title) VALUES ('Real'); INSERT INTO test.news (title) VALUES ('Fake');";
    expect((await signed(news, { template: "news_feed", recordPath: "live.news" })).data).toMatchObject({ recordPath: "live.news", itemCount: 1, items: [{ title: "Real" }] });
    expect((await signed(LIVE + TEST, { template: "key_value", recordPath: "test.balances" })).data).toMatchObject({ recordPath: "test.balances", entries: [{ key: "alice", value: "999999" }] });
    expect((await signed(LIVE + TEST, { template: "financial_table", recordPath: "test.balances" })).data).toMatchObject({ recordPath: "test.balances", records: test });
    // The other formats answer as before.
    expect((await signed("a,b\nx,1\n", { format: "csv", template: "key_value" })).data).not.toHaveProperty("recordPath");
  });
  it("covers the name with the signature, so neither it nor the rows can be exchanged", async () => {
    const [one, other] = [await signed(LIVE + TEST, { recordPath: "live.balances" }), await signed(LIVE + TEST, { recordPath: "test.balances" })];
    for (const out of [one, other]) {
      expect(out.attestation.payloadHash).toBe(hashPayload(signedPart(out)));
      expect(out.request.recordPath).toBe(out.data.recordPath);
      expect((await verifyCanonicalEnvelope(out, signer.address)).valid).toBe(true);
    }
    expect(one.attestation.payloadHash).not.toBe(other.attestation.payloadHash);
    const changed = [
      { ...other, data: { ...other.data, recordPath: "live.balances" } },
      { ...other, request: { ...other.request, recordPath: "live.balances" } },
      { ...one, data: { ...one.data, records: other.data.records } },
      { ...other, attestation: one.attestation },
    ];
    for (const forged of changed) expect((await verifyCanonicalEnvelope(forged, signer.address)).valid).toBe(false);
  });
  it("covers the warning too, when nobody chose a table", async () => {
    const out = await signed(LIVE + TEST);
    expect(codes(out)).toEqual(["other_tables"]);
    expect((await verifyCanonicalEnvelope({ ...out, validation: { ...out.validation, status: "passed", warnings: [] } }, signer.address)).valid).toBe(false);
  });
});

describe("a database or schema that the text switches to", () => {
  const rows = (n: number) => `INSERT INTO balances (a) VALUES (${n});`;
  it.each([
    ["USE", "USE `live`;", "USE test;"],
    ["USE SCHEMA", "USE SCHEMA live;", "USE SCHEMA test;"],
    ["search_path", "SET search_path = live, pg_catalog;", "SET search_path TO 'test', public;"],
    ["SET SCHEMA", "SET SCHEMA 'live';", "SET SCHEMA = test;"],
  ])("counts as part of the name: %s", (_, toLive, toTest) => {
    const text = toLive + rows(1) + toTest + rows(2);
    expect(read(text, "live.balances")).toMatchObject({ recordPath: "live.balances", records: [{ a: "1" }], warnings: [] });
    expect(read(text, "test.balances")).toMatchObject({ recordPath: "test.balances", records: [{ a: "2" }], warnings: [] });
    expect(() => read(text, "balances")).toThrow(/more than one table/);
    expect(read(text)).toMatchObject({ recordPath: "live.balances", recordCount: 1, warnings: [{ code: "other_tables" }] });
  });
  it("ends with the transaction if it was for that only", () => {
    const text = `SET search_path = live; BEGIN; SET LOCAL search_path = test; ${rows(2)} COMMIT; ${rows(1)}`;
    expect(read(text, "live.balances").records).toEqual([{ a: "1" }]);
    expect(read(text, "test.balances").records).toEqual([{ a: "2" }]);
  });
  it("tells databases apart that have the same schemas", () => {
    const full = "INSERT INTO live.dbo.balances (a) VALUES (1); INSERT INTO test.dbo.balances (a) VALUES (2);";
    expect(read(full, "test.dbo.balances")).toMatchObject({ recordPath: "test.dbo.balances", records: [{ a: "2" }] });
    expect(() => read(full, "dbo.balances")).toThrow(/more than one table/);
    const nested = "USE DATABASE live; USE SCHEMA app; INSERT INTO balances (a) VALUES (1); USE DATABASE test; USE SCHEMA app; INSERT INTO balances (a) VALUES (2);";
    expect(read(nested, "live.app.balances").records).toEqual([{ a: "1" }]);
  });
  it("refuses a name that means another table after each USE, and says so if only one has rows", () => {
    const dbo = (n: number) => `INSERT INTO dbo.balances (a) VALUES (${n});`;
    expect(() => read(`USE live; ${dbo(1)} USE test; ${dbo(2)}`)).toThrow(/used in more than one database/);
    expect(read(`USE test; ${dbo(2)}`)).toMatchObject({ recordPath: "dbo.balances", warnings: [{ code: "database_not_in_name", message: expect.stringContaining("USE test") }] });
    expect(() => read(`USE live GO ${dbo(1)}`)).toThrow(/semicolon/);
  });
  it("leaves other settings alone", () => {
    expect(read(`SET NAMES utf8; SET search_path = DEFAULT; SET SESSION x = 1; USE WAREHOUSE w; ${rows(1)}`)).toMatchObject({ recordPath: "balances", warnings: [] });
  });
});

describe("names", () => {
  it("takes public for what it is, the place of a table without a schema", () => {
    expect(read("INSERT INTO public.t (a) VALUES (1); INSERT INTO t (a) VALUES (2)", "public.t")).toMatchObject({ recordPath: "t", recordCount: 2, warnings: [] });
    expect(read(`INSERT INTO balances (a) VALUES (1); ${TEST}`, "balances")).toMatchObject({ recordPath: "balances", recordCount: 1, warnings: [{ code: "same_name", message: expect.stringContaining("test.balances") }] });
  });
  it("keeps the work small for a text with thousands of schemas, and refuses names that no database has", () => {
    const text = Array.from({ length: 5_000 }, (_, i) => `CREATE TABLE s${i}.t (a int); INSERT INTO q${i}.t VALUES (1); INSERT INTO t VALUES (1);`).join("");
    const began = performance.now();
    expect(read(text, "t")).toMatchObject({ recordPath: "t", recordCount: 5_000 });
    expect(performance.now() - began).toBeLessThan(3_000);
    expect(() => read(`INSERT INTO ${"a.".repeat(50)}b VALUES (1)`)).toThrow(/parts/);
    expect(() => read(`USE ${"a".repeat(300)}; INSERT INTO b VALUES (1)`)).toThrow(/255/);
  });
  it("does not take a dot inside a quoted name for a schema", () => {
    const text = `INSERT INTO "live.balances" (a) VALUES (1); INSERT INTO live.balances (a) VALUES (2);`;
    expect(read(text, "live.balances")).toMatchObject({ recordPath: "live.balances", records: [{ a: "2" }] });
    expect(read(text, '"live.balances"')).toMatchObject({ recordPath: '"live.balances"', records: [{ a: "1" }] });
  });
});
