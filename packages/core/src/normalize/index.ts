import { keccak256, stringToHex } from "viem";
import { z } from "zod";
import type { HandlerResult, Source } from "../envelope.js";
import { KyroError } from "../errors.js";
import { type FetchedDocument, type HttpOptions, fetchDocument } from "../http.js";
import type { ParseDocument } from "./document.js";
import { padCik } from "./edgar.js";
import { parseJsonExact } from "./parsers.js";
import { TEMPLATES, TEMPLATE_FORMATS } from "./templates.js";

export { DEFAULT_PARSER_LIMITS, type ParserLimits, createParser } from "./isolate.js";

export const normalizeInput = z
  .strictObject({
    format: z.enum(["json", "csv", "xml", "sql", "rss", "atom", "sec-edgar"])
      .describe("Format of the source document. sql is text with INSERT statements, which are read as data and never executed"),
    template: z.enum(TEMPLATES).optional()
      .describe("Shape of the answer: financial_table (json, csv, xml, sql), news_feed (rss, atom, json, csv, xml, sql), filing_summary (sec-edgar) or key_value (all but rss and atom). By default the usual one for the format"),
    observedAt: z.iso.datetime().optional().describe("With content: when the document was current, if you know. Otherwise its own date counts, or else the time at which Kyro received it"),
    content: z.string().min(1).max(1_000_000).optional().describe("The raw document"),
    url: z.string().max(2048).optional().describe("Public https URL to retrieve the document from"),
    cik: z.string().regex(/^\d{1,10}$/).optional().describe("SEC CIK number (sec-edgar)"),
    ticker: z.string().regex(/^[A-Za-z][A-Za-z.-]{0,9}$/).optional().describe("US ticker to look up at the SEC (sec-edgar)"),
    form: z.string().max(20).optional().describe('Only this form type, for example "10-K" (sec-edgar)'),
    concept: z.string().regex(/^[\w-]+(\/\w+)?$/).max(200).optional()
      .describe('XBRL concept, for example "us-gaap/Assets"; returns reported facts instead of filings (sec-edgar)'),
    recordPath: z.string().max(300).optional().describe("Dotted path to the records (json, xml), or the table (sql), with its schema if several have one of that name: live.balances"),
    delimiter: z.enum([",", ";", "\t", "|"]).optional().describe("Column separator (csv)"),
    limit: z.int().min(1).max(1000).default(100).describe("Most records to return"),
    maxAgeSeconds: z.int().min(1).max(31_536_000).default(86_400).describe("Older source data is marked stale"),
  })
  .superRefine((input, ctx) => {
    const edgar = input.format === "sec-edgar";
    const given = [input.content, input.url, input.cik, input.ticker].filter((v) => v !== undefined).length;
    if (given !== 1)
      ctx.addIssue({ code: "custom", message: `Provide exactly one of content, url${edgar ? ", cik or ticker" : ""}` });
    if (!edgar)
      for (const key of ["cik", "ticker", "form", "concept"] as const)
        if (input[key] !== undefined) ctx.addIssue({ code: "custom", path: [key], message: "Only valid for sec-edgar" });
    if (input.template && !TEMPLATE_FORMATS[input.template].includes(input.format))
      ctx.addIssue({ code: "custom", path: ["template"], message: `${input.template} needs one of these formats: ${TEMPLATE_FORMATS[input.template].join(", ")}` });
    if (input.observedAt !== undefined && input.content === undefined) ctx.addIssue({ code: "custom", path: ["observedAt"], message: "Only valid with content, because Kyro itself knows when it fetched a document" });
    if (input.observedAt !== undefined && Date.parse(input.observedAt) > Date.now()) ctx.addIssue({ code: "custom", path: ["observedAt"], message: "Must not be in the future" });
  });
export type NormalizeInput = z.infer<typeof normalizeInput>;

export interface NormalizeConfig {
  http: HttpOptions;
  /** The SEC refuses automated requests that do not identify a contact. */
  secUserAgent: string | null;
  /** From `createParser`, because documents come from strangers. */
  parse: ParseDocument;
}

export async function normalize(input: NormalizeInput, config: NormalizeConfig): Promise<HandlerResult> {
  const sources: Source[] = [];
  const document = await load(input, config, sources);
  sources.push(document.source);

  const { format, template, limit, recordPath, delimiter, form, concept } = input;
  const { data, checks, warnings, documentTime } = await config.parse(document.text, { format, template, limit, recordPath, delimiter, form, concept });
  const { source } = document;
  if (format === "sec-edgar" && source.type === "inline") {
    // Whoever sends the text can have written it. Only what Kyro fetched from the SEC itself is an SEC document.
    checks[checks.indexOf("edgar_document")] = "edgar_structure";
    warnings.push({ code: "not_fetched_from_sec", field: null, message: "This text was sent along with the request. It has the structure of an EDGAR file, but Kyro did not get it from the SEC and cannot say that the SEC has it" });
  }
  // For an SEC file the question is how current the file is, not how recently the company filed.
  const ownTime = format === "sec-edgar" ? null : documentTime;
  if (source.type === "web") source.observedAt = format === "sec-edgar" ? source.fetchedAt : (ownTime ?? source.observedAt);
  else if (input.observedAt !== undefined) source.observedAt = new Date(input.observedAt).toISOString();
  else if (ownTime !== null) source.observedAt = ownTime;
  else {
    // Nothing older is known. That is no claim by Kyro that the content was true at that time, which the warning says.
    source.observedAt = source.fetchedAt;
    warnings.push({ code: "freshness_from_receipt", field: null, message: "The document does not say when it was current, so its age counts from when Kyro received it. Send observedAt if you know better" });
  }

  const { content, ...echoed } = input;
  return {
    // The signed request carries the hash of an inline document rather than the document itself.
    request: { ...echoed, ...(content === undefined ? {} : { contentHash: document.source.contentHash }) },
    data: { format, ...(template && { template }), ...data },
    sources,
    checks,
    warnings,
  };
}

async function load(input: NormalizeInput, config: NormalizeConfig, sources: Source[]): Promise<FetchedDocument> {
  const { maxAgeSeconds } = input;
  if (input.content !== undefined)
    return {
      text: input.content,
      source: {
        name: "inline",
        type: "inline",
        role: "data",
        locator: null,
        fetchedAt: new Date().toISOString(),
        observedAt: null,
        maxAgeSeconds: input.maxAgeSeconds,
        latencyMs: 0,
        blockNumber: null,
        contentHash: keccak256(stringToHex(input.content)),
      },
    };
  if (input.format !== "sec-edgar") return fetchDocument(input.url as string, config.http, { maxAgeSeconds });

  if (!config.secUserAgent)
    throw new KyroError(
      "SOURCE_NOT_CONFIGURED",
      "SEC EDGAR retrieval needs SEC_USER_AGENT (a name and contact email, required by the SEC). Inline content still works.",
    );
  // companyfacts files for large filers run to several megabytes.
  const http = { ...config.http, maxBytes: Math.max(config.http.maxBytes, 30_000_000) };
  const headers = { "user-agent": config.secUserAgent };
  if (input.url !== undefined) {
    if (!/(^|\.)sec\.gov$/.test(new URL(input.url, "https://invalid").hostname))
      throw new KyroError("URL_NOT_ALLOWED", "sec-edgar URLs must be on sec.gov");
    return fetchDocument(input.url, http, { name: "SEC EDGAR", headers, maxAgeSeconds });
  }
  let cik = input.cik;
  if (!cik) {
    const directory = await fetchDocument("https://www.sec.gov/files/company_tickers.json", http, { name: "SEC ticker directory", role: "lookup", headers, maxAgeSeconds });
    const ticker = (input.ticker as string).toUpperCase().replace(".", "-");
    const match = Object.values(parseJsonExact(directory.text) as Record<string, { cik_str: string; ticker: string }>).find(
      (entry) => entry.ticker === ticker,
    );
    if (!match) throw new KyroError("NOT_FOUND", `The SEC lists no company with ticker ${ticker}`);
    cik = match.cik_str;
    sources.push(directory.source);
  }
  const path = input.concept ? `api/xbrl/companyfacts/CIK${padCik(cik)}.json` : `submissions/CIK${padCik(cik)}.json`;
  return fetchDocument(`https://data.sec.gov/${path}`, http, { name: "SEC EDGAR", headers, maxAgeSeconds });
}
