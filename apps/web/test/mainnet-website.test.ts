import { describe, expect, it } from "vitest";
import { MAINNET_BRANCH, isMainnetWebsite, mainnetProblems } from "../lib/hosted";

const good = { KYRO_MAINNET_WEBSITE: "true", NEXT_PUBLIC_CHAIN_ID: "4663", NEXT_PUBLIC_FREE: "true", NEXT_PUBLIC_API_URL: "https://api.example.com", NEXT_PUBLIC_KYRO_SIGNER: `0x${"a".repeat(40)}` };
describe("the website of the free API on Robinhood Chain", () => {
  it("is built with these settings", () => {
    expect(isMainnetWebsite(good)).toBe(true);
    expect(isMainnetWebsite({})).toBe(false);
    expect(mainnetProblems(good)).toEqual([]);
  });
  it.each<[string, Record<string, string>]>([
    ["NEXT_PUBLIC_CHAIN_ID", { NEXT_PUBLIC_CHAIN_ID: "846630999" }], ["NEXT_PUBLIC_CHAIN_ID", { NEXT_PUBLIC_CHAIN_ID: "" }], ["NEXT_PUBLIC_FREE", { NEXT_PUBLIC_FREE: "" }],
    ["NEXT_PUBLIC_API_URL", { NEXT_PUBLIC_API_URL: "" }], ["NEXT_PUBLIC_API_URL", { NEXT_PUBLIC_API_URL: "http://api.example.com" }], ["NEXT_PUBLIC_API_URL", { NEXT_PUBLIC_API_URL: "https://api.example.com/v1" }],
    ["NEXT_PUBLIC_KYRO_SIGNER", { NEXT_PUBLIC_KYRO_SIGNER: "" }], ["NEXT_PUBLIC_KYRO_SIGNER", { NEXT_PUBLIC_KYRO_SIGNER: `0x${"0".repeat(40)}` }],
    ["NEXT_PUBLIC_TEST_ENVIRONMENT", { NEXT_PUBLIC_TEST_ENVIRONMENT: "true" }], ["NEXT_PUBLIC_KYRO_VAULT", { NEXT_PUBLIC_KYRO_VAULT: `0x${"b".repeat(40)}` }], ["BACKEND_PASSWORD", { BACKEND_PASSWORD: "a-long-password" }],
    ["NEXT_PUBLIC_WALLET_KEY", { NEXT_PUBLIC_WALLET_KEY: "0x1234" }], ["KYRO_API_REDIRECT_URL", { KYRO_API_REDIRECT_URL: "http://api.example.com" }], ["KYRO_API_REDIRECT_URL", { KYRO_API_REDIRECT_URL: "https://api.example.com/v1" }],
  ])("is refused because of %s: %o", (name, change) => {
    const problems = mainnetProblems({ ...good, ...change });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
    for (const value of Object.values(change)) if (value.length > 12) expect(problems[0]).not.toContain(value);
  });
  it("may be built on Vercel for production, from its own branch only", () => {
    const hosted = { ...good, VERCEL: "1", VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: MAINNET_BRANCH };
    expect(mainnetProblems(hosted)).toEqual([]);
    expect(mainnetProblems({ ...hosted, VERCEL_ENV: "preview" }).join()).toContain("VERCEL_ENV");
    expect(mainnetProblems({ ...hosted, VERCEL_GIT_COMMIT_REF: "main" }).join()).toContain("VERCEL_GIT_COMMIT_REF");
    expect(mainnetProblems({ ...hosted, NEXT_PUBLIC_CHAIN_ID: "846630999" }).join()).toContain("NEXT_PUBLIC_CHAIN_ID");
  });
});
