// Crowds of visitors, and two providers on this machine that limit requests as real ones do.
import { type Server, createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { type CanonicalEnvelope, KyroError, checkAttestation, createChain, createQuoteReader, inconsistency, isMarketWeekend, takeSnapshot } from "@kyro/core";
import { encodeAbiParameters, parseAbiParameters, toFunctionSelector } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { type Api, accounts, startApi } from "./harness.js";

const { chain: settings } = loadConfig({});
const SYMBOLS = Object.keys(settings.equities);
const names = new Map(Object.entries(settings.equities).flatMap(([symbol, { feed, token }]) => [[feed.toLowerCase(), symbol], [token.toLowerCase(), symbol]]));
const hex = (n: number | bigint) => `0x${n.toString(16)}`;
const encode = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types), values as never);
const HASH = `0x${"7".repeat(64)}`;

/** A node with a price feed for every symbol. It answers `perSecond` calls in any second, and refuses the rest in its own way. */
class Node {
  perSecond = Infinity;
  mode: "well" | "drops" | "limits" = "well";
  refusal: "http" | "in the answer" = "http";
  price = 100n;
  paused = false;
  chainId = 4663;
  /** When the price was set, in seconds before now. */
  priceAge = 1;
  /** How far the newest block that this node knows is behind, in seconds. */
  behind = 0;
  delayMs = 5;
  asked: string[] = [];
  refused = 0;
  #answered: number[] = [];
  readonly server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (data) => (body += data)).on("end", () => setTimeout(() => {
      const parsed = JSON.parse(body);
      const calls: { id: number; method: string; params: any[] }[] = [parsed].flat();
      this.asked.push(...calls.map((call) => call.method));
      if (this.mode === "drops") return void request.socket.destroy();
      this.#answered = this.#answered.filter((time) => time > Date.now() - 1000);
      const left = this.mode === "limits" ? 0 : this.perSecond - this.#answered.length;
      if (this.refusal === "http" && calls.length > left) {
        this.refused += calls.length;
        return void response.writeHead(429).end();
      }
      const answers = calls.map((call, i) => {
        if (i >= left) {
          this.refused++;
          return { jsonrpc: "2.0", id: call.id, error: { code: 429, message: "exceeded its compute units per second capacity" } };
        }
        this.#answered.push(Date.now());
        return { jsonrpc: "2.0", id: call.id, ...this.answer(call) };
      });
      response.setHeader("content-type", "application/json").end(JSON.stringify(Array.isArray(parsed) ? answers : answers[0]));
    }, this.delayMs));
  });
  answer({ method, params }: { method: string; params: any[] }): object {
    const now = Math.floor(Date.now() / 1000);
    if (method === "eth_chainId") return { result: hex(this.chainId) };
    if (method === "eth_blockNumber") return { result: hex(now) };
    if (method === "eth_getBlockByNumber") return { result: { number: hex(now), timestamp: hex(now - this.behind), hash: HASH, parentHash: HASH, transactions: [], uncles: [], gasLimit: "0x1", gasUsed: "0x0", size: "0x1", baseFeePerGas: "0x1", difficulty: "0x0", totalDifficulty: "0x0", nonce: "0x0000000000000000" } };
    const symbol = names.get(params[0].to.toLowerCase()) as string;
    const time = BigInt(now - this.priceAge);
    const results: Record<string, () => string> = {
      "description()": () => encode("string", [`${symbol} / USD`]), "decimals()": () => encode("uint8", [8]), "symbol()": () => encode("string", [symbol]),
      "latestRoundData()": () => encode("uint80,int256,uint256,uint256,uint80", [1n, this.price * 10n ** 8n, time, time, 1n]),
      "uiMultiplier()": () => encode("uint256", [10n ** 18n]), "oraclePaused()": () => encode("bool", [this.paused]),
    };
    const found = Object.entries(results).find(([name]) => params[0].data.startsWith(toFunctionSelector(name)));
    return found ? { result: found[1]() } : { error: { code: 3, message: "execution reverted", data: "0x" } };
  }
  rounds = () => this.asked.filter((method) => method === "eth_getBlockByNumber").length;
  get url() {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
}

let one: Node;
let two: Node;
let api: Api | undefined;
beforeEach(async () => {
  one = new Node();
  two = new Node();
  one.refusal = "in the answer";
  for (const { server } of [one, two]) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await api?.close();
  api = undefined;
  for (const { server } of [one, two]) {
    server.closeAllConnections();
    server.close();
  }
});

const open = async (env: Record<string, string> = {}) => (api = await startApi({ RPC_URL: one.url, RPC_URL_FALLBACK: two.url, TIER_RATE_LIMITS: "5000,6000,7000,8000", ...env }));
const ask = async (symbol = "AAPL") => {
  const response = await fetch(`${api!.url}/v1/quote?symbol=${symbol}`);
  return { status: response.status, body: (await response.json()) as CanonicalEnvelope & { data: { price: { decimal: string } } } };
};
const crowd = (count: number, symbol: (i: number) => string = () => "AAPL") => Promise.all(Array.from({ length: count }, (_, i) => ask(symbol(i))));
const statuses = (answers: { status: number }[]) => [...new Set(answers.map(({ status }) => status))];

describe("a crowd that asks for prices", () => {
  it("is answered from one reading, and everyone gets a signature of their own that holds", async () => {
    await open();
    const answers = await crowd(200);
    expect(statuses(answers)).toEqual([200]);
    expect(one.rounds()).toBe(1);
    expect(new Set(answers.map(({ body }) => body.attestation.nonce)).size).toBe(200);
    expect(new Set(answers.map(({ body }) => body.attestation.payloadHash)).size).toBe(1);
    for (const { body } of answers.slice(0, 20)) expect(await checkAttestation(body, accounts.oracle.address)).toMatchObject({ valid: true });
    const [{ body }] = answers as [Awaited<ReturnType<typeof ask>>];
    const changed = { ...body, data: { ...body.data, price: { ...body.data.price, decimal: "999" } } };
    expect(await checkAttestation(changed, accounts.oracle.address)).toMatchObject({ valid: false });
  });
  it("gets every symbol its own price, with providers that limit requests", async () => {
    one.perSecond = two.perSecond = 20;
    await open();
    const answers = await crowd(150, (i) => SYMBOLS[i % SYMBOLS.length] as string);
    expect(statuses(answers)).toEqual([200]);
    answers.forEach(({ body }, i) => expect(body.data).toMatchObject({ symbol: SYMBOLS[i % SYMBOLS.length], feed: settings.equities[SYMBOLS[i % SYMBOLS.length] as string]!.feed }));
  });
  it("is told of a failure, and the next one asks again", async () => {
    one.mode = two.mode = "drops";
    await open();
    expect(statuses(await crowd(20))).toEqual([503]);
    one.mode = "well";
    expect(statuses(await crowd(20))).toEqual([200]);
  }, 20_000);
  it("shares nothing if that is turned off", async () => {
    await open({ QUOTE_SHARE_SECONDS: "0" });
    await crowd(5);
    expect(one.rounds()).toBe(5);
  });
});

describe("how old a shared price may be", () => {
  const open = (shareSeconds = 5, maxAgeSeconds = 86_400) => createQuoteReader(createChain({ ...settings, rpcUrl: one.url, timeoutMs: 800 }, { fallbackUrl: two.url }), { finnhubApiKey: null, twelveDataApiKey: null, http: {} as never, maxAgeSeconds, shareSeconds });
  const input = { symbol: "AAPL", source: "chainlink" as const };
  const price = async (reader: ReturnType<typeof open>) => ((await reader.read(input)).data as { price: { decimal: string } }).price.decimal;
  /** Moves both clocks. */
  const later = (ms: number) => {
    const [real, wall] = [performance.now.bind(performance), Date.now.bind(Date)];
    vi.spyOn(performance, "now").mockImplementation(() => real() + ms);
    vi.spyOn(Date, "now").mockImplementation(() => wall() + ms);
  };
  it("is at most the set time, and then the new price is read", async () => {
    const reader = open();
    expect(await price(reader)).toBe("100");
    one.price = 101n;
    later(4_500);
    expect(await price(reader)).toBe("100");
    vi.restoreAllMocks();
    later(5_001);
    expect(await price(reader)).toBe("101");
  });
  it("is signed as it is: with the time and the block of the reading, not those of the request", async () => {
    const reader = open();
    const first = await reader.read(input);
    later(4_000);
    expect((await reader.read(input)).sources).toEqual(first.sources);
  });
  it("never passes the age at which a price is stale", async () => {
    one.priceAge = 58;
    const reader = open(30, 60);
    await price(reader);
    later(1_000);
    await price(reader);
    expect(one.rounds()).toBe(1);
    vi.restoreAllMocks();
    later(3_000);
    await price(reader);
    expect(one.rounds()).toBe(2);
  });
  it("is no longer during an outage: then there is an error and no old price", async () => {
    const reader = open();
    await price(reader);
    one.mode = two.mode = "drops";
    later(5_001);
    await expect(price(reader)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
  it("does not begin when a slow answer comes, but when the chain was asked", async () => {
    const reader = open(1);
    one.delayMs = 350; // Three answers after each other: chain ID, block and feed.
    await price(reader);
    one.delayMs = 5;
    await price(reader);
    expect(one.rounds()).toBe(2);
  });
  it("ends for a price that is paused or on another chain, as soon as it is read again", async () => {
    const reader = open();
    await price(reader);
    one.paused = true;
    later(5_001);
    await expect(price(reader)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE", message: expect.stringContaining("paused") });
    await expect(price(reader)).rejects.toBeInstanceOf(KyroError);
  });
});

describe("a chain that stands still, or a provider that has fallen behind", () => {
  const reader = (shareSeconds = 0) => createQuoteReader(createChain({ ...settings, rpcUrl: one.url, timeoutMs: 800 }, { fallbackUrl: two.url }), { finnhubApiKey: null, twelveDataApiKey: null, http: {} as never, maxAgeSeconds: 86_400, shareSeconds });
  const input = { symbol: "AAPL", source: "auto" as const };
  it("gives a price while the latest block is up to two minutes old, and none after that", async () => {
    one.behind = two.behind = 115;
    expect((await reader().read(input)).data).toMatchObject({ price: { decimal: "100" } });
    one.behind = two.behind = 122;
    for (const source of ["auto", "chainlink", "hybrid"] as const)
      await expect(reader().read({ ...input, source }), source).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE", message: expect.stringContaining("more than 2 minutes old") });
  });
  it("answers the visitor with an error and no signature, and recovers by itself", async () => {
    await open({ QUOTE_SHARE_SECONDS: "0" });
    one.behind = two.behind = 3_600;
    const { status, body } = await ask();
    expect([status, (body as any).error.code, body.attestation]).toEqual([503, "UPSTREAM_UNAVAILABLE", undefined]);
    one.behind = two.behind = 0;
    expect((await ask()).status).toBe(200);
  });
  it("shares no reading for longer than its block is recent", async () => {
    one.behind = two.behind = 117;
    const shared = reader(30);
    await shared.read(input);
    const read = one.rounds() + two.rounds();
    await shared.read(input);
    expect(one.rounds() + two.rounds()).toBe(read);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 5_000 });
    one.behind = two.behind = 0;
    await shared.read(input);
    expect(one.rounds() + two.rounds()).toBeGreaterThan(read);
  });
  it("is no reason to refuse while the other provider keeps up", async () => {
    one.behind = 3_600;
    expect((await reader().read(input)).data).toMatchObject({ price: { decimal: "100" } });
  });
});

describe("a weekend", () => {
  it("goes from Friday to Sunday, 20:00 in New York, in winter and in summer", () => {
    const at = (iso: string) => isMarketWeekend(new Date(iso));
    // New York is 5 hours behind in winter and 4 in summer.
    expect([at("2026-12-19T00:59:59Z"), at("2026-12-19T01:00:00Z"), at("2026-12-20T12:00:00Z"), at("2026-12-21T00:59:59Z"), at("2026-12-21T01:00:00Z")]).toEqual([false, true, true, true, false]);
    expect([at("2026-07-17T23:59:59Z"), at("2026-07-18T00:00:00Z"), at("2026-07-19T23:59:59Z"), at("2026-07-20T00:00:00Z")]).toEqual([false, true, true, false]);
    // The clocks change in the middle of these two.
    expect([at("2026-03-09T00:00:00Z"), at("2026-11-02T00:59:59Z"), at("2026-11-02T01:00:00Z")]).toEqual([false, true, false]);
    for (const day of [21, 22, 23, 24, 25]) expect(at(`2026-12-${day}T15:00:00Z`)).toBe(false);
  });
  it("is said in the signed response, which cannot lose the warning, and the price is still fresh or stale by its age", async () => {
    await open({ QUOTE_SHARE_SECONDS: "0" });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-09T12:00:00Z") });
    one.priceAge = 16 * 3600;
    const { status, body } = await ask();
    expect(status).toBe(200);
    expect(body).toMatchObject({ maxAgeSeconds: 86_400, validation: { status: "passed_with_warnings", warnings: [{ code: "market_closed", field: "price", message: expect.stringContaining("closed for the weekend") }] } });
    const check = (envelope: unknown) => checkAttestation(envelope, accounts.oracle.address);
    expect((await check(body)).checks).toMatchObject({ payloadHash: true, consistency: true, signature: true, signer: true });
    const without = { ...body, validation: { ...body.validation, status: "passed" as const, warnings: [] } };
    expect(inconsistency(without)).toBeNull(); // it looks right, and only the signature shows what was taken out
    expect((await check(without)).checks).toMatchObject({ payloadHash: false, signature: false });
    const hybrid = (await (await fetch(`${api!.url}/v1/quote?symbol=AAPL&source=hybrid`)).json()) as CanonicalEnvelope;
    expect(hybrid.validation.warnings.filter(({ code }) => code === "market_closed")).toHaveLength(1);
    vi.setSystemTime(new Date("2027-01-12T15:00:00Z"));
    expect((await ask()).body.validation).toMatchObject({ status: "passed", warnings: [] });
  });
});

describe("providers that limit requests", () => {
  const chain = (notes: string[] = [], timeoutMs = 6000) => createChain({ ...settings, rpcUrl: one.url, timeoutMs }, { fallbackUrl: two.url, notify: (note) => void notes.push(note) });
  it("answer all of a burst that is over their limit, a little later, and few requests are wasted", async () => {
    one.perSecond = two.perSecond = 20;
    const opened = chain();
    const blocks = await Promise.all(Array.from({ length: 80 }, () => takeSnapshot(opened)));
    expect(blocks).toHaveLength(80);
    expect(one.refused + two.refused).toBeLessThan(80 * 5);
  }, 15_000);
  it("get a pause, in which nobody asks them, and are used again after it", async () => {
    const opened = chain();
    await takeSnapshot(opened);
    one.mode = "limits";
    await takeSnapshot(opened);
    one.asked = [];
    await takeSnapshot(opened);
    expect(one.asked).toHaveLength(0);
    expect(opened.failover!.status()).toEqual({ primary: "unavailable", fallback: "ok" });
    one.mode = "well";
    await new Promise((resolve) => setTimeout(resolve, 300));
    await takeSnapshot(opened);
    expect(one.asked).toHaveLength(1);
    expect(opened.failover!.status()).toEqual({ primary: "ok", fallback: "ok" });
  });
  it("are waited for, rather than asking one that is down", async () => {
    const opened = chain();
    await takeSnapshot(opened);
    two.mode = "drops";
    one.mode = "limits";
    vi.spyOn(Math, "random").mockReturnValue(0); // So that it is asked again after 250 ms, when it still limits.
    setTimeout(() => (one.mode = "well"), 400);
    await takeSnapshot(opened);
    expect(two.asked.length).toBeLessThanOrEqual(1);
  });
  it("are waited for when their chain has to be shown again, too", async () => {
    one.mode = two.mode = "limits";
    const opened = chain();
    setTimeout(() => (one.mode = "well"), 400);
    await expect(opened.assertChain()).resolves.toBeUndefined();
    one.mode = "limits";
    two.mode = "well";
    two.chainId = 1;
    const other = chain();
    await expect(other.assertChain()).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(two.asked).not.toContain("eth_call");
  }, 15_000);
  it("get longer pauses if nothing gets through, and nobody waits forever", async () => {
    one.mode = two.mode = "limits";
    const opened = chain([], 3000);
    const started = performance.now();
    await expect(takeSnapshot(opened)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(performance.now() - started).toBeLessThan(5000);
    expect(one.asked.length).toBeLessThanOrEqual(7);
  }, 10_000);
  it("cost visitors nothing when the first one is limited for good, and it is used again once it recovers", async () => {
    one.mode = "limits";
    await open({ QUOTE_SHARE_SECONDS: "0" });
    for (let i = 0; i < 3; i++) expect(statuses(await crowd(10))).toEqual([200]);
    one.mode = "well";
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    two.asked = [];
    expect(statuses(await crowd(10))).toEqual([200]);
    expect(two.asked).toHaveLength(0);
  }, 15_000);
});
