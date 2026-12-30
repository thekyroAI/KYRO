import { z } from "zod";
import type { EndpointPath } from "./envelope.js";

/** The published shape of `data` for each endpoint. Every response is checked against it before it is signed. */
const amount = z.strictObject({ decimal: z.string().regex(/^-?\d+(\.\d+)?$/), units: z.string().regex(/^-?\d+$/), decimals: z.int().nonnegative() });
const text = z.string().nullable();
const count = z.int().nonnegative();
const time = z.iso.datetime({ precision: 3 }).nullable();
const token = z.strictObject({ address: z.string(), symbol: text, name: text, decimals: count });

const template = <const T extends string>(name: T) => z.literal(name).optional();
/** With sql: the table that the answer comes from, with its schema or database if the text names one. */
const sqlTable = z.string().optional();
const table = {
  recordPath: text, recordCount: count, returnedCount: count,
  fields: z.array(z.strictObject({
    name: z.string(), originalName: z.string(), type: z.enum(["decimal", "boolean", "date", "timestamp", "string", "nested", "empty"]),
    unit: text, decimals: count.nullable(), baseUnits: z.array(z.string().regex(/^-?\d+$/).nullable()).nullable(), nullCount: count,
  })),
  records: z.array(z.record(z.string(), z.unknown())),
};
const feed = {
  /** Null for news that came as a table. */
  standard: z.enum(["rss", "atom"]).nullable(), title: text, link: text, description: text, updatedAt: time, itemCount: count, returnedCount: count,
  items: z.array(z.strictObject({ id: text, title: text, link: text, summary: text, author: text, publishedAt: time, categories: z.array(z.string()) })),
};
const filing = z.strictObject({ accessionNumber: z.string(), form: text, filingDate: text, reportDate: text, acceptedAt: text, items: z.array(z.string()), description: text, url: z.string() });
const filingSummary = z.strictObject({
  format: z.literal("sec-edgar"), template: z.literal("filing_summary"), document: z.enum(["submissions", "companyfacts"]), company: z.record(z.string(), z.unknown()),
  matchedCount: count, returnedCount: count, latest: filing.nullable(), byForm: z.array(z.strictObject({ form: z.string(), count, latestFilingDate: text })), filings: z.array(filing),
});
const keyValue = z.strictObject({
  format: z.enum(["json", "csv", "xml", "sql", "sec-edgar"]), template: z.literal("key_value"), recordPath: sqlTable, entryCount: count, returnedCount: count,
  entries: z.array(z.strictObject({ key: z.string(), value: z.union([z.string(), z.boolean(), z.null()]), type: z.enum(["decimal", "boolean", "date", "timestamp", "string", "empty"]), unit: text, decimals: count.nullable(), baseUnits: text })),
});
const edgar = z.discriminatedUnion("document", [
  z.strictObject({
    format: z.literal("sec-edgar"), document: z.literal("submissions"), company: z.record(z.string(), z.unknown()), matchedCount: count, returnedCount: count,
    filings: z.array(filing),
  }),
  z.strictObject({
    format: z.literal("sec-edgar"), document: z.literal("companyfacts"), company: z.record(z.string(), z.unknown()), matchedCount: count, returnedCount: count,
    concept: z.strictObject({ taxonomy: z.string(), tag: z.string(), label: text, description: text }),
    facts: z.array(z.strictObject({ value: text, unit: z.string(), start: text, end: text, fiscalYear: text, fiscalPeriod: text, form: text, filed: text, accessionNumber: text })),
  }),
]);

const quote = { symbol: z.string(), currency: z.literal("USD"), price: amount };
const quoteSide = { price: amount, basis: z.enum(["per_share", "per_token"]), perShare: amount.nullable(), observedAt: time };
const candle = { open: amount.nullable(), high: amount.nullable(), low: amount.nullable(), previousClose: amount.nullable() };

const innerCall = z.strictObject({ status: z.enum(["none", "decoded", "unknown_selector"]), selector: text, name: text, args: z.unknown() });
/** A multicall lists the calls inside it, one level deep. */
const call = innerCall.extend({ calls: z.array(innerCall).optional() });

export const DATA_SCHEMAS = {
  "/v1/normalize": z.union([
    z.strictObject({ format: z.enum(["json", "csv", "xml", "sql"]), template: template("financial_table"), ...table }),
    z.strictObject({ format: z.enum(["rss", "atom", "json", "csv", "xml", "sql"]), template: template("news_feed"), recordPath: sqlTable, ...feed }),
    keyValue, filingSummary, edgar,
  ]),
  "/v1/quote": z.union([
    z.strictObject({
      ...quote, basis: z.literal("per_token"), provider: z.literal("chainlink"),
      feed: z.string(), feedDescription: z.string(), roundId: z.string(), token: z.string(), uiMultiplier: amount.nullable(),
    }),
    z.strictObject({ ...quote, basis: z.literal("per_share"), provider: z.enum(["finnhub", "twelvedata"]), ...candle }),
    z.strictObject({
      ...quote, basis: z.literal("per_share"), provider: z.literal("hybrid"),
      /** Where `price` comes from. */
      priceSource: z.enum(["chainlink", "finnhub", "twelvedata"]),
      onchain: z.strictObject({ ...quoteSide, provider: z.literal("chainlink"), feed: z.string(), token: z.string(), uiMultiplier: amount.nullable() }).nullable(),
      offchain: z.strictObject({ ...quoteSide, provider: z.enum(["finnhub", "twelvedata"]) }).nullable(),
      /** How far the offchain price is from the onchain one, in hundredths of a percent. Null without both. */
      spreadBps: z.int().nullable(),
      liquidityUsd: amount.nullable(), secUrl: text,
    }),
  ]),
  "/v1/dex/liquidity": z.strictObject({
    token, pair: token,
    venues: z.array(z.strictObject({ venue: z.string(), status: z.enum(["ok", "no_pool", "not_configured"]), poolCount: count })),
    pools: z.array(z.strictObject({
      venue: z.string(), pool: z.string(), type: z.enum(["constant_product", "concentrated", "liquidity_book"]), feePips: count.nullable(),
      price: amount.nullable(), activeLiquidity: text, tick: z.int().nullable(), reserves: z.strictObject({ token: amount, pair: amount }).nullable(),
    })),
    reference: z.strictObject({ venue: z.string(), pool: z.string(), price: amount, basis: z.literal("deepest_pair_balance") }).nullable(),
    /** The Chainlink price of a Stock Token, to hold the pools against. Null if there is none, or it was not usable. */
    oracle: z.strictObject({ feed: z.string(), price: amount, observedAt: time, deviationBps: z.int().nullable() }).nullable(),
    coverage: z.string(), blockNumber: z.string(),
  }),
  "/v1/wallet/state": z.strictObject({
    address: z.string(), accountType: z.enum(["wallet", "contract", "delegated_wallet"]), delegatedTo: text, transactionCount: count,
    native: z.strictObject({ symbol: z.literal("ETH"), balance: amount }),
    tokens: z.array(z.strictObject({ address: z.string(), status: z.enum(["ok", "not_a_token"]), kind: z.enum(["erc20", "stock_token"]).nullable(), symbol: text, name: text, balance: amount.nullable() })),
    tokenCoverage: z.string(), blockNumber: z.string(), explorerUrl: text,
    recentActivity: z.strictObject({
      fromBlock: z.string(), toBlock: z.string(), count, transactionCount: count, incoming: count, outgoing: count,
      transfers: z.array(z.strictObject({
        transactionHash: z.string(), blockNumber: z.string(), direction: z.enum(["in", "out", "self"]), counterparty: z.string(), token: z.string(), symbol: text, amount, explorerUrl: text,
      })),
    }).nullable(),
    activityCoverage: z.string(),
  }),
  "/v1/tx/decode": z.strictObject({
    hash: z.string(), status: z.enum(["success", "reverted", "pending"]), from: z.string(), to: text, contractCreated: text, value: amount, fee: amount.nullable(),
    nonce: count, blockNumber: text, confirmations: z.string(), timestamp: time, call,
    transfers: z.array(z.strictObject({
      logIndex: count, standard: z.enum(["erc20", "erc721"]), token: z.string(), symbol: text, from: z.string(), to: z.string(),
      amount: amount.nullable(), rawValue: text, tokenId: text,
    })),
    events: z.array(z.strictObject({ logIndex: count, address: z.string(), topic: text, status: z.enum(["decoded", "unknown_event"]), name: text, standard: text, args: z.unknown() })),
    eventCount: count, explorerUrl: text,
  }).superRefine(({ transfers, events, eventCount }, context) => {
    // Whatever made the lists, one with something missing or repeated is never signed.
    const wrong = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });
    if (events.length !== eventCount) wrong("eventCount", `${events.length} of ${eventCount} events are listed`);
    if (events.some((event, i) => event.logIndex !== events[0]!.logIndex + i)) wrong("events", "events are missing, repeated or out of order");
    const moves = events.filter((event) => event.name === "Transfer").map((event) => event.logIndex);
    if (moves.length !== transfers.length || moves.some((index, i) => index !== transfers[i]!.logIndex)) wrong("transfers", "transfers do not match the events");
  }),
} satisfies Record<EndpointPath, z.ZodType>;
