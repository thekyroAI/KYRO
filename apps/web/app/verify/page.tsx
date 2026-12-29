import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/page-head";
import { VerifyForm } from "@/components/verify-form";
import { FREE } from "@/lib/network";
import { PACKAGE_URL } from "@/lib/paid";

export const metadata: Metadata = { title: "Verify" };
export default function Page() {
  return (
    <>
      <PageHead title="Verify a response">Paste an envelope to check {FREE ? "its signature" : "its signature, its payment and its checkpoint"}. Change one character to see it fail.</PageHead>
      <div className="wrap page stack" id="verify">
        <VerifyForm />
        <p>{FREE ? <>The signature is checked in your browser. This page checks responses of the free API. For a paid one, use <code>verifyDirectResponse</code> from <a className="link" href={PACKAGE_URL}>kyro-x402</a>, which also checks the payment.</> : "The signature and the payment are checked in your browser, against the chain. The checkpoint is looked up by the API."} To do all of it in your own code, see <Link className="link" href="/docs#verify">how to verify a response</Link>, or send the envelope to <code>POST /verify</code>.</p>
      </div>
    </>
  );
}
