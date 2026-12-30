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
 *  - A provider that limits requests is not down. It gets a short pause, and nobody asks it before that is over, because
 *    asking at once again only makes the limit last.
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
/** If nobody answered. */
const PAUSES_MS = [150, 400, 900];
/** The pause of a provider that limits requests. Most limits count by the second, so it soon stays at one. Only if nothing gets through for long, it is not worth waiting for. */
const LIMIT_PAUSES_MS = [250, 250, 250, 250, 500, 1000, 1000, 4000];
/** Those who wait for a pause to end do not all ask in the same moment. */
const SPREAD_MS = 250;
/** Nobody waits for the end of a longer pause than this. */
const MAX_WAIT_MS = 2000;
const HEAD_ATTEMPTS = 4;
const HEAD_PAUSE_MS = 250;

/** Everything that may be asked again somewhere else. Nothing that changes the chain is on this list. */
const READS: ReadonlySet<string> = new Set([
  "eth_blockNumber", "eth_call", "eth_chainId", "eth_estimateGas", "eth_feeHistory", "eth_gasPrice", "eth_getBalance", "eth_getBlockByHash", "eth_getBlockByNumber",
  "eth_getBlockReceipts", "eth_getCode", "eth_getLogs", "eth_getStorageAt", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_maxPriorityFeePerGas",
]);
/** Where these calls say which block they are about. */
const BLOCK_AT: Record<string, number> = { eth_call: 1, eth_getBalance: 1, eth_getCode: 1, eth_getTransactionCount: 1, eth_getStorageAt: 2, eth_getBlockByNumber: 0, eth_getBlockReceipts: 0 };

interface Call { method: string; params?: unknown }
interface Provider {
  name: ProviderName;
  send(call: Call): Promise<unknown>;
  verified: Promise<void> | null;
  /** On a clock that only goes forward, as are the others. */
  verifiedUntil: number;
  restsUntil: number;
  /** While it limits requests. */
  limitedUntil: number;
  limitedAt: number;
  /** Pauses in a row without any answer in between. */
  limits: number;
  asksHead: Promise<void> | null;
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

/** The provider is there, and has had too many requests. */
const isLimit = (error: unknown) => [...chainOf(error)].some((e) => e.status === 429 || (e.name === "RpcRequestError" && (e.code === 429 || e.code === -32005)));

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
    return { name: i === 0 ? "primary" : "fallback", send: (call) => request(call as never), verified: null, verifiedUntil: 0, restsUntil: 0, limitedUntil: 0, limitedAt: Number.NEGATIVE_INFINITY, limits: 0, asksHead: null, head: 0n, state: "not_asked_yet" };
  });
  const now = () => performance.now();

  const fell = (provider: Provider, why: string, restMs = REST_MS) => {
    provider.restsUntil = Math.max(provider.restsUntil, now() + restMs);
    if (provider.state !== "unavailable") notify(`The ${provider.name} RPC provider ${why}`);
    provider.state = "unavailable";
  };
  /** `asked` is when the request was sent. Many requests sent at once count as one, however many of them are refused. */
  const limited = (provider: Provider, asked: number) => {
    if (asked <= provider.limitedAt) return;
    const pause = LIMIT_PAUSES_MS[Math.min(provider.limits++, LIMIT_PAUSES_MS.length - 1)] as number;
    provider.limitedAt = now();
    provider.limitedUntil = provider.limitedAt + pause;
    fell(provider, "does not answer", 0);
  };
  const failed = (provider: Provider, error: unknown, asked: number) => {
    if (error instanceof WrongChain) fell(provider, `serves another chain than ${chainName(chainId)}, and is not used`);
    else if (isLimit(error)) limited(provider, asked);
    else fell(provider, "does not answer");
  };
  const rose = (provider: Provider, asked = now()) => {
    // An answer to an older request does not show that the limit is over.
    if (asked <= provider.limitedAt && provider.limitedUntil > now()) return;
    provider.restsUntil = provider.limitedUntil = provider.limits = 0;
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
      // One question for everybody who waits.
      await (provider.asksHead ??= provider.send({ method: "eth_blockNumber" }).then((head) => learn(provider, BigInt(head as string))).finally(() => (provider.asksHead = null)));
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

  /**
   * Whom to ask now, or how long to wait instead. A provider that only limits requests for a moment is worth waiting for,
   * rather than asking one that is down.
   */
  function choose(): Provider[] | number {
    const ready = inOrder().filter((provider) => provider.limitedUntil <= now());
    const wait = Math.min(...providers.map((provider) => provider.limitedUntil - now()).filter((ms) => ms > 0));
    if (ready.some((provider) => provider.restsUntil <= now()) || !Number.isFinite(wait)) return ready;
    return wait <= MAX_WAIT_MS ? wait : ready;
  }
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** The preferred order: the first provider first, unless it rests. */
  const inOrder = () => [...providers].sort((a, b) => Number(rests(a)) - Number(rests(b)));
  const rests = ({ restsUntil, limitedUntil }: Provider) => Math.max(restsUntil, limitedUntil) > now();

  async function request(call: Call): Promise<unknown> {
    if (!READS.has(call.method)) {
      const [primary] = providers as [Provider, Provider];
      await verify(primary);
      return primary.send(call);
    }
    const started = now();
    let last: unknown = new Error("All RPC providers limit requests");
    for (let round = 0; ; ) {
      const chosen = choose();
      if (typeof chosen !== "number") {
        if (!chosen.length) throw last;
        try {
          return await askAll(call, chosen);
        } catch (error) {
          last = error;
          if (isRevert(error) || !(error instanceof Error) || error instanceof WrongChain || !isOutage(error)) throw error;
        }
      }
      // Not after a long wait, because whoever asked is waiting too.
      if (now() - started > timeoutMs) throw last;
      const next = choose();
      if (typeof next === "number") await sleep(next + Math.random() * SPREAD_MS);
      else {
        const pause = PAUSES_MS[round++];
        if (pause === undefined) throw last;
        await sleep(pause);
      }
    }
  }

  async function askAll(call: Call, order: Provider[]): Promise<unknown> {
    const wantsHead = call.method === "eth_getBlockByNumber" && Array.isArray(call.params) && call.params[0] === "latest";
    let first: unknown;
    let old: { provider: Provider; answer: unknown; head: Head } | null = null;
    for (const provider of order) {
      // The one before it only limits requests for a moment, and this one is down.
      if (first !== undefined && provider.restsUntil > now() && typeof choose() === "number") break;
      const asked = now();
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
        rose(provider, asked);
        return answer;
      } catch (error) {
        if (isRevert(error)) {
          rose(provider, asked);
          throw error;
        }
        if (error instanceof Behind) fell(provider, "has fallen behind the chain");
        else if (error instanceof WrongChain || isOutage(error)) failed(provider, error, asked);
        first ??= error;
      }
    }
    if (old) return old.answer;
    throw first;
  }

  const survey = () => {
    const asked = now();
    return Promise.all(providers.map(async (provider) => ({
      provider: provider.name,
      state: await verify(provider).then(() => (rose(provider, asked), "right" as const), (error: unknown) => {
        failed(provider, error, asked);
        return error instanceof WrongChain ? ("wrong" as const) : ("none" as const);
      }),
    })));
  };

  return {
    transport: custom({ request: request as never }, { retryCount: 0 }),
    survey,
    status: () => Object.fromEntries(providers.map(({ name, state }) => [name, state])) as ReturnType<Failover["status"]>,
    async assertChain() {
      let wrong: WrongChain | undefined;
      let cause: unknown;
      for (const provider of inOrder()) {
        const asked = now();
        try {
          return await verify(provider);
        } catch (error) {
          failed(provider, error, asked);
          if (error instanceof WrongChain) wrong ??= error;
          else cause ??= error;
        }
      }
      // Then the check is worth a short wait, as every other question is.
      if (isLimit(cause) && (await request({ method: "eth_chainId" }).then(() => true, () => false))) return;
      // While one may still be the right one, nothing shows that the setting is wrong.
      if (wrong && !cause) throw new KyroError("UPSTREAM_INVALID", wrong.message);
      throw new KyroError("UPSTREAM_UNAVAILABLE", "No RPC of the chain did answer", { cause });
    },
  };
}
