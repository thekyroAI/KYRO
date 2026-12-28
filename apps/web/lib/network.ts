import { type NetworkProfile, ROBINHOOD_CHAIN_ID, addressOfOther, chainName, profileOf, serverOfOther } from "@kyro/core/networks";
import { isAddress } from "viem";

/** The real chain, on which a signed payment moves real USDG. */
export const MAINNET_ID = ROBINHOOD_CHAIN_ID;

export interface Network {
  chainId: number;
  rpcUrl: string;
  /** Null if nobody has verified one on this chain. Then this website signs no payments. */
  usdg: `0x${string}` | null;
  /** Shows the banner. Always so on another chain than the real one. */
  test: boolean;
  /** Only a chain that nobody else uses has test wallets made by the browser. On a public one people bring their own. */
  isPrivate: boolean;
  /** For people. The same as what the API says about itself. */
  name: string;
  /** The token that the DEX form is filled in with, and what the form calls it. */
  sampleToken: { address: string; label: string } | null;
}
interface Settings { chainId?: string; rpcUrl?: string; usdg?: string; test?: string; sampleToken?: string }

/** Refuses settings that could mix up a test environment with the real chain. There is no default chain: a setting that is missing must not mean real money. */
export function networkOf(set: Settings): Network {
  if (!set.chainId) throw new Error("NEXT_PUBLIC_CHAIN_ID is not set. Say which chain this website is for: 4663 is Robinhood Chain, with real money");
  const chainId = Number(set.chainId);
  if (!Number.isSafeInteger(chainId) || chainId < 1) throw new Error("NEXT_PUBLIC_CHAIN_ID must be a chain ID");
  const profile: NetworkProfile | null = profileOf(chainId);
  const rpcUrl = set.rpcUrl || profile?.rpcUrl;
  const usdg = set.usdg || profile?.usdg || null;
  if (!rpcUrl) throw new Error("NEXT_PUBLIC_CHAIN_ID is a test chain, so NEXT_PUBLIC_RPC_URL has to be its own provider");
  if (serverOfOther(chainId, rpcUrl)) throw new Error(`NEXT_PUBLIC_RPC_URL belongs to ${serverOfOther(chainId, rpcUrl)}, and NEXT_PUBLIC_CHAIN_ID is ${chainId}, which needs its own provider`);
  if (usdg !== null && !isAddress(usdg)) throw new Error("NEXT_PUBLIC_USDG_ADDRESS must be an address");
  for (const [name, address] of [["NEXT_PUBLIC_USDG_ADDRESS", usdg], ["NEXT_PUBLIC_TEST_TOKEN", set.sampleToken]])
    if (address && addressOfOther(chainId, address)) throw new Error(`${name} belongs to ${addressOfOther(chainId, address)}, and NEXT_PUBLIC_CHAIN_ID is ${chainId}`);
  const sampleToken = set.sampleToken ? { address: set.sampleToken, label: "a test stock" } : profile?.weth ? { address: profile.weth, label: "WETH" } : null;
  return { chainId, rpcUrl, usdg, test: chainId !== MAINNET_ID || set.test === "true", isPrivate: !profile, name: chainName(chainId), sampleToken };
}

/**
 * True for the website of an API that takes no payments and has no contracts. It then leaves out everything that such an API
 * cannot do, instead of describing it. Dockerfile.website sets this.
 */
export const FREE = process.env.NEXT_PUBLIC_FREE === "true";

// Next.js puts these in at build time, and only if they are written out in full.
export const NETWORK = networkOf({
  chainId: process.env.NEXT_PUBLIC_CHAIN_ID, rpcUrl: process.env.NEXT_PUBLIC_RPC_URL, usdg: process.env.NEXT_PUBLIC_USDG_ADDRESS,
  test: process.env.NEXT_PUBLIC_TEST_ENVIRONMENT, sampleToken: process.env.NEXT_PUBLIC_TEST_TOKEN,
});
