import { randomUUID } from "node:crypto";
import { type CanonicalEnvelope, LEGACY_FORMATS, attestationTypedData, buildPayload, checkAttestation, checkLegacyAttestation, hashPayload, randomNonce, signEnvelope } from "@kyro/core";
import { eq, sql } from "drizzle-orm";
import { type Hex, zeroHash } from "viem";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { startFacilitator } from "../facilitator.js";
import { type Chain, POSTGRES, USDG, accounts, artifact, key, startApi, startChain } from "../harness.js";
import { authorize, post, send, sleep, submitDirectly, vaultBalance } from "./client.js";
import { openFinding } from "./finding.js";
import { FORGED_FILING, document } from "./inputs.js";

// Integrity and operational findings from the security review, with the inputs that worked then. See docs/SECURITY.md.
let chain: Chain;
let facilitator: Awaited<ReturnType<typeof startFacilitator>>;
let paid: Record<string, string>;
beforeAll(async () => {
  chain = await startChain();
  facilitator = await startFacilitator(chain.rpcUrl, key(4), "facilitator-token");
  paid = { RPC_URL: chain.rpcUrl, X402_ENFORCE: "true", X402_PAY_TO: chain.vault, X402_FACILITATOR_URL: facilitator.url, X402_FACILITATOR_TOKEN: "facilitator-token", TIER_RATE_LIMITS: "9000,9001,9002,9003" };
}, 60_000);
afterEach(() => void vi.restoreAllMocks());
afterAll(() => {
  facilitator?.close();
  chain?.stop();
});
const registry = (name: string, args: unknown[]) => chain.read("KyroRegistry", "KyroRegistry", chain.registry, name, args);

openFinding("M6: a leaked checkpoint key must not prove receipts for another signer, above all once revoked", /invented receipt/, async () => {
  const leaked = accounts.stranger;
  const receipt = { payloadHash: `0x${"01".repeat(32)}`, nonce: `0x${"02".repeat(32)}`, signer: accounts.oracle.address, issuedAt: 1_600_000_000n, paymentTransaction: `0x${"03".repeat(32)}` };
  const own = (name: string, args: unknown[], from = accounts.deployer) => chain.send("KyroRegistry", "KyroRegistry", chain.registry, name, args, from);
  await own("setSigner", [leaked.address, true]);
  const leaf = await registry("receiptLeaf", Object.values(receipt));
  await own("commitCheckpoint", [leaf, 1n, 1_600_000_000n, 1_600_000_000n], leaked);
  await own("setSigner", [leaked.address, false]);
  if (await registry("verifyReceipt", [await registry("checkpointCount", []), receipt, []])) throw new Error("the registry proved an invented receipt");
});

openFinding("M6: the registry must never be left without someone who can revoke a signer", /can never be revoked/, async () => {
  const address = await chain.deploy("KyroRegistry", "KyroRegistry", [accounts.deployer.address, accounts.stranger.address]);
  await chain.send("KyroRegistry", "KyroRegistry", address, "renounceOwnership", []).catch(() => {});
  await chain.send("KyroRegistry", "KyroRegistry", address, "setSigner", [accounts.stranger.address, false]).catch(() => {});
  if (await chain.read("KyroRegistry", "KyroRegistry", address, "isSigner", [accounts.stranger.address])) throw new Error("a leaked signer can never be revoked");
});

/** An envelope signed with the oracle's key, as someone who stole it could. */
async function forged(ttlSeconds: number) {
  const now = new Date().toISOString();
  const payload = buildPayload("/v1/normalize", {
    request: {}, checks: [], warnings: [], data: { format: "json", recordPath: null, recordCount: 0, returnedCount: 0, fields: [], records: [] },
    sources: [{ name: "inline", type: "inline", role: "data", locator: null, fetchedAt: now, observedAt: null, maxAgeSeconds: 60, latencyMs: 0, blockNumber: null, contentHash: null }],
  });
  return signEnvelope(payload, { chainId: 4663, ttlSeconds, nonce: randomNonce(), payment: null }, accounts.oracle);
}
/** The same in the format before this one, under the former name. */
async function forgedBefore(ttlSeconds: number): Promise<CanonicalEnvelope> {
  const { attestation: { signature: _, ...unsigned }, ...payload } = await forged(ttlSeconds);
  const before = { ...payload, schemaVersion: "canon/3" } as unknown as typeof payload;
  const attestation = { ...unsigned, payloadHash: hashPayload(before) };
  const signature = await accounts.oracle.signTypedData(attestationTypedData(payload.endpoint, attestation, LEGACY_FORMATS["canon/3"].signing) as never);
  return { ...before, attestation: { ...attestation, signature } };
}
const onchain = ({ endpoint, attestation: a }: CanonicalEnvelope, signature = a.signature) =>
  registry("verifyAttestation", [
    { payloadHash: a.payloadHash, endpoint, nonce: a.nonce, paymentTransactionHash: a.paymentTransactionHash ?? zeroHash, paymentAuthorizationNonce: a.paymentAuthorizationNonce ?? zeroHash, issuedAt: BigInt(Date.parse(a.issuedAt) / 1000), expiresAt: BigInt(Date.parse(a.expiresAt) / 1000) },
    signature,
  ]);

openFinding("M7: an envelope must not be valid for decades", /lives for 30 years/, async () => {
  const [envelope, before] = [await forged(30 * 365 * 86_400), await forgedBefore(30 * 365 * 86_400)];
  if (!(await onchain(await forged(300)))) throw new Error("the registry refuses a genuine one as well");
  if ((await checkAttestation(envelope, accounts.oracle.address)).valid || (await checkLegacyAttestation(before, accounts.oracle.address)).valid || (await onchain(envelope)) || (await onchain(await forgedBefore(300)))) throw new Error("an envelope that lives for 30 years was accepted");
});

openFinding("M9: a checkpoint that a reorganization removed must be committed again", /never committed again/, async () => {
  const api = await startApi({ RPC_URL: chain.rpcUrl, REGISTRY_ADDRESS: chain.registry });
  try {
    const id = (await send(api)).headers.get("x-kyro-receipt");
    const status = async () => (await send(api, {}, `/v1/receipts/${id}`)).body.checkpointProof.status;
    await sleep(5200); // Receipts must be five seconds old.
    await chain.test.mine({ blocks: 1 });
    const snapshot = await chain.test.snapshot();
    await api.service.checkpoints.commit();
    expect(await status()).toBe("proven");
    await chain.test.revert({ id: snapshot });
    await api.service.checkpoints.commit();
    if ((await status()) !== "proven") throw new Error(`the checkpoint was never committed again and its receipt says ${await status()}`);
  } finally {
    await api.close();
  }
});

it("M14: a filing that the caller made up must not pass as an SEC check", async () => {
  const api = await startApi({ RPC_URL: chain.rpcUrl });
  try {
    const envelope = (await (await fetch(`${api.url}/v1/normalize`, post(document("sec-edgar", FORGED_FILING)))).json()) as any;
    expect(envelope.validation.checks).not.toContain("edgar_document");
    expect(envelope.validation).toMatchObject({ status: "passed_with_warnings", warnings: expect.arrayContaining([expect.objectContaining({ code: "not_fetched_from_sec" })]) });
  } finally {
    await api.close();
  }
});

it("L1: a rewritten signature gets the same answer offchain and onchain, and so does a genuine one", async () => {
  const twinOf = ({ attestation: { signature } }: CanonicalEnvelope) => (signature.slice(0, -2) + (signature.endsWith("1b") ? "00" : "01")) as Hex;
  const envelope = await forged(300);
  const offchain = async (e: CanonicalEnvelope) => (await checkAttestation(e, accounts.oracle.address)).valid;
  expect([await offchain(envelope), await onchain(envelope)]).toEqual([true, true]);
  expect([await offchain({ ...envelope, attestation: { ...envelope.attestation, signature: twinOf(envelope) } }), await onchain(envelope, twinOf(envelope))]).toEqual([false, false]);
});

it("L2: payments that cannot be resolved must not hold up the others", async () => {
  const api = await startApi(paid);
  try {
    const { store, service } = api;
    const long = Date.now() - 1e6;
    const rows = Array.from({ length: 51 }, (_, i) => ({
      id: randomUUID(), payer: accounts.payer.address, authorizationNonce: randomNonce(), authorizationKey: `k${i}`, signatureHash: "0x", requestHash: "0x", retrievalHash: "0x", endpoint: "/v1/quote",
      network: "eip155:4663", asset: USDG, payTo: chain.vault, amountUnits: "2000", validBefore: 1, claimedAtBlock: "0", status: "settling" as const, leaseUntil: 0, createdAt: long + i, updatedAt: long + i,
    }));
    await store.db.insert(store.t.payments).values(rows);
    // The first 50 were spent, but their events cannot be found.
    const stuck = new Set(rows.slice(0, 50).map((r) => r.authorizationNonce));
    const { client } = service.chain;
    const read = client.readContract;
    vi.spyOn(client, "readContract").mockImplementation((async (call: any) => (call.functionName === "authorizationState" && stuck.has(call.args[1]) ? true : read(call))) as never);
    await chain.test.mine({ blocks: 3 });
    for (let i = 0; i < 3; i++) await service.payments?.reconcile();
    const [last] = await store.db.select().from(store.t.payments).where(eq(store.t.payments.id, rows[50]!.id));
    if (last?.status !== "void") throw new Error(`the 51st payment expired long ago and is still ${last?.status}`);
  } finally {
    await api.close();
  }
}, 60_000);

if (POSTGRES) it.skip("L5: customer data in logs (fails the write with an SQLite trigger)");
else
  openFinding("L5: a failed write must not put a customer's response in the log", /in the log/, async () => {
    const lines: string[] = [];
    const api = await startApi({ ...paid, LOG_LEVEL: "warn" }, { write: (line) => void lines.push(line) });
    try {
      const p = await authorize(api);
      await api.store.db.run(sql`CREATE TRIGGER full BEFORE UPDATE OF envelope ON payments WHEN new.envelope IS NOT NULL BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
      expect((await send(api, p.headers)).status).toBe(502);
      expect(lines.join()).toContain("a paid call was interrupted");
      if (/accountType|transactionCount/.test(lines.join())) throw new Error("the paid response is in the log");
    } finally {
      await api.close();
    }
  });

it("L6: production with payments must not send tokens or trust data over plain http", async () => {
  const production = {
    NODE_ENV: "production", CHAIN_ID: "4663", ORACLE_PRIVATE_KEY: key(2), PUBLIC_API_URL: "https://api.example.com", X402_ENFORCE: "true", X402_PAY_TO: USDG,
    X402_FACILITATOR_TOKEN: "secret", RPC_URL: "https://rpc.example.com", X402_FACILITATOR_URL: "https://facilitator.example.com",
    DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full", WITNESS_DATABASE_URL: "postgres://api@witness.example.org/kyro?sslmode=verify-full", OPERATOR_LIST: `1:0x${"1".repeat(64)}`, HISTORY_SIGNER_URL: "https://signer.example.net",
    CHECKER_URL: "https://checker.example.net", CHECKER_TOKEN: "t".repeat(32), FREE_SIGNER_PRIVATE_KEY: key(3),
    KEEPER_URLS: "https://keeper.example.net,https://keeper.example.org",
  };
  loadConfig(production);
  for (const name of ["RPC_URL", "RPC_URL_SECOND", "X402_FACILITATOR_URL", "CHECKER_URL", "KEEPER_URLS"]) {
    const accepted = (() => {
      try {
        return Boolean(loadConfig({ ...production, [name]: name === "KEEPER_URLS" ? "http://keeper.example.net,https://keeper.example.org" : "http://insecure.example.com" }));
      } catch {
        return false;
      }
    })();
    if (accepted) throw new Error(`production accepted http for ${name}`);
  }
});

openFinding("L7: a payment must not be written off because USDG changed the order of its events", /charged 2000 units and the row says void/, async () => {
  const api = await startApi(paid);
  const { deployedBytecode } = artifact("MockUSDG");
  try {
    const [p, before] = [await authorize(api), await vaultBalance(chain)];
    facilitator.failNext("settle", 502);
    expect((await send(api, p.headers)).status).toBe(502);
    await chain.test.setCode({ address: USDG, bytecode: artifact("MockUSDG", "MockUSDGReordered").deployedBytecode.object });
    await submitDirectly(chain, p);
    await chain.test.mine({ blocks: 3 });
    await api.service.payments?.reconcile();
    const row = await api.store.findPayment({ authorizationKey: p.key });
    if (row?.status === "void") throw new Error(`the payer was charged ${(await vaultBalance(chain)) - before} units and the row says void`);
  } finally {
    await chain.test.setCode({ address: USDG, bytecode: deployedBytecode.object });
    await api.close();
  }
});
