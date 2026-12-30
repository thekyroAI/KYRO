import localFont from "next/font/local";
import Link from "next/link";
import { ContractAddress } from "@/components/contract-address";
import { Instrument } from "@/components/instrument";
import { Integration } from "@/components/integration";
import { LiveBadge } from "@/components/live-badge";
import { Metrics } from "@/components/metrics";
import { PaidApi } from "@/components/paid-api";
import { Proofs } from "@/components/proofs";
import { Receipts } from "@/components/receipts";
import { Sandbox } from "@/components/sandbox";
import { FREE, NETWORK } from "@/lib/network";

const instrumentSerif = localFont({ src: "./fonts/instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic", fallback: ["Georgia", "serif"] });

export default function Dashboard() {
  return (
    <>
      <div className="wrap stage">
        <div className="view hero">
          <Instrument />
          <div className="words">
            <LiveBadge />
            <h1>{NETWORK.test ? "Data for" : "Real data for"} <br />AI agents, <em className={instrumentSerif.className}>signed.</em></h1>
            <p>Kyro turns web documents and {NETWORK.test ? "onchain" : "Robinhood Chain"} state into clean, typed JSON, and signs every response so your agent can check it before acting.</p>
            {!NETWORK.test && <ContractAddress />}
            <div className="actions"><Link className="button" href="/sandbox">Open the sandbox</Link><Link className="button glass" href="/mcp">Connect an agent</Link></div>
          </div>
        </div>
      </div>
      <Metrics />
      {FREE && <section className="wrap section">
        <div className="head"><div><span className="badge">Early access</span><h2 style={{ marginTop: 12 }}>Paid API</h2><p>Pay per request in USDG on Robinhood Chain, with x402. No account and no API key.</p></div></div>
        <PaidApi />
      </section>}
      <section className="wrap section">
        <div className="head"><h2>What a response can prove</h2></div>
        <Proofs />
      </section>
      <section className="wrap section">
        <div className="head"><div><h2>Try the oracle</h2><p>{NETWORK.test ? `Requests go to this staging API, which reads ${NETWORK.name}.` : "Requests go to the live API, free of charge."} The signature is then checked again here, in your browser.</p></div></div>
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
