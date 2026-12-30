import type { Warning } from "../envelope.js";
import { KyroError } from "../errors.js";
import { normalizeEdgar } from "./edgar.js";
import { normalizeSql } from "./sql.js";
import { type Template, keyValues, newsFromTable } from "./templates.js";
import { type TableData, normalizeCsv, normalizeFeed, normalizeJson, normalizeXml, parseJsonExact, parseXml } from "./parsers.js";

export interface DocumentOptions {
  format: "json" | "csv" | "xml" | "sql" | "rss" | "atom" | "sec-edgar";
  template?: Template;
  limit: number;
  recordPath?: string;
  delimiter?: string;
  form?: string;
  concept?: string;
}

export interface ParsedDocument {
  data: Record<string, unknown>;
  checks: string[];
  warnings: Warning[];
  /** When the document itself says it was current. */
  documentTime: string | null;
}

/** Turns a document into data. See `createParser` for the version that is safe with documents from strangers. */
export type ParseDocument = (text: string, options: DocumentOptions) => Promise<ParsedDocument>;

/** Field names are repeated in every record, so a small document can ask for an answer hundreds of times its size. */
export const MAX_OUTPUT_CHARS = 2_000_000;

const tooLarge = () => new KyroError("PAYLOAD_TOO_LARGE", `The normalized document would exceed ${MAX_OUTPUT_CHARS / 1e6} MB. Lower "limit" or send fewer fields`);

/** Adds up what a value will take as JSON, and stops at the limit. Nothing that large is ever built. */
function assertFits(value: unknown): void {
  let total = 0;
  const pending = [value];
  while (pending.length) {
    const next = pending.pop();
    total += typeof next === "string" ? next.length + 3 : 5;
    if (typeof next === "object" && next !== null)
      for (const key in next) {
        if (!Array.isArray(next)) total += key.length + 3;
        pending.push((next as Record<string, unknown>)[key]);
      }
    if (total > MAX_OUTPUT_CHARS) throw tooLarge();
  }
}

function parse(text: string, { format, template, limit, recordPath, delimiter, form, concept }: DocumentOptions): ParsedDocument {
  if (template === "key_value" && ["json", "xml", "sec-edgar"].includes(format)) {
    const data = keyValues(format === "xml" ? parseXml(text) : parseJsonExact(text), { recordPath, limit });
    return { data, warnings: [], checks: ["document_parsed"], documentTime: null };
  }
  const table = ({ warnings, ...data }: TableData): ParsedDocument => {
    const checks = ["document_parsed", "columns_have_one_type"];
    // SQL text can have a table of the same name for live and for test, so every shape of the answer says which one it is.
    const from = format === "sql" ? { recordPath: data.recordPath } : {};
    if (template === "news_feed") {
      const { data: feed, documentTime } = newsFromTable(data);
      return { data: { ...from, ...feed }, warnings, checks: [...checks, "items_have_titles"], documentTime };
    }
    if (template === "key_value") return { data: { ...from, ...keyValues(data.records, { limit }) }, warnings, checks, documentTime: null };
    return { data, warnings, checks, documentTime: null };
  };
  // For pairs the limit counts pairs, and how many there are takes every row.
  const rows = template === "key_value" ? Number.MAX_SAFE_INTEGER : limit;
  switch (format) {
    case "json":
      return table(normalizeJson(text, { recordPath, limit }));
    case "csv":
      return table(normalizeCsv(text, { delimiter, limit: rows }));
    case "xml":
      return table(normalizeXml(text, { recordPath, limit }));
    case "sql":
      return table(normalizeSql(text, { recordPath, limit: rows }));
    case "rss":
    case "atom": {
      const feed = normalizeFeed(text, { limit });
      if (feed.standard !== format) throw new KyroError("PARSE_FAILED", `Document is ${feed.standard}, not ${format}`);
      return { data: { ...feed }, warnings: [], checks: ["document_parsed", "feed_kind_matches"], documentTime: feed.updatedAt };
    }
    case "sec-edgar": {
      const { observedAt, ...data } = normalizeEdgar(text, { template, form, concept, limit });
      return { data, warnings: [], checks: ["document_parsed", "edgar_document"], documentTime: observedAt };
    }
  }
}

/** The result as JSON text, which is how it leaves the worker. */
export function parseToJson(text: string, options: DocumentOptions): string {
  const parsed = parse(text, options);
  assertFits(parsed);
  const json = JSON.stringify(parsed);
  // Escapes can make text longer than it looked.
  if (json.length > MAX_OUTPUT_CHARS * 1.5) throw tooLarge();
  return json;
}
