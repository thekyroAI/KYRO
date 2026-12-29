"use client";
import type { ReactNode } from "react";
import { type Info, type Stats, ago, short, useApi } from "@/lib/api";
import { FREE, NETWORK } from "@/lib/network";
import { ChainLink } from "./explorer-link";

/** Each address and transaction that the API names, as a link to the explorer. What the API does not name is left out. */
function Onchain({ info, stats, lead = [] }: { info: Info | null; stats: Stats | null; lead?: [string, ReactNode][] }) {
  const chain = info?.chain;
  const address = (value: string) => <ChainLink kind="address" value={value} chain={chain}><span className="mono">{short(value, 6, 4)}</span></ChainLink>;
  const paid = Boolean(info?.payments.enforced) || !FREE;
  const latest = info?.checkpoints?.latest ?? (stats?.checkpoint.latest?.transactionHash ? { ...stats.checkpoint.latest, transactionHash: stats.checkpoint.latest.transactionHash } : null);
  const committer = info?.checkpoints?.committer;
  const items: [string, ReactNode][] = [["Chain", `${NETWORK.name}${NETWORK.test ? "" : `, ${NETWORK.chainId}`}`], ...lead];
  if (paid) {
    const onchain = info?.signer.authorizedOnchain;
    items.push(["Signer, paid responses", info ? <>{address(info.signer.address)} <span className="muted">{onchain ? "authorized onchain" : onchain === false ? "not authorized onchain" : "not checked onchain"}</span></> : "–"]);
    items.push(["Signer, free responses", info ? address(info.signer.free) : "–"]);
  } else items.push(["Signer, free responses", info ? address(info.signer.free) : "–"]);
  const contracts = info?.contracts;
  if (contracts?.registry) items.push(["Checkpoint registry", address(contracts.registry)]);
  else if (paid && info) items.push(["Checkpoint registry", "Not configured"]);
  if (contracts?.feeVault) items.push(["Fee vault", address(contracts.feeVault)]);
  if (contracts?.staking) items.push(["Staking", address(contracts.staking)]);
  if (committer && committer !== info?.signer.address) items.push(["Checkpoint signer", address(committer)]);
  if (latest?.transactionHash)
    items.push(["Latest checkpoint", <><ChainLink kind="tx" value={latest.transactionHash} chain={chain}>#{latest.id}, <span className="mono">{short(latest.transactionHash, 6, 4)}</span></ChainLink> <span className="muted">{ago(latest.committedAt)}</span></>]);
  if (FREE) items.push(["Access", info?.payments.enforced ? "Pay per call in USDG, with x402" : "Free sandbox. Paid API at $0.01 per request"]);
  return <dl className="identity">{items.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>;
}

export function Metrics() {
  const { data, error } = useApi<Stats>("/v1/stats", 10_000);
  const { data: info } = useApi<Info>("/v1/oracle/info", 60_000);
  // A dash means "not known". Zero is shown only when the API says zero.
  const show = (value: string | undefined) => value ?? "–";
  const checkpoint = data?.checkpoint;
  const vault = data?.feeVault;
  const latest = checkpoint?.latest;
  const failed = error && <p className="notice bad" role="status" style={{ marginTop: 16 }}>{error.message}. {data ? "Showing the last values received." : ""}</p>;
  if (FREE && !info?.payments.enforced)
    return (
      <div className="wrap">
        <Onchain info={info} stats={data} lead={[["Signed responses, free API", show(data?.verifiedCalls.toLocaleString("en-US"))]]} />
        {failed}
      </div>
    );
  return (
    <div className="wrap">
      <div className="metrics">
        <div className="metric"><div className="label">Verified calls</div><div className="value">{show(data?.verifiedCalls.toLocaleString("en-US"))}</div><div className="note">Signed and checked on delivery</div></div>
        <div className="metric"><div className="label">Paid calls</div><div className="value">{show(data?.paidCalls.toLocaleString("en-US"))}</div><div className="note">Settlement confirmed onchain</div></div>
        <div className="metric"><div className="label">USDG fees</div><div className="value">{show(data?.usdgFees.decimal)}</div><div className="note">{vault?.collected && vault.unrouted ? `Fee vault: ${vault.collected.decimal} in total, ${vault.unrouted.decimal} not yet routed` : vault?.status === "unavailable" ? "Fee vault unreachable" : "Sum of confirmed payments"}</div></div>
        <div className="metric">
          <div className="label">Latest checkpoint</div>
          <div className="value">{latest ? `#${latest.id}` : checkpoint?.status === "ok" ? "0" : "–"}</div>
          <div className="note">
            {latest ? <><span className="mono">{short(latest.root)}</span>, {ago(latest.committedAt)}</>
              : checkpoint?.status === "ok" ? "None committed yet" : checkpoint?.status === "not_configured" ? "No registry configured" : checkpoint ? "Registry unreachable" : "Read from the chain"}
          </div>
        </div>
      </div>
      <Onchain info={info} stats={data} />
      {failed}
    </div>
  );
}
