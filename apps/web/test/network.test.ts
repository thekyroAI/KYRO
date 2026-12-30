import { describe, expect, it } from "vitest";
import { networkOf } from "../lib/network";

const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const MAINNET_RPC = "https://rpc.mainnet.chain.robinhood.com";
const TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";
const TEST = { chainId: "846630999", rpcUrl: "https://staging.test/rpc" };

describe("which chain the website is for", () => {
  it("is none without a setting, and never the real one by mistake", () => {
    for (const set of [{}, { chainId: "" }, { rpcUrl: MAINNET_RPC }, { test: "true" }]) expect(() => networkOf(set)).toThrow(/NEXT_PUBLIC_CHAIN_ID is not set/);
  });
  it("is Robinhood Chain if it says so, with no banner unless asked", () => {
    expect(networkOf({ chainId: "4663" })).toEqual({ chainId: 4663, rpcUrl: MAINNET_RPC, usdg: USDG, test: false, isPrivate: false, name: "Robinhood Chain", sampleToken: { address: WETH, label: "WETH" } });
    expect(networkOf({ chainId: "4663", test: "true" })).toMatchObject({ chainId: 4663, test: true, isPrivate: false });
  });
  it("is the testnet with nothing of the real chain, and without a USDG that nobody has verified", () => {
    expect(networkOf({ chainId: "46630" })).toEqual({ chainId: 46630, rpcUrl: TESTNET_RPC, usdg: null, test: true, isPrivate: false, name: "Robinhood Chain Testnet", sampleToken: null });
    expect(networkOf({ chainId: "46630", test: "false" }).test).toBe(true);
  });
  it("always shows the banner on a private chain, and never asks a public one about it", () => {
    expect(networkOf({ ...TEST, usdg: USDG })).toEqual({ chainId: 846630999, rpcUrl: TEST.rpcUrl, usdg: USDG, test: true, isPrivate: true, name: "Test chain 846630999", sampleToken: null });
    expect(networkOf(TEST).usdg).toBeNull();
    expect(networkOf({ ...TEST, test: "false" }).test).toBe(true);
    expect(() => networkOf({ chainId: TEST.chainId })).toThrow(/its own provider/);
    for (const rpcUrl of [MAINNET_RPC, `${MAINNET_RPC}/`, TESTNET_RPC]) expect(() => networkOf({ ...TEST, rpcUrl }), rpcUrl).toThrow(/its own provider/);
  });
  it("does not mix the real chain and the testnet", () => {
    expect(() => networkOf({ chainId: "4663", rpcUrl: TESTNET_RPC })).toThrow(/belongs to Robinhood Chain Testnet/);
    expect(() => networkOf({ chainId: "46630", rpcUrl: MAINNET_RPC })).toThrow(/NEXT_PUBLIC_RPC_URL belongs to Robinhood Chain,/);
    expect(() => networkOf({ chainId: "46630", usdg: USDG.toLowerCase() })).toThrow(/NEXT_PUBLIC_USDG_ADDRESS belongs to Robinhood Chain,/);
    expect(() => networkOf({ chainId: "46630", sampleToken: WETH })).toThrow(/NEXT_PUBLIC_TEST_TOKEN belongs to Robinhood Chain,/);
  });
  it("refuses settings that make no sense", () => {
    for (const chainId of ["x", "-1", "1.5"]) expect(() => networkOf({ ...TEST, chainId })).toThrow(/must be a chain ID/);
    expect(() => networkOf({ ...TEST, usdg: "0x12" })).toThrow(/must be an address/);
  });
});
