import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { type ChainContext, DEFAULT_EQUITIES, REVIEWED_USDG_CODE, addressOfOther, chainName, claimOf, judge, profileOf, reviewedUsdgCode, serverOfOther } from "../src/index.js";

const OWN = `0x${"12".repeat(20)}`;
const [main, testnet] = [profileOf(4663)!, profileOf(46630)!];

describe("what is known about each chain", () => {
  it("has the two public chains, and nothing about any other", () => {
    expect([main, testnet].map(({ chainId, name }) => [chainId, name])).toEqual([[4663, "Robinhood Chain"], [46630, "Robinhood Chain Testnet"]]);
    for (const id of [0, 1, 31337, 846630999, Number.NaN]) expect(profileOf(id), String(id)).toBeNull();
    expect([4663, 46630, 846630999].map(chainName)).toEqual(["Robinhood Chain", "Robinhood Chain Testnet", "Test chain 846630999"]);
  });
  it("has whole addresses for the real chain", () => {
    const { usdg, weth, uniswapV2Factory, uniswapV3Factory, uniswapV4StateView, aero, ramses } = main;
    const all = [usdg, weth, uniswapV2Factory, uniswapV3Factory, uniswapV4StateView, ...Object.values(aero), ...Object.values(ramses), ...Object.values(DEFAULT_EQUITIES).flatMap((e) => [e.token, e.feed])];
    expect(all).toHaveLength(16);
    for (const address of all) expect(getAddress(address as string)).toBe(address); // Also checks the checksum.
    expect(main.usdgCode).toBe(REVIEWED_USDG_CODE);
  });
  it("says null for what nobody has verified on the testnet, and takes nothing from the real chain", () => {
    const { chainId: _, name: __, rpcUrl, explorerUrl, aero, ramses, equities, ...rest } = testnet;
    expect([...Object.values(rest), ...Object.values(aero), ...Object.values(ramses)].every((v) => v === null)).toBe(true);
    expect(equities).toEqual({});
    expect([rpcUrl, explorerUrl]).toEqual(["https://rpc.testnet.chain.robinhood.com", "https://explorer.testnet.chain.robinhood.com"]);
  });
  it("knows whose a server is, however it is written", () => {
    for (const url of [main.rpcUrl, `${main.explorerUrl}/tx/1`, "https://RPC.MAINNET.chain.robinhood.com:443"]) {
      expect(serverOfOther(46630, url), url).toBe("Robinhood Chain");
      expect(serverOfOther(31337, url), url).toBe("Robinhood Chain");
      expect(serverOfOther(4663, url), url).toBeNull();
    }
    expect(serverOfOther(4663, testnet.rpcUrl)).toBe("Robinhood Chain Testnet");
    for (const url of ["http://127.0.0.1:8545", "https://provider.example/key", "/rpc", ""]) for (const id of [4663, 46630, 31337]) expect(serverOfOther(id, url), url).toBeNull();
  });
  it("knows an address of the real chain on the testnet, and lets a private chain have a stand-in there", () => {
    for (const address of [main.usdg!, main.weth!.toLowerCase(), main.ramses.dlmmFactory!, main.equities.TSLA!.feed]) {
      expect(addressOfOther(46630, address), address).toBe("Robinhood Chain");
      for (const id of [4663, 31337]) expect(addressOfOther(id, address), address).toBeNull();
    }
    expect(addressOfOther(46630, OWN)).toBeNull();
  });
});

describe("the reviewed code of USDG", () => {
  it("is known for the real chain only", () => expect([4663, 46630, 31337].map(reviewedUsdgCode)).toEqual([REVIEWED_USDG_CODE, null, null]));
  it("is never taken for granted: without it nothing is decided, and no provider is asked", async () => {
    // Any use of these throws, which would give another reason.
    const chains = [{}, {}] as ChainContext[];
    const claim = claimOf(`eip155:46630:${OWN}:${OWN}:0x${"1".repeat(64)}`, [OWN, OWN, OWN, "1"].join(), 1)!;
    expect(claim).not.toBeNull();
    for (const options of [{}, { code: null }, { code: undefined }, { code: reviewedUsdgCode(46630) }]) expect(await judge(chains, claim, options)).toEqual({ is: "unclear", why: "nobody has reviewed the code of USDG on this chain" });
  });
});
