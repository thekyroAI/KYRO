"use client";
import { ChainLink } from "./explorer-link";
import { type FormEvent, useState } from "react";
import { type Info, type PaymentView, postJson, useApi } from "@/lib/api";
import { FREE, NETWORK } from "@/lib/network";
import { type Checked, checkResponse } from "@/lib/pay";

interface Report { signature: { recoveredSigner: string | null; claimedSigner: string | null; expectedSigner: string | null }; paymentReceipt: PaymentView | null; checkpointProof: { status: string; checkpointId?: string } | null }
const CHECKPOINT: Record<string, [string, string]> = {
  proven: ["good", "Included, confirmed by the registry contract"], not_checkpointed: ["", "Not anchored yet"], excluded: ["", "Not anchored: the chain changed after signing"],
  mismatch: ["bad", "The registry rejected the proof"], unavailable: ["warn", "The registry could not be checked"],
};

export function VerifyForm() {
  const { data: info } = useApi<Info>("/v1/oracle/info");
  const [local, setLocal] = useState<Checked | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("envelope"));
    setLocal(null);
    setReport(null);
    setError(null);
    try {
      let envelope: unknown;
      try {
        envelope = JSON.parse(text);
      } catch {
        throw new Error("That is not valid JSON");
      }
      setLocal(await checkResponse(envelope));
      setReport(await postJson<Report>("/v1/verify", { envelope }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const payment = report?.paymentReceipt;
  const [tone = "", text = ""] = CHECKPOINT[report?.checkpointProof?.status ?? ""] ?? [];
  return (
    <div className="card split">
      <form onSubmit={submit}>
        <label className="field"><span>Signed envelope</span><textarea name="envelope" required spellCheck={false} placeholder='{"schemaVersion":"kyro.v1", …}' /></label>
        <div><button className="button primary">Verify</button></div>
      </form>
      <div className="result" aria-live="polite">
        {error && <p className="notice bad">{error}</p>}
        {!local && !error && <div className="empty">{FREE ? "The result appears here." : "The three results appear here."}</div>}
        {local && (
          <dl className="facts" style={{ gap: "14px 20px" }}>
            <dt>Response</dt>
            <dd><span className={`badge ${local.tone}`}>{local.label}</span>{local.expired && <> <span className="badge warn">Expired</span></>}{local.staleNow && <> <span className="badge warn">Data is stale</span></>}
              <div className="muted">{local.reason ?? "Checked in your browser."}</div></dd>
            {report && <>
              <dt>Signers</dt>
              <dd>{([["Recovered from the signature", report.signature.recoveredSigner], ["Named in the response", report.signature.claimedSigner], ["Expected by this API", report.signature.expectedSigner]] as const).map(([name, address]) => <div key={name}><span className="muted">{name}: </span><span className="mono">{address ?? "none"}</span></div>)}</dd>
              {!FREE && <>
              <dt>Payment receipt</dt>
              <dd>{!payment ? <span className="badge">No receipt here for this envelope</span> : payment.status === "paid" ? <><span className="badge good">Paid {payment.amount.decimal} {NETWORK.test ? "test USDG" : "USDG"}</span> <ChainLink kind="tx" value={payment.transactionHash} chain={info?.chain}>Transaction</ChainLink>{payment.signedTransactionHash && <div className="muted">A chain reorganization moved this payment. The envelope names a transaction that no longer exists.{payment.correction !== null && " The receipt holds an attestation that was signed again for the new one."}</div>}</> : <span className="badge">{payment.status === "reversed" ? "Payment undone by the chain" : "Not a paid call"}</span>}</dd>
              <dt>Checkpoint proof</dt>
              <dd><span className={`badge ${tone}`}>{text || "No receipt here for this envelope"}</span>{report.checkpointProof?.checkpointId && <> #{report.checkpointProof.checkpointId}</>}</dd>
              </>}
            </>}
          </dl>
        )}
      </div>
    </div>
  );
}
