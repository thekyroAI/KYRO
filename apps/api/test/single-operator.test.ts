// One operator takes small payments alone: no witness, no keepers, and hard limits instead. The chain, the signatures and
// the settlements are real, on a local chain.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type CanonicalEnvelope, createChain, randomNonce, signAttestation, verifyDirectResponse } from "@kyro/core";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { eq } from "drizzle-orm";
import { type Hex, getAddress, parseEther, parseSignature, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type LoadOptions, loadConfig } from "../src/config.js";
import { SingleRefunds } from "../src/single-refunds.js";
import { type Api, type Chain, POSTGRES, USDG, accounts, key, onPostgres, postgresFor, signPayment, startApi, startChain } from "./harness.js";

const PRICE = 10_000n;
/** A daily limit of a single payment. */
const ROOM_FOR_ONE = { X402_MAX_PRICE: "0.01", PRICE_DEX: "0.01", X402_DAILY_CAP: "0.01" };
const { payer, stranger, deployer } = accounts;
/** Receives the payments and pays the refunds. An ordinary wallet here, a multisig in production. */
const treasury = privateKeyToAccount(key(77));
let chain: Chain;
let env: Record<string, string>;
let api: Api;
const files: string[] = [];
const database = () => {
  const file = join(tmpdir(), `kyro-single-${randomUUID()}.db`);
  files.push(file);
  return `file:${file}`;
};
const apis: Api[] = [];
const start = async (change: Record<string, string> = {}, logs?: string[]) => {
  const started = await startApi({ ...env, ...change }, logs && { write: (line) => void logs.push(line) });
  apis.push(started);
  return started;
};

beforeAll(async () => {
  chain = await startChain();
  await chain.test.setBalance({ address: treasury.address, value: 10n ** 20n });
  env = { RPC_URL: chain.rpcUrl, X402_ENFORCE: "true", X402_MODE: "single-operator", X402_PAY_TO: treasury.address, X402_FACILITATOR_PRIVATE_KEY: key(4), TIER_RATE_LIMITS: "1000,1001,1002,1003", MAINTENANCE_INTERVAL_SECONDS: "30" };
  api = await start();
}, 60_000);
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  for (const one of apis) await one.close().catch(() => {});
  chain?.stop();
  for (const file of files) for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
});

const path = (address: string = USDG) => `/v1/wallet/state?address=${address}`;
const held = (address: string) => chain.read("MockUSDG", "MockUSDG", USDG, "balanceOf", [address]) as Promise<bigint>;
const fresh = async (units = 1_000_000n) => {
  const account = privateKeyToAccount(generatePrivateKey());
  await chain.send("MockUSDG", "MockUSDG", USDG, "mint", [account.address, units]);
  return account;
};
const termsOf = async (on: Api, where = path()) => {
  const response = await fetch(on.url + where);
  expect(response.status, await response.clone().text()).toBe(402);
  return decodePaymentRequiredHeader(response.headers.get("payment-required") as string);
};
const headersOf = ({ payload, retrievalNonce }: { payload: any; retrievalNonce: Hex }) => ({ "payment-signature": encodePaymentSignatureHeader(payload), "x-kyro-retrieval-nonce": retrievalNonce as string });
async function sign(on: Api, from: Parameters<typeof signPayment>[1] = payer, where = path(), seconds?: number) {
  const signed = await signPayment(await termsOf(on, where), from, seconds);
  return { ...signed, headers: headersOf(signed), nonce: signed.payload.payload.authorization.nonce as Hex };
}
/** Changes the lowest bit of s, so it is never the same signature, nor another way to write it. */
const damaged = (signature: Hex) => `${signature.slice(0, -3)}${(Number.parseInt(signature.at(-3) as string, 16) ^ 1).toString(16)}${signature.slice(-2)}` as Hex;
const codeOf = async (response: Response) => [response.status, ((await response.json()) as any).error?.code];
const rows = async (on: Api) => on.store.db.select().from(on.store.t.payments);
const rowOf = async (on: Api, nonce: Hex) => (await rows(on)).find((row) => row.authorizationNonce === nonce)!;
const submit = ({ payload: { payload: { authorization: a, signature } } }: { payload: any }) =>
  chain.send("MockUSDG", "MockUSDG", USDG, "transferWithAuthorization", [a.from, a.to, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, signature], stranger);
/** Makes everything so far final, and lets the API look. */
const settle = async (on: Api) => {
  await chain.test.mine({ blocks: 4 });
  await on.service.maintain();
};
/** A payment that was taken while no response could be made for it. */
async function unanswered(on: Api, from = payer) {
  const payment = await sign(on, from);
  const save = vi.spyOn(on.store, "saveCandidate").mockRejectedValue(new Error("disk full"));
  const response = await fetch(on.url + path(), { headers: payment.headers });
  save.mockRestore();
  expect(await codeOf(response)).toEqual([502, "PAYMENT_ERROR"]);
  return { ...payment, row: await rowOf(on, payment.nonce) };
}
const refundsOf = (on: Api, change: Record<string, string> = {}) => {
  const config = loadConfig({ NODE_ENV: "test", RPC_URL: chain.rpcUrl, X402_MODE: "single-operator", X402_PAY_TO: treasury.address, ...change }, { localChain: true });
  return new SingleRefunds(config, createChain(config.chain), on.store);
};
const payBack = async (to: string, units: bigint, from = treasury) => (await chain.send("MockUSDG", "MockUSDG", USDG, "transfer", [to, units], from)).transactionHash;

describe("starting with a single operator", () => {
  const secret = (digit: string) => `0x${digit.repeat(64)}`;
  const valid: Record<string, string | undefined> = {
    NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL: "https://node.example.com/k", PUBLIC_API_URL: "https://pay.example.com", CORS_ORIGINS: "https://example.com", CLIENT_IP_HEADER: "x-real-ip",
    X402_ENFORCE: "true", X402_MODE: "single-operator", X402_PAY_TO: `0x${"5".repeat(40)}`, X402_FACILITATOR_PRIVATE_KEY: secret("6"), ORACLE_PRIVATE_KEY: secret("2"), FREE_SIGNER_PRIVATE_KEY: secret("4"),
    DATABASE_URL: "postgres://api:pw@db.example.com/kyro?sslmode=verify-full",
  };
  const refusal = (change: Record<string, string | undefined> = {}, options: LoadOptions = { serves: "deployment" }) => {
    try {
      loadConfig({ ...valid, ...change }, options);
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("works in production without a witness and keepers, at the approved prices and limits", () => {
    expect(refusal()).toBeNull();
    const { prices, single } = loadConfig(valid);
    expect(prices).toEqual({ "/v1/normalize": 10_000n, "/v1/quote": 10_000n, "/v1/dex/liquidity": 20_000n, "/v1/wallet/state": 10_000n, "/v1/tx/decode": 10_000n });
    expect(single).toEqual({ paused: false, maxPrice: 20_000n, dailyCap: 5_000_000n, minGas: parseEther("0.0005") });
    // An empty value is no value.
    expect(loadConfig({ ...valid, PRICE_QUOTE: "" }).prices["/v1/quote"]).toBe(10_000n);
  });
  it.each([undefined, "", "full"])("does not happen by itself: with X402_MODE=%s both are still required", (X402_MODE) => {
    const why = refusal({ X402_MODE });
    expect(why).toMatch(/KEEPER_URLS: required in production/);
    expect(why).toMatch(/WITNESS_DATABASE_URL: required in production/);
    expect(why?.split("\n")).toHaveLength(3); // Nothing else is wrong.
  });
  it("never offers what holds Chainlink data, and no setting changes that", () => {
    const off = ["/v1/quote", "/v1/dex/liquidity"];
    expect(loadConfig(valid).disabled).toEqual(off);
    expect(loadConfig({ ...valid, PRICE_QUOTE: "0.02", PRICE_DEX: "0.01", X402_PAUSED: "true" }).disabled).toEqual(off);
  });
  it("leaves the prices of every other installation alone", () => {
    const { prices, single, disabled } = loadConfig({ NODE_ENV: "test" }, { localChain: true });
    expect(disabled).toEqual([]);
    expect([single, prices["/v1/quote"], prices["/v1/dex/liquidity"], prices["/v1/wallet/state"]]).toEqual([null, 5_000n, 5_000n, 2_000n]);
  });
  it.each<[string, Record<string, string | undefined>, RegExp]>([
    ["another mode", { X402_MODE: "single" }, /X402_MODE/],
    ["half of the full design", { KEEPER_URLS: "https://one.example.net,https://two.example.org" }, /KEEPER_URLS: must be empty/],
    ["a witness", { WITNESS_DATABASE_URL: "postgres://api:b@w.example.org/kyro?sslmode=verify-full", OPERATOR_LIST: `1:${secret("1")}` }, /WITNESS_DATABASE_URL: must be empty/],
    ["a hosted facilitator", { X402_FACILITATOR_PRIVATE_KEY: undefined, X402_FACILITATOR_URL: "https://f.example.com" }, /X402_FACILITATOR_URL and X402_FACILITATOR_TOKEN: must be empty/],
    ["no gas wallet", { X402_FACILITATOR_PRIVATE_KEY: undefined }, /X402_FACILITATOR_PRIVATE_KEY/],
    ["no receiving wallet", { X402_PAY_TO: undefined }, /X402_PAY_TO: required/],
    ["no key for paid responses", { ORACLE_PRIVATE_KEY: undefined }, /ORACLE_PRIVATE_KEY/],
    ["no key for free responses", { FREE_SIGNER_PRIVATE_KEY: undefined }, /FREE_SIGNER_PRIVATE_KEY/],
    ["one key for both", { FREE_SIGNER_PRIVATE_KEY: secret("2") }, /ORACLE_PRIVATE_KEY|FREE_SIGNER_PRIVATE_KEY/],
    ["the gas wallet's key for signing", { X402_FACILITATOR_PRIVATE_KEY: secret("2") }, /ORACLE_PRIVATE_KEY: must be a key of its own/],
    ["the gas wallet receiving the payments", { X402_PAY_TO: privateKeyToAccount(secret("6") as Hex).address }, /X402_PAY_TO: must not be the wallet of X402_FACILITATOR_PRIVATE_KEY/],
    ["a database in a file", { DATABASE_URL: "file:kyro.db" }, /DATABASE_URL: must be Postgres/],
    ["an unencrypted database", { DATABASE_URL: "postgres://api:pw@db.example.com/kyro" }, /DATABASE_URL/],
    ["the public provider of the chain", { RPC_URL: "https://rpc.mainnet.chain.robinhood.com" }, /RPC_URL/],
    ["a second provider for reads", { RPC_URL_FALLBACK: "https://other.example.com" }, /RPC_URL_FALLBACK: must be empty/],
    ["no way to tell callers apart", { CLIENT_IP_HEADER: undefined }, /CLIENT_IP_HEADER or TRUST_PROXY_HOPS/],
    ["another mode than production", { NODE_ENV: "development" }, /NODE_ENV: must be set to production/],
    ["rare maintenance", { MAINTENANCE_INTERVAL_SECONDS: "60" }, /MAINTENANCE_INTERVAL_SECONDS/],
    ["a price over the maximum", { PRICE_DEX: "0.03" }, /PRICE_DEX: is over X402_MAX_PRICE/],
    ["a maximum over the ceiling", { X402_MAX_PRICE: "0.06" }, /X402_MAX_PRICE: cannot be over 0.05/],
    ["a daily limit over the ceiling", { X402_DAILY_CAP: "25.000001" }, /X402_DAILY_CAP: cannot be over 25/],
    ["a daily limit below one payment", { X402_DAILY_CAP: "0.01" }, /X402_DAILY_CAP: must be at least X402_MAX_PRICE/],
    ["no reserve of gas", { X402_MIN_GAS_ETH: "0" }, /X402_MIN_GAS_ETH: must be at least 0.0001/],
  ])("is refused with %s", (_, change, why) => {
    const refused = refusal(change);
    expect(refused).toMatch(why);
    for (const digit of "246") expect(refused).not.toContain(secret(digit));
  });
  it("refuses X402_PAUSED anywhere else, where it would do nothing", () => {
    expect(refusal({ X402_MODE: "full", X402_PAUSED: "true" })).toMatch(/X402_PAUSED: only for/);
  });
});

describe("a payment", () => {
  it("is settled, answered, and shown to be paid by the chain", async () => {
    const before = await held(treasury.address);
    const payment = await sign(api);
    const response = await fetch(api.url + path(), { headers: payment.headers });
    const envelope = (await response.json()) as CanonicalEnvelope;
    expect(response.status, JSON.stringify(envelope)).toBe(200);
    expect(await held(treasury.address)).toBe(before + PRICE);

    const verify = async (body: unknown) => ((await (await fetch(`${api.url}/v1/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as any).standing;
    expect(await verify({ envelope })).toMatchObject({ status: "valid", reason: null });
    // The caller cannot choose who counts as Kyro.
    const thief = privateKeyToAccount(generatePrivateKey());
    const { signature: _, ...rest } = envelope.attestation;
    const forged = { ...envelope, attestation: await signAttestation(envelope.endpoint, { ...rest, signer: thief.address }, thief) };
    expect((await verify({ envelope: forged, expectedSigner: thief.address })).status).not.toBe("valid");
    // Nor does our own signature count for a response that we never recorded, or without a payment on the chain.
    const invented = { ...envelope, attestation: await signAttestation(envelope.endpoint, { ...rest, nonce: randomNonce() }, accounts.oracle) };
    expect(await verify({ envelope: invented })).toMatchObject({ status: "payment not verified", reason: "This API has no record of this response" });

    // What a client finds out alone.
    const trusted = { chainId: 4663, asset: USDG, payTo: treasury.address, signer: accounts.oracle.address, payer: payer.address, amount: PRICE, confirmations: 1 };
    const check = (terms: Partial<typeof trusted> = {}, body: unknown = envelope) => verifyDirectResponse(body, chain.test as never, { ...trusted, ...terms });
    expect(await check()).toMatchObject({ status: "valid", expired: false });
    expect(await check({ confirmations: 1000 })).toMatchObject({ status: "payment not verified", reason: expect.stringMatching(/of 1000 confirmations/) });
    for (const wrong of [{ payTo: stranger.address }, { payer: stranger.address }, { amount: 1n }, { asset: chain.stakeToken }] as const) expect((await check(wrong)).status).toBe("payment not verified");
    expect((await check({ signer: stranger.address })).status).toBe("invalid");
    expect((await check({}, { ...envelope, data: {} })).status).toBe("invalid");
    expect((await check({}, { ...envelope, attestation: await signAttestation(envelope.endpoint, { ...rest, paymentTransactionHash: toHex(9n, { size: 32 }) }, accounts.oracle) })).status).toBe("payment not verified");
    expect((await verifyDirectResponse(envelope, { ...chain.test, getChainId: async () => 1 } as never, trusted)).status).toBe("payment not verified");
    expect((await verifyDirectResponse(envelope, { ...chain.test, getTransactionReceipt: async () => Promise.reject(new Error("down")) } as never, trusted)).status).toBe("payment not verified");
  });

  it("says what this installation is, and tells clients how to check it", async () => {
    const info = (await (await fetch(`${api.url}/v1/oracle/info`)).json()) as any;
    expect(info.payments).toMatchObject({ enforced: true, mode: "single-operator", keepers: null, operatorList: null, limits: { paused: false, perPayment: { decimal: "0.02" }, per24Hours: { decimal: "5" } } });
    const guide = await (await fetch(`${api.url}/llms.txt`)).text();
    expect(guide).toMatch(/run by one operator, without keepers/);
    expect(guide).not.toMatch(/Both keepers have it|verifyPaidResponse/);
    expect((await fetch(`${api.url}/v1/operators`)).status).toBe(404);
  });

  it("is charged once, and brings the same bytes again, however often and how fast it is sent", async () => {
    const from = await fresh();
    const payment = await sign(api, from);
    const racing = await Promise.all(Array.from({ length: 8 }, () => fetch(api.url + path(), { headers: payment.headers })));
    const texts = await Promise.all(racing.map(async (r) => [r.status, await r.text()] as const));
    expect(texts.every(([status]) => status === 200 || status === 409)).toBe(true);
    const good = texts.filter(([status]) => status === 200).map(([, text]) => text);
    const again = await (await fetch(api.url + path(), { headers: payment.headers })).text();
    expect(new Set([...good, again]).size).toBe(1);
    expect(await held(from.address)).toBe(1_000_000n - PRICE);
    expect((await rows(api)).filter((row) => row.payer === from.address)).toHaveLength(1);
  });

  it("cannot be used for another request, by somebody else, or for another deployment", async () => {
    const payment = await sign(api, await fresh());
    expect((await fetch(api.url + path(), { headers: payment.headers })).status).toBe(200);
    expect(await codeOf(await fetch(api.url + path(stranger.address), { headers: payment.headers }))).toEqual([403, "PAYMENT_MISMATCH"]);
    expect(await codeOf(await fetch(api.url + path(), { headers: { ...payment.headers, "x-kyro-retrieval-nonce": randomNonce() } }))).toEqual([403, "PAYMENT_MISMATCH"]);
    const other = await start();
    const unused = await sign(api, await fresh());
    expect((await fetch(other.url + path(), { headers: unused.headers })).status).toBe(402);
    expect(await codeOf(await fetch(other.url + path(), { headers: payment.headers }))).toEqual([409, "PAYMENT_HELD"]);
    expect(await rows(other)).toHaveLength(0);
  });

  it("has another signature after it was damaged, however the genuine one ends", async () => {
    const genuine = (await sign(api)).payload.payload.signature as Hex;
    const order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    // One in 512 ends in aa1b, which is what this used to be changed to.
    const endings = ["aa1b", ...Array.from({ length: 16 }, (_, digit) => [`${digit.toString(16)}1b`, `${digit.toString(16)}1c`]).flat()];
    for (const signature of [genuine, ...endings.map((end) => `${genuine.slice(0, -end.length)}${end}` as Hex)]) {
      const [before, after] = [parseSignature(signature), parseSignature(damaged(signature))];
      expect(after.s, signature).not.toBe(before.s);
      expect(BigInt(after.s), signature).not.toBe(order - BigInt(before.s));
      expect({ ...after, s: before.s }, signature).toEqual(before);
    }
  });

  it("is refused without a charge or a record if the authorization is not in order", async () => {
    const from = await fresh();
    const good = await sign(api, from);
    const before = [await held(treasury.address), (await rows(api)).length];
    const change = (edit: (authorization: any, inner: any) => void) => {
      const payload = structuredClone(good.payload);
      edit(payload.payload.authorization, payload.payload);
      return { ...good.headers, "payment-signature": encodePaymentSignatureHeader(payload) };
    };
    const bad = {
      signature: change((_, inner) => (inner.signature = damaged(inner.signature))), amount: change((a) => (a.value = "1")), recipient: change((a) => (a.to = stranger.address)),
      payer: change((a) => (a.from = stranger.address)), nonce: change((a) => (a.nonce = randomNonce())), expiry: change((a) => (a.validBefore = "9999999999")),
    };
    for (const [name, headers] of Object.entries(bad)) expect((await fetch(api.url + path(), { headers })).status, name).toBe(402);
    expect((await fetch(api.url + path(), { headers: { ...good.headers, "payment-signature": "bm90IGpzb24=" } })).status).toBe(400);
    const poor = await sign(api, privateKeyToAccount(generatePrivateKey()));
    expect((await fetch(api.url + path(), { headers: poor.headers })).status).toBe(402);
    expect([await held(treasury.address), (await rows(api)).length]).toEqual(before);
    // The good one still works.
    expect((await fetch(api.url + path(), { headers: good.headers })).status).toBe(200);
  });

  it("that could not be submitted is not lost: the same one completes later, once", async () => {
    const from = await fresh();
    const one = await start();
    const payment = await sign(one, from);
    // The gas wallet runs dry between the offer and the settlement.
    const balance = await chain.test.getBalance({ address: accounts.facilitator.address });
    const real = one.store.markSettling.bind(one.store);
    const dry = vi.spyOn(one.store, "markSettling").mockImplementation(async (id) => {
      await chain.test.setBalance({ address: accounts.facilitator.address, value: 1n });
      return real(id);
    });
    const failed = await fetch(one.url + path(), { headers: payment.headers });
    const body = (await failed.json()) as any;
    expect([failed.status, body.error.code, body.payment.status]).toEqual([502, "PAYMENT_ERROR", "not_submitted"]);
    expect(await held(from.address)).toBe(1_000_000n);
    dry.mockRestore();
    await chain.test.setBalance({ address: accounts.facilitator.address, value: balance });
    const done = await fetch(one.url + path(), { headers: payment.headers });
    expect(done.status, await done.clone().text()).toBe(200);
    expect(await held(from.address)).toBe(1_000_000n - PRICE);
  });

  it("survives a restart at every step, with one charge and one response", async () => {
    const DATABASE_URL = database();
    const from = await fresh();
    let one = await start({ DATABASE_URL });
    const payment = await sign(one, from);
    // Right after a start the API looks at open payments itself, and says "retry shortly" while it does.
    const ask = () => vi.waitFor(async () => {
      const response = await fetch(one.url + path(), { headers: payment.headers });
      expect(response.status).not.toBe(409);
      return response;
    }, 4_000);
    const restart = async () => {
      vi.restoreAllMocks();
      await one.close();
      one = await start({ DATABASE_URL });
    };
    // Stops before the charge, after the charge, and while the signed response is being saved.
    vi.spyOn(one.store, "markSettling").mockRejectedValue(new Error("crash"));
    expect((await ask()).status).toBe(502);
    expect(await held(from.address)).toBe(1_000_000n);
    await restart();
    vi.spyOn(one.store, "markSettled").mockRejectedValue(new Error("crash"));
    expect((await ask()).status).toBe(502);
    expect(await held(from.address)).toBe(1_000_000n - PRICE);
    await restart();
    vi.spyOn(one.store, "recordSigned").mockRejectedValue(new Error("crash"));
    expect((await ask()).status).toBe(502);
    await restart();
    const first = await ask();
    const text = await first.text();
    expect(first.status, text).toBe(200);
    await restart();
    expect(await (await ask()).text()).toBe(text);
    expect(await held(from.address)).toBe(1_000_000n - PRICE);
  });

  it("after an old copy of the database was restored: no second charge, and the response is made again, which is the accepted risk M11", async () => {
    const DATABASE_URL = database();
    const from = await fresh();
    let one = await start({ DATABASE_URL });
    await one.store.deployment();
    const backup = database();
    if (POSTGRES) {
      await one.close();
      const [{ name: from }, { name: to }] = [await postgresFor(DATABASE_URL), await postgresFor(backup)];
      await onPostgres(async (client) => {
        await client.query(`DROP DATABASE ${to}`);
        await client.query(`CREATE DATABASE ${to} TEMPLATE ${from}`);
      });
      one = await start({ DATABASE_URL });
    } else await one.store.db.run(`VACUUM INTO '${backup.slice(5)}'` as never);
    const payment = await sign(one, from);
    const first = (await (await fetch(one.url + path(), { headers: payment.headers })).json()) as CanonicalEnvelope;
    await one.close();
    one = await start({ DATABASE_URL: backup });
    expect(await rows(one)).toHaveLength(0);
    // Somebody else's copy of it, without the secret, gets nothing.
    expect((await fetch(one.url + path(), { headers: { ...payment.headers, "x-kyro-retrieval-nonce": randomNonce() } })).status).toBe(409);
    const second = await fetch(one.url + path(), { headers: payment.headers });
    const envelope = (await second.json()) as CanonicalEnvelope;
    expect(second.status, JSON.stringify(envelope)).toBe(200);
    expect(await held(from.address)).toBe(1_000_000n - PRICE);
    expect(envelope.attestation.paymentTransactionHash).toBe(first.attestation.paymentTransactionHash);
    expect(envelope.attestation.nonce).not.toBe(first.attestation.nonce);
  });
});

describe("an endpoint that is not offered", () => {
  const OFF = [`/v1/quote?symbol=AAPL`, `/v1/dex/liquidity?token=${USDG}`];
  const TOOLS = [["kyro_stock_quote", { symbol: "AAPL" }], ["kyro_dex_liquidity", { token: USDG }]] as const;
  const rpcCall = async (on: Api, method: string, params: object) =>
    ((await (await fetch(`${on.url}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()) as any).result;

  it.each(OFF)("asks for no payment and takes none: %s", async (where) => {
    const from = await fresh();
    const before = (await rows(api)).length;
    // Also under /api, with input that would be refused, and with a payment that cannot be read.
    for (const [url, headers] of [[where, {}], [`/api${where}`, {}], [where.split("?")[0], {}], [where, { "payment-signature": "nonsense" }]] as [string, Record<string, string>][]) {
      const response = await fetch(api.url + url, { headers });
      expect(response.headers.get("payment-required")).toBeNull();
      const body = (await response.json()) as any;
      if (headers["payment-signature"]) expect(response.status).toBe(400);
      else expect([response.status, body.error.code]).toEqual([404, "NOT_FOUND"]);
      expect(body).not.toHaveProperty("accepts");
    }
    // A good payment, made from the terms of an endpoint that is offered.
    const payment = await sign(api, from);
    const refused = await fetch(api.url + where, { headers: payment.headers });
    expect([refused.status, refused.headers.get("payment-required"), refused.headers.get("payment-response")]).toEqual([404, null, null]);
    expect((await refused.json()) as any).toMatchObject({ error: { code: "NOT_FOUND" }, payment: { status: "not_submitted" } });
    expect((await rows(api)).length).toBe(before);
    expect(await held(from.address)).toBe(1_000_000n);
    // It was not used up.
    expect((await fetch(api.url + path(), { headers: payment.headers })).status).toBe(200);
    expect(await held(from.address)).toBe(1_000_000n - PRICE);
  });

  it.each(TOOLS)("is no tool over MCP either, with or without a payment: %s", async (name, args) => {
    const from = await fresh();
    const before = (await rows(api)).length;
    expect((await rpcCall(api, "tools/list", {})).tools.map((tool: any) => tool.name).sort()).toEqual(["kyro_normalize", "kyro_oracle_info", "kyro_tx_decode", "kyro_verify_receipt", "kyro_wallet_state"]);
    const { payload, retrievalNonce } = await sign(api, from);
    for (const _meta of [{}, { "x402/payment": payload, "kyro/retrieval-nonce": retrievalNonce }]) {
      const result = await rpcCall(api, "tools/call", { name, arguments: args, _meta });
      expect(result.isError).toBe(true);
      expect(result).not.toHaveProperty("structuredContent");
      expect(JSON.parse(result.content[0].text).error.code).toBe("NOT_FOUND");
    }
    expect((await rows(api)).length).toBe(before);
    expect(await held(from.address)).toBe(1_000_000n);
  });

  it("is not listed, and the other three cost 0.01 each", async () => {
    const info = (await (await fetch(`${api.url}/v1/oracle/info`)).json()) as any;
    expect(info.endpoints.map((e: any) => [e.path, e.price.decimal])).toEqual([["/v1/normalize", "0.01"], ["/v1/wallet/state", "0.01"], ["/v1/tx/decode", "0.01"]]);
    expect([info.sources.quotes, info.sources.equitiesWithFeeds, info.sources.dex]).toEqual([null, [], null]);
    // The shared format of responses, under `components`, still names every endpoint, because /v1/verify checks responses of any Kyro.
    const { paths } = (await (await fetch(`${api.url}/openapi.json`)).json()) as any;
    expect(Object.keys(paths).filter((one) => paths[one].post?.["x-price-usdg"] ?? paths[one].get?.["x-price-usdg"])).toEqual(["/v1/normalize", "/v1/wallet/state", "/v1/tx/decode"]);
    for (const text of [JSON.stringify(paths), await (await fetch(`${api.url}/llms.txt`)).text()]) expect(text).not.toMatch(/\/v1\/quote|\/v1\/dex|kyro_stock_quote|kyro_dex_liquidity|chainlink|stock quote/i);
    const normalize = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ format: "json", content: "[{\"a\":1}]" }) };
    for (const [where, init] of [[path(), {}], [`/v1/tx/decode?hash=0x${"1".repeat(64)}`, {}], ["/v1/normalize", normalize]] as [string, RequestInit][]) {
      const response = await fetch(api.url + where, init);
      expect(response.status).toBe(402);
      expect(decodePaymentRequiredHeader(response.headers.get("payment-required") as string).accepts.map((terms: any) => terms.amount)).toEqual(["10000"]);
    }
  });

  it("stays off while payments are paused", async () => {
    const one = await start({ X402_PAUSED: "true" });
    for (const where of OFF) expect(await codeOf(await fetch(one.url + where))).toEqual([404, "NOT_FOUND"]);
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
  });
});

describe("the limits", () => {
  it("stop offers and payments at the daily limit, and still finish what is on record", async () => {
    const from = await fresh();
    const logs: string[] = [];
    const one = await start({ X402_MAX_PRICE: "0.02", X402_DAILY_CAP: "0.03", LOG_LEVEL: "warn" }, logs);
    const [a, b, c, d] = [await sign(one, from), await sign(one, from), await sign(one, from), await sign(one, from)];
    for (const { headers } of [a, b, c]) expect((await fetch(one.url + path(), { headers })).status).toBe(200);
    const refused = await fetch(one.url + path(), { headers: d.headers });
    const body = (await refused.json()) as any;
    expect([refused.status, body.error.code, body.payment.status, refused.headers.get("retry-after")]).toEqual([503, "PAYMENTS_PAUSED", "not_submitted", "600"]);
    // Nobody is asked to sign what would be refused.
    const unpaid = await fetch(one.url + path());
    expect(unpaid.headers.get("payment-required")).toBeNull();
    expect(await codeOf(unpaid)).toEqual([503, "PAYMENTS_PAUSED"]);
    expect(((await (await fetch(`${one.url}/health`)).json()) as any)).toMatchObject({ status: "degraded", payments: "paused" });
    expect(await held(from.address)).toBe(1_000_000n - 3n * PRICE);
    expect((await fetch(one.url + path(), { headers: a.headers })).status).toBe(200);
    // The operator is told once.
    await one.service.maintain();
    await one.service.maintain();
    expect(logs.filter((line) => line.includes("new payments are paused"))).toHaveLength(1);
    // A day later there is room again.
    await one.store.db.update(one.store.t.payments).set({ createdAt: Date.now() - 24 * 3_600_000 - 1000 });
    expect((await fetch(one.url + path(), { headers: d.headers })).status).toBe(200);
    await one.service.maintain();
    expect(logs.filter((line) => line.includes("new payments are taken again"))).toHaveLength(1);
  });

  it("are not exceeded by payments that arrive together", async () => {
    const one = await start({ X402_DAILY_CAP: "0.03" });
    const payments = [];
    for (let i = 0; i < 10; i++) payments.push(await sign(one, await fresh()));
    const before = await held(treasury.address);
    const answers = await Promise.all(payments.map(({ headers }) => fetch(one.url + path(), { headers })));
    const taken = (await held(treasury.address)) - before;
    expect(taken).toBeLessThanOrEqual(30_000n);
    expect(BigInt(answers.filter((r) => r.status === 200).length) * PRICE).toBe(taken);
    expect(answers.every((r) => [200, 503].includes(r.status))).toBe(true);
    // They do not refuse each other while there is room, and those that gave up take none.
    expect(taken).toBe(30_000n);
    expect(await one.store.takenSince(0)).toBe(taken);
  });

  it("do not count a payment that was never submitted, and forget it once it has expired", async () => {
    const one = await start({ ...ROOM_FOR_ONE });
    const from = await fresh();
    const [failing, next] = [await sign(one, from, path(), 60), await sign(one, from)];
    const read = vi.spyOn(one.service.chain.client, "multicall").mockRejectedValue(new Error("source down"));
    const block = vi.spyOn(one.service.chain.client, "getBalance").mockRejectedValue(new Error("source down"));
    expect((await fetch(one.url + path(), { headers: failing.headers })).status).toBeGreaterThanOrEqual(500);
    read.mockRestore();
    block.mockRestore();
    // No response, no charge. It stays on record, because whoever has seen it could still submit it.
    expect((await rowOf(one, failing.nonce)).status).toBe("claimed");
    expect(await one.store.takenSince(0)).toBe(0n);
    expect((await fetch(one.url + path(), { headers: next.headers })).status).toBe(200);
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
    await chain.test.increaseTime({ seconds: 61 });
    await settle(one);
    expect(await rowOf(one, failing.nonce)).toBeUndefined();
    expect(await one.store.takenSince(0)).toBe(PRICE);
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
  });

  it("stop new payments while the gas wallet is low, and before it is empty", async () => {
    const wallet = accounts.facilitator.address;
    const balance = await chain.test.getBalance({ address: wallet });
    try {
      const one = await start({ X402_MIN_GAS_ETH: "0.05" });
      const kept = await sign(one, await fresh());
      await chain.test.setBalance({ address: wallet, value: parseEther("0.049") });
      const two = await start({ X402_MIN_GAS_ETH: "0.05" });
      expect(await codeOf(await fetch(two.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
      expect(((await (await fetch(`${two.url}/health`)).json()) as any).payments).toBe("paused");
      expect(await rows(two)).toHaveLength(0);
      // One that is on record already is finished, for which the reserve is there.
      const claimed = vi.spyOn(one.service.payments, "assertOpen").mockResolvedValue();
      expect((await fetch(one.url + path(), { headers: kept.headers })).status).toBe(200);
      claimed.mockRestore();
      // Whatever the setting says, there has to be enough for several settlements at the present fee.
      const { maxFeePerGas } = await chain.test.estimateFeesPerGas();
      await chain.test.setBalance({ address: wallet, value: maxFeePerGas * 250_000n * 9n });
      const three = await start({ X402_MIN_GAS_ETH: "0.0001" });
      expect(await codeOf(await fetch(three.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
      await chain.test.setBalance({ address: wallet, value: balance });
      expect((await fetch(two.url + path())).status).toBe(402);
    } finally {
      await chain.test.setBalance({ address: wallet, value: balance });
    }
  });

  it("let the operator pause new payments, while old ones are finished and collected", async () => {
    const DATABASE_URL = database();
    let one = await start({ DATABASE_URL });
    const [done, open] = [await sign(one, await fresh()), await unanswered(one)];
    const text = await (await fetch(one.url + path(), { headers: done.headers })).text();
    const late = await sign(one, await fresh());
    await one.close();
    one = await start({ DATABASE_URL, X402_PAUSED: "true" });
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
    expect(await codeOf(await fetch(one.url + path(), { headers: late.headers }))).toEqual([503, "PAYMENTS_PAUSED"]);
    expect(await (await fetch(one.url + path(), { headers: done.headers })).text()).toBe(text);
    // Right after a start the API looks at open payments itself, and says "retry shortly" while it does. Nothing else is waited for.
    const collected = await vi.waitFor(async () => {
      const response = await fetch(one.url + path(), { headers: open.headers });
      if (response.status === 409) expect(await codeOf(response)).not.toEqual([409, "PAYMENT_IN_PROGRESS"]);
      return response;
    }, 4_000);
    expect(collected.status).toBe(200);
    // Taken by somebody else in the meantime: the money is in, so the payer gets what it bought.
    await submit(late);
    expect((await fetch(one.url + path(), { headers: late.headers })).status).toBe(200);
  });

  it("offer nothing with a provider that cannot find a payment again", async () => {
    const one = await start();
    const { client } = one.service.chain;
    const ask = client.request;
    // Then 9,000 blocks would take 9,000 requests. One that takes 10 blocks is fine: see provider-limits.test.ts.
    vi.spyOn(client, "request").mockImplementation(((call: any) => (call.method !== "eth_getLogs" || call.params[0].fromBlock === call.params[0].toBlock ? ask(call) : Promise.reject(new Error("eth_getLogs is limited to a 1 block range")))) as never);
    const refused = await fetch(one.url + path());
    expect([refused.status, ((await refused.json()) as any).error.message]).toEqual([503, expect.stringMatching(/cannot search 9000 blocks/)]);
    expect(((await (await fetch(`${one.url}/health`)).json()) as any).payments).toBe("unavailable");
  });
});

describe("a payment without an answer", () => {
  it("is reported, given up, paid back by hand and recorded, and only once", async () => {
    const from = await fresh();
    const { row, headers } = await unanswered(api, from);
    const refunds = refundsOf(api);
    const reported = async () => (await refunds.report()).find(({ id }) => id === row.id)!;
    expect(await reported()).toMatchObject({ status: "settled", units: "10000", refundTo: from.address, receivedBy: treasury.address, final: false, refund: null });
    await expect(refunds.close(row.id)).rejects.toThrow(/finalized block/);
    await settle(api);
    expect((await reported()).next).toMatch(/can still collect it.*close/);
    await expect(refunds.prepare(row.id)).rejects.toThrow(/Close it first/);
    await refunds.close(row.id);
    await settle(api);
    expect(await reported()).toMatchObject({ status: "refund_due", next: "prepare" });
    expect(await codeOf(await fetch(api.url + path(), { headers }))).toEqual([410, "REFUND_DUE"]);
    await expect(refunds.sent(row.id, row.transactionHash as Hex)).rejects.toThrow(/not prepared/);

    const plan = await refunds.prepare(row.id);
    expect(plan).toMatchObject({ from: treasury.address, token: USDG, to: from.address, units: "10000", transaction: { to: USDG, value: "0" } });
    expect(await refunds.prepare(row.id)).toEqual(plan); // Nothing was sent yet.
    // Transfers that are not this refund.
    for (const [why, hash] of [["amount", await payBack(from.address, 9_999n)], ["recipient", await payBack(stranger.address, PRICE)], ["the payment itself", row.transactionHash as Hex]] as const) {
      await chain.test.mine({ blocks: 4 });
      await expect(refunds.sent(row.id, hash), why).rejects.toThrow(/Not recorded/);
    }
    const hash = await payBack(from.address, PRICE);
    await expect(refunds.prepare(row.id)).rejects.toThrow(new RegExp(`already sent this payer exactly this amount, in ${hash}`));
    expect(await refunds.sent(row.id, hash)).toMatchObject({ status: "waiting" });
    expect((await reported()).status).toBe("refund_due");
    await chain.test.mine({ blocks: 4 });
    expect(await refunds.sent(row.id, hash)).toMatchObject({ status: "refunded" });
    expect(await reported()).toMatchObject({ status: "refunded", refund: { status: "refunded", transactionHash: hash } });
    await expect(refunds.prepare(row.id)).rejects.toThrow(/is refunded/);
    // The API agrees by its own look at the chain, and tells the payer.
    await api.service.maintain();
    expect(await rowOf(api, row.authorizationNonce as Hex)).toMatchObject({ status: "refunded", refundTransactionHash: hash });
    const told = await fetch(api.url + path(), { headers });
    expect([told.status, ((await told.json()) as any).error.message]).toEqual([410, expect.stringContaining(hash)]);
    expect(await held(from.address)).toBe(1_000_000n + 9_999n);
  });

  it("needs a transfer of its own, also when one payer is owed the same amount twice", async () => {
    const from = await fresh();
    const [a, b] = [await unanswered(api, from), await unanswered(api, from)];
    await settle(api);
    const refunds = refundsOf(api);
    for (const { row } of [a, b]) await refunds.close(row.id);
    await settle(api);
    await refunds.prepare(a.row.id);
    await refunds.prepare(b.row.id);
    const hash = await payBack(from.address, PRICE);
    await chain.test.mine({ blocks: 4 });
    expect((await refunds.sent(a.row.id, hash)).status).toBe("refunded");
    await expect(refunds.sent(b.row.id, hash)).rejects.toThrow(/not counted for another one/);
    expect((await refunds.prepare(b.row.id)).units).toBe("10000");
    await api.service.maintain();
    expect((await rowOf(api, b.nonce)).status).toBe("refund_due");
    // One made by another wallet does not count.
    await chain.send("MockUSDG", "MockUSDG", USDG, "mint", [deployer.address, PRICE]);
    const other = await payBack(from.address, PRICE, deployer);
    await chain.test.mine({ blocks: 4 });
    await expect(refunds.sent(b.row.id, other)).rejects.toThrow(/Not recorded/);
  });

  it("is never both answered and refunded, whoever comes first", async () => {
    const one = await start();
    const { row, headers } = await unanswered(one, await fresh());
    await settle(one);
    const refunds = refundsOf(one);
    await refunds.close(row.id);
    const [response] = await Promise.all([fetch(one.url + path(), { headers }), one.service.maintain(), one.service.maintain()]);
    await settle(one);
    const after = (await rowOf(one, row.authorizationNonce as Hex)).status;
    const last = (await fetch(one.url + path(), { headers })).status;
    expect([["signed", 200], ["refund_due", 410]]).toContainEqual([after, last]);
    if (response.status === 200) expect(after).toBe("signed");
    if (after === "signed") await expect(refunds.prepare(row.id)).rejects.toThrow(/only one that is refund_due/);
  });

  it("is not refunded on the word of our own records alone", async () => {
    const { row } = await unanswered(api, await fresh());
    await settle(api);
    const refunds = refundsOf(api);
    await refunds.close(row.id);
    await settle(api);
    const real = api.store.findPayment.bind(api.store);
    vi.spyOn(api.store, "findPayment").mockImplementation(async (k) => ({ ...(await real(k))!, amountUnits: "5000000" }));
    await expect(refunds.prepare(row.id)).rejects.toThrow(/No finalized block shows this payment/);
    vi.spyOn(api.store, "findPayment").mockImplementation(async (k) => ({ ...(await real(k))!, payer: getAddress(stranger.address) }));
    await expect(refunds.prepare(row.id)).rejects.toThrow(/No finalized block shows this payment/);
    vi.restoreAllMocks();
    await expect(refundsOf(api, { X402_PAY_TO: stranger.address }).prepare(row.id)).rejects.toThrow(/This payment went to/);
    await expect(refundsOf(api, { X402_MODE: "full" }).prepare(row.id)).rejects.toThrow(/only for X402_MODE=single-operator/);
  });

  it("is found and closed with the command line, which holds no key and starts without any", async () => {
    const DATABASE_URL = database();
    const one = await start({ DATABASE_URL });
    const { row } = await unanswered(one, await fresh());
    await settle(one);
    const cli = fileURLToPath(new URL("../src/cli/single-refunds.ts", import.meta.url));
    const url = POSTGRES ? (await postgresFor(DATABASE_URL)).url : DATABASE_URL;
    const run = (...args: string[]) => {
      const { stdout, stderr, status } = spawnSync(process.execPath, ["--import", "tsx", cli, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, NODE_ENV: "test", CHAIN_ID: "4663", RPC_URL: chain.rpcUrl, DATABASE_URL: url, X402_MODE: "single-operator", X402_PAY_TO: treasury.address } });
      return { stdout, stderr, status };
    };
    const list = run();
    expect(list, list.stderr).toMatchObject({ status: 0 });
    expect(JSON.parse(list.stdout)).toMatchObject({ id: row.id, status: "settled", amountUsdg: "0.01" });
    expect(run("prepare", row.id)).toMatchObject({ status: 1, stderr: expect.stringMatching(/Close it first/) });
    expect(run("close", row.id).status).toBe(0);
    await settle(one);
    expect(JSON.parse(run("prepare", row.id).stdout)).toMatchObject({ amountUsdg: "0.01", to: row.payer });
    // Other tests paid into the same wallet, and this database knows only its own payment.
    const unexplained = JSON.parse(run("unexplained", "0").stdout) as { transactionHash: string }[];
    expect(unexplained.length).toBeGreaterThan(0);
    expect(unexplained.map((t) => t.transactionHash)).not.toContain(row.transactionHash);
  }, 40_000);
});

describe("the free, read-only product", () => {
  it("does not change: no payment, no limits, no mode", async () => {
    const free = await start({ X402_ENFORCE: "false", X402_MODE: "", X402_PAY_TO: "", X402_FACILITATOR_PRIVATE_KEY: "" });
    expect((await fetch(free.url + path())).status).toBe(200);
    expect(((await (await fetch(`${free.url}/health`)).json()) as any).payments).toBe("disabled");
    const { payments } = (await (await fetch(`${free.url}/v1/oracle/info`)).json()) as any;
    expect(payments).toMatchObject({ enforced: false });
    expect(payments).not.toHaveProperty("mode");
    // Nothing is switched off there.
    const { endpoints, sources } = (await (await fetch(`${free.url}/v1/oracle/info`)).json()) as any;
    expect(endpoints.map((e: any) => e.path)).toEqual(["/v1/normalize", "/v1/quote", "/v1/dex/liquidity", "/v1/wallet/state", "/v1/tx/decode"]);
    expect([sources.quotes, sources.dex]).not.toContain(null);
    for (const where of ["/v1/quote?symbol=AAPL", `/v1/dex/liquidity?token=${USDG}`]) expect(await (await fetch(free.url + where)).text()).not.toContain("not offered here");
    expect(await rows(free)).toHaveLength(0);
  });
});

describe("the daily limit and payments that are never charged", () => {
  const missing = (i: number) => `/v1/tx/decode?hash=0x${(i + 1).toString(16).padStart(64, "0")}`;
  const pay = async (on: Api, { headers }: { headers: Record<string, string> }, where = path()) => codeOf(await fetch(on.url + where, { headers }));
  const states = async (on: Api) => (await rows(on)).map((row) => row.status).sort();
  const several = async (n: number, make: () => Promise<Awaited<ReturnType<typeof sign>>>) => {
    const all = [];
    for (let i = 0; i < n; i++) all.push(await make());
    return all;
  };
  /** The sources fail until the returned function is called. */
  const sourcesFail = (on: Api) => {
    const spies = (["multicall", "getBalance"] as const).map((name) => vi.spyOn(on.service.chain.client, name).mockRejectedValue(new Error("source down")));
    return () => spies.forEach((spy) => spy.mockRestore());
  };
  const cancel = async (from: Awaited<ReturnType<typeof fresh>>, nonce: Hex) => {
    const signature = await from.signTypedData({
      domain: { name: "Global Dollar", version: "1", chainId: 4663, verifyingContract: USDG }, types: { CancelAuthorization: [{ name: "authorizer", type: "address" }, { name: "nonce", type: "bytes32" }] },
      primaryType: "CancelAuthorization", message: { authorizer: from.address, nonce },
    });
    const { r, s, v } = parseSignature(signature);
    await chain.send("MockUSDG", "MockUSDG", USDG, "cancelAuthorization", [from.address, nonce, Number(v), r, s], stranger);
  };

  it("abandoned claims use up nothing, however many there are", async () => {
    const one = await start({ X402_DAILY_CAP: "0.05" });
    for (let i = 0; i < 20; i++) expect(await pay(one, await sign(one, await fresh(PRICE), missing(i)), missing(i))).toEqual([404, "NOT_FOUND"]);
    expect(await states(one)).toEqual(Array(20).fill("claimed"));
    expect(await one.store.takenSince(0)).toBe(0n);
    expect(((await (await fetch(`${one.url}/health`)).json()) as any).payments).toBe("ready");
    expect((await pay(one, await sign(one, await fresh())))[0]).toBe(200);
    expect(await one.store.takenSince(0)).toBe(PRICE);
  });

  it("claims kept for later cannot be used to get past the limit, and one that was refused works once there is room", async () => {
    const one = await start({ X402_DAILY_CAP: "0.03" });
    const kept = await several(10, async () => sign(one, await fresh(), path(), 600));
    const restore = sourcesFail(one);
    for (const payment of kept) expect((await pay(one, payment))[0]).toBeGreaterThanOrEqual(500);
    restore();
    expect(await one.store.takenSince(0)).toBe(0n);
    const before = await held(treasury.address);
    const answers = await Promise.all(kept.map(async (payment) => ({ payment, response: await fetch(one.url + path(), { headers: payment.headers }) })));
    expect((await held(treasury.address)) - before).toBe(30_000n);
    const refused = answers.filter(({ response }) => response.status !== 200);
    expect(refused).toHaveLength(7);
    for (const { response } of refused) expect([response.status, (await response.json()) as any]).toMatchObject([503, { error: { code: "PAYMENTS_PAUSED" }, payment: { status: "not_submitted" } }]);
    // Again and again, one by one: still nothing.
    for (const { payment } of refused) expect(await pay(one, payment)).toEqual([503, "PAYMENTS_PAUSED"]);
    expect(await one.store.takenSince(0)).toBe(30_000n);
    expect((await held(treasury.address)) - before).toBe(30_000n);
    // A day later for those that were taken.
    for (const { payment } of answers.filter(({ response }) => response.status === 200)) await one.store.db.update(one.store.t.payments).set({ createdAt: Date.now() - 24 * 3_600_000 - 1000 }).where(eq(one.store.t.payments.authorizationNonce, payment.nonce));
    expect((await pay(one, refused[0]!.payment))[0]).toBe(200);
    expect((await held(treasury.address)) - before).toBe(40_000n);
  });

  it("holds for two instances with one database", async () => {
    const DATABASE_URL = database();
    const [one, two] = [await start({ X402_DAILY_CAP: "0.03", DATABASE_URL }), await start({ X402_DAILY_CAP: "0.03", DATABASE_URL })];
    const payments = await several(10, async () => sign(one, await fresh()));
    const before = await held(treasury.address);
    await Promise.all(payments.map((payment, i) => pay(i % 2 ? one : two, payment)));
    const taken = (await held(treasury.address)) - before;
    expect(taken).toBeLessThanOrEqual(30_000n);
    expect(await one.store.takenSince(0)).toBe(taken);
  });

  it("the same payment sent many times at once counts once", async () => {
    const one = await start({ X402_DAILY_CAP: "0.02" });
    const from = await fresh();
    const payment = await sign(one, from);
    const answers = await Promise.all(Array.from({ length: 10 }, () => pay(one, payment)));
    expect(answers.some(([status]) => status === 200)).toBe(true);
    expect(answers.every(([status]) => status === 200 || status === 409)).toBe(true);
    expect([await held(from.address), await one.store.takenSince(0)]).toEqual([1_000_000n - PRICE, PRICE]);
    expect((await pay(one, payment))[0]).toBe(200);
    expect(await one.store.takenSince(0)).toBe(PRICE);
  });

  it("invalid payments leave no record and count for nothing", async () => {
    const one = await start({ ...ROOM_FOR_ONE });
    const from = await fresh();
    const good = await sign(one, from);
    const change = (edit: (inner: any) => void) => {
      const payload = structuredClone(good.payload);
      edit(payload.payload);
      return { headers: headersOf({ payload, retrievalNonce: good.retrievalNonce }) };
    };
    const late = await sign(one, from, path(), 1);
    await chain.test.mine({ blocks: 1 });
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    const bad = [
      change((inner) => (inner.signature = `0x${"11".repeat(65)}`)), change((inner) => (inner.authorization.value = "1")), change((inner) => (inner.authorization.nonce = randomNonce())),
      change((inner) => (inner.authorization.to = stranger.address)), await sign(one, await fresh(PRICE - 1n)), late,
    ];
    for (const payment of bad) expect((await fetch(one.url + path(), { headers: payment.headers })).status).toBe(402);
    expect([await rows(one), await one.store.takenSince(0)]).toEqual([[], 0n]);
    expect((await pay(one, good))[0]).toBe(200);
  });

  it("one that fails before anything is sent stops counting, and a retry has to pass the limit again", async () => {
    const one = await start({ ...ROOM_FOR_ONE });
    const from = await fresh();
    const payment = await sign(one, from, path(), 600);
    // The wallet is emptied while the source is read.
    const real = one.store.preparePayment.bind(one.store);
    const prepare = vi.spyOn(one.store, "preparePayment").mockImplementation(async (...args) => {
      await chain.test.setBalance({ address: from.address, value: 10n ** 18n });
      await payBack(stranger.address, 1_000_000n, from);
      return real(...args);
    });
    const failed = (await (await fetch(one.url + path(), { headers: payment.headers })).json()) as any;
    prepare.mockRestore();
    expect([failed.error.code, failed.payment.status]).toEqual(["PAYMENT_ERROR", "not_submitted"]);
    expect([(await rowOf(one, payment.nonce)).status, await one.store.takenSince(0)]).toEqual(["prepared", 0n]);
    // Somebody else takes the room, and then the wallet is filled again.
    expect((await pay(one, await sign(one, await fresh())))[0]).toBe(200);
    await chain.send("MockUSDG", "MockUSDG", USDG, "mint", [from.address, 1_000_000n]);
    expect(await pay(one, payment)).toEqual([503, "PAYMENTS_PAUSED"]);
    expect(await held(from.address)).toBe(1_000_000n);
    expect(await one.store.takenSince(0)).toBe(PRICE);
  });

  it("one that was sent counts until it has failed deep enough", async () => {
    const one = await start({ ...ROOM_FOR_ONE, X402_CONFIRMATIONS: "5" });
    const from = await fresh();
    await chain.test.setBalance({ address: from.address, value: 10n ** 18n });
    const payment = await sign(one, from, path(), 600);
    const { client } = one.service.chain;
    const real = client.sendRawTransaction.bind(client);
    // The wallet is emptied after the simulation and before the transfer is mined.
    vi.spyOn(client, "sendRawTransaction").mockImplementationOnce(async (args) => {
      await payBack(stranger.address, 1_000_000n, from);
      return real(args);
    });
    expect((await pay(one, payment))[0]).toBe(502);
    expect(await one.store.gasOf(`${from.address}:${payment.nonce}`.toLowerCase())).toHaveLength(1);
    expect([(await rowOf(one, payment.nonce)).status, await one.store.takenSince(0)]).toEqual(["settling", PRICE]);
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
    // Nobody comes back for it. Housekeeping finds that it failed.
    await chain.test.mine({ blocks: 5 });
    await one.service.maintain();
    expect([(await rowOf(one, payment.nonce)).status, await one.store.takenSince(0)]).toEqual(["prepared", 0n]);
    expect((await fetch(one.url + path())).status).toBe(402);
  });

  it("one that may still be mined keeps its place, whoever asks", async () => {
    const one = await start({ ...ROOM_FOR_ONE });
    const from = await fresh();
    const payment = await sign(one, from, path(), 600);
    const send = vi.spyOn(one.service.chain.client, "sendRawTransaction").mockRejectedValue(new Error("the node is down"));
    const answer = fetch(one.url + path(), { headers: payment.headers });
    await vi.waitFor(async () => expect(await one.store.gasOf(`${from.address}:${payment.nonce}`.toLowerCase())).toHaveLength(1), 4_000);
    await settle(one);
    expect([(await rowOf(one, payment.nonce)).status, await one.store.takenSince(0)]).toEqual(["settling", PRICE]);
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
    expect(await pay(one, payment)).toEqual([409, "PAYMENT_IN_PROGRESS"]);
    send.mockRestore();
    expect((await answer).status).toBe(200);
    expect([await held(from.address), await one.store.takenSince(0)]).toEqual([1_000_000n - PRICE, PRICE]);
  }, 30_000);

  it("one that somebody else submitted is answered although the limit is reached, and counts from then on", async () => {
    const one = await start({ X402_DAILY_CAP: "0.02" });
    const [claimed, prepared] = await several(2, async () => sign(one, await fresh(), path(), 600));
    const restore = sourcesFail(one);
    expect((await pay(one, claimed!))[0]).toBeGreaterThanOrEqual(500);
    restore();
    vi.spyOn(one.store, "markSettling").mockRejectedValueOnce(new Error("crash"));
    expect((await pay(one, prepared!))[0]).toBe(502);
    expect(await states(one)).toEqual(["claimed", "prepared"]);
    for (let i = 0; i < 2; i++) expect((await pay(one, await sign(one, await fresh())))[0]).toBe(200);
    expect(await pay(one, prepared!)).toEqual([503, "PAYMENTS_PAUSED"]);
    for (const payment of [claimed!, prepared!]) {
      await submit(payment);
      expect((await pay(one, payment))[0]).toBe(200);
    }
    expect(await one.store.takenSince(0)).toBe(40_000n);
  });

  // From here on the clock of the chain is ahead, so payments need more time.
  it("a crash right before the transfer is sent keeps its place, until it has expired for good", async () => {
    const DATABASE_URL = database();
    let one = await start({ ...ROOM_FOR_ONE, DATABASE_URL });
    const from = await fresh();
    const payment = await sign(one, from, path(), 200);
    const real = one.store.markSettling.bind(one.store);
    vi.spyOn(one.store, "markSettling").mockImplementation(async (id) => {
      await real(id);
      throw new Error("crash");
    });
    expect((await pay(one, payment))[0]).toBe(502);
    vi.restoreAllMocks();
    await one.close();
    one = await start({ ...ROOM_FOR_ONE, DATABASE_URL });
    await settle(one);
    expect([await states(one), await one.store.takenSince(0)]).toEqual([["settling"], PRICE]);
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
    await chain.test.increaseTime({ seconds: 201 });
    await settle(one);
    expect([await states(one), await one.store.takenSince(0)]).toEqual([["void"], 0n]);
    expect((await fetch(one.url + path())).status).toBe(402);
    expect(await held(from.address)).toBe(1_000_000n);
  });

  it.each(["is cancelled", "expires"])("one that %s while its source is read stops counting before that is final", async (how) => {
    const one = await start({ ...ROOM_FOR_ONE });
    const from = await fresh();
    await chain.test.setBalance({ address: from.address, value: 10n ** 18n });
    const payment = await sign(one, from, path(), 400);
    const real = one.store.preparePayment.bind(one.store);
    vi.spyOn(one.store, "preparePayment").mockImplementationOnce(async (...args) => {
      if (how === "expires") await chain.test.increaseTime({ seconds: 401 });
      else await cancel(from, payment.nonce);
      await chain.test.mine({ blocks: 1 });
      return real(...args);
    });
    // The finalized block is far behind.
    const { client } = one.service.chain;
    const block = client.getBlock.bind(client);
    vi.spyOn(client, "getBlock").mockImplementation(((args: any) => (args?.blockTag === "finalized" ? block({ blockNumber: 1n }) : block(args))) as never);
    expect(await pay(one, payment)).toEqual([502, "PAYMENT_ERROR"]);
    await one.service.maintain();
    expect([(await rowOf(one, payment.nonce)).status, await one.store.takenSince(0)]).toEqual(["prepared", 0n]);
    expect(await held(from.address)).toBe(1_000_000n);
  });

  it("only payments that were taken use it up", async () => {
    const one = await start({ X402_DAILY_CAP: "0.03" });
    for (let i = 0; i < 3; i++) {
      expect((await pay(one, await sign(one, await fresh(PRICE), missing(i), 800), missing(i)))[0]).toBe(404);
      expect((await pay(one, await sign(one, await fresh(), path(), 800)))[0]).toBe(200);
      expect(await one.store.takenSince(0)).toBe(PRICE * BigInt(i + 1));
    }
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
    // Neither expiry nor finality frees what was taken.
    await chain.test.increaseTime({ seconds: 1_000 });
    await settle(one);
    expect([await states(one), await one.store.takenSince(0)]).toEqual([["signed", "signed", "signed"], 30_000n]);
    expect(await codeOf(await fetch(one.url + path()))).toEqual([503, "PAYMENTS_PAUSED"]);
  });
});
