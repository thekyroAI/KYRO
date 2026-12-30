import { z } from "zod";
import { type ChainContext, MAX_BLOCK_AGE_SECONDS, type Snapshot, chainSource, explorerLink, takeSnapshot } from "../chain/config.js";
import { readPools } from "../chain/dex.js";
import { type FeedAnswer, readFeed } from "../chain/feed.js";
import { requireToken } from "../chain/tokens.js";
import { type Amount, amountFromDecimal, amountFromUnits, deviationBps, exactDecimal, ratio } from "../decimal.js";
import type { HandlerResult, Source, Warning } from "../envelope.js";
import { KyroError } from "../errors.js";
import { type HttpOptions, fetchDocument } from "../http.js";
import type { Cell } from "../normalize/cells.js";
import { parseJsonExact } from "../normalize/parsers.js";

export const QUOTE_SOURCES = ["chainlink", "finnhub", "twelvedata"] as const;
export type QuoteSource = (typeof QUOTE_SOURCES)[number];

export const quoteInput = z.strictObject({
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9.-]{0,9}$/, "Expected a ticker such as AAPL").describe("US equity ticker"),
  source: z.enum(["auto", "hybrid", ...QUOTE_SOURCES]).default("auto")
    .describe("auto uses the onchain Chainlink feed if there is one, then the configured offchain providers. hybrid reads the feed, an offchain provider and the DEX pools, and compares them"),
});
export type QuoteInput = z.infer<typeof quoteInput>;

export interface QuoteConfig {
  finnhubApiKey: string | null;
  twelveDataApiKey: string | null;
  http: HttpOptions;
  maxAgeSeconds: number;
  /** How long one reading of a feed answers everybody who asks for it. 0 reads the chain for every request. */
  shareSeconds?: number;
}

interface Quote {
  price: Amount;
  /**
   * per_share: one underlying share. per_token: one Stock Token, which stands for uiMultiplier shares.
   * They differ after dividends and splits and must not be mixed.
   */
  basis: "per_share" | "per_token";
  observedAt: Date | null;
  /** When the block was made that a price from the chain was read at. */
  blockTime?: Date;
  source: Source;
  detail: Record<string, unknown>;
  checks: string[];
}

type Adapter = (symbol: string) => Promise<Quote>;

/** A provider that has fallen behind still answers, with a price that may have been replaced since. That is no quote. */
async function takeRecentSnapshot(chain: ChainContext): Promise<Snapshot> {
  const snapshot = await takeSnapshot(chain);
  if (Date.now() - snapshot.observedAt.getTime() > MAX_BLOCK_AGE_SECONDS * 1000)
    throw new KyroError("UPSTREAM_UNAVAILABLE", `The latest block of the chain is more than ${MAX_BLOCK_AGE_SECONDS / 60} minutes old, so its price may be out of date`);
  return snapshot;
}

const NEW_YORK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23" });

/** From Friday to Sunday, 20:00 in New York, no session of the US stock markets is open, and the feeds do not update. Holidays are not known here. */
export function isMarketWeekend(at: Date): boolean {
  const parts = Object.fromEntries(NEW_YORK.formatToParts(at).map(({ type, value }) => [type, value]));
  const evening = Number(parts.hour) >= 20;
  return parts.weekday === "Sat" || (parts.weekday === "Fri" && evening) || (parts.weekday === "Sun" && !evening);
}

const weekendWarnings = (): Warning[] =>
  isMarketWeekend(new Date(Date.now())) ? [{ code: "market_closed", field: "price", message: "US stock markets are closed for the weekend, so the Chainlink feed does not update. This is its last price from before" }] : [];

function chainlink(chain: ChainContext, maxAgeSeconds: number): Adapter {
  return async (symbol) => {
    const listing = chain.config.equities[symbol];
    if (!listing) throw new KyroError("NOT_FOUND", `No Chainlink feed is configured for ${symbol}`);
    const snapshot = await takeRecentSnapshot(chain);
    const answer = await readFeed(chain, symbol, listing, snapshot.blockNumber);
    const { observedAt, paused } = answer;
    return {
      price: answer.price,
      basis: "per_token",
      observedAt,
      blockTime: snapshot.observedAt,
      source: {
        ...chainSource(snapshot, explorerLink(chain.config, `address/${listing.feed}`), "Chainlink Data Feed"),
        observedAt: observedAt.toISOString(),
        maxAgeSeconds,
      },
      // Not every token has a pause switch, and a check that could not run is not listed.
      checks: ["chain_id", "feed_matches_symbol", "token_matches_symbol", "price_positive", ...(paused === false ? ["oracle_not_paused"] : [])],
      detail: {
        feed: listing.feed, feedDescription: answer.description, roundId: answer.roundId, token: listing.token, uiMultiplier: answer.multiplier,
      },
    };
  };
}

/**
 * One reading for everybody who asks for the same symbol within `seconds`, so that a crowd costs what one visitor does.
 *
 * It stays what it is: price, round, block and `fetchedAt` are those of the reading, and are signed as such, so everyone
 * can see how old it is. The time counts from before the chain was asked. A reading is never used after that, nor once
 * its price or its block is too old for this API, whatever happens to the chain meanwhile. A failure is not kept.
 */
function sharing(read: Adapter, seconds: number, maxAgeSeconds: number) {
  const readings = new Map<string, { quote: Promise<Quote>; since: number; staleAt: number }>();
  const held = (symbol: string): Promise<Quote> | undefined => {
    const reading = readings.get(symbol);
    return reading && performance.now() - reading.since < seconds * 1000 && Date.now() <= reading.staleAt ? reading.quote : undefined;
  };
  return {
    held,
    read(symbol: string): Promise<Quote> {
      const shared = held(symbol);
      if (shared) return shared;
      const reading = { quote: read(symbol), since: performance.now(), staleAt: Number.POSITIVE_INFINITY };
      readings.set(symbol, reading);
      reading.quote.then(
        ({ observedAt, blockTime }) => (reading.staleAt = Math.min((observedAt?.getTime() ?? 0) + maxAgeSeconds * 1000, (blockTime?.getTime() ?? 0) + MAX_BLOCK_AGE_SECONDS * 1000)),
        () => readings.get(symbol) === reading && readings.delete(symbol),
      );
      return reading.quote;
    },
  };
}

const field = (json: Cell, name: string): string | null => {
  const value = typeof json === "object" && json !== null && !Array.isArray(json) && Object.hasOwn(json, name) ? json[name] : null;
  return typeof value === "string" ? value : null;
};

function positivePrice(raw: string | null, provider: string, symbol: string): Amount {
  const plain = raw === null ? null : exactDecimal(raw);
  if (plain === null) throw new KyroError("UPSTREAM_INVALID", `${provider} returned no price for ${symbol}`);
  if (plain === "0" || plain.startsWith("-")) throw new KyroError("NOT_FOUND", `${provider} has no quote for ${symbol}`);
  return amountFromDecimal(plain);
}

const optionalAmount = (raw: string | null): Amount | null => {
  const plain = raw === null ? null : exactDecimal(raw);
  return plain === null || plain === "0" ? null : amountFromDecimal(plain);
};

const epoch = (raw: string | null): Date | null => (raw && /^[1-9]\d{8,10}$/.test(raw) ? new Date(Number(raw) * 1000) : null);

export function parseFinnhub(text: string, symbol: string) {
  const json = parseJsonExact(text);
  return {
    price: positivePrice(field(json, "c"), "Finnhub", symbol),
    observedAt: epoch(field(json, "t")),
    detail: { open: optionalAmount(field(json, "o")), high: optionalAmount(field(json, "h")), low: optionalAmount(field(json, "l")), previousClose: optionalAmount(field(json, "pc")) },
  };
}

export function parseTwelveData(text: string, symbol: string) {
  const json = parseJsonExact(text);
  // Twelve Data reports errors in the body of a 200 response.
  if (field(json, "status") === "error") {
    const code = field(json, "code");
    if (code === "401" || code === "403") throw new KyroError("SOURCE_NOT_CONFIGURED", "Twelve Data did not accept the API key of this server");
    if (code === "404" || code === "400") throw new KyroError("NOT_FOUND", `Twelve Data has no quote for ${symbol}`);
    throw new KyroError("UPSTREAM_UNAVAILABLE", `Twelve Data refused the request (code ${code ?? "unknown"})`);
  }
  if (field(json, "symbol")?.toUpperCase() !== symbol || field(json, "currency") !== "USD")
    throw new KyroError("UPSTREAM_INVALID", `Twelve Data answered for a different instrument than ${symbol}`);
  return {
    price: positivePrice(field(json, "close"), "Twelve Data", symbol),
    observedAt: epoch(field(json, "last_quote_at") ?? field(json, "timestamp")),
    detail: { open: optionalAmount(field(json, "open")), high: optionalAmount(field(json, "high")), low: optionalAmount(field(json, "low")), previousClose: optionalAmount(field(json, "previous_close")) },
  };
}

function httpAdapter(
  name: string,
  url: (symbol: string) => string,
  headers: Record<string, string>,
  parse: typeof parseFinnhub,
  config: QuoteConfig,
  checks: string[],
): Adapter {
  return async (symbol) => {
    const document = await fetchDocument(url(encodeURIComponent(symbol)), config.http, { name, headers, maxAgeSeconds: config.maxAgeSeconds });
    const parsed = parse(document.text, symbol);
    return {
      ...parsed,
      basis: "per_share",
      checks,
      source: { ...document.source, observedAt: parsed.observedAt?.toISOString() ?? null },
    };
  };
}

/** USD for one share, from the price of a token that stands for `multiplier` shares. */
const perShare = ({ price, multiplier }: Pick<FeedAnswer, "price" | "multiplier">): Amount | null =>
  !multiplier || multiplier.units === "0" ? null : ratio(BigInt(price.units) * 10n ** BigInt(multiplier.decimals), BigInt(multiplier.units) * 10n ** BigInt(price.decimals), price.decimals);

/** Two sources of one price should not be further apart than this. It is no reason to refuse, but one to look. */
const MAX_SPREAD_BPS = 300;

export function createQuoteReader(chain: ChainContext, config: QuoteConfig) {
  const feeds = sharing(chainlink(chain, config.maxAgeSeconds), config.shareSeconds ?? 0, config.maxAgeSeconds);
  const adapters: Record<QuoteSource, Adapter | null> = {
    chainlink: feeds.read,
    finnhub: config.finnhubApiKey
      ? httpAdapter("Finnhub", (s) => `https://finnhub.io/api/v1/quote?symbol=${s}`, { "x-finnhub-token": config.finnhubApiKey }, parseFinnhub, config, ["price_positive"])
      : null,
    twelvedata: config.twelveDataApiKey
      ? httpAdapter("Twelve Data", (s) => `https://api.twelvedata.com/quote?symbol=${s}`, { authorization: `apikey ${config.twelveDataApiKey}` }, parseTwelveData, config, ["instrument_matches_symbol", "price_positive"])
      : null,
  };

  type Run = <T>(source: QuoteSource, work: () => Promise<T>) => Promise<T>;

  /** A reading that is there already, or on its way, needs no place in the queue. */
  const ask = (name: QuoteSource, symbol: string, run: Run): Promise<Quote> =>
    (name === "chainlink" && feeds.held(symbol)) || run(name, () => (adapters[name] as Adapter)(symbol));

  /** What the DEX pools hold for a Stock Token, both sides in USD at the price of the feed. */
  async function liquidity(symbol: string, price: Amount): Promise<{ usd: Amount; source: Source; problems: Warning[] }> {
    const listing = chain.config.equities[symbol] as { token: `0x${string}` };
    const snapshot = await takeRecentSnapshot(chain);
    const [token, usdg] = await Promise.all([requireToken(chain, listing.token), requireToken(chain, chain.config.usdg)]);
    const { pools, problems } = await readPools(chain, token, usdg, snapshot.blockNumber);
    let units = 0n;
    // A pool without a price cannot be traded with. Those of Uniswap v4 share a vault, so what each holds is unknown.
    for (const { price: tradable, reserves } of pools)
      if (tradable && reserves) units += BigInt(reserves.pair.units) + (BigInt(reserves.token.units) * BigInt(price.units) * 10n ** BigInt(usdg.decimals)) / 10n ** BigInt(token.decimals + price.decimals);
    return { usd: amountFromUnits(units, usdg.decimals), source: chainSource(snapshot, explorerLink(chain.config, `token/${listing.token}`), `${snapshot.chainName} DEX pools`), problems };
  }

  /** The onchain and the offchain price side by side. A part that is missing is null, with a warning that says why. */
  async function hybrid(input: QuoteInput, run: Run): Promise<HandlerResult> {
    const { symbol } = input;
    const warnings: Warning[] = [];
    const errors: KyroError[] = [];
    const attempt = async <T>(what: string, field: string, work: () => Promise<T>): Promise<T | null> => {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof KyroError) || error.code === "OVERLOADED") throw error;
        errors.push(error);
        warnings.push({ code: "source_skipped", message: `${what}: ${error.message}`, field });
        return null;
      }
    };
    // One after the other, because a request may hold only one place in the queues at a time.
    const feed = await attempt("chainlink", "onchain", () => ask("chainlink", symbol, run));
    if (feed) warnings.push(...weekendWarnings());
    const pooled = feed && (await attempt("DEX pools", "liquidityUsd", () => run("chainlink", () => liquidity(symbol, feed.price))));
    if (pooled) warnings.push(...pooled.problems);
    let offchain: { name: "finnhub" | "twelvedata"; quote: Quote } | null = null;
    const providers = (["finnhub", "twelvedata"] as const).filter((name) => adapters[name]);
    for (const name of providers) {
      const quote: Quote | null = offchain ? null : await attempt(name, "offchain", () => ask(name, symbol, run));
      if (quote) offchain = { name, quote };
    }
    if (!providers.length) warnings.push({ code: "offchain_not_configured", field: "offchain", message: "No offchain provider is configured on this server, so the onchain price is not compared with one" });

    const listing = chain.config.equities[symbol];
    const multiplier = (feed?.detail.uiMultiplier ?? null) as Amount | null;
    const share = feed && perShare({ price: feed.price, multiplier });
    const price = share ?? offchain?.quote.price;
    if (!price) {
      const outage = errors.find((error) => error.code !== "NOT_FOUND") ?? errors[0];
      if (feed) throw new KyroError("UPSTREAM_INVALID", `The ${symbol} token does not say how many shares it stands for, and there is no offchain price`);
      throw new KyroError(outage?.code ?? "NOT_FOUND", `No source could quote ${symbol}: ${warnings.map((w) => w.message).join("; ")}`);
    }
    const spreadBps = share && offchain ? deviationBps(offchain.quote.price, share) : null;
    if (spreadBps !== null && Math.abs(spreadBps) > MAX_SPREAD_BPS)
      warnings.push({ code: "quote_sources_diverge", field: "spreadBps", message: `The offchain price is ${(spreadBps / 100).toFixed(2)}% away from the onchain one. One of them may be out of date` });
    const time = (quote: Quote) => quote.observedAt?.toISOString() ?? null;
    return {
      request: { ...input },
      data: {
        symbol, currency: "USD", price, basis: "per_share", provider: "hybrid", priceSource: share ? "chainlink" : offchain?.name,
        onchain: feed && { provider: "chainlink", price: feed.price, basis: feed.basis, perShare: share, observedAt: time(feed), feed: feed.detail.feed, token: feed.detail.token, uiMultiplier: multiplier },
        offchain: offchain && { provider: offchain.name, price: offchain.quote.price, basis: offchain.quote.basis, perShare: offchain.quote.price, observedAt: time(offchain.quote) },
        spreadBps, liquidityUsd: pooled?.usd ?? null,
        secUrl: listing?.cik ? `https://www.sec.gov/edgar/browse/?CIK=${listing.cik}` : null,
      },
      sources: [feed?.source, pooled?.source, offchain?.quote.source].filter((source) => source !== undefined),
      checks: [...new Set([...(feed?.checks ?? []), ...(offchain?.quote.checks ?? []), ...(spreadBps !== null ? ["sources_compared"] : [])])],
      warnings,
    };
  }

  return {
    configured: QUOTE_SOURCES.filter((name) => adapters[name]),
    /** `run` starts each source in turn, so that a caller can queue them apart from each other. */
    async read(input: QuoteInput, run: Run = (_, work) => work()): Promise<HandlerResult> {
      if (input.source === "hybrid") return hybrid(input, run);
      const order = input.source === "auto" ? QUOTE_SOURCES.filter((name) => adapters[name]) : [input.source];
      const skipped: { source: string; code: string; reason: string }[] = [];
      // Falling back changes what the price means, so it is part of the signed answer.
      const warnings = (): Warning[] => skipped.map((s) => ({ code: "source_skipped", message: `${s.source}: ${s.reason}`, field: null }));
      let last: KyroError | undefined;
      for (const name of order) {
        if (!adapters[name]) throw new KyroError("SOURCE_NOT_CONFIGURED", `The ${name} quote source is not configured on this server: it needs an API key. Use source=chainlink or source=auto`);
        try {
          const quote = await ask(name, input.symbol, run);
          return {
            request: { ...input },
            data: {
              symbol: input.symbol, currency: "USD", price: quote.price, basis: quote.basis, provider: name, ...quote.detail,
            },
            sources: [quote.source],
            checks: quote.checks,
            warnings: [...warnings(), ...(name === "chainlink" ? weekendWarnings() : [])],
          };
        } catch (error) {
          // Being busy says nothing about the source. Another one can mean a different price, so it is no way out.
          if (!(error instanceof KyroError) || error.code === "OVERLOADED") throw error;
          last = error;
          skipped.push({ source: name, code: error.code, reason: error.message });
        }
      }
      if (skipped.length === 1 && last) throw last;
      const outage = skipped.some((s) => s.code !== "NOT_FOUND");
      throw new KyroError(outage ? "UPSTREAM_UNAVAILABLE" : "NOT_FOUND",
        `No source could quote ${input.symbol}: ${skipped.map((s) => `${s.source}: ${s.reason}`).join("; ")}`);
    },
  };
}
