import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createPublicClient, http, numberToHex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BlockRange, firstBlockWith, logSpan, searchLogs } from "../src/chain/logs.js";

/** What providers answer, in the shape in which viem hands it on. */
const refusal = (code: number, details: string, status?: number) => Object.assign(new Error("An RPC error"), { name: status ? "HttpRequestError" : "RpcRequestError", code: status ? undefined : code, status, details });
const tooWide = ({ fromBlock }: BlockRange, blocks = 10n) => refusal(-32600, `Under the Free tier plan, you can make eth_getLogs requests with up to a ${blocks} block range. Based on your parameters, this block range should work: [${numberToHex(fromBlock)}, ${numberToHex(fromBlock + blocks - 1n)}]. Upgrade to PAYG for expanded block range.`);
const limited = () => refusal(429, "Your app has exceeded its compute units per second capacity");
const down = () => Object.assign(new Error("fetch failed"), { name: "TimeoutError" });

/** A provider that takes `span` blocks at once. `trouble` can answer something else before that. */
function provider(events: bigint[], span = 10n, trouble: (range: BlockRange, n: number) => Error | null = () => null) {
  const answered: BlockRange[] = [];
  let asked = 0;
  const read = async (range: BlockRange) => {
    const error = trouble(range, ++asked);
    if (error) throw error;
    if (range.toBlock - range.fromBlock + 1n > span) throw tooWide(range, span);
    answered.push(range);
    return events.filter((e) => e >= range.fromBlock && e <= range.toBlock).map((blockNumber) => ({ blockNumber }));
  };
  return { client: {}, read, answered, asked: () => asked };
}
/** Every block of the range exactly once. */
const covers = (ranges: BlockRange[], from: bigint, to: bigint) => {
  let next = from;
  for (const { fromBlock, toBlock } of [...ranges].sort((a, b) => Number(a.fromBlock - b.fromBlock))) {
    expect(fromBlock).toBe(next);
    next = toBlock + 1n;
  }
  expect(next).toBe(to + 1n);
};
/** Runs it on a clock that does not have to be waited for. */
async function run<T>(work: Promise<T>): Promise<{ value?: T; error?: any; ms: number }> {
  const started = performance.now();
  let done: { value?: T; error?: unknown } | undefined;
  work.then((value) => (done = { value }), (error) => (done = { error }));
  while (!done) await vi.advanceTimersByTimeAsync(50);
  return { ...done, ms: performance.now() - started };
}
const numbers = (found: { blockNumber: bigint }[] | undefined) => found?.map((e) => Number(e.blockNumber));

describe("searching for events", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => void vi.useRealTimers());

  it("asks a provider that takes 9,000 blocks once", async () => {
    const p = provider([5n, 8_999n], 9_000n);
    expect(numbers((await run(searchLogs(p.client, { from: 0n, to: 8_999n, read: p.read }))).value)).toEqual([5, 8999]);
    expect(p.asked()).toBe(1);
  });

  it("covers 9,000 blocks 10 at a time, each block once, and no faster than a free plan allows", async () => {
    const at = [1_000n, 1_009n, 1_010n, 5_555n, 9_999n];
    const p = provider(at);
    const { value, ms } = await run(searchLogs(p.client, { from: 1_000n, to: 9_999n, read: p.read }));
    expect(numbers(value)).toEqual(at.map(Number));
    covers(p.answered, 1_000n, 9_999n);
    // The one that was refused tells how many it takes.
    expect([p.answered.length, p.asked(), logSpan(p.client)]).toEqual([900, 901, 10n]);
    expect(ms).toBeGreaterThan(900 * 250);
    expect(ms).toBeLessThan(6 * 60_000);
  });

  it.each([1n, 7n, 10n, 11n, 25n])("leaves no gap at the end of a range of %s blocks", async (length) => {
    const p = provider([100n, 100n + length - 1n]);
    await run(searchLogs(p.client, { from: 100n, to: 100n + length - 1n, read: p.read }));
    covers(p.answered, 100n, 100n + length - 1n);
  });

  it("stops at the first blocks that have something, from either end", async () => {
    const oldest = provider([3_003n, 8_000n]);
    expect(numbers((await run(searchLogs(oldest.client, { from: 3_000n, to: 11_999n, first: "oldest", read: oldest.read }))).value)).toEqual([3003]);
    expect(oldest.asked()).toBeLessThan(10);
    const newest = provider([3_003n, 11_980n]);
    expect(numbers((await run(searchLogs(newest.client, { from: 3_000n, to: 11_999n, first: "newest", read: newest.read }))).value)).toEqual([11980]);
    expect(newest.asked()).toBeLessThan(10);
  });

  it("goes on with smaller parts when a provider changes its mind in between, or does not say what it takes", async () => {
    let span = 100n;
    const asked: BlockRange[] = [];
    const read = async (range: BlockRange) => {
      if (asked.length === 20) span = 10n;
      if (range.toBlock - range.fromBlock + 1n > span) throw refusal(-32602, "query exceeds max block range");
      asked.push(range);
      return [];
    };
    expect((await run(searchLogs({}, { from: 0n, to: 3_999n, read }))).value).toEqual([]);
    covers(asked, 0n, 3_999n);
  });

  it("splits a part that has too many results", async () => {
    const p = provider([], 9_000n, ({ fromBlock, toBlock }) => (toBlock - fromBlock > 1_000n ? refusal(-32005, "query returned more than 10000 results") : null));
    await run(searchLogs(p.client, { from: 0n, to: 8_999n, read: p.read }));
    covers(p.answered, 0n, 8_999n);
  });

  it("asks for a part again after a limit or an outage, and has every block once in the end", async () => {
    const p = provider([4_444n], 10n, (_, n) => (n % 7 === 0 ? limited() : n % 31 === 0 ? down() : n % 53 === 0 ? refusal(0, "Bad Gateway", 502) : null));
    const { value } = await run(searchLogs(p.client, { from: 0n, to: 8_999n, read: p.read }));
    expect(numbers(value)).toEqual([4444]);
    covers(p.answered, 0n, 8_999n);
  });

  it("does not take a limit on requests for one on blocks", async () => {
    for (const error of [limited(), refusal(-32005, "daily request count exceeded, request rate limited"), refusal(0, "Too Many Requests", 429)]) {
      const p = provider([], 9_000n, (_, n) => (n <= 2 ? error : null));
      await run(searchLogs(p.client, { from: 0n, to: 8_999n, read: p.read }));
      expect([p.asked(), logSpan(p.client)]).toEqual([3, 9_000n]);
    }
  });

  it("waits longer each time that it is refused, for all requests together", async () => {
    const at: number[] = [];
    const p = provider([], 10n, (_, n) => (n > 1 && n < 9 ? (at.push(performance.now()), limited()) : null));
    await run(searchLogs(p.client, { from: 0n, to: 99n, read: p.read }));
    covers(p.answered, 0n, 99n);
    expect(at.at(-1)! - at[0]!).toBeGreaterThan(3_000);
  });

  it.each<[string, () => Error, number]>([
    ["is down", down, 17], ["limits every request", limited, 60], ["lets nobody in any more", () => refusal(0, "Unauthorized", 401), 5], ["gives an error of its own", () => refusal(-32000, "boom"), 5],
  ])("throws, and gives nothing of what it found, when a provider %s halfway", async (_, error, atMost) => {
    const p = provider([5n], 10n, ({ fromBlock }) => (fromBlock >= 4_500n ? error() : null));
    const outcome = await run(searchLogs(p.client, { from: 0n, to: 8_999n, read: p.read }));
    expect(outcome.value).toBeUndefined();
    expect(outcome.error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE", message: expect.stringMatching(/could not be searched completely/) });
    // 451 parts were fine. After that it gives up soon, and does not ask for the other half.
    expect(p.asked()).toBeLessThan(452 + atMost);
  });

  it("does not name the provider in its error", async () => {
    const outcome = await run(searchLogs({}, { from: 0n, to: 9n, read: async () => { throw Object.assign(new Error("URL: https://node.example.com/v2/secret-key"), { name: "HttpRequestError", status: 401, details: "secret-key" }); } }));
    expect(outcome.error.message).not.toMatch(/secret-key|example/);
  });

  it("throws when time is up, when the program stops, and when it would take too many requests", async () => {
    const slow = provider([]);
    expect((await run(searchLogs(slow.client, { from: 0n, to: 8_999n, read: slow.read, withinMs: 20_000 }))).error.message).toMatch(/took too long/);
    const stop = new AbortController();
    const stopped = provider([], 10n, (_, n) => (n === 50 ? (stop.abort(), null) : null));
    expect((await run(searchLogs(stopped.client, { from: 0n, to: 8_999n, read: stopped.read, signal: stop.signal }))).error.message).toMatch(/stopping/);
    expect(stopped.asked()).toBeLessThan(60);
    const long = provider([]);
    expect((await run(searchLogs(long.client, { from: 0n, to: 999_999n, read: long.read, maxRequests: 20_000 }))).error.message).toMatch(/10 blocks at once.*would take 99999 requests/);
    expect(long.asked()).toBeLessThan(5);
  });

  it("refuses events of other blocks than it asked for", async () => {
    for (const blockNumber of [10n, null]) expect((await run(searchLogs({}, { from: 0n, to: 9n, read: async () => [{ blockNumber }] }))).error).toMatchObject({ code: "UPSTREAM_INVALID" });
  });

  it("does not end in a circle with a provider that takes no blocks at all, or offers more than was asked for", async () => {
    for (const said of ["block range too large", "up to a 0 block range", "up to a 10k block range"]) expect((await run(searchLogs({}, { from: 0n, to: 8_999n, read: async () => { throw refusal(-32600, said); } }))).error.message).toMatch(/refuses even one block/);
  });

  it("asks for more again after an hour, because plans change", async () => {
    let span = 10n;
    const client = {};
    const read = async (range: BlockRange) => { if (range.toBlock - range.fromBlock + 1n > span) throw tooWide(range, span); return []; };
    await run(searchLogs(client, { from: 0n, to: 99n, read }));
    expect(logSpan(client)).toBe(10n);
    span = 9_000n;
    await vi.advanceTimersByTimeAsync(3_600_001);
    expect(logSpan(client)).toBe(9_000n);
  });
});

describe("finding the block by the state of old ones", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => void vi.useRealTimers());
  const since = (block: bigint, trouble: (n: number) => Error | null = () => null) => {
    let asked = 0;
    return { asked: () => asked, isSo: async (at: bigint) => { const error = trouble(++asked); if (error) throw error; return at >= block; } };
  };

  it.each([1n, 2n, 4_567n, 8_998n, 8_999n])("finds block %s of 9,000 with 15 requests at most", async (block) => {
    const s = since(block);
    expect((await run(firstBlockWith({}, { from: 0n, to: 8_999n, isSo: s.isSo }))).value).toBe(block);
    expect(s.asked()).toBeLessThanOrEqual(15);
  });

  it("says when it was so from the start, and when the provider does not keep the state", async () => {
    expect((await run(firstBlockWith({}, { from: 10n, to: 99n, isSo: since(5n).isSo }))).value).toBeNull();
    for (const said of ["missing trie node 0xabc", "historical state abc is not available", "archive data needs up to 128 blocks"]) expect((await run(firstBlockWith({}, { from: 10n, to: 99n, isSo: since(5n, () => refusal(-32000, said)).isSo }))).value).toBe("unknown");
  });

  it("goes on after a short outage, and throws after a long one instead of guessing", async () => {
    expect((await run(firstBlockWith({}, { from: 0n, to: 8_999n, isSo: since(77n, (n) => (n % 4 === 0 ? limited() : null)).isSo }))).value).toBe(77n);
    expect((await run(firstBlockWith({}, { from: 0n, to: 8_999n, isSo: since(77n, (n) => (n > 4 ? down() : null)).isSo }))).error).toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
});

describe("through viem, as Alchemy answers", () => {
  let server: Server;
  let status = 200;
  let error: ((params: any) => object) | null = null;
  const client = () => createPublicClient({ transport: http(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { batch: true, retryCount: 0 }) });
  beforeEach(async () => {
    server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      const parsed = JSON.parse(body);
      const answer = ({ id, params }: any) => {
        const { fromBlock, toBlock } = params[0];
        const wide = BigInt(toBlock) - BigInt(fromBlock) + 1n > 10n;
        return { jsonrpc: "2.0", id, ...(error && wide ? { error: error(params[0]) } : { result: [] }) };
      };
      const out = Array.isArray(parsed) ? parsed.map(answer) : answer(parsed);
      response.writeHead(JSON.stringify(out).includes('"error"') ? status : 200, { "content-type": "application/json" }).end(JSON.stringify(out));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterEach(() => (server.closeAllConnections(), void server.close()));

  it.each([200, 400])("understands the refusal with HTTP status %s", async (code) => {
    status = code;
    error = ({ fromBlock }) => ({ code: -32600, message: `Under the Free tier plan, you can make eth_getLogs requests with up to a 10 block range. Based on your parameters, this block range should work: [${fromBlock}, 0xffff]. Upgrade to PAYG for expanded block range.` });
    const one = client();
    const read = ({ fromBlock, toBlock }: BlockRange) => one.request({ method: "eth_getLogs", params: [{ fromBlock: numberToHex(fromBlock), toBlock: numberToHex(toBlock) }] } as never) as Promise<never[]>;
    expect(await searchLogs(one, { from: 100n, to: 129n, read })).toEqual([]);
    expect(logSpan(one)).toBe(10n);
  });
});
