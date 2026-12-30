// Two providers on this machine that really fail, in every way that a provider can.
import { type AddressInfo } from "node:net";
import { type Server, createServer } from "node:http";
import { KyroError, chainSource, createChain, optionalRead, readWallet, rpc, takeSnapshot } from "@kyro/core";
import { type Hex, encodeAbiParameters, erc20Abi, parseAbiParameters } from "viem";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type LoadOptions, loadConfig } from "../src/config.js";
import { assertChainAtStart } from "../src/startup.js";
import { startApi } from "./harness.js";

const A = `0x${"5".repeat(40)}` as Hex;
const TX = `0x${"7".repeat(64)}` as Hex;
const now = () => Math.floor(Date.now() / 1000);
type Mode = "well" | "hangs" | "drops" | "html" | "no id" | number;

/** Answers like a node. What it says shows who said it: every balance is its number. */
class Node {
  mode: Mode = "well";
  chainId = 4663;
  head = 1000;
  /** Seconds since its newest block. */
  age = 1;
  refuses: Record<string, object> = {};
  asked: { method: string; params: any[] }[] = [];
  readonly server: Server;
  constructor(readonly balance: bigint) {
    this.server = createServer((request, response) => {
      let body = "";
      request.on("data", (data) => (body += data)).on("end", () => {
        const calls = JSON.parse(body);
        for (const call of [calls].flat()) this.asked.push(call);
        if (this.mode === "hangs") return;
        if (this.mode === "drops") return void request.socket.destroy();
        if (this.mode === "html") return void response.end("<html>");
        if (typeof this.mode === "number") return void response.writeHead(this.mode).end();
        const one = (call: { id: number; method: string; params: any[] }) => ({ jsonrpc: "2.0", id: call.id, ...this.answer(call) });
        response.setHeader("content-type", "application/json").end(JSON.stringify(Array.isArray(calls) ? calls.map(one) : one(calls)));
      });
    });
  }
  answer({ method, params }: { method: string; params: any[] }): object {
    if (this.refuses[method]) return this.refuses[method];
    const hex = (n: number | bigint) => `0x${n.toString(16)}`;
    if (method === "eth_chainId") return { result: this.mode === "no id" ? null : hex(this.chainId) };
    if (method === "eth_blockNumber") return { result: hex(this.head) };
    if (method === "eth_getBlockByNumber") {
      const number = /^0x/.test(params[0]) ? Number(params[0]) : this.head;
      return { result: number > this.head ? null : { number: hex(number), timestamp: hex(now() - this.age), hash: TX, parentHash: TX, transactions: [], uncles: [], gasLimit: "0x1", gasUsed: "0x0", size: "0x1", baseFeePerGas: "0x1", difficulty: "0x0", totalDifficulty: "0x0", nonce: "0x0000000000000000" } };
    }
    if (method === "eth_getLogs") return { result: [] };
    // Like a server that says nothing about not knowing the block.
    const selector = String(params[0]?.data ?? params[0]?.input).slice(0, 10);
    if (method === "eth_call" && ["0x95d89b41", "0x06fdde03"].includes(selector)) return { result: encodeAbiParameters(parseAbiParameters("string"), ["TOKEN"]) };
    if (method === "eth_call") return { result: encodeAbiParameters(parseAbiParameters("uint256"), [this.balance]) };
    return { result: hex(this.balance) };
  }
  count = (method: string) => this.asked.filter((call) => call.method === method).length;
  get url() {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/key-of-${this.balance}`;
  }
}
let one: Node;
let two: Node;
const nodes: Node[] = [];
beforeAll(async () => {
  for (const node of [new Node(1n), new Node(2n)]) {
    await new Promise<void>((resolve) => node.server.listen(0, "127.0.0.1", resolve));
    nodes.push(node);
  }
});
afterAll(() => {
  for (const { server } of nodes) {
    server.closeAllConnections();
    server.close();
  }
});
beforeEach(() => {
  [one, two] = nodes as [Node, Node];
  for (const node of nodes) Object.assign(node, { mode: "well", chainId: 4663, head: 1000, age: 1, refuses: {}, asked: [] });
});
afterEach(() => void vi.restoreAllMocks());

const { chain: settings } = loadConfig({});
const open = (notes: string[] = [], timeoutMs = 800) => createChain({ ...settings, rpcUrl: one.url, timeoutMs }, { fallbackUrl: two.url, notify: (note) => void notes.push(note) });
const balance = (chain: ReturnType<typeof open>, blockNumber?: bigint) => chain.client.readContract({ address: A, abi: erc20Abi, functionName: "balanceOf", args: [A], ...(blockNumber !== undefined && { blockNumber }) });

describe("reading with two providers", () => {
  it("asks only the first one while it is well", async () => {
    const chain = open();
    const { blockNumber } = await takeSnapshot(chain);
    expect(await balance(chain, blockNumber)).toBe(1n);
    expect(two.asked).toHaveLength(0);
    expect(chain.failover!.status()).toEqual({ primary: "ok", fallback: "not_asked_yet" });
  });
  it.each<Mode>(["hangs", "drops", "html", "no id", 401, 403, 429, 500, 503])("goes on with the second one when the first one answers with: %s", async (mode) => {
    const notes: string[] = [];
    const chain = open(notes);
    one.mode = mode;
    const started = performance.now();
    const { blockNumber } = await takeSnapshot(chain);
    expect(await balance(chain, blockNumber)).toBe(2n);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(notes).toEqual(["The primary RPC provider does not answer"]);
    expect(chain.failover!.status()).toEqual({ primary: "unavailable", fallback: "ok" });
  });
  it.each<Mode>(["hangs", "drops", 429, 503])("does so in the middle of a read too, with: %s", async (mode) => {
    const chain = open();
    const { blockNumber } = await takeSnapshot(chain);
    one.mode = mode;
    expect(await balance(chain, blockNumber)).toBe(2n);
  });
  it("leaves a failed provider alone for a while, so that not every read waits for it, and then goes back to it", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const notes: string[] = [];
    const chain = open(notes);
    one.mode = 503;
    await takeSnapshot(chain);
    one.mode = "well";
    one.asked = [];
    for (let i = 0; i < 5; i++) expect(await balance(chain)).toBe(2n);
    expect(one.asked).toHaveLength(0);
    clock += 15_000;
    expect(await balance(chain)).toBe(1n);
    expect(notes).toEqual(["The primary RPC provider does not answer", "The primary RPC provider answers again"]);
  });
  it("uses the second one for a call that only the first one refuses, and keeps the first one for the rest", async () => {
    const notes: string[] = [];
    const chain = open(notes);
    one.refuses.eth_getLogs = { error: { code: -32600, message: "You can make eth_getLogs requests with up to a 10 block range" } };
    const { data, warnings } = await readWallet(chain, { address: A, tokens: [] });
    expect(two.count("eth_getLogs")).toBeGreaterThan(0);
    expect(data.recentActivity).toMatchObject({ count: 0 });
    expect(warnings).toEqual([]);
    expect(two.count("eth_getBalance")).toBe(0);
    expect(notes).toEqual([]);
  });
  it("takes the refusal of a contract for the answer that it is", async () => {
    const chain = open();
    for (const error of [{ code: 3, message: "execution reverted", data: "0x" }, { code: -32603, message: "execution reverted" }]) {
      one.refuses.eth_call = { error };
      expect(await optionalRead(balance(chain)), error.message).toBeNull();
    }
    expect(two.asked).toHaveLength(0);
  });
  it("fails when both do, says no address, and never calls that a missing value", async () => {
    const chain = open();
    await takeSnapshot(chain);
    one.mode = 503;
    two.mode = "drops";
    for (const read of [() => optionalRead(balance(chain)), () => rpc(balance(chain)), () => takeSnapshot(chain)]) {
      const error = await read().then(() => null, (e: KyroError) => e);
      expect(error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
      expect(error!.message).not.toMatch(/key-of|127\.0\.0\.1/);
    }
    two.mode = "well";
    expect(await balance(chain)).toBe(2n);
  });
  it("asks again when both only limit it for a moment", async () => {
    const chain = open();
    await takeSnapshot(chain);
    one.mode = two.mode = 429;
    setTimeout(() => (two.mode = "well"), 300);
    expect(await balance(chain)).toBe(2n);
  });
  it("sends nothing that changes the chain to a second provider", async () => {
    const chain = open();
    one.refuses.eth_sendRawTransaction = { error: { code: -32000, message: "busy" } };
    await expect(chain.client.sendRawTransaction({ serializedTransaction: "0x01" })).rejects.toThrow();
    one.mode = 503;
    await expect(chain.client.sendRawTransaction({ serializedTransaction: "0x01" })).rejects.toThrow();
    expect(two.count("eth_sendRawTransaction")).toBe(0);
  });
});

describe("a provider on another chain", () => {
  it("answers nothing that is used, whichever of the two it is", async () => {
    const notes: string[] = [];
    const chain = open(notes);
    one.chainId = 46630;
    expect(await balance(chain)).toBe(2n);
    expect(one.count("eth_call")).toBe(0);
    expect(notes).toEqual(["The primary RPC provider serves another chain than Robinhood Chain, and is not used"]);
    const other = open();
    Object.assign(one, { chainId: 4663, mode: 503 });
    two.chainId = 1;
    await expect(balance(other)).rejects.toThrow();
    expect(two.count("eth_call")).toBe(1); // From the first half of this test.
  });
  it("is found out after five minutes at the latest if it changes its chain", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const chain = open();
    expect(await balance(chain)).toBe(1n);
    one.chainId = 46630;
    clock += 300_000;
    expect(await balance(chain)).toBe(2n);
  });
  it("fails as invalid if both are, and as unavailable if one may be right", async () => {
    one.chainId = two.chainId = 1;
    await expect(open().assertChain()).rejects.toMatchObject({ code: "UPSTREAM_INVALID" });
    two.mode = 503;
    await expect(open().assertChain()).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    Object.assign(two, { mode: "well", chainId: 4663 });
    await expect(open().assertChain()).resolves.toBeUndefined();
  });
});

describe("providers that are not equally far", () => {
  it("waits for the second one to reach the block that is being read", async () => {
    const chain = open([], 4000);
    const { blockNumber } = await takeSnapshot(chain);
    one.mode = 503;
    two.head = 998;
    setTimeout(() => (two.head = 1000), 300);
    expect(await balance(chain, blockNumber)).toBe(2n);
  });
  it("fails, and reads nothing at a block that the second one does not know", async () => {
    const chain = open([], 4000);
    const { blockNumber } = await takeSnapshot(chain);
    one.mode = 503;
    two.head = 900;
    for (const read of [balance(chain, blockNumber), chain.client.getBalance({ address: A, blockNumber }), chain.client.request({ method: "eth_getLogs", params: [{ fromBlock: "0x1", toBlock: "0x3e8" }] } as never)]) await expect(read).rejects.toThrow();
    for (const method of ["eth_call", "eth_getBalance", "eth_getLogs"]) expect(two.count(method), method).toBe(0);
  });
  it("leaves one that stands still, and stays with it if the whole chain does", async () => {
    const notes: string[] = [];
    const chain = open(notes);
    Object.assign(one, { head: 500, age: 600 });
    const snapshot = await takeSnapshot(chain);
    expect(snapshot.blockNumber).toBe(1000n);
    expect(await balance(chain, snapshot.blockNumber)).toBe(2n);
    expect(notes).toEqual(["The primary RPC provider has fallen behind the chain"]);
    Object.assign(two, { head: 500, age: 600 });
    const both = await takeSnapshot(open());
    expect(both.blockNumber).toBe(500n);
    // Signed answers then say so themselves.
    expect(now() - Date.parse(chainSource(both, null).observedAt as string) / 1000).toBeGreaterThan(500);
  });
});

describe("the start", () => {
  const free = loadConfig({ NODE_ENV: "production", FREE_SIGNER_PRIVATE_KEY: `0x${"5".repeat(64)}`, PUBLIC_API_URL: "https://api.example.com", CHAIN_ID: "4663", RPC_URL: "https://node.example.com", DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full" });
  const start = (patience = 1500) => assertChainAtStart(free, open(), patience).then(() => null, (error: Error) => error.message);
  it("goes on while either provider answers, so that a restart during an outage works", async () => {
    expect(await start()).toBeNull();
    one.mode = "hangs";
    expect(await start()).toBeNull();
    Object.assign(one, { mode: "well" });
    two.mode = 503;
    expect(await start()).toBeNull();
    one.mode = "drops";
    expect(await start()).toMatch(/RPC_URL and RPC_URL_FALLBACK: gave no valid answer/);
  });
  it("is refused if any of them serves another chain, and says which setting", async () => {
    two.chainId = 46630;
    expect(await start()).toMatch(/\n {2}RPC_URL_FALLBACK: serves another chain/);
    one.chainId = 1;
    expect(await start()).toMatch(/\n {2}RPC_URL and RPC_URL_FALLBACK: serves another chain/);
    two.mode = 503;
    expect(await start()).toMatch(/\n {2}RPC_URL: serves another chain/);
  });
});

it("a running API answers through an outage of the first provider, and its health says so without an address", async () => {
  const log: string[] = [];
  const api = await startApi({ RPC_URL: one.url, RPC_URL_FALLBACK: two.url, HTTP_TIMEOUT_MS: "1000", LOG_LEVEL: "info" }, { write: (line) => void log.push(line) });
  try {
    const health = async () => ((await (await fetch(`${api.url}/health`)).json()) as { status: string; rpc: { providers: object } });
    expect(await health()).toMatchObject({ status: "ok", rpc: { status: "ok", providers: { primary: "ok" } } });
    one.mode = 503;
    const answer = await fetch(`${api.url}/v1/wallet/state?address=${A}`);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ data: { native: { balance: { units: "2" } } } });
    expect(await health()).toMatchObject({ status: "ok", rpc: { status: "ok", providers: { primary: "unavailable", fallback: "ok" } } });
    expect(log.filter((line) => line.includes("primary RPC provider does not answer"))).toHaveLength(1);
    two.mode = 503;
    expect((await fetch(`${api.url}/v1/wallet/state?address=${A}`)).status).toBe(503);
    expect(log.join("")).not.toMatch(/key-of-/);
  } finally {
    await api.close();
  }
}, 20_000);

describe("the settings", () => {
  const valid = { NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL: "https://node.example.com/k", RPC_URL_FALLBACK: "https://rpc.mainnet.chain.robinhood.com", CLIENT_IP_HEADER: "x-real-ip", FREE_SIGNER_PRIVATE_KEY: `0x${"5".repeat(64)}`, PUBLIC_API_URL: "https://api.example.com", CORS_ORIGINS: "https://example.com", DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full" };
  const load = (change: Record<string, string | undefined>, options: LoadOptions = { serves: "deployment" }) => () => loadConfig({ ...valid, ...change }, options);
  it("need a second provider for a free API on Robinhood Chain, and its public endpoint will do for that", () => {
    expect(load({})).not.toThrow();
    expect(load({ RPC_URL_FALLBACK: undefined })).toThrow(/RPC_URL_FALLBACK: must be set on Robinhood Chain/);
    expect(load({ RPC_URL: "https://rpc.mainnet.chain.robinhood.com", RPC_URL_FALLBACK: "https://node.example.com" })).toThrow(/RPC_URL: must be a server of your own/);
  });
  it.each<[string, Record<string, string>, RegExp]>([
    ["the same provider", { RPC_URL_FALLBACK: "https://other.example.com/k" }, /RPC_URL_FALLBACK: must be another provider/],
    ["plain http", { RPC_URL_FALLBACK: "http://node.example.net" }, /RPC_URL_FALLBACK: an https URL is required/],
    ["the testnet's endpoint", { RPC_URL_FALLBACK: "https://rpc.testnet.chain.robinhood.com" }, /RPC_URL_FALLBACK: this belongs to Robinhood Chain Testnet/],
    ["payments", { X402_ENFORCE: "true" }, /RPC_URL_FALLBACK: must be empty with payments or checkpoints/],
    ["checkpoints", { CHECKPOINT_INTERVAL_SECONDS: "60" }, /RPC_URL_FALLBACK: must be empty with payments or checkpoints/],
  ])("refuse %s", (_, change, why) => expect(load(change)).toThrow(why));
});
