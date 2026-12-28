"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { NETWORK } from "@/lib/network";
import { Logo } from "./logo";

const LINKS = [["/", "Dashboard"], ["/sandbox", "Sandbox"], ["/receipts", "Receipts"], ["/docs", "API Docs"], ["/mcp", "MCP"]] as const;

/** On every page of a test environment. The label is always there, and the warning opens with a click, a tap or the keyboard. */
function TestNote() {
  const [open, setOpen] = useState(false);
  const note = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => !note.current?.contains(event.target as Node) && setOpen(false);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="test-note" ref={note} onBlur={(event) => event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
      <button type="button" className="badge" aria-expanded={open} aria-controls="test-note" aria-describedby="test-note" onClick={() => setOpen(!open)}>Test<span> environment</span></button>
      <p id="test-note" hidden={!open}>Balances, prices and USDG values are simulated. Do not connect a personal wallet.</p>
    </div>
  );
}

export function Nav() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <header className="nav">
      <div className="wrap">
        <div className="start"><Link href="/" className="brand"><Logo /></Link>{NETWORK.test && <TestNote />}</div>
        <button type="button" className="button small menu" aria-expanded={open} aria-controls="site-nav" onClick={() => setOpen(!open)}>{open ? "Close" : "Menu"}</button>
        <nav id="site-nav" aria-label="Main" data-open={open}>
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined} onClick={() => setOpen(false)}>{label}</Link>
          ))}
        </nav>
        <div className="aside"><Link href="/sandbox">Open the sandbox</Link><Link href="/mcp" className="button small">Connect an agent</Link></div>
      </div>
    </header>
  );
}
