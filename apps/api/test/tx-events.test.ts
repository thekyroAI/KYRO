import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { checkAttestation } from "@kyro/core";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { type Address, type Hex, createWalletClient, http, numberToHex, toEventSelector } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Api, type Chain, USDG, accounts, key, signPayment, startApi, startChain } from "./harness.js";

// Real transactions with many events, read through a provider that can be made to fail.
type Receipt = { logs: unknown[] };
let chain: Chain;
let free: Api;
let paid: Api;
let emitter: Address;
let provider: Awaited<ReturnType<typeof startProvider>>;
const treasury = privateKeyToAccount(key(77));

/** Passes everything on to the chain. `alter` changes receipts, and `cut` ends the connection in the middle of one. */
async function startProvider(rpcUrl: string) {
  const state: { alter: ((receipt: Receipt) => void) | null; cut: boolean } = { alter: null, cut: false };
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const answer = (await (await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: Buffer.concat(chunks) })).json()) as any;
    const receipts = [answer].flat().map((one) => one.result).filter((result) => result?.logsBloom && Array.isArray(result.logs)) as Receipt[];
    for (const receipt of receipts) state.alter?.(receipt);
    const body = JSON.stringify(answer);
    response.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    if (state.cut && receipts.length) return void response.write(body.slice(0, body.length / 2), () => response.destroy());
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { state, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => { server.closeAllConnections(); server.close(); } };
}

/** Emits Transfer(caller, i, i) for every i below the number it is called with. */
const TRANSFER = toEventSelector("event Transfer(address indexed from, address indexed to, uint256 value)");
const RUNTIME = `5f5b5f358114603957805f5280337f${TRANSFER.slice(2)}60205fa3600101600156` + "5b00";

beforeAll(async () => {
  chain = await startChain();
  provider = await startProvider(chain.rpcUrl);
  emitter = numberToHex(0xe417, { size: 20 });
  await chain.test.setCode({ address: emitter, bytecode: `0x${RUNTIME}` });
  free = await startApi({ RPC_URL: provider.url });
  paid = await startApi({ RPC_URL: provider.url, X402_ENFORCE: "true", X402_MODE: "single-operator", X402_PAY_TO: treasury.address, X402_FACILITATOR_PRIVATE_KEY: key(4), MAINTENANCE_INTERVAL_SECONDS: "30" });
}, 60_000);
beforeEach(() => void Object.assign(provider.state, { alter: null, cut: false }));
afterAll(async () => {
  await free?.close();
  await paid?.close();
  provider?.stop();
  chain?.stop();
}, 60_000);

async function emit(count: number): Promise<string> {
  const wallet = createWalletClient({ account: accounts.deployer, chain: chain.test.chain, transport: http(chain.rpcUrl) });
  const hash = await wallet.sendTransaction({ to: emitter, data: numberToHex(count, { size: 32 }), gas: 29_000_000n });
  const receipt = await chain.test.waitForTransactionReceipt({ hash });
  expect([receipt.status, receipt.logs.length]).toEqual(["success", count]);
  return `/v1/tx/decode?hash=${hash}`;
}
const get = async (api: Api, path: string, headers: Record<string, string> = {}) => {
  const response = await fetch(api.url + path, { headers });
  return { status: response.status, headers: response.headers, body: (await response.json()) as any };
};
const complete = async ({ status, body }: { status: number; body: any }, count: number, signer: string) => {
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  expect(await checkAttestation(body, signer)).toMatchObject({ valid: true, reason: null });
  expect(body.data.eventCount).toBe(count);
  expect(body.data.events.map((e: any) => e.args.value)).toEqual(Array.from({ length: count }, (_, i) => String(i)));
  expect(body.data.transfers.map((t: any) => t.rawValue)).toEqual(Array.from({ length: count }, (_, i) => String(i)));
  expect(body.validation).toMatchObject({ status: "passed", warnings: [], checks: expect.arrayContaining(["events_complete"]) });
};

describe("a transaction with many events", () => {
  it.each([3, 199, 200, 201, 650])("is answered with all %i of them, signed", async (count) => {
    await complete(await get(free, await emit(count)), count, accounts.oracle.address);
  });

  it("is not answered when the provider breaks off or leaves events out, and is once it works again", async () => {
    const path = await emit(450);
    const failed = async (change: Partial<typeof provider.state>) => {
      Object.assign(provider.state, { alter: null, cut: false }, change);
      const { status, body } = await get(free, path);
      expect(body).not.toHaveProperty("attestation");
      expect(body).not.toHaveProperty("data");
      return [status, body.error.code];
    };
    expect(await failed({ cut: true })).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
    expect(await failed({ alter: (r) => r.logs.splice(200) })).toEqual([502, "UPSTREAM_INVALID"]);
    expect(await failed({ alter: (r) => r.logs.splice(300, 1) })).toEqual([502, "UPSTREAM_INVALID"]);
    expect(await failed({ alter: (r) => r.logs.splice(300, 0, r.logs[299]) })).toEqual([502, "UPSTREAM_INVALID"]);
    Object.assign(provider.state, { alter: null, cut: false });
    await complete(await get(free, path), 450, accounts.oracle.address);
  });
});

describe("a paid lookup", () => {
  const balance = () => chain.read("MockUSDG", "MockUSDG", USDG, "balanceOf", [treasury.address]) as Promise<bigint>;
  async function payFor(path: string) {
    const refusal = await fetch(paid.url + path);
    expect(refusal.status).toBe(402);
    const { payload, retrievalNonce } = await signPayment(decodePaymentRequiredHeader(refusal.headers.get("payment-required") as string) as never);
    return { "payment-signature": encodePaymentSignatureHeader(payload), "x-kyro-retrieval-nonce": retrievalNonce as Hex };
  }

  it("charges nothing while the events are incomplete, and once for all of them", async () => {
    const path = await emit(450);
    const before = await balance();
    const headers = await payFor(path);
    provider.state.alter = (receipt) => { if (receipt.logs.length === 450) receipt.logs.splice(200); };
    const { status, body } = await get(paid, path, headers);
    expect([status, body.error.code]).toEqual([502, "UPSTREAM_INVALID"]);
    expect(await balance()).toBe(before);

    provider.state.alter = null;
    const answer = await get(paid, path, headers);
    await complete(answer, 450, accounts.oracle.address);
    expect(await balance()).toBe(before + 10_000n);
    // The same payment again brings the same signed answer.
    expect((await get(paid, path, headers)).body.data).toEqual(answer.body.data);
    expect(await balance()).toBe(before + 10_000n);
  });

  it("charges nothing for a transaction that has too many events for one answer", async () => {
    const path = await emit(9_000);
    const before = await balance();
    const { status, body } = await get(paid, path, await payFor(path));
    expect([status, body.error.code]).toEqual([413, "PAYLOAD_TOO_LARGE"]);
    expect(await balance()).toBe(before);
  });
});
