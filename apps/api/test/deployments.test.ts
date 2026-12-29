import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChain, createQuoteReader } from "@kyro/core";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { assertDeployed, withDeployments } from "../src/deployments.js";

const dir = mkdtempSync(join(tmpdir(), "kyro-deployments-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const REGISTRY = "0x1111111111111111111111111111111111111111";
const VAULT = "0x2222222222222222222222222222222222222222";
const STAKING = "0x3333333333333333333333333333333333333333";
const record = (change: Record<string, unknown> = {}) =>
  JSON.stringify({ chainId: 4663, broadcast: true, registry: REGISTRY, feeVault: VAULT, staking: STAKING, oracleSigner: "0x4444444444444444444444444444444444444444", ...change });
const write = (name: string, text: string) => {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
};

describe("the record that Deploy.s.sol writes", () => {
  it("fills the contract addresses that the environment does not set", () => {
    write("4663.json", record());
    const { env, file } = withDeployments({ CHAIN_ID: "4663" }, `${dir}/`);
    expect(file).toBe(join(dir, "4663.json"));
    expect(env).toMatchObject({ REGISTRY_ADDRESS: REGISTRY, FEE_VAULT_ADDRESS: VAULT, STAKING_ADDRESS: STAKING });
  });

  it("lets the environment win", () => {
    const other = "0x5555555555555555555555555555555555555555";
    expect(withDeployments({ CHAIN_ID: "4663", REGISTRY_ADDRESS: other }, `${dir}/`).env.REGISTRY_ADDRESS).toBe(other);
  });

  it("changes nothing without a record, and leaves out a staking contract that was not deployed", () => {
    expect(withDeployments({ CHAIN_ID: "46630" }, `${dir}/`)).toEqual({ env: { CHAIN_ID: "46630" }, file: null, filled: [] });
    const file = write("skipped.json", record({ staking: "0x0000000000000000000000000000000000000000" }));
    expect(withDeployments({ CHAIN_ID: "4663", DEPLOYMENTS_FILE: file }).env.STAKING_ADDRESS).toBeUndefined();
  });

  it("refuses an address from the record that holds no contract, as after a broadcast that failed", async () => {
    const { env, file, filled } = withDeployments({ CHAIN_ID: "4663", REGISTRY_ADDRESS: REGISTRY }, `${dir}/`);
    expect(filled).toEqual(["STAKING_ADDRESS", "FEE_VAULT_ADDRESS"]);
    const asked: string[] = [];
    const chain = (empty: string) => ({ getCode: async ({ address }: { address: string }) => (asked.push(address), address === empty ? undefined : ("0x6080" as const)) });
    await expect(assertDeployed(chain("none"), env, filled, file)).resolves.toBeUndefined();
    expect(asked).toEqual([STAKING, VAULT]);
    await expect(assertDeployed(chain(VAULT), env, filled, file)).rejects.toThrow("FEE_VAULT_ADDRESS");
  });

  it("refuses a record for another chain, from a simulation, or that is named and missing", () => {
    expect(() => withDeployments({ CHAIN_ID: "4663", DEPLOYMENTS_FILE: write("other.json", record({ chainId: 1 })) })).toThrow("is for chain 1");
    expect(() => withDeployments({ CHAIN_ID: "4663", DEPLOYMENTS_FILE: write("dry.json", record({ broadcast: false })) })).toThrow("simulation");
    expect(() => withDeployments({ CHAIN_ID: "4663", DEPLOYMENTS_FILE: join(dir, "none.json") })).toThrow("no such file");
  });
});

describe("hybrid quotes", () => {
  const free = {
    NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL_FALLBACK: "https://fallback.example.net", RPC_URL: "https://node.example.com/rpc", FREE_SIGNER_PRIVATE_KEY: `0x${"2".repeat(64)}`,
    CLIENT_IP_HEADER: "x-real-ip", PUBLIC_API_URL: "https://api.example.com", CORS_ORIGINS: "https://example.com", HOST: "0.0.0.0", DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full",
  };
  const sources = (env: Record<string, string>) => {
    const config = loadConfig(env, { serves: "deployment" });
    return createQuoteReader(createChain(config.chain), { finnhubApiKey: config.env.FINNHUB_API_KEY ?? null, twelveDataApiKey: config.env.TWELVE_DATA_API_KEY ?? null, http: { timeoutMs: 1000, maxBytes: 1000, useEnvProxy: false }, maxAgeSeconds: 60 }).configured;
  };

  it("turn on with the API keys alone", () => {
    expect(sources(free)).toEqual(["chainlink"]);
    expect(sources({ ...free, FINNHUB_API_KEY: "finnhub-key" })).toEqual(["chainlink", "finnhub"]);
    expect(sources({ ...free, FINNHUB_API_KEY: "finnhub-key", TWELVE_DATA_API_KEY: "twelve-key" })).toEqual(["chainlink", "finnhub", "twelvedata"]);
  });
});

describe("the paid API on Robinhood Chain", () => {
  const key = (digit: string) => `0x${digit.repeat(64)}`;
  const paid = {
    NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL: "https://node.example.com/k", PUBLIC_API_URL: "https://pay.example.com", CORS_ORIGINS: "https://example.com", CLIENT_IP_HEADER: "x-real-ip",
    X402_ENFORCE: "true", X402_MODE: "single-operator", X402_PAY_TO: VAULT, X402_FACILITATOR_PRIVATE_KEY: key("6"), ORACLE_PRIVATE_KEY: key("2"), FREE_SIGNER_PRIVATE_KEY: key("4"),
    DATABASE_URL: "postgres://api:pw@db.example.com/kyro?sslmode=verify-full", X402_DAILY_CAP: "5", X402_MAX_PRICE: "0.02", X402_MIN_GAS_ETH: "0.0005", X402_PAUSED: "false",
  };

  it("starts with the deployed contracts, checkpoints and both quote providers", () => {
    const { env } = withDeployments({ ...paid, CHECKPOINT_INTERVAL_SECONDS: "3600", FINNHUB_API_KEY: "f", TWELVE_DATA_API_KEY: "t" }, `${dir}/`);
    const config = loadConfig(env, { serves: "deployment" });
    expect(config.single).not.toBeNull();
    expect(config.env).toMatchObject({ REGISTRY_ADDRESS: REGISTRY, FEE_VAULT_ADDRESS: VAULT, STAKING_ADDRESS: STAKING, CHECKPOINT_INTERVAL_SECONDS: 3600 });
  });

  it("is not single-operator unless X402_MODE says so: without it, payments need the witness and the keepers", () => {
    expect(() => loadConfig({ ...paid, X402_MODE: "", X402_DAILY_CAP: "", X402_MAX_PRICE: "", X402_MIN_GAS_ETH: "", X402_PAUSED: "" }, { serves: "deployment" })).toThrow(/KEEPER_URLS: required/);
  });
});
