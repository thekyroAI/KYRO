import { describe, expect, it } from "vitest";
import { explorerOf } from "../lib/explorer";

const BLOCKSCOUT = "https://robinhoodchain.blockscout.com";
const mainnet = { id: 4663, isMainnet: true, explorerUrl: BLOCKSCOUT };

describe("the explorer that links point to, on the website for Robinhood Chain", () => {
  it("is Blockscout when the API names it", () => {
    expect(explorerOf(mainnet)).toBe(BLOCKSCOUT);
  });

  it("is still Blockscout before the API answers, or when the API names no explorer", () => {
    expect(explorerOf(undefined)).toBe(BLOCKSCOUT);
    expect(explorerOf(null)).toBe(BLOCKSCOUT);
    expect(explorerOf({ ...mainnet, explorerUrl: null })).toBe(BLOCKSCOUT);
    expect(explorerOf({ ...mainnet, explorerUrl: "" })).toBe(BLOCKSCOUT);
    expect(explorerOf({ ...mainnet, explorerUrl: `${BLOCKSCOUT}/` })).toBe(BLOCKSCOUT);
  });

  it("is never the explorer of another chain, and there is none for an API on another chain", () => {
    expect(explorerOf({ ...mainnet, explorerUrl: "https://explorer.testnet.chain.robinhood.com" })).toBe(BLOCKSCOUT);
    expect(explorerOf({ id: 46630, isMainnet: false, explorerUrl: "https://explorer.testnet.chain.robinhood.com" })).toBeNull();
    expect(explorerOf({ ...mainnet, isMainnet: false })).toBeNull();
  });

  it("is none on a private chain whose API names none, so that links open the sandbox", () => {
    expect(explorerOf(undefined, { chainId: 846630999 }, null)).toBeNull();
    expect(explorerOf({ id: 846630999, isMainnet: false, explorerUrl: null }, { chainId: 846630999 }, null)).toBeNull();
  });
});
