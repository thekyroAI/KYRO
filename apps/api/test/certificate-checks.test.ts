// NODE_TLS_REJECT_UNAUTHORIZED=0 makes Node accept every certificate. On Robinhood Chain a false RPC could then have its data
// signed by Kyro, so production does not start with it. The programs run as their users run them, against servers on this machine.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { type AddressInfo, createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LoadOptions, loadConfig } from "../src/config.js";
import { freePort } from "./witness/cluster.js";

type Settings = Record<string, string | undefined>;
const OFF = { NODE_TLS_REJECT_UNAUTHORIZED: "0" };
const USDG = `0x${"5".repeat(40)}`;
const production: Settings = {
  NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL_FALLBACK: "https://127.0.0.1:1", RPC_URL: "https://node.example.com/rpc-key-of-ours", FREE_SIGNER_PRIVATE_KEY: `0x${"2".repeat(64)}`, CLIENT_IP_HEADER: "x-real-ip", PUBLIC_API_URL: "https://api.example.com",
  CORS_ORIGINS: "https://example.com", DATABASE_URL: "postgres://api:password-of-ours@db.example.com/kyro?sslmode=verify-full",
};
const development: Settings = { ...production, NODE_ENV: "development", FREE_SIGNER_PRIVATE_KEY: undefined, PUBLIC_API_URL: undefined, DATABASE_URL: ":memory:" };
const deployment: LoadOptions = { serves: "deployment" };
const refusal = (settings: Settings, options: LoadOptions = deployment): string | null => {
  try {
    loadConfig(settings, options);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};
/** Every value that somebody might write to switch the check on or off. */
const VALUES = ["0", "1", "", "false", "true", "no", "off", "00", "0 ", " 0", "0.0", "-0"];

const folder = mkdtempSync(join(tmpdir(), "kyro-certificate-checks-"));
const [certificate, privateKey, envFile] = ["certificate.pem", "key.pem", "env"].map((name) => join(folder, name)) as [string, string, string];
let asked = 0;
/** An RPC that says it serves Robinhood Chain. Nobody trusts its certificate unless NODE_EXTRA_CA_CERTS names it. */
let rpc: ReturnType<typeof createServer>;
let knocks = 0;
const database = createTcpServer((socket) => (knocks++, socket.on("error", () => {}).destroy()));
const running = new Set<() => void>();
const rpcUrl = () => `https://localhost:${(rpc.address() as AddressInfo).port}/rpc-key-of-ours`;

beforeAll(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", privateKey, "-out", certificate], { stdio: "ignore" });
  writeFileSync(envFile, "NODE_TLS_REJECT_UNAUTHORIZED=0\n");
  rpc = createServer({ cert: readFileSync(certificate), key: readFileSync(privateKey) }, (request, response) => {
    let body = "";
    request.on("data", (data) => (body += data)).on("end", () => {
      asked++;
      const one = ({ id }: { id: number }) => ({ jsonrpc: "2.0", id, result: "0x1237" });
      const calls = JSON.parse(body || "{}");
      response.setHeader("content-type", "application/json").end(JSON.stringify(Array.isArray(calls) ? calls.map(one) : one(calls)));
    });
  });
  for (const s of [rpc, database]) await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
}, 30_000);
afterAll(() => {
  for (const end of running) end();
  rpc.closeAllConnections();
  rpc.close();
  database.close();
  rmSync(folder, { recursive: true, force: true });
});

/** Starts a program, and waits until it ends, answers, or `until` says so. */
async function run(program: "src/main.ts" | "dev.ts", change: Settings, { args = [], until = () => false }: { args?: string[]; until?: () => boolean } = {}) {
  const port = await freePort();
  [asked, knocks] = [0, 0];
  const { PATH, HOME } = process.env;
  const settings = {
    PATH, HOME, ...production, RPC_URL: rpcUrl(), DATABASE_URL: `postgres://api:password-of-ours@localhost:${(database.address() as AddressInfo).port}/kyro?sslmode=verify-full`, ...change, PORT: String(port),
  };
  const env = Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv;
  const child = spawn(process.execPath, [...args, "--import", "tsx", "--conditions=development", program], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: ["ignore", "pipe", "pipe"], env });
  const kill = () => void child.kill("SIGKILL");
  running.add(kill);
  let output = "";
  let code: number | null | undefined;
  let listened = false;
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
  const ended = new Promise<void>((resolve) => child.once("close", (c) => {
    code = c;
    running.delete(kill);
    resolve();
  }));
  while (code === undefined && !listened && !until()) {
    listened = await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const result = { code, output, listened, asked, knocks };
  child.kill("SIGTERM");
  setTimeout(kill, 2_000).unref();
  await ended;
  return result;
}

describe("the settings of Robinhood Chain in production", () => {
  it("are refused with certificate checks off, for the API and for every command, and nothing else is wrong with them", () => {
    for (const options of [deployment, {}]) {
      expect(refusal(production, options)).toBeNull();
      const message = refusal({ ...production, ...OFF }, options);
      expect(message).toMatch(/^Invalid configuration:\n {2}NODE_TLS_REJECT_UNAUTHORIZED: must not be 0 on Robinhood Chain, .*NODE_EXTRA_CA_CERTS/);
      expect(message?.split("\n")).toHaveLength(2);
      expect(message).not.toMatch(/of-ours|example/);
    }
  });
  it("are refused without CHAIN_ID too, because that means Robinhood Chain, and with payments, whatever NODE_ENV says", () => {
    expect(refusal({ ...production, ...OFF, CHAIN_ID: undefined })).toMatch(/NODE_TLS_REJECT_UNAUTHORIZED/);
    for (const NODE_ENV of [undefined, "development", "test", "production"]) {
      expect(refusal({ ...production, ...OFF, NODE_ENV, X402_ENFORCE: "true" })).toMatch(/\n {2}NODE_TLS_REJECT_UNAUTHORIZED: /);
      expect(refusal({ ...production, NODE_ENV, X402_ENFORCE: "true" })).not.toMatch(/NODE_TLS_REJECT_UNAUTHORIZED/);
    }
  });
  it("are refused with exactly the values that make Node accept a certificate that nobody trusts", () => {
    const script = `(async () => { const said = []; for (const value of ${JSON.stringify(VALUES)}) { process.env.NODE_TLS_REJECT_UNAUTHORIZED = value;
      said.push(await new Promise((resolve) => { const socket = require("node:tls").connect(${(rpc.address() as AddressInfo).port}, "127.0.0.1", { servername: "localhost" }, () => (socket.destroy(), resolve(true))).on("error", () => resolve(false)); })); }
      console.log(JSON.stringify(said)); })()`;
    return new Promise<string>((resolve) => {
      const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
      let output = "";
      child.stdout.on("data", (data) => (output += data)).on("close", () => resolve(output));
    }).then((output) => {
      const accepted = JSON.parse(output) as boolean[];
      expect(accepted.filter(Boolean)).toHaveLength(1);
      expect(VALUES.map((value) => refusal({ ...production, NODE_TLS_REJECT_UNAUTHORIZED: value }) !== null)).toEqual(accepted);
    });
  });
});

describe("the deployed program on Robinhood Chain", () => {
  it.each<[string, Settings, string[]]>([["the environment", OFF, []], ["a file such as .env", {}, [`--env-file=${envFile}`]], ["the environment, beside NODE_EXTRA_CA_CERTS", { ...OFF, NODE_EXTRA_CA_CERTS: certificate }, []]])(
    "ends before it asks its RPC, opens its database or listens, when checks are off in %s", async (_, change, args) => {
      const api = await run("src/main.ts", change, { args });
      expect(api).toMatchObject({ code: 1, listened: false, asked: 0, knocks: 0 });
      expect(api.output).toMatch(/Invalid configuration:\n {2}NODE_TLS_REJECT_UNAUTHORIZED: must not be 0/);
      expect(api.output).not.toMatch(/of-ours|localhost/);
    }, 30_000);
  it("goes on to its database with NODE_EXTRA_CA_CERTS in its place, as the message advises", async () => {
    const api = await run("src/main.ts", { NODE_EXTRA_CA_CERTS: certificate }, { until: () => knocks > 0 });
    expect(api.knocks).toBeGreaterThan(0);
    expect(api.output).not.toMatch(/Invalid configuration|Refused/);
  }, 30_000);
});

describe("staging, the testnet and development", () => {
  it("accept the same settings with certificate checks on and off", () => {
    for (const value of [undefined, ...VALUES]) {
      const checks = { NODE_TLS_REJECT_UNAUTHORIZED: value };
      for (const CHAIN_ID of ["46630", "846630999"])
        for (const NODE_ENV of [undefined, "development", "test", "production"])
          for (const options of [deployment, {}]) expect(refusal({ ...production, ...checks, ORACLE_PRIVATE_KEY: `0x${"6".repeat(64)}`, CHAIN_ID, NODE_ENV, USDG_ADDRESS: USDG }, options)).toBeNull();
      expect(refusal({ ...development, ...checks }, { serves: "development" })).toBeNull();
      for (const NODE_ENV of [undefined, "development", "test"]) expect(refusal({ ...development, ...checks, NODE_ENV }, {})).toBeNull();
    }
  });
  it.each<[string, "src/main.ts" | "dev.ts", Settings]>([
    ["pnpm dev on Robinhood Chain", "dev.ts", development],
    ["the testnet in production mode", "src/main.ts", { ...production, ORACLE_PRIVATE_KEY: `0x${"6".repeat(64)}`, CHAIN_ID: "46630", RPC_URL_FALLBACK: undefined, USDG_ADDRESS: USDG, DATABASE_URL: ":memory:" }],
    ["staging", "src/main.ts", { ...development, NODE_ENV: "test", CHAIN_ID: "846630999", USDG_ADDRESS: USDG }],
  ])("still start with checks off: %s", async (_, program, settings) => {
    const api = await run(program, { ...settings, ...OFF, RPC_URL: `http://127.0.0.1:${await freePort()}` });
    expect(api).toMatchObject({ code: undefined, listened: true });
    expect(api.output).not.toMatch(/Invalid configuration|Refused/);
  }, 30_000);
});
