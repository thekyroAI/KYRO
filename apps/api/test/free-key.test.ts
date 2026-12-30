// A free API on Robinhood Chain signs with a key of its own, and the key for paid responses stays away from it.
import { verifyCanonicalEnvelope } from "@kyro/core";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { type LoadOptions, loadConfig } from "../src/config.js";
import { type Api, startApi } from "./harness.js";

type Settings = Record<string, string | undefined>;
const [FREE, PAID] = [`0x${"5".repeat(64)}`, `0x${"6".repeat(64)}`] as const;
const deployment = { serves: "deployment" } as const;
const refusal = (settings: Settings, options: LoadOptions = deployment) => {
  try {
    loadConfig(settings, options);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};
const valid: Settings = {
  NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL_FALLBACK: "https://127.0.0.1:1", RPC_URL: "https://node.example.com", FREE_SIGNER_PRIVATE_KEY: FREE, CLIENT_IP_HEADER: "x-real-ip", PUBLIC_API_URL: "https://api.example.com", CORS_ORIGINS: "https://example.com",
  DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full",
};

describe("the settings of a free API on Robinhood Chain", () => {
  it("need the free key, and nothing says a key", () => {
    expect(refusal({ ...valid, FREE_SIGNER_PRIVATE_KEY: undefined })).toMatch(/FREE_SIGNER_PRIVATE_KEY: required in production on Robinhood Chain without payments/);
    for (const change of [{ ORACLE_PRIVATE_KEY: PAID }, { ORACLE_PRIVATE_KEY: PAID, FREE_SIGNER_PRIVATE_KEY: undefined }, { ORACLE_PRIVATE_KEY: FREE }]) {
      const why = refusal({ ...valid, ...change });
      expect(why).toMatch(/ORACLE_PRIVATE_KEY: must be empty on Robinhood Chain without payments/);
      for (const key of [FREE, PAID]) expect(why).not.toContain(key.slice(2));
    }
  });
  it("do not take the paid key in place of the free one", () => expect(refusal({ ...valid, ORACLE_PRIVATE_KEY: PAID, FREE_SIGNER_PRIVATE_KEY: undefined })).toMatch(/FREE_SIGNER_PRIVATE_KEY: required/));
  it("with payments, both keys stay required", () => {
    const paid = { ...valid, X402_ENFORCE: "true" };
    expect(refusal(paid)).toMatch(/ORACLE_PRIVATE_KEY: required in production/);
    expect(refusal({ ...paid, ORACLE_PRIVATE_KEY: PAID, FREE_SIGNER_PRIVATE_KEY: undefined })).toMatch(/FREE_SIGNER_PRIVATE_KEY: required in production when X402_ENFORCE=true/);
    expect(refusal({ ...paid, ORACLE_PRIVATE_KEY: PAID })).not.toMatch(/ORACLE_PRIVATE_KEY/);
  });
  it("on other chains, nothing changes", () => {
    const other = { ...valid, CHAIN_ID: "846630999", USDG_ADDRESS: `0x${"5".repeat(40)}` };
    expect(refusal(other)).toMatch(/ORACLE_PRIVATE_KEY: required in production/);
    expect(refusal({ ...other, ORACLE_PRIVATE_KEY: PAID })).toBeNull();
  });
});

describe("the responses of a free API", () => {
  let api: Api | undefined;
  afterEach(() => api?.close());
  it("are signed by the free key, and it is the only signer that the API names", async () => {
    api = await startApi({ ORACLE_PRIVATE_KEY: "", FREE_SIGNER_PRIVATE_KEY: FREE, RPC_URL: "http://127.0.0.1:1" });
    const { address } = privateKeyToAccount(FREE);
    const info = (await (await fetch(`${api.url}/v1/oracle/info`)).json()) as { signer: { address: string; free: string } };
    expect(info.signer).toMatchObject({ address, free: address });
    const envelope = await (await fetch(`${api.url}/v1/normalize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ format: "csv", content: "a,b\n1,2" }) })).json();
    expect(await verifyCanonicalEnvelope(envelope, address), JSON.stringify(envelope).slice(0, 300)).toMatchObject({ valid: true });
    const verdict = (await (await fetch(`${api.url}/v1/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ envelope }) })).json()) as object;
    expect(JSON.stringify(verdict)).toContain('"valid":true');
  });
});
