import { type Transport, custom, defineChain, http } from "viem";
import { KyroError } from "../errors.js";
import { chainName } from "./networks.js";

/**
 * Two providers for reading one chain. If the first one fails, the second one answers, and never the other way round
 * without a reason. It is for a deployment that only reads: where money moves, a second provider has to check the first one
 * instead of standing in for it, so payments and checkpoints do not use this.
 *
 * What it takes care of:
 *  - No provider answers anything before it has shown that it serves the right chain, and it has to show that again and again.
 *  - A block that one provider has reported may be unknown to the other. Nobody is asked about a block that they have not
 *    reached, because some servers then leave out what they do not know, without saying so.
 *  - A contract that rejects a call would do so everywhere. That is an answer, and no reason to ask somebody else.
 *  - A transaction is never sent here twice.
 */
export interface Failover {
  transport: Transport;
  /** Fails unless at least one provider serves the chain. */
  assertChain(): Promise<void>;
  /** Asks every provider. Only for the start, when a wrong setting must not go unnoticed. */
  survey(): Promise<{ provider: ProviderName; state: "right" | "wrong" | "none" }[]>;
  status(): Record<ProviderName, "ok" | "unavailable" | "not_asked_yet">;
}
export type ProviderName = "primary" | "fallback";

export interface FailoverOptions {
  chainId: number;
  timeoutMs: number;
  checkMs: number;
  /** Told when a provider stops or starts being used. Never contains an address, because that may hold a key. */
  notify?: (message: string) => void;
}

/** How long a provider that failed is only a last resort. */
const REST_MS = 15_000;
/** A healthy chain head is seconds old. */
const STALE_HEAD_SECONDS = 60;
/** If nobody answered: a provider that limits requests often does so for less than a second. */
const PAUSES_MS = [150, 400, 900];
const HEAD_ATTEMPTS = 4;
const HEAD_PAUSE_MS = 250;

/** Everything that may be asked again somewhere else. Nothing that changes the chain is on this list. */
const READS: ReadonlySet<string> = new Set([
  "eth_blockNumber", "eth_call", "eth_chainId", "eth_estimateGas", "eth_feeHistory", "eth_gasPrice", "eth_getBalance", "eth_getBlockByHash", "eth_getBlockByNumber",
  "eth_getBlockReceipts", "eth_getCode", "eth_getLogs", "eth_getStorageAt", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_maxPriorityFeePerGas",
]);
/** Where these calls say which block they are about. */
const BLOCK_AT: Record<string, number> = { eth_call: 1, eth_getBalance: 1, eth_getCode: 1, eth_getTransactionCount: 1, eth_getStorageAt: 2, eth_getBlockByNumber: 0 };

interface Call { method: string; params?: unknown }
interface Provider {
  name: ProviderName;
  send(call: Call): Promise<unknown>;
  verified: Promise<void> | null;
  /** On a clock that only goes forward, as are the others. */
  verifiedUntil: number;
  restsUntil: number;
  /** The newest block that it has reported. */
  head: bigint;
  state: "ok" | "unavailable" | "not_asked_yet";
}

class WrongChain extends Error {}
class Behind extends Error {}

const chainOf = function* (error: unknown) {
  for (let e = error, n = 0; e instanceof Error && n < 10; e = e.cause, n++) yield e as Error & { code?: unknown; status?: unknown; details?: unknown };
};
/** The contract itself refused, so the call has been answered. */
const isRevert = (error: unknown) => [...chainOf(error)].some((e) => e.code === 3 || /\brevert/i.test(`${e.details ?? ""} ${e.message}`));
/** The provider is down, or lets nobody in. Otherwise it may only refuse this one call, such as one for too many blocks. */
const isOutage = (error: unknown) => {
  const errors = [...chainOf(error)];
  const status = errors.find((e) => typeof e.status === "number")?.status as number | undefined;
  if (status !== undefined) return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
  return !errors.some((e) => e.name === "RpcRequestError") || errors.some((e) => e.code === 429 || e.code === -32005);
};

const pinned = ({ method, params }: Call): bigint | null => {
  const list = Array.isArray(params) ? params : [];
  const block = method === "eth_getLogs" ? (list[0] as { toBlock?: unknown } | undefined)?.toBlock : method in BLOCK_AT ? list[BLOCK_AT[method] as number] : undefined;
  return typeof block === "string" && /^0x[0-9a-f]+$/i.test(block) ? BigInt(block) : null;
};
interface Head { number: bigint; timestamp: bigint }
const headIn = (block: unknown): Head | null => {
  const { number, timestamp } = (block ?? {}) as { number?: unknown; timestamp?: unknown };
  return typeof number === "string" && typeof timestamp === "string" ? { number: BigInt(number), timestamp: BigInt(timestamp) } : null;
};

export function createFailover(urls: readonly [primary: string, fallback: string], { chainId, timeoutMs, checkMs, notify = () => {} }: FailoverOptions): Failover {
  const chain = defineChain({ id: chainId, name: chainName(chainId), nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [] } } });
  const providers = urls.map((url, i): Provider => {
    const { request } = http(url, { batch: { batchSize: 50 }, timeout: timeoutMs, retryCount: 0 })({ chain, retryCount: 0 });
    return { name: i === 0 ? "primary" : "fallback", send: (call) => request(call as never), verified: null, verifiedUntil: 0, restsUntil: 0, head: 0n, state: "not_asked_yet" };
  });
  const now = () => performance.now();

  const fell = (provider: Provider, why: string) => {
    provider.restsUntil = now() + REST_MS;
    if (provider.state !== "unavailable") notify(`The ${provider.name} RPC provider ${why}`);
    provider.state = "unavailable";
  };
  const rose = (provider: Provider) => {
    provider.restsUntil = 0;
    if (provider.state === "unavailable") notify(`The ${provider.name} RPC provider answers again`);
    provider.state = "ok";
  };

  function verify(provider: Provider): Promise<void> {
    if (provider.verified && now() < provider.verifiedUntil) return provider.verified;
    provider.verifiedUntil = Number.POSITIVE_INFINITY;
    const asked = provider.send({ method: "eth_chainId" }).then((id) => {
      if (typeof id !== "string" || !/^0x[0-9a-f]+$/i.test(id)) throw new Error("no valid chain ID");
      if (BigInt(id) !== BigInt(chainId)) throw new WrongChain(`RPC serves chain ${BigInt(id)}, but chain ${chainId} is configured`);
      provider.verifiedUntil = now() + checkMs;
    });
    provider.verified = asked;
    asked.catch(() => (provider.verified = null));
    return asked;
  }

  /** Waits a moment for a provider that is a little behind. */
  async function reach(provider: Provider, block: bigint): Promise<void> {
    for (let attempt = 0; provider.head < block; attempt++) {
      if (attempt === HEAD_ATTEMPTS) throw new Behind(`The ${provider.name} RPC provider has not reached this block`);
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, HEAD_PAUSE_MS));
      learn(provider, BigInt((await provider.send({ method: "eth_blockNumber" })) as string));
    }
  }
  const learn = (provider: Provider, block: bigint) => {
    if (block > provider.head) provider.head = block;
  };

  async function ask(provider: Provider, call: Call): Promise<unknown> {
    await verify(provider);
    const block = pinned(call);
    if (block !== null) await reach(provider, block);
    const answer = await provider.send(call);
    if (call.method === "eth_blockNumber" && typeof answer === "string") learn(provider, BigInt(answer));
    const head = call.method === "eth_getBlockByNumber" ? headIn(answer) : null;
    if (head) learn(provider, head.number);
    return answer;
  }

  /** The preferred order: the first provider first, unless it rests. */
  const inOrder = () => [...providers].sort((a, b) => Number(a.restsUntil > now()) - Number(b.restsUntil > now()));

  async function request(call: Call): Promise<unknown> {
    if (!READS.has(call.method)) {
      const [primary] = providers as [Provider, Provider];
      await verify(primary);
      return primary.send(call);
    }
    const started = now();
    for (let round = 0; ; round++) {
      try {
        return await askAll(call);
      } catch (error) {
        const pause = PAUSES_MS[round];
        // Not after a long wait, because whoever asked is waiting too.
        if (pause === undefined || isRevert(error) || !(error instanceof Error) || error instanceof WrongChain || !isOutage(error) || now() - started > timeoutMs) throw error;
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
  }

  async function askAll(call: Call): Promise<unknown> {
    const wantsHead = call.method === "eth_getBlockByNumber" && Array.isArray(call.params) && call.params[0] === "latest";
    let first: unknown;
    let old: { provider: Provider; answer: unknown; head: Head } | null = null;
    for (const provider of inOrder()) {
      try {
        const answer = await ask(provider, call);
        const head = wantsHead ? headIn(answer) : null;
        if (wantsHead && !head) throw new Error("no valid block");
        // One that stands still looks healthy otherwise. If the other one is no further, the chain itself stands still.
        if (head && BigInt(Math.floor(Date.now() / 1000)) - head.timestamp > STALE_HEAD_SECONDS) {
          if (!old || head.number > old.head.number) old = { provider, answer, head };
          continue;
        }
        if (old) fell(old.provider, "has fallen behind the chain");
        rose(provider);
        return answer;
      } catch (error) {
        if (isRevert(error)) {
          rose(provider);
          throw error;
        }
        if (error instanceof WrongChain) fell(provider, `serves another chain than ${chainName(chainId)}, and is not used`);
        else if (error instanceof Behind) fell(provider, "has fallen behind the chain");
        else if (isOutage(error)) fell(provider, "does not answer");
        first ??= error;
      }
    }
    if (old) return old.answer;
    throw first;
  }

  const survey = () =>
    Promise.all(providers.map(async (provider) => ({
      provider: provider.name,
      state: await verify(provider).then(() => (rose(provider), "right" as const), (error: unknown) => {
        fell(provider, error instanceof WrongChain ? `serves another chain than ${chainName(chainId)}, and is not used` : "does not answer");
        return error instanceof WrongChain ? ("wrong" as const) : ("none" as const);
      }),
    })));

  return {
    transport: custom({ request: request as never }, { retryCount: 0 }),
    survey,
    status: () => Object.fromEntries(providers.map(({ name, state }) => [name, state])) as ReturnType<Failover["status"]>,
    async assertChain() {
      let wrong: WrongChain | undefined;
      let cause: unknown;
      for (const provider of inOrder()) {
        try {
          return await verify(provider);
        } catch (error) {
          fell(provider, error instanceof WrongChain ? `serves another chain than ${chainName(chainId)}, and is not used` : "does not answer");
          if (error instanceof WrongChain) wrong ??= error;
          else cause ??= error;
        }
      }
      // While one may still be the right one, nothing shows that the setting is wrong.
      if (wrong && !cause) throw new KyroError("UPSTREAM_INVALID", wrong.message);
      throw new KyroError("UPSTREAM_UNAVAILABLE", "No RPC of the chain did answer", { cause });
    },
  };
}
