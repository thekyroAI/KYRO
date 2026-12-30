// The API proves which chain its RPC serves before it opens its database or a port, and goes on checking while it runs.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";
import { type AddressInfo, createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KyroError, createChain } from "@kyro/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { RPC_PATIENCE_MS, assertChainAtStart } from "../src/startup.js";
import { freePort } from "./witness/cluster.js";

type Settings = Record<string, string | undefined>;
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const KEY = `0x${"2".repeat(64)}`;
const production = { NODE_ENV: "production", RPC_URL_FALLBACK: "https://127.0.0.1:1", FREE_SIGNER_PRIVATE_KEY: KEY, CLIENT_IP_HEADER: "x-real-ip", PUBLIC_API_URL: "https://api.example.com", DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full" };
const free = loadConfig({ ...production, CHAIN_ID: "4663", RPC_URL: "https://node.example.com/rpc-key-of-ours" });
/** Every start that is not on Robinhood Chain in production. */
const lenient: [string, ReturnType<typeof loadConfig>][] = [
  ["development on Robinhood Chain", loadConfig({ NODE_ENV: "development" })],
  ["the testnet", loadConfig({ CHAIN_ID: "46630", USDG_ADDRESS: `0x${"5".repeat(40)}` })],
  ["the testnet in production mode", loadConfig({ ...production, ORACLE_PRIVATE_KEY: `0x${"6".repeat(64)}`, CHAIN_ID: "46630", USDG_ADDRESS: `0x${"5".repeat(40)}` })],
  ["staging", loadConfig({ CHAIN_ID: "846630999", RPC_URL: "http://127.0.0.1:1", USDG_ADDRESS: USDG })],
];

const right = async () => {};
const wrong = () => Promise.reject(new KyroError("UPSTREAM_INVALID", "RPC serves chain 1"));
const none = () => Promise.reject(new KyroError("UPSTREAM_UNAVAILABLE", "no answer"));
const never = () => new Promise<void>(() => {});
const timed = async (work: Promise<void>) => {
  const started = performance.now();
  const error = await work.then(() => null, (e: Error) => e.message);
  return { error, ms: performance.now() - started };
};

describe("the check at the start", () => {
  it("waits 30 seconds for Robinhood Chain in production, although nobody pays", () => {
    expect(RPC_PATIENCE_MS).toBe(30_000);
    expect(free.env.X402_ENFORCE).toBe(false);
  });
  it("goes on at once with the right chain", async () => {
    expect(await timed(assertChainAtStart(free, { assertChain: right }))).toMatchObject({ error: null, ms: expect.closeTo(0, -3) });
  });
  it("refuses another chain at once, in every environment", async () => {
    for (const [name, config] of [["production", free], ...lenient] as const) {
      const { error, ms } = await timed(assertChainAtStart(config, { assertChain: wrong }));
      expect(error, name).toMatch(/^Refused to start:\n {2}RPC_URL: serves another chain than .*, and CHAIN_ID is \d+$/);
      expect(ms, name).toBeLessThan(500);
    }
  });
  it.each([["fails", none], ["never comes", never]])("refuses when the answer %s until the time is up, and not before", async (_, assertChain) => {
    const { error, ms } = await timed(assertChainAtStart(free, { assertChain }, 300));
    expect(error).toBe("Refused to start:\n  RPC_URL: gave no valid answer within 0.3 seconds, so nothing shows that it serves Robinhood Chain");
    expect(ms).toBeGreaterThanOrEqual(295);
    expect(ms).toBeLessThan(1000);
  });
  it("asks again until there is an answer, and still refuses another chain then", async () => {
    let asked = 0;
    const later = (answer: () => Promise<void>) => () => (++asked < 3 ? none() : answer());
    expect(await timed(assertChainAtStart(free, { assertChain: later(right) }))).toMatchObject({ error: null });
    expect(asked).toBe(3);
    asked = 0;
    expect((await timed(assertChainAtStart(free, { assertChain: later(wrong) }))).error).toMatch(/another chain/);
    expect(asked).toBe(3);
  }, 15_000);
  it.each(lenient)("%s starts without an answer, as before", async (_, config) => {
    expect(await timed(assertChainAtStart(config, { assertChain: none }))).toMatchObject({ error: null });
    expect(await timed(assertChainAtStart(config, { assertChain: never }, 100))).toMatchObject({ error: null });
  });
});

const folder = mkdtempSync(join(tmpdir(), "kyro-startup-"));
const [certificate, privateKey] = [join(folder, "cert.pem"), join(folder, "key.pem")];
/** What the RPC on this machine says to eth_chainId. It knows nothing else. */
let says: unknown = { result: "0x1237" };
let asked = 0;
const rpc: RequestListener = (request, response) => {
  let body = "";
  request.on("data", (data) => (body += data)).on("end", () => {
    asked++;
    if (says === "nothing") return;
    if (typeof says === "number") return void response.writeHead(says).end();
    if (typeof says === "string") return void response.end(says);
    const one = ({ id, method }: { id: number; method: string }) => ({ jsonrpc: "2.0", id, ...(method === "eth_chainId" ? (says as object) : { error: { code: -32601, message: "not here" } }) });
    const calls = JSON.parse(body);
    response.setHeader("content-type", "application/json").end(JSON.stringify(Array.isArray(calls) ? calls.map(one) : one(calls)));
  });
};
let server: ReturnType<typeof createServer>;
/** Counts who comes, and says nothing. The API may not come before the chain is known. */
let knocks = 0;
const database = createTcpServer((socket) => (knocks++, socket.on("error", () => {}).destroy()));
const running = new Set<() => void>();
beforeAll(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", privateKey, "-out", certificate], { stdio: "ignore" });
  server = createServer({ cert: readFileSync(certificate), key: readFileSync(privateKey) }, rpc);
  for (const s of [server, database]) await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
}, 30_000);
afterAll(() => {
  for (const end of running) end();
  server.closeAllConnections();
  server.close();
  database.close();
  rmSync(folder, { recursive: true, force: true });
});

/** Starts the program, and waits until it ends or `until` says so. */
async function run(program: "src/main.ts" | "dev.ts", change: Settings, until: (port: number) => Promise<boolean>) {
  const port = await freePort();
  [asked, knocks] = [0, 0];
  const { PATH = "", HOME = "" } = process.env;
  const settings: Settings = {
    PATH, HOME, ...production, CHAIN_ID: "4663", HOST: "127.0.0.1", NODE_EXTRA_CA_CERTS: certificate, RPC_URL: `https://localhost:${(server.address() as AddressInfo).port}/rpc-key-of-ours`,
    DATABASE_URL: `postgres://api:password-of-ours@localhost:${(database.address() as AddressInfo).port}/kyro?sslmode=verify-full`, ...change, PORT: String(port),
  };
  const started = performance.now();
  const child = spawn(process.execPath, ["--import", "tsx", "--conditions=development", program], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: ["ignore", "pipe", "pipe"], env: Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv });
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
  const answers = () => fetch(`http://127.0.0.1:${port}/health`).then(() => (listened = true), () => false);
  while (code === undefined && !(await until(port))) {
    await answers();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const result = { code, output, listened, asked, knocks, ms: performance.now() - started };
  child.kill("SIGTERM");
  setTimeout(kill, 2_000).unref();
  await ended;
  return result;
}
const forEver = async () => false;

describe("the deployed program without payments", () => {
  it.each([["the testnet", 46630], ["Ethereum", 1], ["staging", 846630999]])("ends at once when its RPC serves %s, and opens neither a port nor the database", async (_, id) => {
    says = { result: `0x${id.toString(16)}` };
    const api = await run("src/main.ts", {}, forEver);
    expect(api).toMatchObject({ code: 1, listened: false, knocks: 0 });
    expect(api.output).toMatch(/Refused to start:\n {2}RPC_URL: serves another chain than Robinhood Chain, and CHAIN_ID is 4663/);
    expect(api.output).not.toMatch(/rpc-key-of-ours|password-of-ours|localhost/);
    expect(api.ms).toBeLessThan(20_000);
  }, 30_000);

  it("ends after 30 seconds when its RPC accepts the connection and never answers", async () => {
    says = "nothing";
    const api = await run("src/main.ts", {}, forEver);
    expect(api).toMatchObject({ code: 1, listened: false, knocks: 0 });
    expect(api.output).toMatch(/RPC_URL and RPC_URL_FALLBACK: gave no valid answer within 30 seconds, so nothing shows that it serves Robinhood Chain/);
    expect(api.output).not.toMatch(/rpc-key-of-ours|password-of-ours|localhost/);
    expect(api.ms).toBeGreaterThanOrEqual(30_000);
    expect(api.ms).toBeLessThan(45_000);
  }, 60_000);

  it("takes no answer that is not a chain ID for one, and goes on to the database once there is a right one", async () => {
    const answers: unknown[] = [500, 429, "<html>", "{}", { result: null }, { result: "0x" }, { result: {} }, { result: "a chain" }, { error: { code: -32000, message: "0x1237" } }];
    let i = 0;
    says = answers[0];
    const api = await run("src/main.ts", {}, async () => {
      expect(knocks, "it went to the database before the chain was known").toBe(0);
      // Each of them gets at least one question.
      if (asked > 0) {
        asked = 0;
        if (++i === answers.length) return ((says = { result: "0x1237" }), true);
        says = answers[i];
      }
      return false;
    });
    expect(api).toMatchObject({ code: undefined, listened: false });
    expect(i).toBe(answers.length);
    says = { result: "0x1237" };
    const now = await run("src/main.ts", {}, async () => knocks > 0);
    expect(now.knocks).toBeGreaterThan(0);
  }, 60_000);
});

it("pnpm dev and staging still start while their RPC is down, and not with another chain", async () => {
  const nobody = await freePort();
  const local = { NODE_ENV: "development", PUBLIC_API_URL: undefined, FREE_SIGNER_PRIVATE_KEY: undefined, DATABASE_URL: ":memory:" };
  const staging = { ...local, CHAIN_ID: "846630999", USDG_ADDRESS: USDG };
  const listening = (port: number) => fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
  for (const [program, change] of [["dev.ts", local], ["src/main.ts", staging]] as const) {
    expect(await run(program, { ...change, RPC_URL: `http://127.0.0.1:${nobody}` }, listening)).toMatchObject({ code: undefined });
    says = { result: "0x1" };
    const api = await run(program, change, listening);
    expect(api).toMatchObject({ code: 1, listened: false });
    expect(api.output).toMatch(/serves another chain/);
  }
}, 60_000);

describe("while it runs", () => {
  const url = () => `http://127.0.0.1:${(plain.address() as AddressInfo).port}`;
  let plain: import("node:http").Server;
  beforeAll(async () => {
    const { createServer: createHttpServer } = await import("node:http");
    plain = createHttpServer(rpc);
    await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => void plain.close());

  it("asks again every five minutes, so that a provider that changes its chain is noticed, and one that changes back is used again", async () => {
    let now = 1_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      const chain = createChain({ ...free.chain, rpcUrl: url(), timeoutMs: 2_000 });
      const code = () => chain.assertChain().then(() => "right", (e: KyroError) => e.code);
      says = { result: "0x1237" };
      asked = 0;
      expect(await Promise.all([code(), code(), code()])).toEqual(["right", "right", "right"]);
      expect(asked).toBe(1);
      says = { result: "0x1" };
      now += 300_000 - 1;
      expect(await code()).toBe("right"); // It is not asked for every read.
      expect(asked).toBe(1);
      now += 1;
      expect(await Promise.all([code(), code()])).toEqual(["UPSTREAM_INVALID", "UPSTREAM_INVALID"]);
      expect(await code()).toBe("UPSTREAM_INVALID"); // A refusal is not kept, so each read asks.
      says = 500;
      expect(await code()).toBe("UPSTREAM_UNAVAILABLE");
      says = { result: "0x1237" };
      expect(await code()).toBe("right");
      const before = asked;
      expect(await code()).toBe("right");
      expect(asked).toBe(before);
    } finally {
      clock.mockRestore();
    }
  }, 20_000);
});

it("the program asks before the database and the port", () => {
  const source = readFileSync(new URL("../src/serve.ts", import.meta.url), "utf8");
  const [chain, store, listen] = ["assertChainAtStart(config", "openStore(", "app.listen("].map((text) => source.indexOf(text)) as [number, number, number];
  expect(chain).toBeGreaterThan(0);
  expect(store).toBeGreaterThan(chain);
  expect(listen).toBeGreaterThan(store);
});
