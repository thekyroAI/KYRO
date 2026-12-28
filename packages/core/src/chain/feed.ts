import { type Address, erc20Abi, parseAbi } from "viem";
import { type Amount, amountFromUnits } from "../decimal.js";
import { KyroError } from "../errors.js";
import { type ChainContext, optionalRead } from "./config.js";
import type { EquityListing } from "./networks.js";

const feedAbi = parseAbi([
  "function description() view returns (string)",
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);
const multiplierAbi = parseAbi(["function uiMultiplier() view returns (uint256)", "function oraclePaused() view returns (bool)"]);

export interface FeedAnswer {
  /** USD for one Stock Token. */
  price: Amount;
  observedAt: Date;
  description: string;
  roundId: string;
  /** Shares that one token stands for. Null if the token does not say. */
  multiplier: Amount | null;
  /** Null if the token has no such switch. */
  paused: false | null;
}

/**
 * Robinhood Chain names its feeds "Robinhood AAPL / USD" or "RHAAPL / USD", and Chainlink elsewhere "AAPL / USD". The
 * whole description has to match. A feed for "AAPL / EUR", "AAPL-TSLA / USD" or "AAPL / USD volatility" is another one.
 */
export function describesSymbol(description: string, symbol: string): boolean {
  const words = description.trim().toUpperCase().replace(/\s+/g, " ").replace(/ ?\/ ?/g, "/");
  return [`${symbol}/USD`, `RH${symbol}/USD`, `ROBINHOOD ${symbol}/USD`].includes(words);
}

/** Reads the Chainlink feed of a Stock Token, and refuses it unless feed and token both say that they are for `symbol`. */
export async function readFeed(chain: ChainContext, symbol: string, listing: EquityListing, blockNumber: bigint): Promise<FeedAnswer> {
  const at = { blockNumber };
  const read = chain.client.readContract;
  const [description, decimals, round, tokenSymbol, multiplier, paused] = await Promise.all([
    optionalRead(read({ address: listing.feed, abi: feedAbi, functionName: "description", ...at })),
    optionalRead(read({ address: listing.feed, abi: feedAbi, functionName: "decimals", ...at })),
    optionalRead(read({ address: listing.feed, abi: feedAbi, functionName: "latestRoundData", ...at })),
    optionalRead(read({ address: listing.token, abi: erc20Abi, functionName: "symbol", ...at })),
    optionalRead(read({ address: listing.token, abi: multiplierAbi, functionName: "uiMultiplier", ...at })),
    optionalRead(read({ address: listing.token, abi: multiplierAbi, functionName: "oraclePaused", ...at })),
  ]);
  if (!round || decimals === null) throw new KyroError("UPSTREAM_INVALID", `The address configured for ${symbol} is not a Chainlink feed`);
  // Guards against a wrong or outdated address in the configuration.
  if (!description || !describesSymbol(description, symbol))
    throw new KyroError("UPSTREAM_INVALID", `The feed configured for ${symbol} describes itself as something else`);
  if (tokenSymbol?.toUpperCase() !== symbol)
    throw new KyroError("UPSTREAM_INVALID", `The token configured for ${symbol} reports a different symbol`);
  // Set while a split or dividend is processed. A paused feed can still return a price that must not be trusted.
  if (paused) throw new KyroError("UPSTREAM_UNAVAILABLE", `The ${symbol} price oracle is paused for a corporate action`);
  const [roundId, answer, , updatedAt] = round;
  if (answer <= 0n || updatedAt === 0n) throw new KyroError("UPSTREAM_INVALID", `The ${symbol} feed has no valid answer`);
  return {
    price: amountFromUnits(answer, decimals), observedAt: new Date(Number(updatedAt) * 1000), description, roundId: roundId.toString(),
    multiplier: multiplier === null ? null : amountFromUnits(multiplier, 18), paused: paused === false ? false : null,
  };
}

export const listingOf = (chain: ChainContext, token: Address): [string, EquityListing] | undefined =>
  Object.entries(chain.config.equities).find(([, listing]) => listing.token.toLowerCase() === token.toLowerCase());
