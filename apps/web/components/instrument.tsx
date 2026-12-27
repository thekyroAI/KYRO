"use client";
import { ENDPOINT_LABEL, type Receipt, ago, short, useApi } from "@/lib/api";
import { SHAPE } from "./logo";

const CX = 478, CY = 300;
const at = (r: number, turn: number) => [CX + r * Math.sin(turn * 2 * Math.PI), CY - r * Math.cos(turn * 2 * Math.PI)].map((n) => n.toFixed(1)).join(" ");
const mark = (from: number, to: number, turn: number) => `M${at(from, turn)}L${at(to, turn)}`;
const TICKS = Array.from({ length: 120 }, (_, i) => ({ long: i % 10 === 0, d: mark(i % 10 === 0 ? 226 : 232, 240, i / 120) }));
/** What goes in. The same five requests that the API answers. */
const INPUTS = ["Documents", "Stock quotes", "DEX liquidity", "Wallet state", "Transactions"].map((label, i) => {
  const y = 96 + i * 102, end = CY + (i - 2) * 46;
  return { label, y, end, x: Math.round(CX - Math.sqrt(250 ** 2 - (end - CY) ** 2)) };
});

/**
 * One mark for each hex digit of the newest receipt's payload hash, clockwise from the top. The bigger the digit, the longer the mark.
 * Without a receipt all marks are short, so nothing is shown that the API did not say.
 */
export function Instrument() {
  const { data, error } = useApi<{ receipts: Receipt[] }>("/v1/receipts?limit=1", 10_000);
  const latest = data?.receipts[0];
  const digits = latest ? [...latest.payloadHash.slice(2)].map((digit) => Number.parseInt(digit, 16)) : Array<number>(64).fill(0);
  const marks = digits.map((digit, i) => mark(150, 154 + digit * 3.4, (i + 0.5) / 64)).join("");
  return (
    <figure className="instrument">
      <svg viewBox="0 0 760 600" preserveAspectRatio="xMaxYMid slice" role="img" aria-label={latest ? "A dial with 64 marks, drawn from the payload hash of the newest receipt" : "A dial that waits for a receipt"}>
        <defs>
          <radialGradient id="glow"><stop offset="0" stopColor="#b7f51a" stopOpacity=".5" /><stop offset=".45" stopColor="#5fae2a" stopOpacity=".2" /><stop offset="1" stopColor="#5fae2a" stopOpacity="0" /></radialGradient>
          <radialGradient id="face" cx=".5" cy=".42"><stop offset="0" stopColor="#24462a" /><stop offset=".62" stopColor="#12281a" /><stop offset="1" stopColor="#0b160e" /></radialGradient>
          <linearGradient id="rim" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stopColor="#dfffa0" /><stop offset=".3" stopColor="#4e7a3a" /><stop offset=".75" stopColor="#1d3322" /><stop offset="1" stopColor="#7fb044" /></linearGradient>
          <linearGradient id="feed" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="250" y2="0"><stop offset="0" stopColor="#b7f51a" stopOpacity=".12" /><stop offset="1" stopColor="#b7f51a" stopOpacity=".95" /></linearGradient>
          <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#b7f51a" strokeOpacity=".07" /></pattern>
        </defs>
        <rect width="760" height="600" fill="url(#grid)" />
        <circle cx={CX} cy={CY} r="430" fill="url(#glow)" />
        {INPUTS.map(({ label, y, end, x }) => (
          <g key={label} fill="none">
            <path d={`M0 ${y}H120C190 ${y} 170 ${end} ${x} ${end}`} stroke="url(#feed)" strokeWidth="1.6" />
            <circle cx={x} cy={end} r="4" fill="#b7f51a" />
            <text x="28" y={y - 12} fill="#dbe3d6">{label}</text>
          </g>
        ))}
        <circle cx={CX} cy={CY} r="250" fill="url(#face)" stroke="url(#rim)" strokeWidth="3" />
        {TICKS.map(({ d, long }) => <path key={d} d={d} stroke="#dfe9d4" strokeOpacity={long ? 0.75 : 0.28} strokeWidth={long ? 1.8 : 1} />)}
        <g fill="none" stroke="#b7f51a"><circle cx={CX} cy={CY} r="216" strokeOpacity=".22" /><circle cx={CX} cy={CY} r="144" strokeOpacity=".35" /><circle cx={CX} cy={CY} r="118" strokeOpacity=".14" /></g>
        <path d={marks} stroke="#b7f51a" strokeWidth="15" strokeLinecap="round" opacity=".09" />
        <path d={marks} stroke="#b7f51a" strokeWidth="9" strokeLinecap="round" opacity=".2" />
        <path d={marks} stroke="#c9ff45" strokeWidth="3.4" strokeLinecap="round" />
        <circle cx={CX} cy={CY} r="118" fill="url(#glow)" />
        <path transform={`translate(${CX - 58} ${CY - 48.7}) scale(.1252)`} fill="#fff" d={SHAPE} />
        {/* What moves comes last, so that browsers can put it on a layer of its own without repainting the rest. */}
        {INPUTS.map(({ label, y, end, x }) => <path key={label} className="pulse" d={`M0 ${y}H120C190 ${y} 170 ${end} ${x} ${end}`} pathLength="100" fill="none" stroke="#e9ffb8" strokeWidth="2.4" strokeLinecap="round" />)}
        <path className="hand" d={mark(118, 240, 0)} stroke="#e9ffb8" strokeWidth="1.5" style={{ transformOrigin: `${CX}px ${CY}px` }} />
      </svg>
      <figcaption>
        <dl>
          <div><dt>Newest receipt</dt><dd>{latest ? `${ENDPOINT_LABEL[latest.endpoint] ?? latest.endpoint}, ${ago(latest.issuedAt)}` : error ? "Not reachable" : data ? "None yet" : "Loading…"}</dd></div>
          <div><dt>Payload hash</dt><dd className="mono" title={latest?.payloadHash}>{latest ? short(latest.payloadHash, 8, 6) : "–"}</dd></div>
          <div className="says"><dt>On the dial</dt><dd>One mark for each hash digit</dd></div>
        </dl>
      </figcaption>
    </figure>
  );
}
