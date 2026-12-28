// What the data endpoints say when their sources disagree, are missing or are not what the settings claim.
import { type Address, toHex } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Api, type Chain, USDG, accounts, deployMarket, startApi, startChain } from "./harness.js";

let chain: Chain;
let api: Api;
let market: Awaited<ReturnType<typeof deployMarket>>;
let stock: Address;

beforeAll(async () => {
  chain = await startChain();
  market = await deployMarket(chain);
  ({ stock } = market);
  api = await startApi({ RPC_URL: chain.rpcUrl, ...market.env });
}, 60_000);
afterAll(async () => {
  await api?.close();
  chain?.stop();
});
const get = async (path: string, from = api) => {
  const started = Date.now();
  const response = await fetch(from.url + path);
  return { status: response.status, body: (await response.json()) as any, ms: Date.now() - started };
};
const codes = (body: any) => body.validation.warnings.map((w: any) => w.code);
/** Runs with one value of a contract changed, and puts it back. */
async function withSlot(address: Address, index: number, value: bigint | Address, run: () => Promise<void>) {
  const old = (await chain.test.getStorageAt({ address, slot: toHex(index) })) as `0x${string}`;
  await chain.test.setStorageAt({ address, index, value: typeof value === "bigint" ? toHex(value, { size: 32 }) : (`0x${value.slice(2).padStart(64, "0")}` as const) });
  await chain.test.mine({ blocks: 1 });
  try {
    await run();
  } finally {
    await chain.test.setStorageAt({ address, index, value: old });
    await chain.test.mine({ blocks: 1 });
  }
}
const ANSWER = 1;

describe("pools", () => {
  it("gives no reference price when the pools are far from the Chainlink price, and says how far", async () => {
    await withSlot(market.feed, ANSWER, 50_000_000_000n, async () => {
      const { body } = await get(`/v1/dex/liquidity?token=${stock}`);
      expect(body.data.reference).toBeNull();
      expect(body.data.oracle).toMatchObject({ price: { decimal: "500" }, deviationBps: null });
      expect(body.validation.warnings).toContainEqual({ code: "reference_diverges_from_oracle", field: "reference", message: expect.stringMatching(/-\d\d\.\d\d% away/) });
      expect(body.validation.checks).not.toContain("reference_pools_agree");
    });
    expect((await get(`/v1/dex/liquidity?token=${stock}`)).body.data.reference).not.toBeNull();
  });
  it("leaves out a pool that holds other tokens or names another factory", async () => {
    const before = (await get(`/v1/dex/liquidity?token=${stock}&venue=uniswap-v2`)).body.data.pools[0].pool as Address;
    for (const [slot, why] of [[0, /does not hold these two tokens/], [2, /made by another factory/]] as const)
      await withSlot(before, slot, accounts.stranger.address, async () => {
        const { body } = await get(`/v1/dex/liquidity?token=${stock}&venue=uniswap-v2`);
        expect(body.data).toMatchObject({ pools: [], venues: [{ venue: "uniswap-v2", status: "no_pool", poolCount: 0 }] });
        expect(body.validation.warnings).toContainEqual({ code: "pool_identity_mismatch", field: "pools", message: expect.stringMatching(why) });
      });
  });
  it("lists a pool once, even if two exchanges are configured with a factory that has it", async () => {
    const twice = await startApi({ RPC_URL: chain.rpcUrl, ...market.env, AERO_SLIPSTREAM_FACTORY: "off", AERO_VOLATILE_FACTORY: market.aero, RAMSES_V3_FACTORY: "off", RAMSES_PAIR_FACTORY: "off", RAMSES_DLMM_FACTORY: "off" });
    // The factory of Uniswap v2 now names Aero's pool, which says itself that Aero made it.
    const aero = (await get(`/v1/dex/liquidity?token=${stock}&venue=aero`, twice)).body.data.pools[0].pool as Address;
    const own = (await get(`/v1/dex/liquidity?token=${stock}&venue=uniswap-v2`, twice)).body.data.pools[0].pool as Address;
    await chain.send("Fixtures", "MockVenues", market.venues, "setPair", [stock, USDG, aero]);
    const { body } = await get(`/v1/dex/liquidity?token=${stock}`, twice);
    expect(body.data.pools.filter((p: any) => p.pool === aero)).toMatchObject([{ venue: "aero" }]);
    await chain.send("Fixtures", "MockVenues", market.venues, "setPair", [stock, USDG, own]);
    await twice.close();
  });
  it("never prices a pool that is empty on one side", async () => {
    const { pools } = (await get(`/v1/dex/liquidity?token=${stock}`)).body.data;
    const empty = pools.filter((p: any) => p.reserves && (p.reserves.token.units === "0" || p.reserves.pair.units === "0"));
    expect(empty.length).toBeGreaterThan(1);
    for (const pool of empty) expect(pool.price, pool.pool).toBeNull();
  });
});

describe("stock quotes", () => {
  it("puts the onchain price, the liquidity and the SEC link together, and says that nothing offchain was compared", async () => {
    const { status, body } = await get("/v1/quote?symbol=AAPL&source=hybrid");
    expect(status).toBe(200);
    expect(body.data).toMatchObject({
      symbol: "AAPL", basis: "per_share", provider: "hybrid", priceSource: "chainlink", spreadBps: null, offchain: null,
      onchain: { price: { decimal: "250.12345678" }, basis: "per_token", token: stock, feed: market.feed }, secUrl: "https://www.sec.gov/edgar/browse/?CIK=320193",
    });
    // Both sides of every pool with a price: worth more than the USDG in them alone.
    const { pools } = (await get(`/v1/dex/liquidity?token=${stock}`)).body.data;
    const usdg = pools.filter((p: any) => p.price && p.reserves).reduce((sum: number, p: any) => sum + Number(p.reserves.pair.decimal), 0);
    expect(Number(body.data.liquidityUsd.decimal)).toBeGreaterThan(usdg);
    expect(codes(body)).toContain("offchain_not_configured");
    expect(body.sourceType).toBe("onchain");
  });
  it("fails fast and clearly when a source cannot answer", async () => {
    const expected = { "symbol=PAUSED": [503, "UPSTREAM_UNAVAILABLE"], "symbol=WRONG": [502, "UPSTREAM_INVALID"], "symbol=EMPTY": [502, "UPSTREAM_INVALID"], "symbol=AAPL&source=finnhub": [501, "SOURCE_NOT_CONFIGURED"], "symbol=AAPL&source=twelvedata": [501, "SOURCE_NOT_CONFIGURED"], "symbol=ZZZZ": [404, "NOT_FOUND"], "symbol=ZZZZ&source=hybrid": [404, "NOT_FOUND"] };
    for (const [query, [status, code]] of Object.entries(expected)) {
      const answer = await get(`/v1/quote?${query}`);
      expect([answer.status, answer.body.error.code], query).toEqual([status, code]);
      expect(answer.ms, query).toBeLessThan(2_000);
    }
  });
  it("gives up on an RPC that never answers, within its own time limit", async () => {
    const { createServer } = await import("node:http");
    const silent = createServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const slow = await startApi({ RPC_URL: `http://127.0.0.1:${(silent.address() as { port: number }).port}`, HTTP_TIMEOUT_MS: "2000", ...market.env });
    const answer = await get("/v1/quote?symbol=AAPL", slow);
    expect([answer.status, answer.body.error.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
    expect(answer.ms).toBeLessThan(4_000);
    expect(JSON.stringify(answer.body)).not.toMatch(/127\.0\.0\.1/);
    await slow.close();
    silent.closeAllConnections();
    silent.close();
  });
});

describe("a wallet", () => {
  it("lists stock tokens it holds without being asked, and its latest transfers", async () => {
    await chain.send("Fixtures", "MockToken", stock, "mint", [accounts.stranger.address, 3n * 10n ** 18n]);
    const sent = await chain.send("MockUSDG", "MockUSDG", USDG, "transfer", [accounts.stranger.address, 250_000n], accounts.payer);
    const { body } = await get(`/v1/wallet/state?address=${accounts.stranger.address}`);
    expect(body.data.tokens).toMatchObject([{ symbol: "USDG", kind: "erc20", balance: { decimal: "0.25" } }, { symbol: "AAPL", kind: "stock_token", balance: { units: "3000000000000000000" } }]);
    const { recentActivity: recent } = body.data;
    expect(recent.transfers[0]).toMatchObject({ transactionHash: sent.transactionHash, direction: "in", counterparty: accounts.payer.address, symbol: "USDG", amount: { units: "250000" } });
    expect(recent).toMatchObject({ count: 2, incoming: 2, outgoing: 0 });
    const payer = (await get(`/v1/wallet/state?address=${accounts.payer.address}`)).body.data.recentActivity;
    expect(payer.transfers[0]).toMatchObject({ direction: "out", counterparty: accounts.stranger.address });
  });
  it("links to an explorer only for the chain that it shows", async () => {
    expect((await get(`/v1/wallet/state?address=${accounts.payer.address}`)).body.data.explorerUrl).toMatch(/^https:\/\/robinhoodchain\.blockscout\.com\//);
    expect((await get("/v1/oracle/info")).body.chain).toMatchObject({ id: 4663, name: "Robinhood Chain", isMainnet: true });
    const other = await startApi({ RPC_URL: chain.rpcUrl, CHAIN_ID: "846630999", USDG_ADDRESS: USDG });
    expect((await get("/v1/oracle/info", other)).body.chain).toEqual({ id: 846630999, name: "Test chain 846630999", isMainnet: false, explorerUrl: null });
    // Nor does it say of itself that it reads the real one.
    const { paths } = (await get("/openapi.json", other)).body;
    expect(paths["/v1/wallet/state"].get.description).toContain("on Test chain 846630999");
    expect((await get("/openapi.json")).body.paths["/v1/wallet/state"].get.description).toContain("on Robinhood Chain,");
    await other.close();
  });
});
