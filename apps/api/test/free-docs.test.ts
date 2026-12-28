// What a public API without payments tells agents: nothing about paying, because one could take that for an offer.
import { expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { llmsTxt, openApi } from "../src/docs.js";

const base = { NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL: "https://node.example.com", FREE_SIGNER_PRIVATE_KEY: `0x${"5".repeat(64)}`, PUBLIC_API_URL: "https://api.example.com", DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full" };

it("a free API on Robinhood Chain describes no payments", () => {
  const config = loadConfig(base);
  const guide = llmsTxt(config);
  expect(guide).toContain("This API is free and takes no payments. Never sign or send one for it.");
  expect(guide).not.toMatch(/x402|PAYMENT-SIGNATURE|0\.005 USDG|createKyroPayment|undefined/);
  expect(guide).toContain("(MCP tool `kyro_stock_quote`, free)");
  const { get } = (openApi(config) as any).paths["/v1/quote"];
  expect(get["x-price-usdg"]).toBeUndefined();
  expect(Object.keys(get.responses).sort()).toEqual(["200", "400", "404", "422", "429", "502", "503"].filter((status) => status in get.responses));
  expect(get.parameters.map((parameter: { name: string }) => parameter.name)).toEqual(["X-Kyro-Nonce", "symbol", "source"]);
});
it("every other API still does", () => {
  for (const source of [{}, { ...base, CHAIN_ID: "46630", RPC_URL: "https://node.example.com", ORACLE_PRIVATE_KEY: `0x${"6".repeat(64)}`, USDG_ADDRESS: `0x${"7".repeat(40)}` }]) {
    const config = loadConfig(source);
    expect(llmsTxt(config)).toMatch(/PAYMENT-SIGNATURE/);
    expect((openApi(config) as any).paths["/v1/quote"].get["x-price-usdg"]).toBe("0.005");
    expect((openApi(config) as any).paths["/v1/quote"].get.responses["402"]).toBeDefined();
  }
});
it("a slower tidying up is only for an API without payments", () => {
  expect(loadConfig({ MAINTENANCE_INTERVAL_SECONDS: "3600" }).env.MAINTENANCE_INTERVAL_SECONDS).toBe(3600);
  expect(loadConfig({}).env.MAINTENANCE_INTERVAL_SECONDS).toBe(30);
  expect(() => loadConfig({ X402_ENFORCE: "true", MAINTENANCE_INTERVAL_SECONDS: "31" })).toThrow(/MAINTENANCE_INTERVAL_SECONDS: must be at most 30/);
});
