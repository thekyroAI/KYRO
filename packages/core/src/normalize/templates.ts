import { amountFromDecimal } from "../decimal.js";
import { KyroError } from "../errors.js";
import { type Cell, type FieldType, parseNumber, parseTimestamp } from "./cells.js";
import { type TableData, atPath, feedTime, isObject, parseFailure } from "./parsers.js";

export const TEMPLATES = ["financial_table", "news_feed", "filing_summary", "key_value"] as const;
export type Template = (typeof TEMPLATES)[number];

export const TEMPLATE_FORMATS: Record<Template, readonly string[]> = {
  financial_table: ["json", "csv", "xml", "sql"],
  news_feed: ["rss", "atom", "json", "csv", "xml", "sql"],
  filing_summary: ["sec-edgar"],
  key_value: ["json", "csv", "xml", "sql", "sec-edgar"],
};

interface Entry {
  key: string;
  value: string | boolean | null;
  type: Exclude<FieldType, "nested">;
  unit: string | null;
  decimals: number | null;
  baseUnits: string | null;
}

function entryOf(key: string, cell: string | boolean | null): Entry {
  const plain = { key, unit: null, decimals: null, baseUnits: null };
  if (cell === null) return { ...plain, value: null, type: "empty" };
  if (typeof cell === "boolean") return { ...plain, value: cell, type: "boolean" };
  const text = cell.trim();
  const number = parseNumber(text);
  if (number) {
    const { units, decimals } = amountFromDecimal(number.value, number.value.split(".")[1]?.length ?? 0);
    return { key, value: number.value, type: "decimal", unit: number.unit, decimals, baseUnits: units };
  }
  const time = parseTimestamp(text);
  return time ? { ...plain, value: time.value, type: time.type } : { ...plain, value: text, type: "string" };
}

/** Every single value of a document, under its path. A table of two columns gives a pair for each row instead. */
export function keyValues(root: Cell, { recordPath, limit }: { recordPath?: string | undefined; limit: number }) {
  const from = recordPath ? atPath(root, recordPath) : root;
  const entries: Entry[] = [];
  let entryCount = 0;
  const add = (key: string, cell: string | boolean | null) => {
    if (++entryCount <= limit) entries.push(entryOf(key, cell));
  };
  const pairs = Array.isArray(from) && from.length > 0 && from.every((row) => isObject(row) && Object.keys(row).length === 2 && Object.values(row).every((cell) => typeof cell !== "object" || cell === null))
    ? from.map((row) => Object.values(row as Record<string, Cell>) as [string | boolean | null, string | boolean | null]) : null;
  // Two columns are names and values only if the names are there and differ.
  if (pairs?.every(([key]) => key !== null) && new Set(pairs.map(([key]) => String(key))).size === pairs.length) for (const [key, value] of pairs) add(String(key), value);
  else {
    const walk = (path: string, cell: Cell) => {
      if (typeof cell !== "object" || cell === null) add(path || "value", cell);
      else for (const [key, child] of Object.entries(cell)) walk(path ? `${path}.${key}` : key, child as Cell);
    };
    walk("", from);
  }
  return { entryCount, returnedCount: entries.length, entries };
}

const NEWS_FIELDS = {
  id: ["id", "guid", "uuid"], title: ["title", "headline"], link: ["link", "url", "href"], summary: ["summary", "description", "abstract", "body", "content"],
  author: ["author", "byline", "creator", "source", "publisher"], publishedAt: ["published_at", "published", "pub_date", "date", "datetime", "timestamp", "time", "created_at"],
  categories: ["categories", "category", "tags"],
} as const;

/** News that came as records rather than as a feed. Only its columns are matched, by name; nothing is made up. */
export function newsFromTable({ records, fields, recordCount, returnedCount }: Omit<TableData, "warnings">) {
  const names = new Set(fields.map((field) => field.name));
  const column = (wanted: readonly string[]) => wanted.find((name) => names.has(name));
  const found = Object.fromEntries(Object.entries(NEWS_FIELDS).map(([key, wanted]) => [key, column(wanted)])) as Record<keyof typeof NEWS_FIELDS, string | undefined>;
  if (!found.title) throw new KyroError("INVALID_REQUEST", "news_feed needs a column named title or headline");
  const items = records.map((record) => {
    const text = (name: string | undefined) => {
      const cell = name === undefined ? null : (record[name] ?? null);
      return typeof cell === "string" && cell ? cell : null;
    };
    const day = text(found.publishedAt);
    const labels = found.categories === undefined ? null : (record[found.categories] ?? null);
    return {
      id: text(found.id) ?? text(found.link), title: text(found.title), link: text(found.link), summary: text(found.summary), author: text(found.author),
      publishedAt: day && /^\d{4}-\d\d-\d\d$/.test(day) ? `${day}T00:00:00.000Z` : feedTime(day),
      categories: Array.isArray(labels) ? labels.filter((l) => typeof l === "string") : typeof labels === "string" ? labels.split(/\s*[,;|]\s*/).filter(Boolean) : [],
    };
  });
  if (items.some((item) => item.title === null)) throw parseFailure("Every news item needs a title");
  const updatedAt = items.map((item) => item.publishedAt).filter((t) => t !== null).sort().at(-1) ?? null;
  return { data: { standard: null, title: null, link: null, description: null, updatedAt, itemCount: recordCount, returnedCount, items }, documentTime: updatedAt };
}
