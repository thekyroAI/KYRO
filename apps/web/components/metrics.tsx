"use client";
import { type Info, type Stats, ago, short, useApi } from "@/lib/api";
import { FREE, NETWORK } from "@/lib/network";
import { ChainLink } from "./explorer-link";

export function Metrics() {
  const { data, error } = useApi<Stats>("/v1/stats", 10_000);
  const { data: info } = useApi<Info>("/v1/oracle/info", 60_000);
  const address = (value: string | null | undefined, none: string) => (value ? <ChainLink kind="address" value={value} chain={info?.chain}><span className="mono">{short(value, 6, 4)}</span></ChainLink> : info ? none : "–");
  // A dash means "not known". Zero is shown only when the API says zero.
  const show = (value: string | undefined) => value ?? "–";
  const checkpoint = data?.checkpoint;
  const vault = data?.feeVault;
  const latest = checkpoint?.latest;
  if (FREE)
    return (
      <div className="wrap">
        <dl className="identity">
          <div><dt>Chain</dt><dd>{NETWORK.name}, {NETWORK.chainId}</dd></div>
          <div><dt>Signed responses, free API</dt><dd>{show(data?.verifiedCalls.toLocaleString("en-US"))}</dd></div>
          <div><dt>Signer, free responses</dt><dd>{address(info?.signer.free, "–")}</dd></div>
          <div><dt>Access</dt><dd>Free sandbox. Paid API at $0.01 per request</dd></div>
        </dl>
        {error && <p className="notice bad" role="status" style={{ marginTop: 16 }}>{error.message}. {data ? "Showing the last values received." : ""}</p>}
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
      <dl className="identity">
        <div><dt>Chain</dt><dd>{NETWORK.name}{NETWORK.test ? "" : `, ${NETWORK.chainId}`}</dd></div>
        <div><dt>Signer, paid responses</dt><dd>{address(info?.signer.address, "–")} {info && <span className="muted">{info.signer.authorizedOnchain ? "authorized onchain" : info.signer.authorizedOnchain === false ? "not authorized onchain" : "not checked onchain"}</span>}</dd></div>
        <div><dt>Signer, free responses</dt><dd>{address(info?.signer.free, "–")}</dd></div>
        <div><dt>Checkpoint registry</dt><dd>{address(info?.contracts.registry, "Not configured")}</dd></div>
      </dl>
      {error && <p className="notice bad" role="status" style={{ marginTop: 16 }}>{error.message}. {data ? "Showing the last values received." : ""}</p>}
    </div>
  );
}
