import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Pool, referencePrice } from "../src/chain/dex.js";
import { describesSymbol } from "../src/chain/feed.js";
import { amountFromDecimal, amountFromUnits } from "../src/decimal.js";
import { KyroError } from "../src/errors.js";

const answers: Record<string, { text?: string; error?: KyroError }> = {};
const asked: { url: string; headers: Record<string, string> }[] = [];
vi.mock("../src/http.js", async (original) => ({
  ...(await original<object>()),
  fetchDocument: async (url: string, _: unknown, { name, headers, maxAgeSeconds }: any) => {
    asked.push({ url, headers });
    const answer = answers[new URL(url).hostname];
    if (!answer || answer.error) throw answer?.error ?? new Error(`nothing for ${url}`);
    return { text: answer.text, source: { name, type: "web", role: "data", locator: url, fetchedAt: new Date().toISOString(), observedAt: null, maxAgeSeconds, latencyMs: 1, blockNumber: null, contentHash: `0x${"0".repeat(64)}` } };
  },
}));
const { createQuoteReader } = await import("../src/quotes/index.js");

describe("which symbol a feed is for", () => {
  it.each(["AAPL / USD", "aapl/usd", "RHAAPL / USD", "Robinhood AAPL / USD", " Robinhood  AAPL/USD "])("takes %j for AAPL", (text) => expect(describesSymbol(text, "AAPL")).toBe(true));
  it.each(["AAPL / EUR", "AAPL-TSLA / USD", "AAPLX / USD", "XAAPL / USD", "AAPL / USD volatility", "AAPL", "", "TSLA / USD", "1/AAPL / USD"])("does not take %j for AAPL", (text) => expect(describesSymbol(text, "AAPL")).toBe(false));
  it("does not take one symbol for a longer one", () => {
    expect(describesSymbol("RHF / USD", "F")).toBe(true);
    expect(describesSymbol("RHF / USD", "HF")).toBe(false);
  });
});

describe("the reference price of the pools", () => {
  const pool = (n: number, price: string, balance: bigint): Pool => ({ venue: "uniswap-v3", pool: `0x${String(n).padStart(40, "0")}`, type: "concentrated", feePips: 500, price: amountFromDecimal(price), reserves: { token: amountFromUnits(1n, 18), pair: amountFromUnits(balance, 6) } }) as Pool;
  const oracle = (price: string) => ({ price: amountFromDecimal(price) }) as never;
  it("is the deepest pool's if they agree with each other and with the feed", () => {
    expect(referencePrice([pool(1, "250", 9n), pool(2, "251", 10n)], oracle("250.5"))).toMatchObject({ reference: { price: { decimal: "251" } }, warnings: [] });
  });
  it.each([
    ["the pools disagree with each other", [pool(1, "250", 9n), pool(2, "275", 10n)], "250", "reference_pools_disagree"],
    ["the pools agree, but not with the feed", [pool(1, "250", 9n), pool(2, "251", 10n)], "230", "reference_diverges_from_oracle"],
    ["only one pool has any size", [pool(1, "250", 1_000_000n), pool(2, "250", 1n)], "250", "reference_not_corroborated"],
    ["no pool has a balance", [pool(1, "250", 0n)], "250", "reference_unavailable"],
  ])("is none if %s", (_, pools, feed, code) => expect(referencePrice(pools, oracle(feed))).toMatchObject({ reference: null, warnings: [{ code }] }));
  it("names a small pool that is far away, without counting it", () => {
    expect(referencePrice([pool(1, "250", 1_000_000n), pool(2, "250", 1_000_000n), pool(3, "900", 1n)])).toMatchObject({ reference: { price: { decimal: "250" } }, warnings: [{ code: "pool_price_diverges", message: expect.stringContaining("260.00%") }] });
  });
});

describe("offchain and hybrid quotes", () => {
  const run = <T,>(_: unknown, work: () => Promise<T>) => work();
  /** Without a feed, so that only the offchain part answers. The onchain part has its tests with a real chain in apps/api. */
  const reader = (keys: object) => createQuoteReader({ config: { chainId: 4663, equities: {}, explorerUrl: null } } as never, { http: {} as never, maxAgeSeconds: 900, finnhubApiKey: null, twelveDataApiKey: null, ...keys } as never);
  const ask = (keys: object, source: string) => (reader(keys) as any).read({ symbol: "AAPL", source }, run);
  const t = Math.floor(Date.now() / 1000);
  beforeEach(() => {
    asked.length = 0;
    answers["finnhub.io"] = { text: `{"c":251.10,"h":252,"l":249,"o":250,"pc":250.5,"t":${t}}` };
    answers["api.twelvedata.com"] = { text: `{"symbol":"AAPL","currency":"USD","close":"251.30000","timestamp":${t}}` };
  });
  afterEach(() => vi.restoreAllMocks());
  it("sends the key in a header, never in the address that gets signed", async () => {
    const { data, sources } = await ask({ finnhubApiKey: "key-of-finnhub" }, "finnhub");
    expect(data).toMatchObject({ price: { decimal: "251.1" }, provider: "finnhub", basis: "per_share" });
    expect(asked[0]?.headers).toEqual({ "x-finnhub-token": "key-of-finnhub" });
    expect(JSON.stringify([asked[0]?.url, data, sources])).not.toContain("key-of-finnhub");
  });
  it.each(["finnhub", "twelvedata"])("says that %s has no key, without asking anybody", async (source) => {
    await expect(ask({}, source)).rejects.toMatchObject({ code: "SOURCE_NOT_CONFIGURED" });
    expect(asked).toEqual([]);
  });
  it("says that a key was refused, and asks once", async () => {
    answers["api.twelvedata.com"] = { text: '{"status":"error","code":401,"message":"apikey wrong-key is invalid"}' };
    const failed = await ask({ twelveDataApiKey: "wrong-key" }, "twelvedata").catch((e: KyroError) => e);
    expect(failed).toMatchObject({ code: "SOURCE_NOT_CONFIGURED" });
    expect(failed.message).not.toContain("wrong-key");
    expect(asked).toHaveLength(1);
  });
  it("gives a hybrid quote with what there is, says what is missing, and makes nothing up", async () => {
    const { data, warnings } = await ask({ finnhubApiKey: "k" }, "hybrid");
    expect(data).toMatchObject({ provider: "hybrid", spreadBps: null, liquidityUsd: null });
    expect(warnings.map((w: any) => w.code)).toContain("source_skipped");
    // The second provider stands in for the first.
    answers["finnhub.io"] = { error: new KyroError("UPSTREAM_UNAVAILABLE", "Finnhub is away") };
    expect((await ask({ finnhubApiKey: "k", twelveDataApiKey: "k" }, "hybrid")).data).toMatchObject({ priceSource: "twelvedata", price: { decimal: "251.3" } });
    await expect(ask({ finnhubApiKey: "k" }, "hybrid")).rejects.toBeInstanceOf(KyroError);
  });
});
