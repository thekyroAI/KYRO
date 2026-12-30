// How long an answer may be valid, and how far in the future it may be dated. People keep old verifiers, so this has to be right in the first one.
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { type HandlerResult, MAX_CLOCK_LEAD_MS, MAX_VALIDITY_MS, buildPayload, checkAttestation, signEnvelope, verifyCanonicalEnvelope } from "../src/index.js";

const account = privateKeyToAccount(`0x${"7".repeat(64)}`);
const DAY = 86_400;
const now = new Date("2026-12-28T12:00:00.000Z");
const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);
const result: HandlerResult = {
  request: { symbol: "AAPL", source: "auto" }, checks: ["price_positive"], warnings: [],
  sources: [{ name: "Chainlink Data Feed", type: "onchain", role: "data", locator: null, fetchedAt: now.toISOString(), observedAt: now.toISOString(), maxAgeSeconds: 86_400, latencyMs: 1, blockNumber: "7", contentHash: null }],
  data: { symbol: "AAPL", currency: "USD", price: { decimal: "1.5", units: "15", decimals: 1 }, basis: "per_share", provider: "finnhub", open: null, high: null, low: null, previousClose: null },
};
/** Really signed by the expected key, so nothing but its dates can be wrong with it. */
const signed = (issuedAt: Date, ttlSeconds: number) => signEnvelope(buildPayload("/v1/quote", result), { chainId: 4663, nonce: `0x${"0e".repeat(32)}`, ttlSeconds, payment: null, now: issuedAt }, account);
const verdict = async (issuedAt: Date, ttlSeconds: number) => {
  const envelope = JSON.parse(JSON.stringify(await signed(issuedAt, ttlSeconds)));
  const [one, two] = [await verifyCanonicalEnvelope(envelope, account.address, { now }), await checkAttestation(envelope, account.address, { now })];
  expect(two.valid).toBe(one.valid);
  return one;
};

describe("the dates of an answer", () => {
  it("has the limits that were decided", () => expect([MAX_VALIDITY_MS, MAX_CLOCK_LEAD_MS]).toEqual([24 * 3600 * 1000, 5 * 60 * 1000]));
  it.each([1, 300, DAY])("accepts one that is valid for %s seconds", async (ttl) => expect(await verdict(now, ttl)).toMatchObject({ valid: true, expired: false, reason: null }));
  it.each([DAY + 1, 2 * DAY, 30 * 365 * DAY])("refuses one that is valid for %s seconds, although the right key signed it", async (ttl) =>
    expect(await verdict(now, ttl)).toMatchObject({ valid: false, reason: expect.stringMatching(/more than 24 hours/) }));
  it("refuses a long one after its day too, so waiting does not help", async () => expect(await verdict(at(-10 * DAY), 20 * DAY)).toMatchObject({ valid: false, reason: expect.stringMatching(/more than 24 hours/) }));
  it.each([0, 1, 299, 300])("accepts one that is dated %s seconds ahead, because clocks differ", async (lead) => expect(await verdict(at(lead), 300)).toMatchObject({ valid: true, expired: false }));
  it.each([301, 3600, 365 * DAY])("refuses one that is dated %s seconds ahead", async (lead) => expect(await verdict(at(lead), 300)).toMatchObject({ valid: false, reason: expect.stringMatching(/5 minutes in the future/) }));
  it("still calls an old one authentic, and expired", async () => expect(await verdict(at(-400 * DAY), 300)).toMatchObject({ valid: true, expired: true }));
});
