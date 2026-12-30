import Link from "next/link";
import { FREE } from "@/lib/network";

const PROOFS = FREE ? [
  ["Origin", "That Kyro signed this response. It does not prove that the source was right."],
  ["Integrity", "That nothing in it changed since. One other character, and the check fails."],
  ["Sources", "Where each value was read, when, and at which block of the chain."],
] : [
  ["Signature", "Who produced this response, and that nothing in it changed."],
  ["Payment receipt", "That the USDG transfer for it is on the chain."],
  ["Checkpoint proof", "That its receipt was anchored onchain by a certain time."],
];

export function Proofs() {
  return (
    <div className="card proofs">
      {PROOFS.map(([title, text]) => <article key={title}><h3>{title}</h3><p>{text}</p></article>)}
      <Link className="more" href="/verify">Verify a response<span aria-hidden="true">→</span></Link>
    </div>
  );
}
