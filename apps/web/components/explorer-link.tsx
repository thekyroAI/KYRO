import type { ReactNode } from "react";
import { type ExplorerChain, explorerOf } from "@/lib/explorer";
import { NETWORK } from "@/lib/network";

/** A transaction or an address, on the explorer of its own chain. If there is none, the sandbox shows it, because it reads the same chain. */
export function ChainLink({ kind, value, chain, children }: { kind: "tx" | "address"; value: string; chain: ExplorerChain | undefined | null; children: ReactNode }) {
  const explorer = explorerOf(chain);
  if (explorer) return <a className="link" href={`${explorer}/${kind}/${value}`} title={value} target="_blank" rel="noreferrer">{children}</a>;
  return <a className="link" href={`/sandbox?${kind}=${value}`} title={`${value}. ${NETWORK.name} has no public explorer, so this opens it in the sandbox`}>{children}</a>;
}
