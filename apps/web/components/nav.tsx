"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { API_URL } from "@/lib/api";
import { FREE } from "@/lib/network";
import { PAID_API } from "@/lib/paid";
import { Logo } from "./logo";

const LINKS = [["/", "Dashboard"], ["/sandbox", "Sandbox"], ["/receipts", "Receipts"], ["/verify", "Verify"], ["/docs", "API Docs"], ["/mcp", "MCP"]] as const;

const SPEC_URL = FREE ? PAID_API.url : API_URL;

export function Nav() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <header className="nav">
      <div className="wrap">
        <Link href="/" className="brand"><Logo /></Link>
        <button type="button" className="button small menu" aria-expanded={open} aria-controls="site-nav" onClick={() => setOpen(!open)}>{open ? "Close" : "Menu"}</button>
        <nav id="site-nav" aria-label="Main" data-open={open}>
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined} onClick={() => setOpen(false)}>{label}</Link>
          ))}
        </nav>
        <div className="aside"><a href={`${SPEC_URL}/openapi.json`}>OpenAPI</a><a href={`${SPEC_URL}/llms.txt`}>llms.txt</a></div>
      </div>
    </header>
  );
}
