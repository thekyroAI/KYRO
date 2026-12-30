// What the mainnet website says about paid calls has to agree with the paid API, and must not offer more than it has.
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const load = async (free: string) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_CHAIN_ID", "4663");
  vi.stubEnv("NEXT_PUBLIC_FREE", free);
  return import("../lib/paid");
};
afterEach(() => vi.unstubAllEnvs());

describe("the paid API on the mainnet website", () => {
  it("has three endpoints at 0.01 each, and neither quotes nor DEX liquidity", async () => {
    const { OFFERS, isOffered, paidPrice } = await load("true");
    expect(OFFERS.map(({ path }) => [path, paidPrice(path)])).toEqual([["/v1/wallet/state", "$0.01"], ["/v1/tx/decode", "$0.01"], ["/v1/normalize", "$0.01"]]);
    for (const path of ["/v1/quote", "/v1/dex/liquidity"]) expect([isOffered(path), paidPrice(path)]).toEqual([false, null]);
    expect(OFFERS.every(({ path }) => isOffered(path))).toBe(true);
  });
  it("hides nothing on another website", async () => {
    const { isOffered } = await load("");
    expect(["/v1/quote", "/v1/dex/liquidity", "/v1/operators"].every(isOffered)).toBe(true);
  });
  it("agrees in its example to no more than the price, for the chain, wallet and API that it names", async () => {
    const { PAID_API, paidExample } = await load("true");
    expect(BigInt(Number(PAID_API.price) * 1e6)).toBe(10_000n);
    for (const part of ["maxAmount: 10_000n", 'maxAmountPerPayment: "10000"', "eip155:4663", PAID_API.url, PAID_API.payTo, PAID_API.signer]) expect(paidExample).toContain(part);
  });
  it("is not contradicted anywhere", () => {
    const root = new URL("..", import.meta.url);
    const files = ["app", "components"].flatMap((folder) => (readdirSync(new URL(folder, root), { recursive: true }) as string[]).filter((name) => name.endsWith(".tsx")).map((name) => `${folder}/${name}`));
    expect(files.length).toBeGreaterThan(20);
    for (const name of files) expect(readFileSync(new URL(name, root), "utf8"), name).not.toMatch(/takes no payments|read-only|no call needs a key or a payment/i);
  });
});
