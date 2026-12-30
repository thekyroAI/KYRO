// A provider like Alchemy's free plan: 10 blocks for each search of events, and few requests. Payments have to be confirmed,
// found again and refunded as with any other, and a search that did not finish must never pass for one that found nothing.
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChain } from "@kyro/core";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { type Hex, parseSignature, toFunctionSelector } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { SingleRefunds } from "../src/single-refunds.js";
import { type Api, type Chain, USDG, accounts, key, signPayment, startApi, startChain } from "./harness.js";

interface Call { id: number; method: string; params: any[] }
type Failure = { error: object } | { status: number } | { result: unknown };

const AUTHORIZATION_STATE = toFunctionSelector("authorizationState(address,bytes32)");

/** Sits in front of the chain and has the limits of the free plan. */
async function freePlan(target: string) {
  const state = {
    span: 10n,
    /** Whether it knows the state of old blocks. The free plan does, and other providers may not. */
    archive: true,
    /** Answers instead, if it returns something. */
    trouble: null as ((call: Call) => Failure | null) | null,
    calls: [] as Call[],
    searches: [] as { blocks: bigint; ok: boolean }[],
  };
  const send = async (method: string, params: any[] = [], id = 1): Promise<any> =>
    (await fetch(target, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) })).json();
  const one = async (call: Call): Promise<object | number> => {
    state.calls.push(call);
    const failure = state.trouble?.(call);
    if (failure) return "status" in failure ? failure.status : { jsonrpc: "2.0", id: call.id, ...failure };
    if (call.method === "eth_getLogs") {
      const { fromBlock, toBlock } = call.params[0];
      const blocks = BigInt(toBlock) - BigInt(fromBlock) + 1n;
      state.searches.push({ blocks, ok: blocks <= state.span });
      if (blocks > state.span) return { jsonrpc: "2.0", id: call.id, error: { code: -32600, message: `Under the Free tier plan, you can make eth_getLogs requests with up to a ${state.span} block range. Based on your parameters, this block range should work: [${fromBlock}, 0x${(BigInt(fromBlock) + state.span - 1n).toString(16)}]. Upgrade to PAYG for expanded block range.` } };
    }
    if (call.method === "eth_call" && /^0x/.test(call.params[1]) && BigInt(call.params[1]) + 10n < BigInt((await send("eth_blockNumber")).result)) {
      const { to, data } = call.params[0] as { to: string; data: string };
      // The local chain keeps few old states, because each one takes megabytes. What the token said then follows from its events.
      if (!state.archive || !data.startsWith(AUTHORIZATION_STATE)) return { jsonrpc: "2.0", id: call.id, error: { code: -32000, message: "historical state 0xabc is not available" } };
      const { result } = await send("eth_getLogs", [{ address: to, fromBlock: "0x0", toBlock: call.params[1], topics: [null, `0x${data.slice(10, 74)}`, `0x${data.slice(74, 138)}`] }]);
      return { jsonrpc: "2.0", id: call.id, result: `0x${(result.length ? "1" : "0").padStart(64, "0")}` };
    }
    return send(call.method, call.params, call.id);
  };
  const server: Server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const parsed = JSON.parse(body) as Call | Call[];
    const answers = await Promise.all((Array.isArray(parsed) ? parsed : [parsed]).map(one)).catch(() => [502]);
    const status = answers.find((answer) => typeof answer === "number") as number | undefined;
    if (status) return void response.writeHead(status, { "content-type": "text/plain" }).end("trouble");
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(Array.isArray(parsed) ? answers : answers[0]));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return Object.assign(state, {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    reset: () => Object.assign(state, { span: 10n, archive: true, trouble: null, calls: [], searches: [] }),
    close: () => (server.closeAllConnections(), server.close()),
  });
}

const treasury = privateKeyToAccount(key(78));
let chain: Chain;
let node: Awaited<ReturnType<typeof freePlan>>;
let env: Record<string, string>;
const apis: Api[] = [];
const files: string[] = [];
const database = () => {
  const file = join(tmpdir(), `kyro-limits-${randomUUID()}.db`);
  files.push(file);
  return `file:${file}`;
};
const start = async (change: Record<string, string> = {}, logs?: string[]) => {
  const one = await startApi({ ...env, ...(logs && { LOG_LEVEL: "warn" }), ...change }, logs && { write: (line) => void logs.push(line) });
  apis.push(one);
  return one;
};
const stop = async (one: Api) => {
  apis.splice(apis.indexOf(one), 1);
  await one.close();
};

beforeAll(async () => {
  chain = await startChain(undefined, 20);
  await chain.test.setBalance({ address: treasury.address, value: 10n ** 20n });
  await mine(50);
  node = await freePlan(chain.rpcUrl);
  env = { RPC_URL: node.url, X402_ENFORCE: "true", X402_MODE: "single-operator", X402_PAY_TO: treasury.address, X402_FACILITATOR_PRIVATE_KEY: key(4), TIER_RATE_LIMITS: "1000,1001,1002,1003", MAINTENANCE_INTERVAL_SECONDS: "30" };
}, 60_000);
beforeEach(() => void node.reset());
afterEach(async () => {
  vi.restoreAllMocks();
  node.reset();
  for (const one of [...apis]) await stop(one).catch(() => {});
});
afterAll(() => {
  node?.close();
  chain?.stop();
  for (const file of files) for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
});

const path = `/v1/wallet/state?address=${USDG}`;
const PRICE = 10_000n;
const held = (address: string) => chain.read("MockUSDG", "MockUSDG", USDG, "balanceOf", [address]) as Promise<bigint>;
/** In parts, because it takes 3 ms a block. */
const mine = async (blocks: number) => {
  for (let left = blocks; left > 0; left -= 1_000) await chain.test.mine({ blocks: Math.min(left, 1_000) });
};
const fresh = async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  await chain.send("MockUSDG", "MockUSDG", USDG, "mint", [account.address, 1_000_000n]);
  return account;
};
async function sign(on: Api, from: Parameters<typeof signPayment>[1]) {
  const offer = await fetch(on.url + path);
  expect(offer.status, await offer.clone().text()).toBe(402);
  const signed = await signPayment(decodePaymentRequiredHeader(offer.headers.get("payment-required") as string), from);
  return { ...signed, headers: { "payment-signature": encodePaymentSignatureHeader(signed.payload), "x-kyro-retrieval-nonce": signed.retrievalNonce as string }, nonce: signed.payload.payload.authorization.nonce as Hex };
}
type Signed = Awaited<ReturnType<typeof sign>>;
const ask = async (on: Api, { headers }: Signed) => {
  const response = await fetch(on.url + path, { headers });
  return { status: response.status, body: (await response.json()) as any };
};
/** Right after a start, housekeeping may have the payment for a moment. */
const collect = async (on: Api, payment: Signed) => {
  for (let i = 0; ; i++) {
    const answer = await ask(on, payment);
    if (answer.status !== 409 || i === 40) return answer;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
};
const rowOf = async (on: Api, { nonce }: Signed) => (await on.store.db.select().from(on.store.t.payments)).find((row) => row.authorizationNonce === nonce)!;
const submit = ({ payload: { payload: { authorization: a, signature } } }: Signed) =>
  chain.send("MockUSDG", "MockUSDG", USDG, "transferWithAuthorization", [a.from, a.to, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, signature], accounts.stranger);
/** Charged, and then the API failed before it could answer. */
async function unanswered(on: Api) {
  const payment = await sign(on, await fresh());
  const save = vi.spyOn(on.store, "saveCandidate").mockRejectedValue(new Error("disk full"));
  expect((await ask(on, payment)).status).toBe(502);
  save.mockRestore();
  return payment;
}
/** Charged, and the API never learned of it: it stopped just after the transfer was sent. */
async function forgotten(on: Api) {
  const payment = await unanswered(on);
  const { id, claimedAtBlock } = await rowOf(on, payment);
  await on.store.db.update(on.store.t.payments).set({ status: "claimed", transactionHash: null, transferLogIndex: null, blockNumber: null, finalizedAt: null, retainUntil: null } as never);
  return { payment, id, claimedAtBlock };
}
const searched = () => node.searches.filter(({ ok }) => ok);
const count = (method: string) => node.calls.filter((call) => call.method === method).length;

describe("with a provider that searches 10 blocks at once", () => {
  it("offers payments, says so in the log, settles, answers and finalizes with few requests", async () => {
    const logs: string[] = [];
    const one = await start({}, logs);
    const from = await fresh();
    const payment = await sign(one, from);
    expect(logs.join()).toMatch(/searches 10 blocks at once, so events are searched in parts/);
    node.calls = [];
    node.searches = [];
    const before = await held(treasury.address);
    const answer = await ask(one, payment);
    expect([answer.status, (await held(treasury.address)) - before]).toEqual([200, PRICE]);
    await mine(4);
    await one.service.maintain();
    expect(await rowOf(one, payment)).toMatchObject({ status: "signed", transactionHash: answer.body.attestation.paymentTransactionHash, finalizedAt: expect.any(Number) });
    // Its transaction is known, so only its block is looked at, and nothing is refused. The answer to this call has transfers
    // of the wallet as well, which are no part of a payment.
    const searches = node.calls.filter(({ method, params }) => method === "eth_getLogs" && params[0].topics.includes(payment.nonce));
    expect(searches.length).toBeGreaterThan(0);
    expect(searches.length).toBeLessThan(10);
    for (const { params: [{ fromBlock, toBlock }] } of searches) expect(BigInt(toBlock) - BigInt(fromBlock)).toBeLessThan(10n);
    expect((await ask(one, payment)).body).toEqual(answer.body);
    expect((await held(treasury.address)) - before).toBe(PRICE);
  }, 60_000);

  it("offers nothing with one that takes fewer, because an interrupted payment would take too long to find", async () => {
    node.span = 9n;
    const one = await start();
    const offer = await fetch(one.url + path);
    expect([offer.status, offer.headers.get("payment-required"), ((await offer.json()) as any).error.message]).toEqual([503, null, expect.stringMatching(/cannot search 9000 blocks/)]);
  });

  it("finds payments again after 9,000 blocks: one that was interrupted, and one that was taken before Kyro saw it", async () => {
    const DATABASE_URL = database();
    let one = await start({ DATABASE_URL });
    const before = await held(treasury.address);
    const { payment: interrupted } = await forgotten(one);
    const direct = await sign(one, await fresh());
    const { transactionHash } = await submit(direct);
    await stop(one);
    await mine(9_000);
    node.reset();
    one = await start({ DATABASE_URL });
    const answer = await collect(one, interrupted);
    expect(answer.status).toBe(200);
    expect(await rowOf(one, interrupted)).toMatchObject({ status: "signed", transactionHash: answer.body.attestation.paymentTransactionHash });
    // The state of old blocks leads to the right one. Without that, it would be 900 searches.
    expect(searched().length).toBeLessThan(20);
    expect(node.calls.length).toBeLessThan(250);
    // Everything about the other one is public, except its secret.
    const stranger = await ask(one, { ...direct, headers: { ...direct.headers, "x-kyro-retrieval-nonce": `0x${"12".repeat(32)}` } });
    expect(stranger.body.error.code).toBe("PAYMENT_HELD");
    const late = await ask(one, direct);
    expect([late.status, late.body.attestation?.paymentTransactionHash]).toEqual([200, transactionHash]);
    for (const [payment, first] of [[interrupted, answer], [direct, late]] as const) expect((await ask(one, payment)).body).toEqual(first.body);
    expect((await held(treasury.address)) - before).toBe(2n * PRICE);
  }, 240_000);

  it("finds it without the state of old blocks as well, by searching all of them", async () => {
    const DATABASE_URL = database();
    let one = await start({ DATABASE_URL });
    const { payment } = await forgotten(one);
    await stop(one);
    await mine(400);
    node.reset();
    node.archive = false;
    const logs: string[] = [];
    one = await start({ DATABASE_URL }, logs);
    const answer = await collect(one, payment);
    expect([answer.status, logs.join()]).toEqual([200, expect.stringMatching(/does not keep the state of old blocks either/)]);
    // It is a little more than 100 blocks after the first one that is searched, because of the margin.
    expect(searched().length).toBeGreaterThan(8);
  }, 60_000);

  it("writes a cancelled payment off only when its cancellation was found", async () => {
    const one = await start();
    const from = await fresh();
    const payment = await sign(one, from);
    const settle = vi.spyOn(one.service.payments as any, "settle").mockRejectedValue(new Error("stopped"));
    await ask(one, payment);
    settle.mockRestore();
    const signature = parseSignature(await from.signTypedData({ domain: { name: "Global Dollar", version: "1", chainId: chain.test.chain.id, verifyingContract: USDG }, types: { CancelAuthorization: [{ name: "authorizer", type: "address" }, { name: "nonce", type: "bytes32" }] }, primaryType: "CancelAuthorization", message: { authorizer: from.address, nonce: payment.nonce } }));
    await chain.send("MockUSDG", "MockUSDG", USDG, "cancelAuthorization", [from.address, payment.nonce, Number(signature.v ?? 27n + BigInt(signature.yParity)), signature.r, signature.s], accounts.stranger);
    await mine(20);
    node.trouble = ({ method }) => (method === "eth_getLogs" ? { result: [] } : null);
    await one.service.maintain();
    expect((await rowOf(one, payment)).status).not.toBe("void");
    node.trouble = null;
    await one.service.maintain();
    expect(await rowOf(one, payment)).toMatchObject({ status: "void", failureReason: expect.stringMatching(/cancelled/) });
  }, 90_000);
});

describe("a search that is interrupted", () => {
  it.each<[string, (call: Call) => Failure]>([
    ["the provider limits requests", () => ({ error: { code: 429, message: "Your app has exceeded its compute units per second capacity" } })],
    ["the provider is down", () => ({ status: 503 })],
    ["the provider answers with events of somebody else", ({ params }) => ({ result: [{ address: USDG, topics: [params[0].topics[0][0], `0x${"00".repeat(12)}${"ab".repeat(20)}`, params[0].topics[2]], data: "0x", blockNumber: params[0].fromBlock, transactionHash: `0x${"cd".repeat(32)}`, transactionIndex: "0x0", blockHash: `0x${"ef".repeat(32)}`, logIndex: "0x0", removed: false }] })],
    ["the provider answers with events that a reorganization removed", ({ params }) => ({ result: [{ address: USDG, topics: params[0].topics.map((t: any) => (Array.isArray(t) ? t[0] : t)), data: "0x", blockNumber: params[0].fromBlock, transactionHash: `0x${"cd".repeat(32)}`, transactionIndex: "0x0", blockHash: `0x${"ef".repeat(32)}`, logIndex: "0x0", removed: true }] })],
    ["the provider hides the event", () => ({ result: [] })],
  ])("decides nothing while %s, tells the payer to retry with the same payment, and goes on afterwards", async (_, failure) => {
    const DATABASE_URL = database();
    let one = await start({ DATABASE_URL });
    const before = await held(treasury.address);
    const { payment } = await forgotten(one);
    await stop(one);
    await mine(20);
    one = await start({ DATABASE_URL });
    await sign(one, await fresh());
    node.trouble = (call) => (call.method === "eth_getLogs" ? failure(call) : null);
    const answer = await collect(one, payment);
    expect([502, 503]).toContain(answer.status);
    expect(answer.body.error.payment ?? answer.body.payment).toMatchObject({ status: "may_be_charged" });
    expect(["claimed", "prepared", "settling"]).toContain((await rowOf(one, payment)).status);
    node.trouble = null;
    expect((await collect(one, payment)).status).toBe(200);
    expect((await held(treasury.address)) - before).toBe(PRICE);
  }, 120_000);

  it("ends at once when the API stops, and the next start goes on", async () => {
    const DATABASE_URL = database();
    let one = await start({ DATABASE_URL });
    const { payment } = await forgotten(one);
    // Housekeeping searches for one like this as soon as the API starts.
    await one.store.db.update(one.store.t.payments).set({ status: "settling" } as never);
    await stop(one);
    await mine(1_000);
    node.reset();
    node.archive = false;
    // Hides the event, so that the search takes all 1,000 blocks: 30 seconds.
    node.trouble = ({ method, params }) => (method === "eth_getLogs" && BigInt(params[0].toBlock) - BigInt(params[0].fromBlock) < 10n ? { result: [] } : null);
    one = await start({ DATABASE_URL });
    await vi.waitFor(() => expect(count("eth_getLogs")).toBeGreaterThan(8), { timeout: 20_000 });
    const began = Date.now();
    await stop(one);
    expect(Date.now() - began).toBeLessThan(3_000);
    node.reset();
    one = await start({ DATABASE_URL });
    expect((await collect(one, payment)).status).toBe(200);
  }, 60_000);
});

describe("refunds by hand", () => {
  const refundsOf = (on: Api) => {
    const config = loadConfig({ NODE_ENV: "test", RPC_URL: node.url, X402_MODE: "single-operator", X402_PAY_TO: treasury.address }, { localChain: true });
    return new SingleRefunds(config, createChain(config.chain), on.store);
  };
  async function due(on: Api) {
    const payment = await unanswered(on);
    await mine(4);
    await on.service.maintain();
    const { id } = await rowOf(on, payment);
    await refundsOf(on).close(id);
    await on.service.maintain();
    expect((await rowOf(on, payment)).status).toBe("refund_due");
    return { id, payer: payment.payload.payload.authorization.from as string };
  }

  it("are prepared only after every block was searched, and an earlier transfer is found in any of them", async () => {
    const one = await start();
    const { id, payer } = await due(one);
    await mine(95);
    // Whatever goes wrong halfway, there is no answer, and so nothing to pay.
    let n = 0;
    node.trouble = ({ method }) => (method === "eth_getLogs" && ++n > 6 ? { status: 503 } : null);
    await expect(refundsOf(one).prepare(id)).rejects.toThrow(/could not be searched completely/);
    node.trouble = null;
    node.searches = [];
    const plan = await refundsOf(one).prepare(id);
    expect(plan).toMatchObject({ to: payer, units: "10000" });
    expect(searched().reduce((sum, { blocks }) => sum + blocks, 0n)).toBeGreaterThan(95n);
    const { transactionHash } = await chain.send("MockUSDG", "MockUSDG", USDG, "transfer", [payer, PRICE], treasury);
    await mine(37);
    await expect(refundsOf(one).prepare(id)).rejects.toThrow(new RegExp(`already sent this payer exactly this amount, in ${transactionHash}`));
    expect(await refundsOf(one).sent(id, transactionHash)).toMatchObject({ status: "refunded" });
  }, 90_000);

  it("are not prepared when somebody pays while the search is under way", async () => {
    const one = await start();
    const { id, payer } = await due(one);
    await mine(60);
    node.calls = [];
    // After two requests the search waits for the payment. Otherwise a slow machine could finish it before the payment is made.
    const refunds = refundsOf(one);
    const { client } = refunds.chain;
    const read = client.getContractEvents;
    let asked = 0;
    let goOn = () => {};
    const paid = new Promise<void>((resolve) => void (goOn = resolve));
    vi.spyOn(client, "getContractEvents").mockImplementation((async (range: Parameters<typeof read>[0]) => {
      if (++asked > 2) await paid;
      return read(range);
    }) as typeof read);
    const plan = refunds.prepare(id).then(() => null, (error: Error) => error.message);
    await vi.waitFor(() => expect(count("eth_getLogs")).toBeGreaterThan(1), { timeout: 10_000, interval: 20 });
    const { transactionHash } = await chain.send("MockUSDG", "MockUSDG", USDG, "transfer", [payer, PRICE], treasury);
    await mine(150);
    goOn();
    expect(await plan).toMatch(new RegExp(`already sent this payer exactly this amount, in ${transactionHash}`));
  }, 60_000);

  it("are not prepared when the last blocks changed during the search, or when it would take too many requests", async () => {
    const one = await start();
    const { id } = await due(one);
    let asked = 0;
    node.trouble = ({ id: number, method, params }) => (method === "eth_getBlockByNumber" && /^0x/.test(params[0]) && ++asked === 2 ? { result: { number: params[0], hash: `0x${"99".repeat(32)}`, timestamp: "0x1", transactions: [], id: number } } : null);
    await expect(refundsOf(one).prepare(id)).rejects.toThrow(/changed during the search/);
    node.trouble = null;
    // Stands in for 300,000 more blocks, which is 10 hours of the chain.
    const later = "0x493e0";
    node.trouble = ({ method, params }) =>
      method === "eth_blockNumber" ? { result: later } : method === "eth_getBlockByNumber" && params[0] === later ? { result: { number: later, hash: `0x${"77".repeat(32)}`, timestamp: "0x1", transactions: [] } } : null;
    await expect(refundsOf(one).prepare(id)).rejects.toThrow(/Use a provider that takes more/);
    // With one that does, for example for this command alone, it works.
    node.span = 9_000n;
    const { trouble } = node;
    node.trouble = (call) => (call.method === "eth_getLogs" && BigInt(call.params[0].toBlock) - BigInt(call.params[0].fromBlock) < 9_000n ? { result: [] } : trouble!(call));
    expect(await refundsOf(one).prepare(id)).toMatchObject({ units: "10000" });
  }, 90_000);
});
