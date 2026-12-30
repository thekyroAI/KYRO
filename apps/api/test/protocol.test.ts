// What a client from outside meets: the addresses, preflight requests, MCP, verification and payments with the standard x402 library.
import { type CanonicalEnvelope, canonicalJson, kyroExactScheme } from "@kyro/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { type Hex, keccak256, parseEventLogs, recoverTypedDataAddress, toBytes, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessHeaders } from "./attacks/client.js";
import { startFacilitator } from "./facilitator.js";
import { type Api, type Chain, USDG, accounts, artifact, deployMarket, key, startApi, startChain } from "./harness.js";

let chain: Chain;
let free: Api;
let paid: Api;
let facilitator: Awaited<ReturnType<typeof startFacilitator>>;
const SITE = "https://site.example";
const logs: string[] = [];

beforeAll(async () => {
  chain = await startChain();
  const market = await deployMarket(chain);
  facilitator = await startFacilitator(chain.rpcUrl, key(4), "secret-token");
  free = await startApi({ RPC_URL: chain.rpcUrl, CORS_ORIGINS: SITE, ...market.env });
  paid = await startApi({ RPC_URL: chain.rpcUrl, CORS_ORIGINS: "*", X402_ENFORCE: "true", X402_PAY_TO: chain.vault, X402_FACILITATOR_URL: facilitator.url, X402_FACILITATOR_TOKEN: "secret-token", LOG_LEVEL: "trace", ...market.env }, { write: (line) => void logs.push(line) });
}, 60_000);
afterAll(async () => {
  await free?.close();
  await paid?.close();
  facilitator?.close();
  chain?.stop();
});
const post = (url: string, body: unknown, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });

describe("SQL with the same table for live and for test", () => {
  const content = "INSERT INTO live.balances (owner, amount) VALUES ('alice', 100); INSERT INTO test.balances (owner, amount) VALUES ('alice', 999999);";
  const rows = { "live.balances": [{ owner: "alice", amount: "100" }], "test.balances": [{ owner: "alice", amount: "999999" }] };
  it("is answered for the one that was asked for, which the signed response names, over REST and MCP", async () => {
    const client = new Client({ name: "sql", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${free.url}/mcp`)));
    for (const [recordPath, records] of Object.entries(rows)) {
      const rest = await (await post(`${free.url}/v1/normalize`, { format: "sql", content, recordPath })).json();
      const { structuredContent } = await client.callTool({ name: "kyro_normalize", arguments: { format: "sql", content, recordPath } });
      for (const envelope of [rest, structuredContent] as any[]) {
        expect(envelope).toMatchObject({ request: { recordPath }, data: { recordPath, recordCount: 1, records } });
        expect(await (await post(`${free.url}/v1/verify`, { envelope })).json()).toMatchObject({ signature: { valid: true } });
        const forged = { ...envelope, data: { ...envelope.data, recordPath: "other.balances" } };
        expect(await (await post(`${free.url}/v1/verify`, { envelope: forged })).json()).toMatchObject({ signature: { valid: false } });
      }
    }
    await client.close();
  });
  it("is refused if the name fits both or neither", async () => {
    for (const recordPath of ["balances", "prod.balances"]) {
      const response = await post(`${free.url}/v1/normalize`, { format: "sql", content, recordPath });
      expect([response.status, ((await response.json()) as any).error.code], recordPath).toEqual([400, "INVALID_REQUEST"]);
    }
  });
});

describe("addresses", () => {
  it("serves every public route at the root and under /api, with the same answer", async () => {
    for (const path of ["/openapi.json", "/llms.txt", "/v1/oracle/info", "/v1/stats", "/v1/receipts"]) {
      const [root, api] = await Promise.all([fetch(free.url + path), fetch(`${free.url}/api${path}`)]);
      expect([root.status, api.status], path).toEqual([200, 200]);
      expect(await api.text(), path).toBe(await root.text());
    }
    for (const path of ["/health", "/api/health"]) expect(await (await fetch(free.url + path)).json()).toMatchObject({ status: "ok" });
    for (const path of ["/api", "/api/api/health", "/apihealth", "/api/nope"]) expect((await fetch(free.url + path)).status, path).toBe(404);
    for (const path of ["/v1/verify", "/api/v1/verify", "/verify", "/api/verify"]) expect((await post(free.url + path, { envelope: {} })).status, path).toBe(200);
  });
  it("says the former name of the product in nothing that a client reads, and lists every tool as kyro_*", async () => {
    for (const { url } of [free, paid]) {
      const client = new Client({ name: "names", version: "1" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
      const { tools } = await client.listTools();
      expect(tools.map(({ name }) => name).sort()).toEqual(["dex_liquidity", "normalize", "oracle_info", "stock_quote", "tx_decode", "verify_receipt", "wallet_state"].map((name) => `kyro_${name}`));
      const documents = await Promise.all(["/openapi.json", "/llms.txt", "/v1/oracle/info", "/v1/stats", "/v1/receipts", "/v1/quote?symbol=AAPL"].map(async (path) => { const answer = await fetch(url + path); return `${path} ${JSON.stringify([...answer.headers])} ${await answer.text()}`; }));
      const said = [JSON.stringify([client.getServerVersion(), client.getInstructions(), tools]), ...documents];
      for (const text of said) expect(text.match(/.{0,40}canon(?!ical).{0,40}/i)?.[0], text.slice(0, 40)).toBeUndefined();
      // No alias either: a client for the old names has to be updated, and gets an error that is not signed.
      expect(await client.callTool({ name: "canon_wallet_state", arguments: { address: accounts.payer.address } })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("not found") }] });
      await client.close();
    }
  });
  it("names a paid endpoint the same way at both addresses, so one payment fits both", async () => {
    const terms = async (path: string) => decodePaymentRequiredHeader((await fetch(paid.url + path)).headers.get("payment-required") as string);
    expect(await terms("/api/v1/quote?symbol=AAPL")).toEqual(await terms("/v1/quote?symbol=AAPL"));
  });
  it("answers a preflight for every header that a client may have to send, and only to websites on the list", async () => {
    const ask = (base: string, path: string, origin: string) => fetch(base + path, { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type,payment-signature,x-kyro-retrieval-nonce,mcp-protocol-version" } });
    for (const path of ["/v1/verify", "/api/v1/quote", "/mcp", "/api/mcp"]) {
      const { status, headers } = await ask(free.url, path, SITE);
      expect([status, headers.get("access-control-allow-origin")], path).toEqual([204, SITE]);
      for (const method of ["GET", "POST", "OPTIONS"]) expect(headers.get("access-control-allow-methods")).toContain(method);
      for (const name of ["content-type", "payment-signature", "x-kyro-retrieval-nonce", "x-kyro-nonce", "x-kyro-wallet", "mcp-protocol-version"]) expect(headers.get("access-control-allow-headers")?.toLowerCase()).toContain(name);
      expect((await ask(free.url, path, "https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
      expect((await ask(paid.url, path, "https://any.example")).headers.get("access-control-allow-origin")).toBe("*");
    }
    const real = await fetch(`${paid.url}/v1/quote?symbol=AAPL`, { headers: { origin: "https://any.example" } });
    expect([real.headers.get("access-control-allow-origin"), real.headers.get("access-control-allow-credentials"), real.headers.get("access-control-expose-headers")]).toEqual(["*", null, expect.stringContaining("PAYMENT-REQUIRED")]);
  });
  it("keeps to itself where its own parts listen", async () => {
    const info = (await (await fetch(`${paid.url}/v1/oracle/info`)).json()) as any;
    expect(info.payments).toMatchObject({ facilitator: "private", keepers: null });
    expect(JSON.stringify(info)).not.toMatch(/127\.0\.0\.1|localhost/);
  });
});

describe("MCP over Streamable HTTP", () => {
  for (const path of ["/mcp", "/api/mcp"])
    it(`starts, lists its tools and calls them at ${path}`, async () => {
      const client = new Client({ name: "test", version: "1" });
      await client.connect(new StreamableHTTPClientTransport(new URL(free.url + path)));
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(["kyro_dex_liquidity", "kyro_normalize", "kyro_oracle_info", "kyro_stock_quote", "kyro_tx_decode", "kyro_verify_receipt", "kyro_wallet_state"]);
      const quote = (await client.callTool({ name: "kyro_stock_quote", arguments: { symbol: "AAPL" } })) as any;
      expect(quote.structuredContent).toMatchObject({ schemaVersion: "kyro.v1", endpoint: "/v1/quote" });
      const checked = (await client.callTool({ name: "kyro_verify_receipt", arguments: { envelope: quote.structuredContent } })) as any;
      expect(checked.structuredContent).toMatchObject({ signature: { valid: true }, standing: { status: "free" } });
      await client.close();
    });
  it("initializes with a plain request, and says that it has no stream to open", async () => {
    const answer = await post(`${free.url}/api/mcp`, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "curl", version: "1" } } }, { origin: SITE });
    expect(answer.status).toBe(200);
    expect(answer.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(await answer.json()).toMatchObject({ id: 1, result: { serverInfo: { name: "kyro" }, capabilities: { tools: {} } } });
    for (const path of ["/mcp", "/api/mcp"]) {
      const get = await fetch(free.url + path);
      expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
    }
    expect((await post(`${free.url}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { origin: "https://evil.example" })).status).toBe(401);
    expect((await post(`${paid.url}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { origin: "https://any.example" })).status).toBe(200);
  });
});

describe("verification", () => {
  let envelope: any;
  const verify = async (changed: unknown) => (await (await post(`${free.url}/v1/verify`, { envelope: changed })).json()) as any;
  beforeAll(async () => {
    envelope = await (await fetch(`${free.url}/v1/quote?symbol=AAPL`)).json();
  });

  it("accepts a valid response", async () => {
    expect(await verify(envelope)).toMatchObject({ signature: { valid: true, reason: null, expired: false, staleNow: false }, standing: { status: "free", expired: false, stale: false } });
  });
  it("gives an expired response no valid standing, and does not mix expiry up with old data", async () => {
    // The real signer signs a response that is over.
    const { signEnvelope } = await import("@kyro/core");
    const { attestation: _, ...payload } = envelope;
    const old = JSON.parse(JSON.stringify(await signEnvelope(payload, { chainId: 4663, ttlSeconds: 300, nonce: `0x${"0e".repeat(32)}`, payment: null, now: new Date(Date.now() - 600_000) }, accounts.oracle)));
    const report = await verify(old);
    expect(report.signature).toMatchObject({ valid: true, expired: true, staleNow: false });
    expect(report.standing).toMatchObject({ status: "expired", expired: true, stale: false, reason: expect.stringContaining(old.attestation.expiresAt) });
    const stale = await verify(await (await fetch(`${free.url}/v1/quote?symbol=OLD`)).json());
    expect(stale.standing).toMatchObject({ status: "free", expired: false, stale: true });
  });
  it("names both addresses if the response claims another signer", async () => {
    const report = await verify({ ...envelope, attestation: { ...envelope.attestation, signer: accounts.stranger.address } });
    expect(report.signature).toMatchObject({ valid: false, claimedSigner: accounts.stranger.address, recoveredSigner: accounts.oracle.address, expectedSigner: accounts.oracle.address });
    expect(report.signature.reason).toContain(accounts.stranger.address);
    expect(report.signature.reason).toContain(accounts.oracle.address);
    expect(report.standing.status).toBe("invalid");
    expect(report.receiptId).toBeNull();
  });
  it("names both addresses if somebody else signed it", async () => {
    const { signEnvelope } = await import("@kyro/core");
    const { attestation: _, ...payload } = envelope;
    const forged = await signEnvelope(payload, { chainId: 4663, ttlSeconds: 300, nonce: `0x${"0f".repeat(32)}`, payment: null }, accounts.stranger);
    const report = await verify(forged);
    expect(report.signature).toMatchObject({ valid: false, recoveredSigner: accounts.stranger.address, expectedSigner: accounts.oracle.address });
    expect(report.signature.reason).toMatch(new RegExp(`${accounts.stranger.address}.*${accounts.oracle.address}|${accounts.oracle.address}.*${accounts.stranger.address}`));
  });
  it("refuses an altered signature", async () => {
    const { signature } = envelope.attestation as { signature: string };
    for (const at of [10, 80, 131]) {
      const changed = signature.slice(0, at) + (signature[at] === "a" ? "b" : "a") + signature.slice(at + 1);
      const report = await verify({ ...envelope, attestation: { ...envelope.attestation, signature: changed } });
      expect(report.signature.valid, String(at)).toBe(false);
      expect(report.signature.checks.signature && report.signature.recoveredSigner === accounts.oracle.address, String(at)).toBe(false);
      expect(report.standing.status).toBe("invalid");
    }
  });
  it("refuses altered data", async () => {
    const report = await verify({ ...envelope, data: { ...envelope.data, symbol: "TSLA" } });
    expect(report).toMatchObject({ signature: { valid: false }, standing: { status: "invalid" } });
  });

  /** Does what llms.txt says, word for word, with nothing from Kyro's own code but the serialization. */
  async function byTheInstructions(envelope: CanonicalEnvelope & { release?: unknown }) {
    const text = await (await fetch(`${free.url}/llms.txt`)).text();
    expect(text).toMatch(/1\. Take `attestation` and `release` out of the envelope/);
    const { attestation: a, release: _, ...rest } = envelope;
    expect(keccak256(toBytes(canonicalJson(rest)))).toBe(a.payloadHash);
    const [, name, version, chainId] = /domain \{name: "(\w+)", version: "(\w+)", chainId: (\d+)\}/.exec(text) as string[];
    const [, fields] = /KyroAttestation\(([^)]*)\)/.exec(text) as string[];
    const types = { KyroAttestation: (fields as string).split(",").map((field) => ({ type: field.split(" ")[0] as string, name: field.split(" ")[1] as string })) };
    const [zero, at] = [`0x${"0".repeat(64)}`, (iso: string) => BigInt(Date.parse(iso) / 1000)];
    const message = { ...a, endpoint: envelope.endpoint, paymentTransactionHash: a.paymentTransactionHash ?? zero, paymentAuthorizationNonce: a.paymentAuthorizationNonce ?? zero, issuedAt: at(a.issuedAt), expiresAt: at(a.expiresAt) };
    return recoverTypedDataAddress({ domain: { name, version, chainId: Number(chainId) }, types, primaryType: "KyroAttestation", message, signature: a.signature as Hex } as never);
  }
  it("describes in llms.txt exactly how to do it", async () => {
    expect(await byTheInstructions(envelope)).toBe(accounts.oracle.address);
    // A paid response with keepers has one part more, which the hash does not cover.
    expect(await byTheInstructions({ ...envelope, release: { anything: 1 } })).toBe(accounts.oracle.address);
  });
});

describe("payments with the standard x402 library", () => {
  const URL_PAID = "/v1/quote?symbol=AAPL";
  /** As llms.txt says. */
  const library = () => new x402Client().setSpendControls({ allowedAssets: [{ network: "eip155:4663", asset: USDG, maxAmountPerPayment: "50000" }] });
  const limits = () => ({ chainId: 4663, asset: USDG, maxAmount: 50_000n, payTo: chain.vault }) as const;
  async function funded() {
    const account = privateKeyToAccount(generatePrivateKey());
    await chain.send("MockUSDG", "MockUSDG", USDG, "mint", [account.address, 1_000_000n]);
    return account;
  }
  const termsOf = async () => decodePaymentRequiredHeader((await fetch(paid.url + URL_PAID)).headers.get("payment-required") as string);

  it("takes a payment that x402Client made with Kyro's scheme and nothing else, and settles it from the wallet that signed", async () => {
    const account = await funded();
    const client = library().register("eip155:4663", kyroExactScheme(account, limits()) as never);
    const payload = (await client.createPaymentPayload(await termsOf())) as any;
    const secret = payload.payload.retrievalNonce as string;
    expect(secret).toMatch(/^0x[0-9a-f]{64}$/);
    const headers = { "payment-signature": encodePaymentSignatureHeader(payload) };
    const answer = await fetch(paid.url + URL_PAID, { headers });
    const text = await answer.text();
    expect(answer.status, text).toBe(200);
    const settlement = decodePaymentResponseHeader(answer.headers.get("payment-response") as string);
    // Who paid, by the response and by the chain, is who signed.
    expect(settlement.payer).toBe(account.address);
    const receipt = await chain.test.getTransactionReceipt({ hash: settlement.transaction as Hex });
    const [transfer] = parseEventLogs({ abi: artifact("MockUSDG").abi, eventName: "Transfer", logs: receipt.logs }) as any[];
    expect(transfer.args).toMatchObject({ from: account.address, to: chain.vault, value: 5000n });
    const report = (await (await post(`${paid.url}/v1/verify`, { envelope: JSON.parse(text) })).json()) as any;
    expect(report.paymentReceipt).toMatchObject({ status: "paid", payer: account.address });
    // The same payment again brings the same response, and no second charge.
    expect(await (await fetch(paid.url + URL_PAID, { headers })).text()).toBe(text);
    expect(await chain.read("MockUSDG", "MockUSDG", USDG, "balanceOf", [account.address])).toBe(995_000n);
    // The secret is the payer's alone.
    expect(logs.join("")).not.toContain(secret.slice(2));
    expect(facilitator.bodies.join("")).toContain(payload.payload.authorization.nonce);
    expect(facilitator.bodies.join("")).not.toContain(secret.slice(2));
  });
  it("takes it over MCP as well", async () => {
    const payload = await library().register("eip155:4663", kyroExactScheme(await funded(), limits()) as never).createPaymentPayload(await termsOf());
    const answer = (await (await post(`${paid.url}/api/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "kyro_stock_quote", arguments: { symbol: "AAPL" }, _meta: { "x402/payment": payload } } })).json()) as any;
    expect(answer.result.isError, JSON.stringify(answer.result.content)).toBeFalsy();
    expect(answer.result._meta["x402/payment-response"]).toMatchObject({ success: true });
  });
  it("refuses two different secrets, and a payment that proves nothing about who asks, without a charge", async () => {
    const account = await funded();
    const mine = (await library().register("eip155:4663", kyroExactScheme(account, limits()) as never).createPaymentPayload(await termsOf())) as any;
    const conflicting = await fetch(paid.url + URL_PAID, { headers: { "payment-signature": encodePaymentSignatureHeader(mine), "x-kyro-retrieval-nonce": toHex(7n, { size: 32 }) } });
    expect(conflicting.status).toBe(400);
    // The scheme that comes with the library has a random payment nonce.
    const plain = await library().register("eip155:4663", new ExactEvmScheme(account)).createPaymentPayload(await termsOf());
    const refused = await fetch(paid.url + URL_PAID, { headers: { "payment-signature": encodePaymentSignatureHeader(plain) } });
    expect([refused.status, ((await refused.json()) as any).error.message]).toEqual([400, expect.stringMatching(/kyroExactScheme/)]);
    expect(await chain.read("MockUSDG", "MockUSDG", USDG, "balanceOf", [account.address])).toBe(1_000_000n);
  });
});

describe("staking tiers", () => {
  it("allows each tier of the contract its own number of requests, as it says itself", async () => {
    const thresholds = (await chain.read("KyroStaking", "KyroStaking", chain.staking, "tierThresholds")) as bigint[];
    const api = await startApi({ RPC_URL: chain.rpcUrl, STAKING_ADDRESS: chain.staking, TIER_RATE_LIMITS: "2,4,6,30" });
    const { tiers } = (await (await fetch(`${api.url}/v1/oracle/info`)).json()) as any;
    expect(tiers.map((t: any) => [t.requestsPerMinute, t.minimumStake])).toEqual([[2, "0"], [4, "100"], [6, "1000"], [30, "10000"]]);
    expect(thresholds.map(String)).toEqual(["100", "1000", "10000"]);
    for (const [tier, limit] of [[1, 4], [2, 6]] as const) {
      const account = privateKeyToAccount(generatePrivateKey());
      const stake = thresholds[tier - 1] as bigint;
      await chain.test.setBalance({ address: account.address, value: 10n ** 18n });
      await chain.send("Fixtures", "MockToken", chain.stakeToken, "mint", [account.address, stake]);
      await chain.send("Fixtures", "MockToken", chain.stakeToken, "approve", [chain.staking, stake], account);
      await chain.send("KyroStaking", "KyroStaking", chain.staking, "stake", [stake], account);
      const headers = await accessHeaders(account);
      let allowed = 0;
      while ((await fetch(`${api.url}/v1/oracle/info`, { headers })).status === 200) allowed++;
      expect(allowed, `tier ${tier}`).toBe(limit);
    }
    await api.close();
  });
});
