import type { Metadata } from "next";
import { PageHead } from "@/components/page-head";
import { Receipts } from "@/components/receipts";
import { FREE } from "@/lib/network";

export const metadata: Metadata = { title: "Receipts" };
export default function Page() {
  return (
    <>
      <PageHead title="Receipts">One entry for every signed response that {FREE ? "the free API" : "was"} delivered. The contents of responses are not stored or shown.</PageHead>
      <div className="wrap page">
        <Receipts full />
      </div>
    </>
  );
}
