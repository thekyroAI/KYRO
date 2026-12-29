"use client";
import { ChainLink } from "./explorer-link";
import Link from "next/link";
import { useState } from "react";
import { ApiError, ENDPOINT_LABEL, type Info, type Receipt, ago, getJson, short, useApi } from "@/lib/api";
import { FREE, NETWORK } from "@/lib/network";
import { isOffered } from "@/lib/paid";
import { Code } from "./code";

type Page = { receipts: Receipt[]; nextCursor: string | null };

export function Freshness({ stale }: { stale: boolean }) {
  return <span className={`badge ${stale ? "warn" : "good"}`}>{stale ? "Stale" : "Fresh"}</span>;
}

export function Receipts({ full = false }: { full?: boolean }) {
  const [endpoint, setEndpoint] = useState("");
  const [paid, setPaid] = useState("");
  const [older, setOlder] = useState<Page | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const query = new URLSearchParams({ limit: full ? "25" : "6", ...(endpoint && { endpoint }), ...(paid && { paid }) });
  const { data, error } = useApi<Page>(`/v1/receipts?${query}`, 10_000);
  const detail = useApi<Receipt & { checkpointProof: { status: string } }>(selected && `/v1/receipts/${selected}`);

  const { data: info } = useApi<Info>("/v1/oracle/info", 60_000);
  // Payments are shown once the API takes them, without a new build of this website.
  const showsPayments = !FREE || Boolean(info?.payments.enforced);

  // The live first page and older pages can overlap once new receipts arrive.
  const rows = [...new Map([...(data?.receipts ?? []), ...(older?.receipts ?? [])].map((r) => [r.id, r])).values()];
  const cursor = older ? older.nextCursor : data?.nextCursor;
  const filter = (set: (v: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setOlder(null);
  };
  const more = async () => {
    try {
      const page = await getJson<Page>(`/v1/receipts?${query}&cursor=${cursor}`);
      setOlder((old) => ({ receipts: [...(old?.receipts ?? []), ...page.receipts], nextCursor: page.nextCursor }));
      setMoreError(null);
    } catch (e) {
      setMoreError((e as ApiError).message);
    }
  };

  return (
    <div className="stack">
      {full && (
        <div className="row" style={{ maxWidth: 460 }}>
          <label className="field"><span>Type</span>
            <select value={endpoint} onChange={filter(setEndpoint)}><option value="">All types</option>{Object.entries(ENDPOINT_LABEL).filter(([k]) => isOffered(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          {showsPayments && <label className="field"><span>Payment</span>
            <select value={paid} onChange={filter(setPaid)}><option value="">Any</option><option value="true">Paid</option><option value="false">Not paid</option></select>
          </label>}
        </div>
      )}
      {(error || moreError) && <p className="notice bad" role="status">{error?.message ?? moreError}</p>}
      <div className="card scroll" role="region" aria-label="Receipts" tabIndex={0}>
        <table>
          <thead><tr><th>Endpoint</th><th>Source type</th><th className="num">Latency</th><th>Payload hash</th><th>Signer</th>{showsPayments && <><th>Payment</th><th>Checkpoint</th></>}<th className="num">Issued</th>{full && <th><span className="muted">Details</span></th>}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td title={ENDPOINT_LABEL[r.endpoint]}><span className="mono">{r.endpoint}</span></td>
                <td>{r.sourceType ?? <span className="muted" title="Recorded before source types were">Not recorded</span>} {r.endpoint === "/v1/quote" && !r.isStale ? <span className="badge" title="When it was signed, the price was not older than its limit. The response says when the price was set">Within age limit</span> : <Freshness stale={r.isStale} />}</td>
                <td className="num">{r.latencyMs.toLocaleString("en-US")} ms</td>
                <td className="mono" title={r.payloadHash}>{short(r.payloadHash, 8, 6)}</td>
                <td><ChainLink kind="address" value={r.signer} chain={info?.chain}><span className="mono">{short(r.signer, 4, 4)}</span></ChainLink></td>
                {showsPayments && <><td>{r.payment.status === "paid" ? <ChainLink kind="tx" value={r.payment.transactionHash} chain={info?.chain}>{r.payment.amount.decimal} {NETWORK.test ? "test USDG" : "USDG"}</ChainLink> : <span className="muted">{r.payment.status === "reversed" ? "Undone by the chain" : "Not paid"}</span>}</td>
                <td>{r.checkpoint ? (r.checkpoint.transactionHash ? <ChainLink kind="tx" value={r.checkpoint.transactionHash} chain={info?.chain}>#{r.checkpoint.id}</ChainLink> : `#${r.checkpoint.id}`) : <span className="muted">{r.payment.status === "reversed" || (r.payment.status === "paid" && r.payment.signedTransactionHash && !r.payment.correction) ? "Not anchored" : "Waiting"}</span>}</td></>}
                <td className="num" title={r.issuedAt}>{ago(r.issuedAt)}</td>
                {full && <td><button type="button" className="button small" aria-expanded={selected === r.id} onClick={() => setSelected(selected === r.id ? null : r.id)}>{selected === r.id ? "Hide" : "View"}</button></td>}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td className="center" colSpan={(full ? 9 : 8) - (showsPayments ? 0 : 2)}>{!data ? (error ? "Receipts could not be loaded." : "Loading receipts…") : endpoint || paid ? "No receipts match these filters." : <>No calls recorded yet. <Link className="link" href="/sandbox">Make the first one</Link>.</>}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {full && cursor && <div><button type="button" className="button" onClick={more}>Load older receipts</button></div>}
      {selected && (
        <div className="stack" aria-live="polite">
          <h2 className="minor">Receipt {selected}</h2>
          {detail.data?.id === selected ? <Code light lang="json" text={JSON.stringify(detail.data, null, 2)} label="receipt" /> : <p className="muted">{detail.error?.message ?? "Loading…"}</p>}
        </div>
      )}
    </div>
  );
}
