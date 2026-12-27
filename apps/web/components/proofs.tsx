import Link from "next/link";

const PROOFS = [
  { title: "Signature", text: "Who produced this response, and that nothing in it changed.", drawing: <><circle cx="40" cy="40" r="22" /><path d="M29 41l8 8 15-17" /></> },
  { title: "Payment receipt", text: "That the USDG transfer for it is on the chain.", drawing: <><circle cx="28" cy="40" r="12" /><circle cx="52" cy="40" r="12" /><path d="M40 12v9M40 59v9" /></> },
  { title: "Checkpoint proof", text: "That its receipt was anchored onchain by a certain time.", drawing: <><path d="M40 20v14M40 34L24 48M40 34l16 14" /><circle cx="40" cy="18" r="4" /><circle cx="22" cy="51" r="4" /><circle cx="58" cy="51" r="4" /></> },
];

export function Proofs() {
  return (
    <div className="proofs">
      {PROOFS.map(({ title, text, drawing }) => (
        <article key={title}>
          <svg viewBox="0 0 80 80" width="72" height="72" aria-hidden="true" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle className="dial" cx="40" cy="40" r="37" pathLength="96" />{drawing}</svg>
          <h3>{title}</h3>
          <p>{text}</p>
        </article>
      ))}
      <Link className="more" href="/docs#verify">How to verify a response<span aria-hidden="true">→</span></Link>
    </div>
  );
}
