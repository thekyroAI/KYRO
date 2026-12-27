import type { Metadata } from "next";
import { PageHead } from "@/components/page-head";
import { Sandbox } from "@/components/sandbox";
import { VerifyForm } from "@/components/verify-form";

export const metadata: Metadata = { title: "Sandbox" };
export default function Page() {
  return (
    <>
      <PageHead title="Sandbox">Normalize a document or read Robinhood Chain, then inspect the signed response.</PageHead>
      <div className="wrap page">
        <Sandbox />
        <section className="section" id="verify" style={{ paddingBottom: 0 }}>
          <div className="head"><div><h2>Verify a response</h2><p>Paste an envelope to check its signature, its payment and its checkpoint. Change one character to see it fail.</p></div></div>
          <VerifyForm />
        </section>
      </div>
    </>
  );
}
