import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";
import { isHosted, isMainnetWebsite, mainnetProblems, previewProblems, publicChainProblems } from "./lib/hosted";

// All settings live in the root .env, which also holds server keys. Take only what is meant for the browser.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile))
  for (const [name, value] of Object.entries(parseEnv(readFileSync(envFile, "utf8")))) if (name.startsWith("NEXT_PUBLIC_")) process.env[name] ??= value;

// Before anything is built, so that a preview with a setting missing says which one. Which chain it is for, lib/network.ts asks for in every build.
// A hosted build that does not say it is the mainnet website counts as a staging preview.
const problems = isMainnetWebsite(process.env) ? mainnetProblems(process.env) : isHosted(process.env) ? previewProblems(process.env) : publicChainProblems(process.env);
if (problems.length > 0) throw new Error(`This build is refused:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
const config: NextConfig = {
  poweredByHeader: false,
  // Only what the server needs, for Dockerfile.website. Vercel packs its own.
  ...(isMainnetWebsite(process.env) && !isHosted(process.env) && { output: "standalone" as const, outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)) }),
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    },
  ],
};
export default config;
