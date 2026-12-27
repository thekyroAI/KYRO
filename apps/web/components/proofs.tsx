import Link from "next/link";

const PROOFS = [
  ["Signature", "Who produced this response, and that nothing in it changed."],
  ["Payment receipt", "That the USDG transfer for it is on the chain."],
  ["Checkpoint proof", "That its receipt was anchored onchain by a certain time."],
];

export function Proofs() {
  return (
    <div className="card proofs">
      {PROOFS.map(([title, text]) => <article key={title}><h3>{title}</h3><p>{text}</p></article>)}
      <Link className="more" href="/docs#verify">How to verify a response<span aria-hidden="true">→</span></Link>
    </div>
  );
}
