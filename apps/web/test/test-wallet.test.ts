import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { testWallet } from "../lib/test-wallet";

const box = (values = new Map<string, string>()) => ({ getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) }) as Storage;

it("makes one wallet for each browser and private chain, and none for a public one", () => {
  const [mine, yours] = [box(), box()];
  const { address } = testWallet(846630999, () => mine);
  expect(testWallet(846630999, () => mine).address).toBe(address);
  expect(testWallet(846630999, () => yours).address).not.toBe(address);
  expect(testWallet(31337, () => mine).address).not.toBe(address);
  for (const chainId of [4663, 46630]) expect(() => testWallet(chainId, () => mine)).toThrow(/no test wallet on Robinhood Chain/);
});

it("works without storage, and replaces an entry that is damaged", () => {
  const off = () => { throw new Error("off"); };
  expect(testWallet(1, off).address).toMatch(/^0x/);
  expect(testWallet(1, () => box(new Map([["kyro:test-wallet:1", "0x12"]]))).address).toMatch(/^0x/);
});

it("has no private key in the source of the website", () => {
  const folders = ["../lib", "../components", "../app"].map((f) => new URL(`${f}/`, import.meta.url));
  for (const folder of folders)
    for (const file of readdirSync(folder, { recursive: true }) as string[])
      if (/\.(ts|tsx)$/.test(file)) expect(readFileSync(new URL(file, folder), "utf8"), file).not.toMatch(/0x[0-9a-fA-F]{64}(?![0-9a-fA-F])|TEST_WALLET_KEY/);
});
