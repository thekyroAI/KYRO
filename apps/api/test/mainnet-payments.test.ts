// Payments on the real chain need production mode, stated in so many words, and everything that production needs.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encrypt } from "./tls-postgres.js";
import { KyroError } from "@kyro/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LoadOptions, loadConfig } from "../src/config.js";
import { assertChainAtStart } from "../src/startup.js";
import { HAS_CLUSTERS, Server, freePort } from "./witness/cluster.js";

type Settings = Record<string, string | undefined>;
const secret = (digit: string) => `0x${digit.repeat(64)}`;
const VAULT = `0x${"5".repeat(40)}`;
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";
const MAINNET_RPC = "https://rpc.mainnet.chain.robinhood.com";

/** Everything that charging on Robinhood Chain needs. Nothing here is asked for anything: these are names only. */
const valid: Settings = {
  NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL: "https://node.example.com/rpc-key-of-ours", PUBLIC_API_URL: "https://api.example.com", CORS_ORIGINS: "https://example.com",
  X402_ENFORCE: "true", X402_PAY_TO: VAULT, X402_FACILITATOR_URL: "https://facilitator.example.com", X402_FACILITATOR_TOKEN: "facilitator-token-of-ours",
  ORACLE_PRIVATE_KEY: secret("2"), FREE_SIGNER_PRIVATE_KEY: secret("4"), HISTORY_SIGNER_URL: "https://signer.example.net",
  DATABASE_URL: "postgres://api:password-one@db.example.com/kyro?sslmode=verify-full", WITNESS_DATABASE_URL: "postgres://api:password-two@witness.example.org/kyro?sslmode=verify-full", OPERATOR_LIST: `1:${secret("1")}`,
  CHECKER_URL: "https://checker.example.net", CHECKER_TOKEN: "checker-token-of-ours-".padEnd(40, "t"), KEEPER_URLS: "https://one.example.net,https://two.example.org",
};
/** Why the API refuses to start with these settings, or null. */
const refusal = (change: Settings = {}, base: Settings = valid, options?: LoadOptions): string | null => {
  try {
    loadConfig({ ...base, ...change }, options);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

describe("payments on Robinhood Chain", () => {
  it("start with a complete production configuration", () => {
    expect(refusal()).toBeNull();
    expect(loadConfig(valid).env).toMatchObject({ NODE_ENV: "production", CHAIN_ID: 4663, X402_ENFORCE: true });
    expect(refusal({ RPC_URL_SECOND: "https://node.another.example" })).toBeNull();
    expect(refusal({ X402_FACILITATOR_URL: undefined, X402_FACILITATOR_TOKEN: undefined, X402_FACILITATOR_PRIVATE_KEY: secret("6") })).toBeNull();
  });

  it.each([[undefined, "it is not set"], ["", "it is not set"], ["development", "it is development"], ["test", "it is test"]])("are refused with NODE_ENV=%s, although all else is in order", (NODE_ENV, says) => {
    const why = refusal({ NODE_ENV });
    expect(why).toMatch(/^Invalid configuration:\n {2}NODE_ENV: must be set to production for payments on Robinhood Chain/);
    expect(why).toContain(says);
    expect(why?.split("\n")).toHaveLength(2); // Nothing else is wrong.
  });
  it.each(["staging", "Production", "PRODUCTION", "prod", " production", "production ", "true"])("are refused with NODE_ENV=%j, which is no mode", (NODE_ENV) => {
    expect(refusal({ NODE_ENV })).toBe("Invalid configuration:\n  NODE_ENV: must be development, test or production");
  });

  const REQUIRED = [
    "X402_PAY_TO", "X402_FACILITATOR_URL", "ORACLE_PRIVATE_KEY", "FREE_SIGNER_PRIVATE_KEY", "HISTORY_SIGNER_URL", "DATABASE_URL", "WITNESS_DATABASE_URL", "OPERATOR_LIST",
    "CHECKER_URL", "CHECKER_TOKEN", "KEEPER_URLS", "PUBLIC_API_URL", "RPC_URL", "CHAIN_ID",
  ];
  it.each(REQUIRED)("are refused without %s", (name) => {
    for (const value of [undefined, ""]) expect(refusal({ [name]: value })).toMatch(new RegExp(`^ {2}.*${name}.*: `, "m"));
  });
  it("says everything that is missing at once, also when NODE_ENV is one of those things", () => {
    for (const NODE_ENV of [undefined, "production"]) {
      const why = refusal({}, { NODE_ENV, X402_ENFORCE: "true" });
      for (const name of ["CHAIN_ID", "RPC_URL", "X402_PAY_TO", "X402_FACILITATOR_URL", "ORACLE_PRIVATE_KEY", "FREE_SIGNER_PRIVATE_KEY", "KEEPER_URLS", "WITNESS_DATABASE_URL", "PUBLIC_API_URL"]) expect(why).toContain(name);
    }
  });

  it.each(["RPC_URL", "RPC_URL_SECOND", "X402_FACILITATOR_URL", "CHECKER_URL", "HISTORY_SIGNER_URL", "PUBLIC_API_URL"])("are refused with plain http in %s", (name) => {
    for (const url of ["http://insecure.example.com", "http://127.0.0.1:8545", "http://10.0.0.5:8545"]) expect(refusal({ [name]: url })).toMatch(new RegExp(`${name}: an https URL is required`));
  });
  it("are refused with one keeper over plain http, any website as a caller, or a history key in the API", () => {
    expect(refusal({ KEEPER_URLS: "https://one.example.net,http://two.example.org" })).toMatch(/KEEPER_URLS: https URLs are required/);
    expect(refusal({ CORS_ORIGINS: "*" })).toMatch(/CORS_ORIGINS/);
    expect(refusal({ HISTORY_SIGNER_URL: undefined, HISTORY_PRIVATE_KEY: secret("3") })).toMatch(/HISTORY_PRIVATE_KEY: refused in production/);
  });

  it("are refused with parts of another network, or with the endpoint that the chain offers to everybody", () => {
    expect(refusal({ RPC_URL: TESTNET_RPC })).toMatch(/RPC_URL: this belongs to Robinhood Chain Testnet/);
    expect(refusal({ RPC_URL_SECOND: TESTNET_RPC })).toMatch(/RPC_URL_SECOND: this belongs to Robinhood Chain Testnet/);
    expect(refusal({ EXPLORER_URL: "https://explorer.testnet.chain.robinhood.com" })).toMatch(/EXPLORER_URL: this belongs to Robinhood Chain Testnet/);
    expect(refusal({ USDG_ADDRESS: VAULT })).toMatch(/USDG_ADDRESS: is not the USDG of Robinhood Chain/);
    expect(refusal({ RPC_URL: MAINNET_RPC })).toMatch(/RPC_URL: must be a server of your own/);
    expect(refusal({ CHAIN_ID: "46630", USDG_ADDRESS: VAULT, RPC_URL: MAINNET_RPC })).toMatch(/RPC_URL: this belongs to Robinhood Chain,/);
    expect(refusal({ CHAIN_ID: "46630" })).toMatch(/USDG_ADDRESS: required/);
  });

  it("never print a value that was given", () => {
    const values = Object.entries(valid).filter(([name]) => !["NODE_ENV", "CHAIN_ID", "X402_ENFORCE"].includes(name)).map(([, value]) => value as string);
    const attempts = [
      refusal({ NODE_ENV: undefined }), refusal({ NODE_ENV: "a-secret-by-mistake" }), refusal({ CHAIN_ID: undefined, HISTORY_SIGNER_URL: undefined, HISTORY_PRIVATE_KEY: secret("2") }), refusal({ RPC_URL: "http://node.example.com/rpc-key-of-ours" }),
      refusal({ X402_FACILITATOR_URL: "http://user:password-three@facilitator.example.com" }), refusal({ WITNESS_DATABASE_URL: valid.DATABASE_URL }), refusal({ ORACLE_PRIVATE_KEY: "a-secret-by-mistake" }),
    ];
    for (const why of attempts) {
      expect(why).toMatch(/^Invalid configuration/);
      for (const value of [...values, "a-secret-by-mistake", "rpc-key-of-ours", "password-", secret("2").slice(2)]) expect(why).not.toContain(value);
    }
  });
});

describe("what is not a payment on Robinhood Chain", () => {
  const staging: Settings = { NODE_ENV: "test", CHAIN_ID: "846630999", RPC_URL: "http://127.0.0.1:8545", USDG_ADDRESS: USDG, X402_ENFORCE: "true", X402_PAY_TO: VAULT, X402_FACILITATOR_PRIVATE_KEY: secret("6"), CORS_ORIGINS: "*" };
  it("starts as before: staging, the testnet and local development, with payments, over plain http", () => {
    for (const NODE_ENV of [undefined, "development", "test"]) {
      expect(refusal({ NODE_ENV }, staging)).toBeNull();
      expect(refusal({ NODE_ENV, CHAIN_ID: "46630", RPC_URL: undefined, USDG_ADDRESS: VAULT }, staging)).toBeNull();
      expect(refusal({ NODE_ENV, X402_FACILITATOR_PRIVATE_KEY: undefined, X402_FACILITATOR_URL: "http://127.0.0.1:4020" }, staging)).toBeNull();
    }
  });
  it("starts as before: Robinhood Chain without payments", () => {
    for (const X402_ENFORCE of [undefined, "", "false"]) {
      expect(refusal({}, { X402_ENFORCE })).toBeNull();
      expect(refusal({}, { X402_ENFORCE, NODE_ENV: "production", ORACLE_PRIVATE_KEY: secret("2"), PUBLIC_API_URL: "https://api.example.com" })).toBeNull();
    }
  });
  it("cannot be turned into one by changing or losing a single setting", () => {
    for (const change of [{ CHAIN_ID: "4663" }, { CHAIN_ID: undefined }, { CHAIN_ID: "" }, { CHAIN_ID: "4663", NODE_ENV: "development" }, { CHAIN_ID: undefined, NODE_ENV: undefined }, { CHAIN_ID: "4663", NODE_ENV: "production" }])
      for (const RPC_URL of [staging.RPC_URL, "https://node.example.com", MAINNET_RPC]) expect(refusal({ ...change, RPC_URL }, staging)).toMatch(/^Invalid configuration/);
    // A private chain has to keep away from the real one's server as well.
    expect(refusal({ RPC_URL: MAINNET_RPC }, staging)).toMatch(/RPC_URL: this belongs to Robinhood Chain,/);
  });
  it("is a throwaway chain with that ID only when a test says so in code, and all of it is on this machine", () => {
    const local = { ...staging, CHAIN_ID: "4663" };
    const loose = { localChain: true };
    expect(refusal({}, local, loose)).toBeNull();
    expect(refusal({}, local)).toMatch(/NODE_ENV: must be set to production/);
    for (const name of ["localChain", "LOCAL_CHAIN", "LOCAL_CHAIN_ID"]) expect(refusal({ [name]: "true" }, local)).toMatch(/NODE_ENV: must be set to production/);
    for (const change of [{ NODE_ENV: undefined }, { NODE_ENV: "development" }, { RPC_URL: "https://node.example.com" }, { RPC_URL: "http://10.0.0.5:8545" }, { RPC_URL: "http://127.0.0.1.example.com" }, { RPC_URL: undefined }, { RPC_URL_SECOND: "https://node.example.com" },
      { X402_FACILITATOR_PRIVATE_KEY: undefined, X402_FACILITATOR_URL: "https://facilitator.example.com" }]) expect(refusal(change, local, loose)).toMatch(/NODE_ENV: must be set to production/);
    // Nothing outside the tests may use it.
    for (const file of ["main.ts", "cli/checkpoint.ts", "cli/refunds.ts", "cli/single-refunds.ts", "cli/witness.ts", "cli/operator.ts", "cli/check-live.ts"]) expect(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")).not.toContain("localChain");
  });
});

describe("the chain behind RPC_URL", () => {
  const wrong = () => Promise.reject(new KyroError("UPSTREAM_INVALID", "RPC serves chain 4663"));
  const silent = () => Promise.reject(new KyroError("UPSTREAM_UNAVAILABLE", "no answer"));
  const right = () => Promise.resolve();
  const mainnet = loadConfig(valid);
  const staging = loadConfig({ NODE_ENV: "test", CHAIN_ID: "846630999", RPC_URL: "http://127.0.0.1:1", USDG_ADDRESS: USDG, X402_ENFORCE: "true", X402_PAY_TO: VAULT, X402_FACILITATOR_PRIVATE_KEY: secret("6") });
  it("has to be the one of CHAIN_ID, on a test chain too, and on Robinhood Chain it has to answer", async () => {
    await expect(assertChainAtStart(mainnet, { assertChain: right })).resolves.toBeUndefined();
    await expect(assertChainAtStart(mainnet, { assertChain: wrong })).rejects.toThrow(/RPC_URL: serves another chain than Robinhood Chain, and CHAIN_ID is 4663/);
    await expect(assertChainAtStart(mainnet, { assertChain: silent }, 50)).rejects.toThrow(/RPC_URL: gave no valid answer/);
    // Staging settings with a server that turns out to be the real chain's.
    await expect(assertChainAtStart(staging, { assertChain: wrong })).rejects.toThrow(/RPC_URL: serves another chain/);
    await expect(assertChainAtStart(staging, { assertChain: silent })).resolves.toBeUndefined();
    await expect(assertChainAtStart(loadConfig({}), { assertChain: silent })).resolves.toBeUndefined();
  });
});

// The program that is deployed, in a process of its own. Every server is on this machine, and none is Robinhood's.
describe.skipIf(!HAS_CLUSTERS)("the API as a program", () => {
  const folder = mkdtempSync(join(tmpdir(), "kyro-mainnet-payments-"));
  const [certificate, privateKey] = [join(folder, "cert.pem"), join(folder, "key.pem")];
  let serves = 4663;
  const asked: string[] = [];
  const answer = (body: string) => {
    const one = ({ id, method }: { id: number; method: string }) => {
      asked.push(method);
      return { jsonrpc: "2.0", id, ...(method === "eth_chainId" ? { result: `0x${serves.toString(16)}` } : { error: { code: -32601, message: "not here" } }) };
    };
    const calls = JSON.parse(body);
    return JSON.stringify(Array.isArray(calls) ? calls.map(one) : one(calls));
  };
  const listener = (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => {
    let body = "";
    request.on("data", (data) => (body += data)).on("end", () => response.setHeader("content-type", "application/json").end(answer(body)));
  };
  const running = new Set<ChildProcess>();
  let database: Server;
  let [secure, plain]: (import("node:http").Server | null)[] = [null, null];
  let complete: Settings;
  beforeAll(async () => {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", privateKey, "-out", certificate], { stdio: "ignore" });
    secure = createServer({ cert: readFileSync(certificate), key: readFileSync(privateKey) }, listener) as unknown as import("node:http").Server;
    plain = createHttpServer(listener);
    for (const server of [secure, plain]) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    database = await Server.create();
    await encrypt(database, { certificate, key: privateKey });
    const nobody = await freePort();
    complete = {
      ...valid, NODE_EXTRA_CA_CERTS: certificate, HOST: "127.0.0.1", RPC_URL: `https://localhost:${(secure.address() as AddressInfo).port}`, DATABASE_URL: `postgres://postgres@localhost:${database.port}/postgres?sslmode=verify-full`,
      WITNESS_DATABASE_URL: `postgres://api@localhost:${nobody}/postgres?sslmode=verify-full`, X402_FACILITATOR_URL: `https://localhost:${nobody}`, HISTORY_SIGNER_URL: `https://localhost:${nobody}`,
      CHECKER_URL: `https://localhost:${nobody}`, KEEPER_URLS: `https://localhost:${nobody},https://127.0.0.1:${nobody}`,
    };
  }, 60_000);
  afterAll(async () => {
    for (const child of running) child.kill("SIGKILL"); // Only those of a test that failed.
    secure?.close();
    plain?.close();
    await database?.destroy();
    rmSync(folder, { recursive: true, force: true });
  });

  /** Starts it, and waits until it answers or ends. */
  async function run(settings: Settings) {
    const port = await freePort();
    asked.length = 0;
    const { PATH = "", HOME = "" } = process.env;
    const env = Object.fromEntries(Object.entries({ PATH, HOME, ...settings, PORT: String(port) }).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv;
    const child = spawn(process.execPath, ["--import", "tsx", "--conditions=development", fileURLToPath(new URL("../src/main.ts", import.meta.url))], { cwd: fileURLToPath(new URL("..", import.meta.url)), env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
    const ended = new Promise<number | null>((resolve) => child.once("close", resolve));
    running.add(child);
    void ended.then(() => running.delete(child));
    let answered = false;
    let code: number | null | undefined;
    void ended.then((c) => (code = c));
    while (code === undefined && !answered) {
      answered = await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
      if (!answered) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const stop = async () => {
      child.kill("SIGTERM");
      return ended;
    };
    return { url: `http://127.0.0.1:${port}`, answered, code, stop, output: () => output };
  }

  it("listens with a complete production configuration, and still takes no payment before the witness, the checker and the operators' list are there", async () => {
    serves = 4663;
    const api = await run(complete);
    try {
      expect(api.output()).not.toMatch(/Invalid|Refused/);
      expect(api).toMatchObject({ answered: true, code: undefined });
      expect(asked).toContain("eth_chainId");
      const call = await fetch(`${api.url}/v1/wallet/state?address=${VAULT}`);
      expect(call.status).toBe(503);
      expect(call.headers.get("payment-required")).toBeNull();
    } finally {
      await api.stop();
    }
  }, 60_000);

  it("listens with a single operator, without a witness and keepers, and offers no payment before the chain gives real answers", async () => {
    serves = 4663;
    const single = { X402_MODE: "single-operator", CLIENT_IP_HEADER: "x-real-ip", X402_FACILITATOR_URL: undefined, X402_FACILITATOR_TOKEN: undefined, X402_FACILITATOR_PRIVATE_KEY: secret("6"),
      WITNESS_DATABASE_URL: undefined, OPERATOR_LIST: undefined, HISTORY_SIGNER_URL: undefined, CHECKER_URL: undefined, CHECKER_TOKEN: undefined, KEEPER_URLS: undefined };
    const api = await run({ ...complete, ...single });
    const headers = { "x-real-ip": "203.0.113.7" };
    try {
      expect(api.output()).not.toMatch(/Invalid|Refused/);
      expect(api).toMatchObject({ answered: true, code: undefined });
      const call = await fetch(`${api.url}/v1/wallet/state?address=${VAULT}`, { headers });
      expect(call.status).toBe(503);
      expect(call.headers.get("payment-required")).toBeNull();
      expect(await (await fetch(`${api.url}/v1/oracle/info`, { headers })).json()).toMatchObject({ payments: { enforced: true, mode: "single-operator", facilitator: "self-hosted" } });
      expect(api.output()).toMatch(/there is no witness and there are no keepers/);
      expect(api.output()).not.toContain(secret("6").slice(2));
    } finally {
      await api.stop();
    }
    const without = await run({ ...complete, ...single, X402_MODE: undefined });
    expect(without).toMatchObject({ answered: false, code: 1 });
    expect(without.output()).toMatch(/KEEPER_URLS: required/);
  }, 60_000);

  it.each<[string, Settings, RegExp]>([
    ["NODE_ENV is missing", { NODE_ENV: undefined }, /NODE_ENV: must be set to production.*it is not set/],
    ["NODE_ENV is empty", { NODE_ENV: "" }, /NODE_ENV: must be set to production.*it is not set/],
    ["NODE_ENV is development", { NODE_ENV: "development" }, /NODE_ENV: must be set to production.*it is development/],
    ["NODE_ENV is test", { NODE_ENV: "test" }, /NODE_ENV: must be set to production.*it is test/],
    ["NODE_ENV is staging", { NODE_ENV: "staging" }, /NODE_ENV: must be development, test or production/],
    ["the witness is missing", { WITNESS_DATABASE_URL: undefined }, /WITNESS_DATABASE_URL: required/],
    ["the facilitator has plain http", { X402_FACILITATOR_URL: "http://localhost:1" }, /X402_FACILITATOR_URL: an https URL/],
  ])("ends before it asks or answers anybody when %s", async (_, change, why) => {
    const api = await run({ ...complete, ...change });
    expect(api).toMatchObject({ answered: false, code: 1 });
    expect(api.output()).toMatch(why);
    expect(api.output()).not.toMatch(new RegExp([secret("2").slice(2), "facilitator-token-of-ours", "checker-token-of-ours", "postgres://"].join("|")));
    expect(asked).toEqual([]);
  }, 60_000);

  it("ends when RPC_URL has plain http, serves another chain or does not answer, and staging ends when its server is the real chain's", async () => {
    const insecure = `http://127.0.0.1:${(plain?.address() as AddressInfo).port}`;
    let api = await run({ ...complete, RPC_URL: insecure });
    expect(api).toMatchObject({ answered: false, code: 1 });
    expect(api.output()).toMatch(/RPC_URL: an https URL/);
    expect(asked).toEqual([]);
    serves = 46630;
    api = await run(complete);
    expect(api).toMatchObject({ answered: false, code: 1 });
    expect(api.output()).toMatch(/RPC_URL: serves another chain than Robinhood Chain/);
    api = await run({ ...complete, RPC_URL: complete.CHECKER_URL });
    expect(api).toMatchObject({ answered: false, code: 1 });
    expect(api.output()).toMatch(/RPC_URL: gave no valid answer within 30 seconds/);
    const staging = { NODE_ENV: "test", CHAIN_ID: "846630999", RPC_URL: insecure, USDG_ADDRESS: USDG, X402_ENFORCE: "true", X402_PAY_TO: VAULT, X402_FACILITATOR_PRIVATE_KEY: secret("6"), DATABASE_URL: ":memory:" };
    serves = 4663;
    api = await run(staging);
    expect(api).toMatchObject({ answered: false, code: 1 });
    expect(api.output()).toMatch(/RPC_URL: serves another chain than Test chain 846630999/);
    serves = 846630999;
    api = await run(staging);
    expect(api).toMatchObject({ answered: true, code: undefined });
    await api.stop();
  }, 90_000);
});
