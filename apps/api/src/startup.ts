import { setTimeout as sleep } from "node:timers/promises";
import { type ChainContext, KyroError, ROBINHOOD_CHAIN_ID, chainName } from "@kyro/core";
import type { Config } from "./config.js";

const LOCAL_HOST = /^(127(\.\d+){3}|localhost|\[::1\])(:\d+)?$/i;
const ADDED_BY_PROXIES = /^(x-forwarded-.+|forwarded|via|x-real-ip|x-client-ip|x-original-.+|true-client-ip|cf-.+)$/;

/**
 * Whether somebody else passed this request on. It finds proxies and tunnels that keep the name the visitor asked for, or
 * add a header of their own, and a website that points its name at this machine. A proxy that does neither looks like a
 * caller on this machine, so development also gets none of Kyro's keys: see `serves`.
 */
export const isForwarded = (headers: Record<string, unknown>): boolean =>
  !LOCAL_HOST.test(String(headers.host ?? "")) || Object.keys(headers).some((name) => ADDED_BY_PROXIES.test(name));

/** How long a start waits for a valid answer of the RPC on Robinhood Chain, and between two attempts. */
export const RPC_PATIENCE_MS = 30_000;
const RPC_PAUSE_MS = 1_000;
/** For every other start, which goes on without an answer. */
const RPC_GLANCE_MS = 5_000;

/**
 * What the settings cannot show: whether RPC_URL is really the chain of CHAIN_ID. The API asks before it opens its database
 * and before it listens. Another chain ends every start. No valid answer ends one on Robinhood Chain in production, with or
 * without payments: a restart during an outage of all providers then fails, and has to be tried again. A test chain may still
 * be starting, and development may be offline. There, reads fail until the RPC answers, because each of them asks as well.
 */
export async function assertChainAtStart({ env }: Config, { assertChain, failover }: Pick<ChainContext, "assertChain" | "failover">, patienceMs = RPC_PATIENCE_MS): Promise<void> {
  const mustAnswer = env.CHAIN_ID === ROBINHOOD_CHAIN_ID && (env.NODE_ENV === "production" || env.X402_ENFORCE);
  const wait = mustAnswer ? patienceMs : Math.min(patienceMs, RPC_GLANCE_MS);
  let wrong = "RPC_URL";
  /** With two providers, one that answers is enough, and one on another chain is too much. */
  const ask = async (): Promise<"right" | "wrong" | "none"> => {
    if (!failover) return assertChain().then(() => "right" as const, (error: unknown) => (error instanceof KyroError && error.code === "UPSTREAM_INVALID" ? ("wrong" as const) : ("none" as const)));
    const found = await failover.survey();
    const astray = found.filter(({ state }) => state === "wrong").map(({ provider }) => (provider === "primary" ? "RPC_URL" : "RPC_URL_FALLBACK"));
    if (astray.length) wrong = astray.join(" and ");
    return astray.length ? "wrong" : found.some(({ state }) => state === "right") ? "right" : "none";
  };
  const deadline = performance.now() + wait;
  const left = () => Math.max(0, deadline - performance.now());
  while (left() > 0) {
    // An attempt may take longer than what is left.
    const timer = new AbortController();
    const answer = await Promise.race([
      ask(),
      sleep(left(), "none" as const, { signal: timer.signal }).catch(() => "none" as const),
    ]).finally(() => timer.abort());
    if (answer === "right") return;
    if (answer === "wrong") throw new Error(`Refused to start:\n  ${wrong}: serves another chain than ${chainName(env.CHAIN_ID)}, and CHAIN_ID is ${env.CHAIN_ID}`);
    if (!mustAnswer) return;
    await sleep(Math.min(RPC_PAUSE_MS, left()));
  }
  throw new Error(`Refused to start:\n  RPC_URL${failover ? " and RPC_URL_FALLBACK" : ""}: gave no valid answer within ${wait / 1000} seconds, so nothing shows that it serves ${chainName(env.CHAIN_ID)}`);
}
