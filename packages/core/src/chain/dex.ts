import { type Address, encodeAbiParameters, erc20Abi, getAddress, isAddressEqual, keccak256, parseAbi, zeroAddress } from "viem";
import { z } from "zod";
import { type Amount, amountFromUnits, deviationBps, ratio } from "../decimal.js";
import type { HandlerResult, Warning } from "../envelope.js";
import { KyroError } from "../errors.js";
import { type ChainConfig, type ChainContext, type Snapshot, chainSource, explorerLink, optionalRead, rpc, takeSnapshot } from "./config.js";
import { listingOf, readFeed } from "./feed.js";
import { type TokenInfo, requireToken } from "./tokens.js";
import { addressInput } from "./wallet.js";

export const DEX_VENUES = ["uniswap-v2", "uniswap-v3", "uniswap-v4", "aero", "ramses"] as const;

export const dexInput = z.strictObject({
  token: addressInput.describe("Address of the token to price"),
  pair: addressInput.optional().describe("Address of the other token in the pair, in which the price is given (default USDG). Not a pool address"),
  venue: z.enum(["all", ...DEX_VENUES]).default("all").describe("Read only this exchange"),
});
export type DexInput = z.infer<typeof dexInput>;

const abi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function factory() view returns (address)",
  "function getPair(address,address) view returns (address)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function getPool(address,address,uint24) view returns (address)",
  // The fields after these differ between Uniswap v3 and Aero, and are not used.
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick)",
  "function liquidity() view returns (uint128)",
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
  "function fee() view returns (uint24)",
]);
// Aero and Ramses look pools up by tick spacing, and their fees can change, so the fee is read from the pool.
const spacingAbi = parseAbi([
  "function getPool(address,address,int24) view returns (address)",
  "function tickSpacings() view returns (int24[])",
]);
const aeroVolatileAbi = parseAbi(["function getPool(address,address) view returns (address)"]);
const ramsesPairAbi = parseAbi([
  "function getPair(address,address,bool stable) view returns (address)",
  "function pairFee(address pair) view returns (uint256)",
]);
const dlmmAbi = parseAbi([
  "struct PairInfo { uint16 binStep; address pair; bool createdByOwner; bool ignoredForRouting; }",
  "function getAllLBPairs(address,address) view returns (PairInfo[])",
  "function getTokenX() view returns (address)",
  "function getTokenY() view returns (address)",
  "function getFactory() view returns (address)",
  "function getActiveId() view returns (uint24)",
  "function getPriceFromId(uint24 id) view returns (uint256)",
  "function getReserves() view returns (uint128 reserveX, uint128 reserveY)",
  "function getStaticFeeParameters() view returns (uint16 baseFactor, uint16, uint16, uint16, uint24, uint16, uint24)",
]);

const V3_FEES = [100, 500, 3000, 10_000] as const;
/** Every spacing for which RamsesV3Factory.tickSpacingInitialFee(1..1000) was set on 2026-12-24. The factory cannot list them. */
const RAMSES_SPACINGS = [1, 5, 10, 50, 100, 200, 300, 400, 500] as const;
const V4_KEYS = [[100, 1], [500, 10], [3000, 60], [10_000, 200]] as const;

export interface Pool {
  venue: (typeof DEX_VENUES)[number];
  /** Pool contract, or the pool id for Uniswap v4. */
  pool: string;
  type: "constant_product" | "concentrated" | "liquidity_book";
  /** Hundredths of a basis point. For a liquidity book, the base fee, which rises with volatility. Null if the pool does not report one. */
  feePips: number | null;
  /** Pair tokens per whole token, truncated to 18 places. Null if the pool has no price, or is empty on either side. */
  price: Amount | null;
  /** Active liquidity (L) at the current tick, for concentrated pools. */
  activeLiquidity: string | null;
  tick: number | null;
  /** Balances held by the pool. Null for Uniswap v4, whose pools share one vault. */
  reserves: { token: Amount; pair: Amount } | null;
}

/** Converts sqrt(token1/token0) in Q64.96 into quote-per-token for whole units, exactly up to the last place. */
export function priceFromSqrt(sqrtPriceX96: bigint, tokenIs0: boolean, tokenDecimals: number, quoteDecimals: number): Amount | null {
  if (sqrtPriceX96 === 0n) return null;
  const [squared, q192] = [sqrtPriceX96 * sqrtPriceX96, 1n << 192n];
  const [n, d] = tokenIs0 ? [squared, q192] : [q192, squared];
  return ratio(n * 10n ** BigInt(tokenDecimals), d * 10n ** BigInt(quoteDecimals));
}

const sortTokens = (a: Address, b: Address): [Address, Address] => (a.toLowerCase() < b.toLowerCase() ? [a, b] : [b, a]);

export function v4PoolId(currency0: Address, currency1: Address, fee: number, tickSpacing: number, hooks: Address = zeroAddress) {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [currency0, currency1, fee, tickSpacing, hooks],
    ),
  );
}

interface Pair {
  chain: ChainContext;
  token: TokenInfo;
  quote: TokenInfo;
  blockNumber: bigint;
  /** What was wrong with pools that are therefore not listed. */
  problems: Warning[];
}

const tokenIs0 = ({ token, quote }: Pair) => isAddressEqual(sortTokens(token.address, quote.address)[0], token.address);

async function balances({ chain, token, quote, blockNumber }: Pair, pool: Address) {
  const balance = (t: TokenInfo) =>
    rpc(chain.client.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [pool], blockNumber }));
  const [t, q] = await Promise.all([balance(token), balance(quote)]);
  return { token: amountFromUnits(t, token.decimals), pair: amountFromUnits(q, quote.decimals) };
}

/** A pool that holds x * y = k. All of these report their reserves in token order. */
async function constantProduct(pair: Pair, venue: Pool["venue"], pool: Address, feePips: number | null): Promise<Pool> {
  const { chain, token, quote, blockNumber } = pair;
  const [r0, r1] = await rpc(chain.client.readContract({ address: pool, abi, functionName: "getReserves", blockNumber }));
  const [t, q] = tokenIs0(pair) ? [r0, r1] : [r1, r0];
  return {
    venue, pool, feePips, type: "constant_product", activeLiquidity: null, tick: null,
    price: t === 0n || q === 0n ? null : ratio(q * 10n ** BigInt(token.decimals), t * 10n ** BigInt(quote.decimals)),
    reserves: { token: amountFromUnits(t, token.decimals), pair: amountFromUnits(q, quote.decimals) },
  };
}

/** Nobody can trade both ways with such a pool, so whatever price it stores means nothing. */
const isEmpty = (reserves: NonNullable<Pool["reserves"]>) => reserves.token.units === "0" || reserves.pair.units === "0";

/** A Uniswap v3 style pool. */
async function concentrated(pair: Pair, venue: Pool["venue"], pool: Address): Promise<Pool> {
  const { chain, token, quote, blockNumber } = pair;
  const read = chain.client.readContract;
  const [slot0, liquidity, feePips, reserves] = await Promise.all([
    rpc(read({ address: pool, abi, functionName: "slot0", blockNumber })),
    rpc(read({ address: pool, abi, functionName: "liquidity", blockNumber })),
    rpc(read({ address: pool, abi, functionName: "fee", blockNumber })),
    balances(pair, pool),
  ]);
  return {
    venue, pool, feePips, type: "concentrated", tick: slot0[1], reserves, activeLiquidity: liquidity.toString(),
    price: liquidity === 0n || isEmpty(reserves) ? null : priceFromSqrt(slot0[0], tokenIs0(pair), token.decimals, quote.decimals),
  };
}

const exists = (pool: Address) => pool !== zeroAddress;

/**
 * Whether a pool is what its factory says: it has to hold exactly these two tokens, and must not name another factory.
 * One that fails is left out, because its price would be for something else.
 */
async function isGenuine(pair: Pair, venue: Pool["venue"], factory: Address, pool: Address, book = false): Promise<boolean> {
  const { chain, token, quote, blockNumber } = pair;
  const read = (functionName: "token0" | "token1" | "factory") => optionalRead(chain.client.readContract({ address: pool, abi, functionName, blockNumber }));
  const readBook = (functionName: "getTokenX" | "getTokenY" | "getFactory") => optionalRead(chain.client.readContract({ address: pool, abi: dlmmAbi, functionName, blockNumber }));
  const [a, b, home] = await Promise.all(book ? [readBook("getTokenX"), readBook("getTokenY"), readBook("getFactory")] : [read("token0"), read("token1"), read("factory")]);
  const reject = (why: string) => (pair.problems.push({ code: "pool_identity_mismatch", field: "pools", message: `${venue} pool ${pool} is left out: it ${why}` }), false);
  if (!a || !b || !((isAddressEqual(a, token.address) && isAddressEqual(b, quote.address)) || (isAddressEqual(b, token.address) && isAddressEqual(a, quote.address)))) return reject("does not hold these two tokens");
  if (home === null) pair.problems.push({ code: "pool_factory_unknown", field: "pools", message: `${venue} pool ${pool} does not say which factory made it. Only the factory's own record links the two` });
  else if (!isAddressEqual(home, factory)) return reject("was made by another factory than the one configured for this exchange");
  return true;
}

const genuine = async (pair: Pair, venue: Pool["venue"], factory: Address, pools: Address[], book = false) => {
  const unique = [...new Set(pools.filter(exists))];
  const ok = await Promise.all(unique.map((pool) => isGenuine(pair, venue, factory, pool, book)));
  return unique.filter((_, i) => ok[i]);
};

async function v2Pools(pair: Pair, factory: Address): Promise<Pool[]> {
  const args = [pair.token.address, pair.quote.address] as const;
  const pool = await rpc(pair.chain.client.readContract({ address: factory, abi, functionName: "getPair", args, blockNumber: pair.blockNumber }));
  return Promise.all((await genuine(pair, "uniswap-v2", factory, [pool])).map((found) => constantProduct(pair, "uniswap-v2", found, 3000)));
}

async function v3Pools(pair: Pair, factory: Address): Promise<Pool[]> {
  const found = await Promise.all(
    V3_FEES.map((fee) =>
      rpc(pair.chain.client.readContract({ address: factory, abi, functionName: "getPool", args: [pair.token.address, pair.quote.address, fee], blockNumber: pair.blockNumber }))),
  );
  return Promise.all((await genuine(pair, "uniswap-v3", factory, found)).map((pool) => concentrated(pair, "uniswap-v3", pool)));
}

async function bySpacing(pair: Pair, venue: Pool["venue"], factory: Address, spacings: readonly number[]): Promise<Pool[]> {
  const found = await Promise.all(
    spacings.map((spacing) =>
      rpc(pair.chain.client.readContract({ address: factory, abi: spacingAbi, functionName: "getPool", args: [pair.token.address, pair.quote.address, spacing], blockNumber: pair.blockNumber }))),
  );
  return Promise.all((await genuine(pair, venue, factory, found)).map((pool) => concentrated(pair, venue, pool)));
}

async function aeroPools(pair: Pair, { slipstreamFactory, volatileFactory }: ChainConfig["aero"]): Promise<Pool[]> {
  const { client } = pair.chain;
  const { blockNumber } = pair;
  const [slipstream, volatile] = await Promise.all([
    slipstreamFactory
      ? rpc(client.readContract({ address: slipstreamFactory, abi: spacingAbi, functionName: "tickSpacings", blockNumber }))
          .then((spacings) => bySpacing(pair, "aero", slipstreamFactory, spacings))
      : [],
    volatileFactory
      ? rpc(client.readContract({ address: volatileFactory, abi: aeroVolatileAbi, functionName: "getPool", args: [pair.token.address, pair.quote.address], blockNumber }))
          .then(async (pool) => Promise.all((await genuine(pair, "aero", volatileFactory, [pool])).map((found) => constantProduct(pair, "aero", found, null))))
      : [],
  ]);
  return [...slipstream, ...volatile];
}

async function ramsesPools(pair: Pair, { v3Factory, pairFactory, dlmmFactory }: ChainConfig["ramses"]): Promise<Pool[]> {
  const { client } = pair.chain;
  const { blockNumber } = pair;
  const tokens = [pair.token.address, pair.quote.address] as const;
  const classic = async (factory: Address) => {
    const pool = await rpc(client.readContract({ address: factory, abi: ramsesPairAbi, functionName: "getPair", args: [...tokens, false], blockNumber }));
    if ((await genuine(pair, "ramses", factory, [pool])).length === 0) return [];
    const fee = await rpc(client.readContract({ address: factory, abi: ramsesPairAbi, functionName: "pairFee", args: [pool], blockNumber }));
    return [await constantProduct(pair, "ramses", pool, Number(fee))];
  };
  const dlmm = async (factory: Address) => {
    const found = await rpc(client.readContract({ address: factory, abi: dlmmAbi, functionName: "getAllLBPairs", args: tokens, blockNumber }));
    const real = new Set(await genuine(pair, "ramses", factory, found.map((info) => info.pair), true));
    return Promise.all(found.filter((info) => real.delete(info.pair)).map((info) => liquidityBook(pair, info.pair, info.binStep)));
  };
  return (await Promise.all([v3Factory ? bySpacing(pair, "ramses", v3Factory, RAMSES_SPACINGS) : [], pairFactory ? classic(pairFactory) : [], dlmmFactory ? dlmm(dlmmFactory) : []])).flat();
}

/** Prices a Ramses DLMM pool at its active bin. The price is Y per X in raw units, as a 128.128 fixed-point number. */
async function liquidityBook({ chain, token, quote, blockNumber }: Pair, pool: Address, binStep: number): Promise<Pool> {
  const read = chain.client.readContract;
  const [tokenX, activeId, [x, y], [baseFactor]] = await Promise.all([
    rpc(read({ address: pool, abi: dlmmAbi, functionName: "getTokenX", blockNumber })),
    rpc(read({ address: pool, abi: dlmmAbi, functionName: "getActiveId", blockNumber })),
    rpc(read({ address: pool, abi: dlmmAbi, functionName: "getReserves", blockNumber })),
    rpc(read({ address: pool, abi: dlmmAbi, functionName: "getStaticFeeParameters", blockNumber })),
  ]);
  const raw = await rpc(read({ address: pool, abi: dlmmAbi, functionName: "getPriceFromId", args: [activeId], blockNumber }));
  const tokenIsX = isAddressEqual(tokenX, token.address);
  const [t, q] = tokenIsX ? [x, y] : [y, x];
  const [n, d] = tokenIsX ? [raw, 1n << 128n] : [1n << 128n, raw];
  return {
    venue: "ramses", pool, type: "liquidity_book", feePips: (baseFactor * binStep) / 100, activeLiquidity: null, tick: null,
    price: x === 0n || y === 0n || raw === 0n ? null : ratio(n * 10n ** BigInt(token.decimals), d * 10n ** BigInt(quote.decimals)),
    reserves: { token: amountFromUnits(t, token.decimals), pair: amountFromUnits(q, quote.decimals) },
  };
}

async function v4Pools(pair: Pair, stateView: Address): Promise<Pool[]> {
  const { chain, token, quote, blockNumber } = pair;
  const read = chain.client.readContract;
  // v4 pools usually hold native ETH rather than WETH, and the two are worth the same.
  const native = (a: Address) => (chain.config.weth && isAddressEqual(a, chain.config.weth) ? zeroAddress : a);
  const pairs = [[token.address, quote.address] as const];
  if (native(token.address) !== token.address || native(quote.address) !== quote.address)
    pairs.push([native(token.address), native(quote.address)]);
  const pools = await Promise.all(
    pairs.flatMap(([t, q]) => {
      const [currency0, currency1] = sortTokens(t, q);
      return V4_KEYS.map(async ([fee, tickSpacing]): Promise<Pool | null> => {
        const id = v4PoolId(currency0, currency1, fee, tickSpacing);
        const [slot0, liquidity] = await Promise.all([
          rpc(read({ address: stateView, abi, functionName: "getSlot0", args: [id], blockNumber })),
          rpc(read({ address: stateView, abi, functionName: "getLiquidity", args: [id], blockNumber })),
        ]);
        if (slot0[0] === 0n) return null; // never initialized
        return {
          venue: "uniswap-v4", pool: id, type: "concentrated", feePips: slot0[3], tick: slot0[1], reserves: null,
          price: liquidity === 0n ? null : priceFromSqrt(slot0[0], isAddressEqual(currency0, t), token.decimals, quote.decimals),
          activeLiquidity: liquidity.toString(),
        };
      });
    }),
  );
  return pools.filter((pool) => pool !== null);
}

const DEX_COVERAGE =
  "Uniswap v2 pairs, v3 pools at 4 standard fee tiers, and v4 pools at 4 standard keys without hooks. " +
  "Aero Slipstream and volatile pools. Ramses v3, volatile classic and DLMM pools. Stable-curve pools are not read.";

/** Pools holding less than this share of the largest pair balance do not count. Many are abandoned, at any price. */
const MIN_BALANCE_SHARE = 100n; // 1/100
/** How far the counted pools may be apart. Two pools can differ by the sum of their fees with nothing to gain from it. */
const MAX_SPREAD_BPS = 300n;
/** A feed price older than this says nothing about the pools now. */
const MAX_ORACLE_AGE_MS = 86_400_000;

export interface OraclePrice { feed: string; price: Amount; observedAt: string }

/**
 * One price to use for the pair, or null. Anyone can create a pool at any price and leave tokens in it, so a pool is
 * believed only if every other pool of some size agrees with it. A stranger can take the reference away like this, but
 * cannot move it further than the spread, unless they park a hundred times the balance of every honest pool. For a
 * Stock Token its Chainlink feed has to agree as well.
 */
export function referencePrice(pools: Pool[], oracle: OraclePrice | null = null): { reference: { venue: string; pool: string; price: Amount; basis: "deepest_pair_balance" } | null; warnings: Warning[] } {
  const none = (code: string, message: string) => ({ reference: null, warnings: [{ code, message, field: "reference" }] });
  // Uniswap v4 pools share one vault, so their balances are unknown.
  const held = pools.flatMap(({ venue, pool, price, reserves }) => (price && reserves ? [{ venue, pool, price, balance: BigInt(reserves.pair.units) }] : []));
  held.sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
  const [deepest] = held;
  if (!deepest?.balance) return pools.length ? none("reference_unavailable", "No pool with a known balance has a price, so there is no reference") : { reference: null, warnings: [] };
  const counted = held.filter((p) => p.balance * MIN_BALANCE_SHARE >= deepest.balance);
  if (counted.length < 2) return none("reference_not_corroborated", "Only one pool of any size has a price, and nothing confirms it, so there is no reference");
  const prices = counted.map((p) => BigInt(p.price.units));
  const [low, high] = [prices.reduce((a, b) => (a < b ? a : b)), prices.reduce((a, b) => (a > b ? a : b))];
  if (low === 0n || high * 10_000n > low * (10_000n + MAX_SPREAD_BPS))
    return none("reference_pools_disagree", `The ${counted.length} pools of any size are more than ${MAX_SPREAD_BPS / 100n}% apart, so there is no reference`);
  const { venue, pool, price } = deepest;
  const off = oracle && deviationBps(price, oracle.price);
  if (off !== null && Math.abs(off) > Number(MAX_SPREAD_BPS))
    return none("reference_diverges_from_oracle", `The pools are ${(off / 100).toFixed(2)}% away from the Chainlink price of ${oracle?.price.decimal}, so there is no reference`);
  // Those that did not count, because they are small or their balance is unknown, are still worth a warning.
  const outliers = pools.flatMap((p) => {
    const distance = p.price && deviationBps(p.price, price);
    return distance !== null && Math.abs(distance) > Number(MAX_SPREAD_BPS) ? [`${p.venue} ${p.pool} (${(distance / 100).toFixed(2)}%)`] : [];
  });
  const warnings = outliers.length ? [{ code: "pool_price_diverges", field: "pools", message: `Pools more than ${MAX_SPREAD_BPS / 100n}% away from the reference, which do not count: ${outliers.join(", ")}` }] : [];
  return { reference: { venue, pool, price, basis: "deepest_pair_balance" }, warnings };
}

/** Reads every pool of a pair at one block. */
export async function readPools(chain: ChainContext, token: TokenInfo, quote: TokenInfo, blockNumber: bigint, venue: DexInput["venue"] = "all") {
  const { config } = chain;
  const adapters = {
    "uniswap-v2": config.uniswapV2Factory && ((pair: Pair) => v2Pools(pair, config.uniswapV2Factory as Address)),
    "uniswap-v3": config.uniswapV3Factory && ((pair: Pair) => v3Pools(pair, config.uniswapV3Factory as Address)),
    "uniswap-v4": config.uniswapV4StateView && ((pair: Pair) => v4Pools(pair, config.uniswapV4StateView as Address)),
    aero: Object.values(config.aero).some(Boolean) && ((pair: Pair) => aeroPools(pair, config.aero)),
    ramses: Object.values(config.ramses).some(Boolean) && ((pair: Pair) => ramsesPools(pair, config.ramses)),
  };
  if (venue !== "all" && !adapters[venue])
    throw new KyroError("SOURCE_NOT_CONFIGURED", `${venue} has no configured address`);

  const pair: Pair = { chain, token, quote, blockNumber, problems: [] };
  const wanted = DEX_VENUES.filter((name) => venue === "all" || name === venue);
  const venues = await Promise.all(
    wanted.map(async (name) => {
      const adapter = adapters[name];
      if (!adapter) return { venue: name, status: "not_configured", pools: [] };
      const pools = await adapter(pair);
      return { venue: name, status: pools.length ? "ok" : "no_pool", pools };
    }),
  );
  // One address is one pool, however many exchanges are configured with a factory that lists it.
  const seen = new Set<string>();
  for (const entry of venues) entry.pools = entry.pools.filter(({ pool }) => !seen.has(pool.toLowerCase()) && seen.add(pool.toLowerCase()));
  return { venues: venues.map(({ venue: name, status, pools }) => ({ venue: name, status: status === "ok" && !pools.length ? "no_pool" : status, poolCount: pools.length })), pools: venues.flatMap((v) => v.pools), problems: pair.problems };
}

/** What Chainlink says about a Stock Token priced in USDG, as something to hold the pools against. */
async function oraclePrice(chain: ChainContext, token: TokenInfo, quote: TokenInfo, snapshot: Snapshot): Promise<{ oracle: OraclePrice | null; warnings: Warning[] }> {
  const listing = isAddressEqual(quote.address, chain.config.usdg) ? listingOf(chain, token.address) : undefined;
  if (!listing) return { oracle: null, warnings: [] };
  const unusable = (why: string) => ({ oracle: null, warnings: [{ code: "oracle_not_compared", field: "reference", message: `The pools could not be compared with the Chainlink price: ${why}` }] });
  try {
    const answer = await readFeed(chain, listing[0], listing[1], snapshot.blockNumber);
    if (snapshot.observedAt.getTime() - answer.observedAt.getTime() > MAX_ORACLE_AGE_MS) return unusable(`it dates from ${answer.observedAt.toISOString()}`);
    return { oracle: { feed: listing[1].feed, price: answer.price, observedAt: answer.observedAt.toISOString() }, warnings: [] };
  } catch (error) {
    if (error instanceof KyroError) return unusable(error.message);
    throw error;
  }
}

export async function readDex(chain: ChainContext, input: DexInput): Promise<HandlerResult> {
  const { config } = chain;
  const quoteAddress = getAddress(input.pair ?? config.usdg);
  if (isAddressEqual(input.token, quoteAddress)) throw new KyroError("INVALID_REQUEST", "token and pair must differ");
  const snapshot = await takeSnapshot(chain);
  // "Pair" often means a pool, and a v2 pool is itself a token, so say so instead of reporting no pools for it.
  if (input.pair && (await optionalRead(chain.client.readContract({ address: input.pair, abi, functionName: "token0" }))) !== null)
    throw new KyroError("INVALID_REQUEST", "pair is a pool address. Give the address of the other token instead");
  const [token, quote] = await Promise.all([requireToken(chain, input.token), requireToken(chain, quoteAddress)]);
  const [{ venues, pools, problems }, { oracle, warnings: notCompared }] = await Promise.all([readPools(chain, token, quote, snapshot.blockNumber, input.venue), oraclePrice(chain, token, quote, snapshot)]);
  const { reference, warnings } = referencePrice(pools, oracle);
  return {
    request: { ...input, pair: quoteAddress },
    data: {
      token,
      pair: quote,
      venues,
      pools,
      reference,
      oracle: oracle && { ...oracle, deviationBps: reference && deviationBps(reference.price, oracle.price) },
      coverage: DEX_COVERAGE,
      blockNumber: snapshot.blockNumber.toString(),
    },
    sources: [chainSource(snapshot, explorerLink(config, `token/${input.token}`))],
    checks: ["chain_id", "tokens_are_erc20", "pools_at_one_block", "pool_tokens_match", ...(reference ? ["reference_pools_agree", ...(oracle ? ["reference_agrees_with_oracle"] : [])] : [])],
    warnings: [...problems, ...warnings, ...(pools.length ? notCompared : [])],
  };
}
