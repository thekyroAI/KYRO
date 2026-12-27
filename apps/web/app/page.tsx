import Link from "next/link";
import { Instrument } from "@/components/instrument";
import { Integration } from "@/components/integration";
import { Metrics } from "@/components/metrics";
import { Proofs } from "@/components/proofs";
import { Receipts } from "@/components/receipts";
import { Sandbox } from "@/components/sandbox";

export default function Dashboard() {
  return (
    <>
      <div className="wrap hero">
        <div className="words">
          <h1>Real data for AI agents.</h1>
          <p>KYRO turns web documents and Robinhood Chain state into clean, typed JSON, and signs every response so your agent can check it before acting.</p>
          <div className="actions"><Link className="button primary" href="/sandbox">Open the sandbox</Link><Link className="button" href="/mcp">Connect an agent</Link></div>
        </div>
        <Instrument />
      </div>
      <Metrics />
      <section className="wrap section">
        <div className="head"><h2>What a response can prove</h2></div>
        <Proofs />
      </section>
      <section className="wrap section">
        <div className="head"><div><h2>Try the oracle</h2><p>Requests go to the live API. The signature is then checked again here, in your browser.</p></div></div>
        <Sandbox />
      </section>
      <section className="wrap section">
        <div className="head"><h2>Live receipts</h2><Link className="link" href="/receipts">All receipts</Link></div>
        <Receipts />
      </section>
      <section className="wrap section">
        <div className="head"><h2>Connect your agent</h2><Link className="link" href="/docs">API documentation</Link></div>
        <Integration />
      </section>
    </>
  );
}
