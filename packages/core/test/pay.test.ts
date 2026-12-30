import { type Hex, encodeAbiParameters, keccak256, parseAbiParameters, recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { PAYMENT_SCHEME, TRANSFER_WITH_AUTHORIZATION, createKyroPayment, kyroExactScheme, paymentNonce } from "../src/chain/x402.js";

const account = privateKeyToAccount(`0x${"11".repeat(32)}`);
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const kyro = { scheme: PAYMENT_SCHEME, api: "https://api.example", deployment: "d1", epoch: "e1" } as const;
const secret = `0x${"5e".repeat(32)}`;
const terms = (over: object = {}, binding: object | undefined = kyro) => ({
  x402Version: 2, resource: { url: "https://api.example/v1/quote" },
  accepts: [{ scheme: "exact", network: "eip155:4663", asset: USDG, amount: "5000", payTo: `0x${"22".repeat(20)}`, maxTimeoutSeconds: 120, extra: { name: "Global Dollar", version: "1", kyro: binding }, ...over }],
});
const limits = { chainId: 4663, asset: USDG, maxAmount: 5000n, payTo: `0x${"22".repeat(20)}` } as const;

describe("payments to Kyro", () => {
  it("binds the nonce to every part of the deployment and to the secret", () => {
    const nonce = paymentNonce(kyro, secret);
    // Other languages have to compute the same value, so the encoding must not change.
    expect(nonce).toBe(keccak256(encodeAbiParameters(parseAbiParameters("string, string, string, string, bytes32"), ["KYRO payment/2", "https://api.example", "d1", "e1", secret as Hex])));
    expect(nonce).toBe("0x19b55cc41db6a654b16c8ccdbf0ebee6c7227239e7400c8d3ea458534b515a7c");
    const others = [{ ...kyro, api: "https://api.exampl" }, { ...kyro, deployment: "d2" }, { ...kyro, epoch: "e2" }, { ...kyro, deployment: "d1e", epoch: "1" }].map((b) => paymentNonce(b, secret));
    expect(new Set([nonce, ...others, paymentNonce(kyro, `0x${"5f".repeat(32)}`)]).size).toBe(6);
  });
  it("signs exactly the terms, with a new secret each time", async () => {
    const [a, b] = [await createKyroPayment(terms(), account, limits), await createKyroPayment(terms(), account, limits)];
    expect(a.retrievalNonce).not.toBe(b.retrievalNonce);
    const { authorization: auth, signature } = a.payload.payload;
    expect(auth).toMatchObject({ from: account.address, value: "5000", nonce: paymentNonce(kyro, a.retrievalNonce) });
    const message = { from: auth.from as Hex, to: auth.to as Hex, value: 5000n, validAfter: 0n, validBefore: BigInt(auth.validBefore), nonce: auth.nonce as Hex };
    const domain = { name: "Global Dollar", version: "1", chainId: 4663, verifyingContract: USDG } as const;
    expect(await recoverTypedDataAddress({ domain, types: TRANSFER_WITH_AUTHORIZATION, primaryType: "TransferWithAuthorization", message, signature })).toBe(account.address);
    expect(JSON.parse(Buffer.from(a.headers["PAYMENT-SIGNATURE"], "base64").toString())).toEqual(JSON.parse(JSON.stringify(a.payload)));
    expect(JSON.stringify(a.payload)).not.toContain(a.retrievalNonce.slice(2));
  });
  it.each([
    ["a higher price", terms({ amount: "5001" }), limits, /over the limit/],
    ["another token", terms({ asset: `0x${"33".repeat(20)}` }), limits, /expected token/],
    ["another chain", terms({ network: "eip155:1" }), limits, /expected chain/],
    ["no deployment", terms({}, {}), limits, /which Kyro deployment/],
    ["another payee", terms({ payTo: `0x${"44".repeat(20)}` }), limits, /not 0x2222/],
    ["a payee that the caller never named", terms(), { ...limits, payTo: undefined as never }, /Set limits.payTo/],
    ["an authorization that is good for too long", terms({ maxTimeoutSeconds: 901 }), limits, /901 seconds, and 900 is the most/],
    ["an authorization for no time at all", terms({ maxTimeoutSeconds: 0 }), limits, /the most/],
    ["another API", terms(), { ...limits, api: "https://other.example" }, /not https:\/\/other/],
  ])("refuses to sign for %s", async (_, required, limit, message) => {
    await expect(createKyroPayment(required, account, limit)).rejects.toThrow(message);
  });
});

describe("the scheme for the standard x402 client", () => {
  it("makes the same payment, with the secret inside it", async () => {
    const scheme = kyroExactScheme(account, limits);
    expect(scheme.scheme).toBe("exact");
    const [offer] = terms().accepts;
    const made = (await scheme.createPaymentPayload(2, offer as never)) as any;
    const { retrievalNonce, authorization } = made.payload;
    expect(retrievalNonce).toMatch(/^0x[0-9a-f]{64}$/);
    expect(authorization).toMatchObject({ from: account.address, value: "5000", nonce: paymentNonce(kyro, retrievalNonce) });
    expect(((await scheme.createPaymentPayload(2, offer as never)) as any).payload.retrievalNonce).not.toBe(retrievalNonce);
  });
  it("keeps to the limits, and to version 2", async () => {
    const scheme = kyroExactScheme(account, limits);
    await expect(scheme.createPaymentPayload(2, terms({ amount: "5001" }).accepts[0] as never)).rejects.toThrow(/over the limit/);
    await expect(scheme.createPaymentPayload(1, terms().accepts[0] as never)).rejects.toThrow();
  });
});
