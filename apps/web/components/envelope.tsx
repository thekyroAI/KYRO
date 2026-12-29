"use client";
import type { CanonicalEnvelope } from "@kyro/core/verify";
import { useEffect, useState } from "react";
import { type Info, PINNED_SIGNER, short, useApi } from "@/lib/api";
import { FREE } from "@/lib/network";
import { type Checked, checkResponse } from "@/lib/pay";
import { ageOf, priceAge } from "@/lib/price-age";
import { Code } from "./code";
import { ChainLink } from "./explorer-link";
import { Freshness } from "./receipts";

/** Shows a response, checked in this browser rather than by the API. */
export function EnvelopeView({ envelope }: { envelope: CanonicalEnvelope }) {
  const [result, setResult] = useState<Checked | null>(null);
  const [error, setError] = useState(false);
  const { attestation } = envelope;
  const { data: info } = useApi<Info>("/v1/oracle/info");
  const [full, setFull] = useState(false);
  const price = priceAge(envelope);
  const stale = envelope.isStale || Boolean(result?.staleNow);
  const invalid = result?.tone === "bad"; // nothing that it says about its age can be believed
  useEffect(() => {
    let current = true;
    const check = () => checkResponse(envelope).then((r) => current && setResult(r), () => current && setError(true));
    setResult(null);
    void check();
    const timer = setInterval(check, envelope.attestation.paymentTransactionHash ? 60_000 : 5_000); // expiry changes while the page is open
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [envelope]);

  return (
    <div className="stack">
      <div className="badges" role="status">
        {!result ? <span className="badge">{error ? "Not checked" : "Checking…"}</span> : <span className={`badge ${result.tone}`}>{result.label}</span>}
        {!invalid && price && <span className="badge">{price.observedAt ? `Price updated ${ageOf(price.observedAt)} ago` : "Price has no time"}</span>}
        {!invalid && (!price || stale) && <Freshness stale={stale} />}
        {result?.expired && <span className="badge warn">Expired</span>}
      </div>
      {result?.reason && <p className={`notice ${result.tone}`}>{result.reason}</p>}
      {!invalid && price?.closed && <p className="notice warn">{price.closed}.</p>}
      {!invalid && price?.schedule && <p className="muted">{price.schedule}</p>}
      <dl className="facts">
        <dt>Signer</dt><dd><ChainLink kind="address" value={attestation.signer} chain={info?.chain}><span className="mono">{short(attestation.signer, 8, 6)}</span></ChainLink> <span className="muted">({attestation.paymentTransactionHash ? "as the response says" : PINNED_SIGNER ? "pinned in this app" : "as published by this API"})</span></dd>
        <dt>Payload hash</dt><dd className="mono" title={attestation.payloadHash}>{short(attestation.payloadHash, 10, 8)}</dd>
        {!FREE && <>
        <dt>Payment</dt><dd>{attestation.paymentTransactionHash ? <ChainLink kind="tx" value={attestation.paymentTransactionHash} chain={info?.chain}><span className="mono">{short(attestation.paymentTransactionHash, 10, 8)}</span></ChainLink> : "None"}</dd>
        <dt>Checkpoint</dt><dd>Not anchored yet when it was signed. <a className="link" href="/verify">Verify it later</a> to see its proof</dd>
        </>}
        <dt>Source</dt><dd>{envelope.sources.map((s) => s.name).join(", ")}, {envelope.sources.at(-1)?.latencyMs} ms{envelope.sources[0]?.blockNumber ? `, block ${envelope.sources[0].blockNumber}` : ""}</dd>
        <dt>Observed</dt><dd>{envelope.observedAt ?? "The source gives no time"}</dd>
      </dl>
      <div className="segment" role="group" aria-label="Response view">
        <label><input type="radio" checked={!full} onChange={() => setFull(false)} />Data</label>
        <label><input type="radio" checked={full} onChange={() => setFull(true)} />Signed envelope</label>
      </div>
      <Code light lang="json" text={JSON.stringify(full ? envelope : envelope.data, null, 2)} label="response" />
    </div>
  );
}
