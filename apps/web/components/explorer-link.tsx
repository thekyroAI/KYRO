import { serverOfOther } from "@kyro/core/networks";
import type { ReactNode } from "react";
import { MAINNET_ID, NETWORK } from "@/lib/network";
import type { Info } from "@/lib/api";

/** The explorer of the chain that this website is for. None if the API is on another chain, or names an explorer that belongs to another one. */
const explorerOf = (chain: Info["chain"] | undefined) =>
  chain?.explorerUrl && chain.id === NETWORK.chainId && chain.isMainnet === (NETWORK.chainId === MAINNET_ID) && !serverOfOther(NETWORK.chainId, chain.explorerUrl) ? chain.explorerUrl : null;

/** A transaction or an address, on the explorer of its own chain. If there is none, the sandbox shows it, because it reads the same chain. */
export function ChainLink({ kind, value, chain, children }: { kind: "tx" | "address"; value: string; chain: Info["chain"] | undefined; children: ReactNode }) {
  const explorer = explorerOf(chain);
  if (explorer) return <a className="link" href={`${explorer}/${kind}/${value}`} title={value} target="_blank" rel="noreferrer">{children}</a>;
  return <a className="link" href={`/sandbox?${kind}=${value}`} title={`${value}. ${NETWORK.name} has no public explorer, so this opens it in the sandbox`}>{children}</a>;
}
