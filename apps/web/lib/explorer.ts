import { profileOf, serverOfOther } from "@kyro/core/networks";
import type { Info } from "./api";
import { MAINNET_ID, NETWORK } from "./network";

export type ExplorerChain = Pick<Info["chain"], "id" | "isMainnet" | "explorerUrl">;

/** The explorer that this website was built to know for its own chain, such as Blockscout for Robinhood Chain. */
const BUILT_IN = profileOf(NETWORK.chainId)?.explorerUrl ?? null;

/**
 * The explorer of the chain that this website is for. None if the API says it is on another chain. The API's explorer is
 * used if it names one that belongs to no other chain, and else the one this website knows for its chain. That one also
 * holds while the API has not answered yet, or answers without an explorer: the website is built for one chain and knows
 * its explorer already, so its links never wait for the API.
 */
export function explorerOf(chain: ExplorerChain | undefined | null, network: { chainId: number } = NETWORK, builtIn: string | null = BUILT_IN): string | null {
  if (chain && (chain.id !== network.chainId || chain.isMainnet !== (network.chainId === MAINNET_ID))) return null;
  const named = chain?.explorerUrl && !serverOfOther(network.chainId, chain.explorerUrl) ? chain.explorerUrl : null;
  return (named ?? builtIn)?.replace(/\/$/, "") ?? null;
}
