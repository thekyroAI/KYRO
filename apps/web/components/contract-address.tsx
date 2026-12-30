"use client";
import { useState } from "react";
import { KYRO_CONTRACT } from "@/lib/contract";

/** The whole address, never shortened, with a button that copies it. */
export function ContractAddress() {
  const [state, setState] = useState("Copy");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(KYRO_CONTRACT);
      setState("Copied");
    } catch {
      setState("Copy failed");
    }
    setTimeout(() => setState("Copy"), 1600);
  };
  return (
    <div className="contract" role="group" aria-label="KYRO contract address">
      <div><span className="label">KYRO contract address</span><code>{KYRO_CONTRACT}</code></div>
      <button type="button" className="copy" onClick={copy} aria-label={state === "Copy" ? "Copy the contract address" : state} aria-live="polite">{state}</button>
    </div>
  );
}
