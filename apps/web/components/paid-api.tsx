import Link from "next/link";
import { OFFERS, PAID_API } from "@/lib/paid";

export function PaidApi() {
  return (
    <div className="card proofs">
      {OFFERS.map(({ name, path, text }) => (
        <article key={path}><h3>{name}</h3><p>{text}</p><p><span className="badge accent">${PAID_API.price} per request</span></p></article>
      ))}
      <Link className="more" href="/docs#payment">How to pay per request<span aria-hidden="true">→</span></Link>
    </div>
  );
}
