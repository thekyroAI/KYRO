import { KyroError } from "../errors.js";
import type { Cell } from "./cells.js";
import { parseFailure, parseJsonExact } from "./parsers.js";

type Json = Record<string, Cell>;
const object = (value: Cell | undefined): Json | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
const text = (value: Cell | undefined): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

export const padCik = (cik: string): string => cik.padStart(10, "0");

export interface EdgarOptions {
  template?: string | undefined;
  form?: string;
  concept?: string;
  limit: number;
}

/** Handles the two JSON documents served by data.sec.gov: submissions and companyfacts. */
export function normalizeEdgar(content: string, options: EdgarOptions): Record<string, unknown> & { observedAt: string | null } {
  const root = object(parseJsonExact(content));
  const summary = options.template === "filing_summary";
  if (root && object(root.filings)) return summary ? summarize(submissions(root, { ...options, limit: Number.MAX_SAFE_INTEGER }), options.limit) : submissions(root, options);
  if (root && object(root.facts)) return summary ? summarize(filingsOfFacts(root, options), options.limit) : companyFacts(root, options);
  throw parseFailure("Document is neither an EDGAR submissions nor a companyfacts file");
}

/** The two files name the company differently, and a hand-made extract can use either name. */
const companyName = (root: Json) => text(root.name) ?? text(root.entityName);

const filingUrl = (cik: string, accession: string, document: string | null) =>
  `https://www.sec.gov/Archives/edgar/data/${cik.replace(/^0+/, "")}/${accession.replaceAll("-", "")}/${document ?? `${accession}-index.htm`}`;

interface Filing {
  accessionNumber: string; form: string | null; filingDate: string | null; reportDate: string | null;
  acceptedAt: string | null; items: string[]; description: string | null; url: string;
}

/** What was filed, how often and when last, instead of a bare list. */
function summarize({ filings, matchedCount, ...rest }: { document: string; company: Json; matchedCount: number; filings: Filing[]; observedAt: string | null }, limit: number) {
  const byForm = new Map<string, { form: string; count: number; latestFilingDate: string | null }>();
  for (const { form, filingDate } of filings) {
    const entry = byForm.get(form ?? "unknown") ?? { form: form ?? "unknown", count: 0, latestFilingDate: null };
    byForm.set(entry.form, { ...entry, count: entry.count + 1, latestFilingDate: [entry.latestFilingDate, filingDate].filter((d) => d !== null).sort().at(-1) ?? null });
  }
  const newest = [...filings].sort((a, b) => `${b.filingDate}`.localeCompare(`${a.filingDate}`));
  return { document: rest.document, company: rest.company, matchedCount, returnedCount: Math.min(matchedCount, limit), latest: newest[0] ?? null,
    byForm: [...byForm.values()].sort((a, b) => b.count - a.count || a.form.localeCompare(b.form)), filings: newest.slice(0, limit), observedAt: rest.observedAt };
}

/** The filings that the facts of a company were reported in. */
function filingsOfFacts(root: Json, { form }: EdgarOptions) {
  const cik = text(root.cik)?.replace(/^0+/, "");
  if (!cik) throw parseFailure("EDGAR companyfacts file has no CIK");
  const found = new Map<string, Filing>();
  for (const concepts of Object.values(object(root.facts) ?? {}))
    for (const fact of Object.values(object(concepts) ?? {}))
      for (const entries of Object.values(object(object(fact)?.units) ?? {}))
        for (const entry of Array.isArray(entries) ? entries : []) {
          const e = object(entry);
          const number = text(e?.accn);
          if (!e || !number || (form && text(e.form)?.toUpperCase() !== form.toUpperCase())) continue;
          const [end, old] = [text(e.end), found.get(number)];
          if (old) old.reportDate = [old.reportDate, end].filter((d) => d !== null).sort().at(-1) ?? null;
          else found.set(number, { accessionNumber: number, form: text(e.form), filingDate: text(e.filed), reportDate: end, acceptedAt: null, items: [], description: null, url: filingUrl(cik, number, null) });
        }
  const filings = [...found.values()];
  const newest = filings.map((f) => f.filingDate).filter((d) => d !== null).sort().at(-1);
  return { document: "companyfacts", company: { cik: padCik(cik), name: companyName(root) }, matchedCount: filings.length, filings, observedAt: newest ? `${newest}T00:00:00.000Z` : null };
}

function submissions(root: Json, { form, limit }: EdgarOptions) {
  const recent = object(object(root.filings)?.recent);
  const column = (name: string): Cell[] => (Array.isArray(recent?.[name]) ? recent[name] : []);
  const accessions = column("accessionNumber");
  const cik = text(root.cik)?.replace(/^0+/, "");
  if (!recent || !cik) throw parseFailure("EDGAR submissions file has no recent filings table");
  const [forms, filed, reported, accepted, documents, descriptions, items] = [
    "form", "filingDate", "reportDate", "acceptanceDateTime", "primaryDocument", "primaryDocDescription", "items",
  ].map(column) as [Cell[], Cell[], Cell[], Cell[], Cell[], Cell[], Cell[]];

  const matching = accessions.flatMap((accession, i) => {
    const number = text(accession);
    if (!number || (form && text(forms[i])?.toUpperCase() !== form.toUpperCase())) return [];
    return [{
      accessionNumber: number,
      form: text(forms[i]),
      filingDate: text(filed[i]),
      reportDate: text(reported[i]),
      acceptedAt: text(accepted[i]),
      items: text(items[i])?.split(",") ?? [],
      description: text(descriptions[i]),
      url: filingUrl(cik, number, text(documents[i])),
    }];
  });
  // The latest filing overall dates the document, whatever filter applies.
  const newest = accepted.map(text).filter((t) => t !== null).sort().at(-1);
  const time = newest ? new Date(newest) : null;
  return {
    document: "submissions",
    company: {
      cik: padCik(cik),
      name: companyName(root),
      tickers: Array.isArray(root.tickers) ? root.tickers : [],
      exchanges: Array.isArray(root.exchanges) ? root.exchanges : [],
      sic: text(root.sic),
      sicDescription: text(root.sicDescription),
      fiscalYearEnd: text(root.fiscalYearEnd),
      stateOfIncorporation: text(root.stateOfIncorporation),
    },
    matchedCount: matching.length,
    returnedCount: Math.min(matching.length, limit),
    filings: matching.slice(0, limit),
    observedAt: time && !Number.isNaN(time.getTime()) ? time.toISOString() : null,
  };
}

function companyFacts(root: Json, { concept, form, limit }: EdgarOptions) {
  if (!concept) throw new KyroError("INVALID_REQUEST", 'companyfacts needs a "concept", for example "us-gaap/Assets"');
  const [taxonomy = "", tag = ""] = concept.includes("/") ? concept.split("/") : ["us-gaap", concept];
  const fact = object(object(object(root.facts)?.[taxonomy])?.[tag]);
  const units = object(fact?.units);
  if (!fact || !units) throw new KyroError("NOT_FOUND", `No facts reported for ${taxonomy}/${tag}`);
  const all = Object.entries(units).flatMap(([unit, entries]) =>
    (Array.isArray(entries) ? entries : []).flatMap((entry) => {
      const e = object(entry);
      if (!e || (form && text(e.form)?.toUpperCase() !== form.toUpperCase())) return [];
      return [{
        value: text(e.val), unit, start: text(e.start), end: text(e.end), fiscalYear: text(e.fy), fiscalPeriod: text(e.fp),
        form: text(e.form), filed: text(e.filed), accessionNumber: text(e.accn),
      }];
    }),
  );
  all.sort((a, b) => `${b.end}${b.filed}`.localeCompare(`${a.end}${a.filed}`));
  const newest = all.map((f) => f.filed).filter((f) => f !== null).sort().at(-1);
  return {
    document: "companyfacts",
    company: { cik: padCik(text(root.cik) ?? ""), name: companyName(root) },
    concept: { taxonomy, tag, label: text(fact.label), description: text(fact.description) },
    matchedCount: all.length,
    returnedCount: Math.min(all.length, limit),
    facts: all.slice(0, limit),
    observedAt: newest ? `${newest}T00:00:00.000Z` : null,
  };
}
