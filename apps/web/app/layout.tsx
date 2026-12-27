import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Nav } from "@/components/nav";
import { SocialLinks } from "@/components/social-links";
import { TestBanner } from "@/components/test-banner";
import { NETWORK } from "@/lib/network";
import "./globals.css";

export const metadata: Metadata = {
  title: NETWORK.test ? { default: "TEST | KYRO", template: "TEST | %s | KYRO" } : { default: "KYRO: signed data for AI agents", template: "%s | KYRO" },
  ...(NETWORK.test && { robots: { index: false, follow: false } }),
  applicationName: "KYRO",
  description: "Web and Robinhood Chain data, normalized and cryptographically signed, over REST and MCP.",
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
              <p>Signed data for AI agents. KYRO is an independent project. It is not affiliated with Robinhood.</p>
              <SocialLinks />
            </div>
            <nav aria-label="Product"><strong>Product</strong><Link href="/sandbox">Sandbox</Link><Link href="/receipts">Receipts</Link><Link href="/mcp">MCP server</Link></nav>
            <nav aria-label="Documentation"><strong>Documentation</strong><Link href="/docs">API documentation</Link><Link href="/docs#verify">Verify a response</Link><Link href="/docs#payment">Payments</Link></nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
