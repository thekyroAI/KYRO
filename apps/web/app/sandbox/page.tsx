import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/page-head";
import { Sandbox } from "@/components/sandbox";
import { FREE, NETWORK } from "@/lib/network";

export const metadata: Metadata = { title: "Sandbox" };
export default function Page() {
  return (
    <>
      <PageHead title="Sandbox">Normalize a document or read {NETWORK.test ? "the test chain" : "Robinhood Chain"}, then inspect the signed response.{FREE && " Free of charge."}</PageHead>
      <div className="wrap page stack">
        <Sandbox />
        <p>Already have a response? <Link className="link" href="/verify">Verify it</Link>.</p>
      </div>
    </>
  );
}
