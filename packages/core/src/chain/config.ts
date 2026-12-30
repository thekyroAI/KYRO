import { type Address, type PublicClient, createPublicClient, defineChain, http } from "viem";
import type { Source } from "../envelope.js";
import { KyroError } from "../errors.js";
import { type Failover, createFailover } from "./failover.js";
import { type EquityListing, chainName } from "./networks.js";

export interface ChainConfig {
  chainId: number;
  rpcUrl: string;
  /** Null if no explorer shows this chain. Then no links are given, because one to another chain would mislead. */
  explorerUrl: string | null;
  usdg: Address;
  /** Null if it is not known. Then it is not looked for in wallets, and ETH pools are not found under its name. */
  weth: Address | null;
  /** A null address turns that venue off. */
  uniswapV2Factory: Address | null;
  uniswapV3Factory: Address | null;
  uniswapV4StateView: Address | null;
  aero: { slipstreamFactory: Address | null; volatileFactory: Address | null };
  ramses: { v3Factory: Address | null; pairFactory: Address | null; dlmmFactory: Address | null };
  equities: Record<string, EquityListing>;
  timeoutMs: number;
  /** How many blocks back a wallet's token transfers are looked up. */
  historyBlocks: number;
}

export const explorerLink = ({ explorerUrl }: Pick<ChainConfig, "explorerUrl">, path: `${"tx" | "address" | "token"}/${string}`): string | null =>
  explorerUrl === null ? null : `${explorerUrl}/${path}`;

export interface ChainContext {
  config: ChainConfig;
  client: PublicClient;
  /** Fails unless the RPC really serves the configured chain. A success counts for five minutes, and a failure is never kept. */
  assertChain(): Promise<void>;
  /** Only with a second provider that stands in for the first. */
  failover?: Pick<Failover, "survey" | "status">;
}

export interface ChainOptions {
  /** Another provider, which answers when RPC_URL does not. For a deployment that only reads: see failover.ts. */
  fallbackUrl?: string | undefined;
  notify?: ((message: string) => void) | undefined;
}

/** How long an RPC is believed to serve the chain that it served last. A provider can point an address at another chain. */
const CHAIN_CHECK_MS = 5 * 60_000;

export function createChain(config: ChainConfig, { fallbackUrl, notify }: ChainOptions = {}): ChainContext {
  const failover = fallbackUrl ? createFailover([config.rpcUrl, fallbackUrl], { chainId: config.chainId, timeoutMs: Math.ceil(config.timeoutMs / 2), checkMs: CHAIN_CHECK_MS, ...(notify && { notify }) }) : null;
  const client = createPublicClient({
    chain: defineChain({
      id: config.chainId,
      name: chainName(config.chainId),
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [config.rpcUrl] } },
    }),
    transport: failover?.transport ?? http(config.rpcUrl, { batch: { batchSize: 50 }, timeout: Math.ceil(config.timeoutMs / 2), retryCount: 1, retryDelay: 100 }),
  });
  if (failover) return { config, client, assertChain: failover.assertChain, failover };
  let verified: Promise<void> | null = null;
  /** On a clock that only goes forward. Infinity while the RPC is still being asked. */
  let until = 0;
  return {
    config,
    client,
    assertChain() {
      if (verified && performance.now() < until) return verified;
      until = Number.POSITIVE_INFINITY;
      const asked = rpc(client.getChainId()).then((id) => {
        if (id !== config.chainId)
          throw new KyroError("UPSTREAM_INVALID", `RPC serves chain ${id}, but chain ${config.chainId} is configured`);
        until = performance.now() + CHAIN_CHECK_MS;
      });
      verified = asked;
      asked.catch(() => (verified = null));
      return asked;
    },
  };
}

/** Reports a failed RPC call without exposing the endpoint, whose URL may contain a key. */
export async function rpc<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof KyroError) throw error;
    throw new KyroError("UPSTREAM_UNAVAILABLE", "The RPC of the chain did not answer", { cause: error });
  }
}

const REVERTS = new Set(["ContractFunctionRevertedError", "ContractFunctionZeroDataError", "AbiDecodingZeroDataError"]);

/**
 * For a read a contract may legitimately not support: null if the contract rejects it. An RPC outage
 * still throws, so "could not ask" is never reported as "does not exist".
 */
export async function optionalRead<T>(call: Promise<T>): Promise<T | null> {
  try {
    return await call;
  } catch (error) {
    for (let e: unknown = error; e instanceof Error; e = e.cause) if (REVERTS.has(e.name)) return null;
    return rpc(Promise.reject(error));
  }
}

export interface Snapshot {
  blockNumber: bigint;
  observedAt: Date;
  chainName: string;
  started: number;
}

/** Pins a block, so every value in one response describes the same state. */
export async function takeSnapshot(chain: ChainContext): Promise<Snapshot> {
  const started = Date.now();
  await chain.assertChain();
  const block = await rpc(chain.client.getBlock());
  return { blockNumber: block.number, observedAt: new Date(Number(block.timestamp) * 1000), chainName: chainName(chain.config.chainId), started };
}

/** A healthy chain head is seconds old, so an older one means that the RPC has fallen behind. */
export const MAX_BLOCK_AGE_SECONDS = 120;

export function chainSource(snapshot: Snapshot, locator: string | null, name = snapshot.chainName): Source {
  return {
    name,
    type: "onchain",
    role: "data",
    locator,
    fetchedAt: new Date().toISOString(),
    observedAt: snapshot.observedAt.toISOString(),
    maxAgeSeconds: MAX_BLOCK_AGE_SECONDS,
    latencyMs: Date.now() - snapshot.started,
    blockNumber: snapshot.blockNumber.toString(),
    contentHash: null,
  };
}
