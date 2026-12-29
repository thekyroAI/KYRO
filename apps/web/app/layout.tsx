import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Nav } from "@/components/nav";
import { SocialLinks } from "@/components/social-links";
import { TestBanner } from "@/components/test-banner";
import { FREE, NETWORK } from "@/lib/network";
import { PAID_API } from "@/lib/paid";
import "./globals.css";

// Not from lib/api, which is for the browser.
const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/$/, "");
const SPEC_URL = FREE ? PAID_API.url : API_URL;

export const metadata: Metadata = {
  title: NETWORK.test ? { default: "TEST | Kyro", template: "TEST | %s | Kyro" } : { default: "Kyro: signed data for AI agents", template: "%s | Kyro" },
  ...(NETWORK.test && { robots: { index: false, follow: false } }),
  applicationName: "Kyro",
  description: NETWORK.test ? "A test environment of Kyro. Its chain data, prices and payments are test data." : `Web and Robinhood Chain data, normalized and cryptographically signed, over REST and MCP.${FREE ? " Pay per request in USDG." : ""}`,
};
export const viewport: Viewport = { themeColor: "#F4F4F0" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <a className="skip" href="#content">Skip to the content</a>
        <TestBanner />
        <Nav />
        <main id="content" tabIndex={-1}>{children}</main>
        <footer className="footer">
          <div className="wrap">
            <div className="about">
              <div className="brand"><Logo /></div>
              <p>Signed data for AI agents.</p>
              <p>Kyro is an independent project. It is not affiliated with Robinhood or Chainlink.{FREE && " Data comes from third-party sources and is provided as is, without warranty. Not financial advice."}</p>
              <SocialLinks />
            </div>
            <nav aria-label="Product"><strong>Product</strong><Link href="/sandbox">Sandbox</Link><Link href="/receipts">Receipts</Link><Link href="/verify">Verify a response</Link><Link href="/mcp">MCP server</Link></nav>
            <nav aria-label="Documentation"><strong>Documentation</strong><Link href="/docs">API documentation</Link><Link href="/docs#payment">{FREE ? "Paid API" : "Payments"}</Link><a href={`${SPEC_URL}/openapi.json`}>OpenAPI</a><a href={`${SPEC_URL}/llms.txt`}>llms.txt</a></nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
