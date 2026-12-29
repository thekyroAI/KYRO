import { KyroError } from "../errors.js";

/**
 * Searching blocks for events, also with a provider that takes only a few blocks at once. Alchemy's free plan takes 10.
 *
 * A search returns only once every block that it had to cover was answered for. A provider that refuses the size of a
 * request is asked for less. One that limits requests or fails for a moment is asked again for the same blocks. If that does
 * not help, the search throws, so whoever asked never mistakes "could not look" for "there is nothing".
 */
export const LOG_WINDOW = 9_000n;

export interface BlockRange { fromBlock: bigint; toBlock: bigint }
export interface Patience {
  /** How long to go on, in milliseconds. */
  withinMs?: number | undefined;
  /** Ends it at once, for a program that stops. */
  signal?: AbortSignal | undefined;
}
export interface LogSearch<T> extends Patience {
  from: bigint;
  to: bigint;
  read(range: BlockRange): Promise<T[]>;
  /** Stop at the first blocks that have something. The order is from the oldest block on, or from the newest one back. */
  first?: "oldest" | "newest";
  /** Refuse a search that would take more requests than this, before it starts. */
  maxRequests?: number;
}

/** What is known about a provider, for everybody who asks it. */
interface Pace {
  /** How many blocks it takes at once, as far as is known. */
  span: bigint;
  /** Then it is asked for more again, because plans change. */
  forgetAt: number;
  /** When the next request may go out. */
  next: number;
  pausedUntil: number;
  /** Refusals in a row for too many requests. */
  limits: number;
}
const paces = new WeakMap<object, Pace>();
const FORGET_MS = 3_600_000;
/** Together: as many requests at once, and a second. A free plan allows 5 searches a second, and payments need the rest of it. */
const [WIDTH, EVERY_MS] = [4, 330];
const TRIES = 4;
const LIMIT_TRIES = 12;
const MAX_PAUSE_MS = 8_000;

const now = () => performance.now();
const paceOf = (client: object): Pace => {
  let pace = paces.get(client);
  if (!pace) paces.set(client, (pace = { span: LOG_WINDOW, forgetAt: 0, next: 0, pausedUntil: 0, limits: 0 }));
  if (pace.span < LOG_WINDOW && now() > pace.forgetAt) pace.span = LOG_WINDOW;
  return pace;
};
/** How many blocks this provider takes at once, as far as is known by now. */
export const logSpan = (client: object): bigint => paceOf(client).span;

type Link = Error & { code?: unknown; status?: unknown; details?: unknown; headers?: { get?(name: string): string | null } };
const linksOf = (error: unknown): Link[] => {
  const links: Link[] = [];
  for (let e = error; e instanceof Error && links.length < 10; e = e.cause) links.push(e as Link);
  return links;
};
/** What the provider said. Not viem's own message, which repeats the request and the address. */
const saidBy = (links: Link[]) => links.map(({ details, name, message }) => (typeof details === "string" ? details : name === "Error" ? message : "")).join("\n");
const RANGE = /block range|range (?:is )?too|too (?:many|large|wide)[^\n]*(?:blocks|range|results|logs)|(?:exceeds?|maximum|limited to|more than|up to)[^\n]*(?:blocks|range|results|logs)|response size/i;

/** `range`: it takes fewer blocks. `limit`: too many requests. `moment`: it may work soon. `no`: asking again does not help. */
function whyNot(error: unknown): "range" | "limit" | "moment" | "no" {
  if (error instanceof KyroError && !error.cause) return "no";
  const links = linksOf(error);
  const said = saidBy(links);
  const status = links.find((e) => typeof e.status === "number")?.status as number | undefined;
  const codes = links.map(({ code }) => code);
  if (status === 429 || codes.includes(429)) return "limit";
  if (status === 401 || status === 403) return "no";
  if (RANGE.test(said)) return "range";
  if (codes.includes(-32005)) return "limit";
  if (status !== undefined) return status === 408 || status >= 500 ? "moment" : "no";
  if (!links.some((e) => e.name === "RpcRequestError")) return "moment";
  return codes.includes(-32603) || /header not found|unknown block|not (?:yet )?(?:available|reached)|timeout|timed out|try again/i.test(said) && !/state/i.test(said) ? "moment" : "no";
}

/** How many blocks the provider says that it takes. Null if it does not say. */
function offered(error: unknown): bigint | null {
  const said = saidBy(linksOf(error));
  const blocks = /(?:up to an?|limited to(?: an?)?|maximum(?: of| is)?) ([\d,]+)(k?) ?-?blocks?/i.exec(said);
  if (blocks) return BigInt((blocks[1] as string).replaceAll(",", "") || "0") * (blocks[2] ? 1000n : 1n);
  const range = /\[(0x[0-9a-f]{1,16}), ?(0x[0-9a-f]{1,16})\]/i.exec(said);
  return range ? BigInt(range[2] as string) - BigInt(range[1] as string) + 1n : null;
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const done = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal?.addEventListener("abort", done, { once: true });
});

const unfinished = (why: string, cause?: unknown) => new KyroError("UPSTREAM_UNAVAILABLE", `The chain could not be searched completely: ${why}`, { cause });

interface Limits { until: number; signal: AbortSignal | undefined }
const limitsOf = ({ withinMs = Number.POSITIVE_INFINITY, signal }: Patience): Limits => ({ until: now() + withinMs, signal });

/** Asks until there is an answer, or asking again does not help, or time is up. */
async function patiently<T>(pace: Pace, ask: () => Promise<T>, { until, signal }: Limits, spaced: boolean): Promise<T> {
  for (let [tries, limits] = [0, 0]; ; ) {
    let slot = now();
    if (spaced) {
      slot = Math.max(slot, pace.next);
      pace.next = slot + EVERY_MS;
    }
    // A pause can begin or grow while this one waits.
    for (let wait; ; await sleep(wait, signal)) {
      if (signal?.aborted) throw unfinished("this program is stopping");
      wait = Math.max(slot, pace.pausedUntil) - now();
      if (now() + Math.max(wait, 0) > until) throw unfinished("it took too long");
      if (wait <= 0) break;
    }
    const asked = now();
    try {
      const answer = await ask();
      if (asked >= pace.pausedUntil) pace.limits = 0;
      return answer;
    } catch (error) {
      const why = whyNot(error);
      if (why === "limit") {
        if (++limits === LIMIT_TRIES) throw error;
        // Requests that were sent together are refused together, and count as one.
        if (asked >= pace.pausedUntil) {
          const told = Number(linksOf(error).find((e) => e.headers?.get)?.headers?.get?.("retry-after")) * 1000;
          pace.pausedUntil = now() + (told > 0 && told <= 60_000 ? told : Math.min(250 * 2 ** pace.limits, MAX_PAUSE_MS) * (1 + Math.random() / 4));
          pace.limits++;
        }
      } else if (why !== "moment" || ++tries === TRIES) throw error;
      else await sleep(Math.min(200 * 2 ** tries, until - now()), signal);
    }
  }
}

/** Everything that `read` finds in these blocks, or in the first of them that have anything. Throws if it could not look into all of them. */
export async function searchLogs<T extends { blockNumber: bigint | null }>(client: object, { from, to, read, first, maxRequests, ...patience }: LogSearch<T>): Promise<T[]> {
  const pace = paceOf(client);
  const limits = limitsOf(patience);
  const found: T[] = [];
  let [low, high, sure] = [from, to, false];
  while (low <= high) {
    const span = paceOf(client).span;
    if (maxRequests !== undefined && sure && (high - low) / span + 1n > BigInt(maxRequests))
      throw unfinished(`the provider takes ${span} blocks at once, so ${high - low + 1n} blocks would take ${(high - low) / span + 1n} requests. Use a provider that takes more`);
    const ranges: BlockRange[] = [];
    // One at a time while it is not known how much the provider takes. Then it is refused once, and not several times.
    for (let [a, b] = [low, high]; a <= b && ranges.length < (sure ? WIDTH : 1); ) {
      const range = first === "newest" ? { fromBlock: b - a >= span ? b - span + 1n : a, toBlock: b } : { fromBlock: a, toBlock: b - a >= span ? a + span - 1n : b };
      ranges.push(range);
      if (first === "newest") b = range.fromBlock - 1n;
      else a = range.toBlock + 1n;
    }
    const answers = await Promise.allSettled(ranges.map((range) => patiently(pace, () => read(range), limits, span < LOG_WINDOW)));
    for (const [i, answer] of answers.entries()) {
      const range = ranges[i] as BlockRange;
      const size = range.toBlock - range.fromBlock + 1n;
      if (answer.status === "rejected") {
        if (whyNot(answer.reason) !== "range") throw answer.reason instanceof KyroError ? answer.reason : unfinished("the provider did not answer", answer.reason);
        if (size === 1n) throw unfinished("the provider refuses even one block", answer.reason);
        const said = offered(answer.reason);
        const less = said !== null && said > 0n && said < size ? said : size / 2n;
        if (less < pace.span) Object.assign(pace, { span: less, forgetAt: now() + FORGET_MS });
        // Everything before it is done. It and all after it are asked for again, in smaller parts.
        break;
      }
      if (answer.value.some(({ blockNumber }) => blockNumber === null || blockNumber < range.fromBlock || blockNumber > range.toBlock)) throw new KyroError("UPSTREAM_INVALID", "The provider answered for other blocks than it was asked about");
      found.push(...answer.value);
      sure = true;
      if (first === "newest") high = range.fromBlock - 1n;
      else low = range.toBlock + 1n;
      if (first && found.length) return found;
    }
  }
  return found;
}

/**
 * The first block at which something is so that stays so for ever, by the state that the provider keeps of old blocks. It has to
 * be so at `to`. Null if it was so at `from` already, and "unknown" if the provider does not keep the state of these blocks.
 */
export async function firstBlockWith(client: object, { from, to, isSo, ...patience }: Patience & { from: bigint; to: bigint; isSo(blockNumber: bigint): Promise<boolean> }): Promise<bigint | null | "unknown"> {
  const limits = limitsOf(patience);
  const at = (block: bigint) => patiently(paceOf(client), () => isSo(block), limits, false);
  try {
    if (await at(from)) return null;
    let [no, yes] = [from, to];
    while (yes - no > 1n) {
      const middle = (no + yes) / 2n;
      if (await at(middle)) yes = middle;
      else no = middle;
    }
    return yes;
  } catch (error) {
    if (error instanceof KyroError) throw error;
    if (["limit", "moment"].includes(whyNot(error))) throw unfinished("the provider did not answer", error);
    return "unknown";
  }
}
