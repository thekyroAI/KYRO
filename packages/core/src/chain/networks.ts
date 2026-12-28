import { type Address, type Hex, concat, keccak256 } from "viem";

/**
 * What Kyro knows about each public chain, in one place. Nothing here is a guess: what nobody has verified is null, and
 * whatever needs it refuses to start or says that it is off. No chain ever gets a value from another one. This file has no
 * other imports, because the website uses it too.
 */

export interface EquityListing {
  token: Address;
  feed: Address;
  /** The company's number at the SEC, for a link to its filings. */
  cik?: string | undefined;
}

export interface NetworkProfile {
  chainId: number;
  /** What the chain's operator calls it. */
  name: string;
  /** Its public endpoint. Robinhood limits it, and does not recommend it for production. */
  rpcUrl: string;
  explorerUrl: string;
  usdg: Address | null;
  /** The code of USDG whose rules Kyro has reviewed, as `usdgCode` hashes it. Without it no payment is ever confirmed there. */
  usdgCode: Hex | null;
  weth: Address | null;
  /** Null turns that venue off. */
  uniswapV2Factory: Address | null;
  uniswapV3Factory: Address | null;
  uniswapV4StateView: Address | null;
  aero: { slipstreamFactory: Address | null; volatileFactory: Address | null };
  ramses: { v3Factory: Address | null; pairFactory: Address | null; dlmmFactory: Address | null };
  equities: Record<string, EquityListing>;
}

/** The real chain, on which a payment moves real money. */
export const ROBINHOOD_CHAIN_ID = 4663;
export const ROBINHOOD_TESTNET_ID = 46630;

/** The code of USDG and of the second contract that it uses, on Robinhood Chain, read on 2026-12-24. */
export const REVIEWED_USDG_CODE: Hex = keccak256(concat(["0x3a551ac5c744af57e68a1d1431ac403c0f516ffd7d224a75746aee11fc4f3baf", "0x2512bf74f82939b5f4ac8f48057e4903fc53c894c7415228c3f4d5c8685a9f06"]));

/**
 * Stock Tokens and Chainlink USD feeds. The tokens match Robinhood's own list, https://api.robinhood.com/rhj/assets
 * (`pnpm check:live` compares them again). The feeds come from third-party references that agree with each other,
 * so each read also checks the feed's description() and the token's symbol().
 */
export const DEFAULT_EQUITIES: Record<string, EquityListing> = {
  AAPL: { token: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9", feed: "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0", cik: "320193" },
  NVDA: { token: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", feed: "0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15", cik: "1045810" },
  TSLA: { token: "0x322F0929c4625eD5bAd873c95208D54E1c003b2d", feed: "0x4A1166a659A55625345e9515b32adECea5547C38", cik: "1318605" },
};

/**
 * Uniswap addresses are from Uniswap's own deployment record:
 * https://github.com/Uniswap/contracts/blob/main/deployments/4663.md
 * Aero addresses are from https://app.aero.xyz/docs/security/ and Ramses addresses from
 * https://www.ramses.xyz/docs/contract-addresses (Robinhood tab).
 */
const MAINNET: NetworkProfile = {
  chainId: ROBINHOOD_CHAIN_ID,
  name: "Robinhood Chain",
  rpcUrl: "https://rpc.mainnet.chain.robinhood.com",
  explorerUrl: "https://robinhoodchain.blockscout.com",
  usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  usdgCode: REVIEWED_USDG_CODE,
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
  uniswapV2Factory: "0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f",
  uniswapV3Factory: "0x1f7d7550B1b028f7571E69A784071F0205FD2EfA",
  uniswapV4StateView: "0xF3334192D15450CdD385c8B70e03f9A6bD9E673b",
  aero: {
    slipstreamFactory: "0xc63d7338c178e805c544B8f897066bD3BBcBE136",
    volatileFactory: "0x8E6a9FCd1d638CC760Ffba397605Fe3355dE76D2",
  },
  ramses: {
    v3Factory: "0xE0c4ceb92d08CA985bB70fe0a22fEb121A9854A8",
    pairFactory: "0x43B2Bf9f33036a02fC7A00935571c2A6b0108e66",
    dlmmFactory: "0xdcD5F77697914E27f56FD263EF82923C8524AbAc",
  },
  equities: DEFAULT_EQUITIES,
};

/**
 * The ID, the endpoint and the explorer are from https://docs.robinhood.com/chain/connecting/, read on 2026-12-28. That page
 * and the one with the contracts name no tokens for the testnet. Before an address goes in here it needs a source and a look
 * at the chain, and USDG needs a review of its code as well.
 */
const TESTNET: NetworkProfile = {
  chainId: ROBINHOOD_TESTNET_ID,
  name: "Robinhood Chain Testnet",
  rpcUrl: "https://rpc.testnet.chain.robinhood.com",
  explorerUrl: "https://explorer.testnet.chain.robinhood.com",
  usdg: null,
  usdgCode: null,
  weth: null,
  uniswapV2Factory: null,
  uniswapV3Factory: null,
  uniswapV4StateView: null,
  aero: { slipstreamFactory: null, volatileFactory: null },
  ramses: { v3Factory: null, pairFactory: null, dlmmFactory: null },
  equities: {},
};

const PROFILES: readonly NetworkProfile[] = [MAINNET, TESTNET];

/** Null for every other chain, such as a private one for tests. Then the settings have to say everything. */
export const profileOf = (chainId: number): NetworkProfile | null => PROFILES.find((p) => p.chainId === chainId) ?? null;

/** What a chain is called in responses and on the website. Only a known chain gets a real name. */
export const chainName = (chainId: number): string => profileOf(chainId)?.name ?? `Test chain ${chainId}`;

/** Null means that no payment can be confirmed on this chain, and never that any code will do. */
export const reviewedUsdgCode = (chainId: number): Hex | null => profileOf(chainId)?.usdgCode ?? null;

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : null);
const addressesOf = ({ usdg, weth, uniswapV2Factory, uniswapV3Factory, uniswapV4StateView, aero, ramses, equities }: NetworkProfile): string[] =>
  [usdg, weth, uniswapV2Factory, uniswapV3Factory, uniswapV4StateView, ...Object.values(aero), ...Object.values(ramses), ...Object.values(equities).flatMap(({ token, feed }) => [token, feed])]
    .flatMap((a) => (a ? [a.toLowerCase()] : []));

/** The name of the other public chain that this server belongs to, or null. A provider's address says nothing, and is asked for its chain instead. */
export function serverOfOther(chainId: number, url: string): string | null {
  const host = hostOf(url);
  return PROFILES.find((p) => p.chainId !== chainId && host !== null && [p.rpcUrl, p.explorerUrl].some((known) => hostOf(known) === host))?.name ?? null;
}

/**
 * The name of the other public chain that this address is known from, or null. Only for a chain that has a profile: on a
 * private one, a stand-in may be at the address of the real contract.
 */
export function addressOfOther(chainId: number, address: string): string | null {
  const own = profileOf(chainId);
  if (!own || addressesOf(own).includes(address.toLowerCase())) return null;
  return PROFILES.find((p) => p.chainId !== chainId && addressesOf(p).includes(address.toLowerCase()))?.name ?? null;
}
