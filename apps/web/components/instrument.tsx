"use client";
import { ENDPOINT_LABEL, type Receipt, ago, short, useApi } from "@/lib/api";
import { SHAPE } from "./logo";

const C = 360;
const at = (r: number, turn: number) => [C + r * Math.sin(turn * 2 * Math.PI), C - r * Math.cos(turn * 2 * Math.PI)].map((n) => n.toFixed(1)).join(" ");
const mark = (from: number, to: number, turn: number) => `M${at(from, turn)}L${at(to, turn)}`;
const ring = (count: number, from: number, to: number, skip = 0) => Array.from({ length: count }, (_, i) => (skip && i % skip === 0 ? "" : mark(from, to, i / count))).join("");
const FINE = ring(240, 322, 330, 5), MIDDLE = ring(48, 316, 330, 4), LONG = ring(12, 304, 330);

/**
 * One mark for each hex digit of the newest receipt's payload hash, clockwise from the top. The bigger the digit, the longer the mark.
 * Without a receipt all marks are short, so nothing is shown that the API did not say.
 */
export function Instrument() {
  const { data, error } = useApi<{ receipts: Receipt[] }>("/v1/receipts?limit=1", 10_000);
  const latest = data?.receipts[0];
  const digits = latest ? [...latest.payloadHash.slice(2)].map((digit) => Number.parseInt(digit, 16)) : Array<number>(64).fill(0);
  const marks = digits.map((digit, i) => mark(196, 201 + digit * 4.6, (i + 0.5) / 64)).join("");
  return (
    <figure className="instrument">
      <svg viewBox="0 0 720 720" role="img" aria-label={latest ? "A dial with 64 marks, drawn from the payload hash of the newest receipt" : "A dial that waits for a receipt"}>
        <defs>
          <radialGradient id="cast"><stop offset=".86" stopColor="#1d3a24" stopOpacity=".17" /><stop offset="1" stopColor="#1d3a24" stopOpacity="0" /></radialGradient>
          <linearGradient id="bezel" x1=".1" y1="0" x2=".85" y2="1"><stop offset="0" stopColor="#fff" /><stop offset=".55" stopColor="#eeefe8" /><stop offset="1" stopColor="#d5d8cc" /></linearGradient>
          <linearGradient id="well" x1=".1" y1="0" x2=".85" y2="1"><stop offset="0" stopColor="#e3e5db" /><stop offset=".5" stopColor="#f5f6f1" /><stop offset="1" stopColor="#fff" /></linearGradient>
          {/* The light on the left edge, where the panel is lit. */}
          <linearGradient id="lit"><stop offset="0" stopColor="#a6e312" /><stop offset=".3" stopColor="#a6e312" stopOpacity="0" /></linearGradient>
        </defs>
        <ellipse cx={C + 6} cy={C + 16} rx="352" ry="344" fill="url(#cast)" />
        <circle cx={C} cy={C} r="340" fill="url(#bezel)" stroke="#d3d6ca" />
        <circle cx={C} cy={C} r="339" fill="none" stroke="url(#lit)" strokeWidth="3" />
        <g stroke="#1d3a24"><path d={FINE} strokeOpacity=".3" /><path d={MIDDLE} strokeOpacity=".6" strokeWidth="1.3" /><path d={LONG} strokeWidth="2" /></g>
        <circle cx={C} cy={C} r="288" fill="url(#well)" stroke="#d3d6ca" />
        <g fill="none" stroke="#1d3a24"><circle cx={C} cy={C} r="278" strokeOpacity=".12" /><circle cx={C} cy={C} r="234" strokeOpacity=".1" strokeDasharray="1 7" /><circle cx={C} cy={C} r="188" strokeOpacity=".2" /><path d={ring(4, 288, 300)} strokeOpacity=".5" /></g>
        <path d={marks} stroke="#2c6a2e" strokeWidth="4" strokeLinecap="round" />
        <circle cx={C} cy={C} r="150" fill="url(#bezel)" stroke="#d3d6ca" />
        <circle cx={C} cy={C} r="126" fill="#fff" stroke="#e2e4da" />
        <path transform={`translate(${C - 62} ${C - 52}) scale(.1338)`} fill="#B7F51A" d={SHAPE} />
        {/* What moves comes last, so that browsers can put it on a layer of its own without repainting the rest. */}
        <path className="hand" d={mark(152, 330, 0)} stroke="#8fcf0d" strokeWidth="2" />
      </svg>
      <figcaption>
        <strong>{latest ? `${ENDPOINT_LABEL[latest.endpoint] ?? latest.endpoint}, ${ago(latest.issuedAt)}` : error ? "The API cannot be reached" : data ? "No receipts yet" : "Loading the newest receipt…"}</strong>
        {latest && <span className="mono" title={latest.payloadHash}>{short(latest.payloadHash, 8, 6)}</span>}
        <span>The dial draws the newest receipt: one mark for each digit of its hash.</span>
      </figcaption>
    </figure>
  );
}
