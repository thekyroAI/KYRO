import { createHash, timingSafeEqual } from "node:crypto";
import { type IncomingHttpHeaders } from "node:http";
import { BlockList, isIP } from "node:net";
import type { Env } from "./config.js";

const PRIVATE = new BlockList();
for (const [net, prefix] of [["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) PRIVATE.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::1", 128], ["fc00::", 7]] as const) PRIVATE.addSubnet(net, prefix, "ipv6");
const isPrivate = (address: string) => isIP(address) !== 0 && PRIVATE.check(address, isIP(address) === 4 ? "ipv4" : "ipv6");

const digest = (text: string) => createHash("sha256").update(text).digest();
const single = (value: string | string[] | undefined): string | null => (typeof value === "string" && isIP(value.trim()) ? value.trim() : null);

export const VISITOR_HEADER = "x-kyro-visitor-ip";
export const SECRET_HEADER = "x-kyro-proxy-secret";
/** Callers whose address cannot be told count as one, so that hiding it never gives anybody more. */
export const UNKNOWN = "unknown";

type Settings = Pick<Env, "CLIENT_IP_HEADER" | "PROXY_SECRET" | "TRUST_PROXY_HOPS">;
interface Request { ip: string; headers: IncomingHttpHeaders; peer: string | undefined }

/**
 * Whose limit a request counts for. In this order:
 *  1. what Kyro's own proxy says, if it knows the secret,
 *  2. what the host's proxy says in CLIENT_IP_HEADER, which counts only if the connection comes from a private address, as
 *     that proxy's does. Nobody on the internet has one,
 *  3. what TRUST_PROXY_HOPS makes of X-Forwarded-For, or else the connection itself. Fastify has worked that out already.
 */
export function visitorAddress(env: Settings, { ip, headers, peer = "" }: Request): string {
  const secret = headers[SECRET_HEADER];
  if (env.PROXY_SECRET && typeof secret === "string" && timingSafeEqual(digest(secret), digest(env.PROXY_SECRET))) return single(headers[VISITOR_HEADER]) ?? UNKNOWN;
  if (!env.CLIENT_IP_HEADER) return ip;
  const from = peer.replace(/^::ffff:(?=\d+\.)/i, "");
  return isPrivate(from) ? (single(headers[env.CLIENT_IP_HEADER]) ?? UNKNOWN) : from;
}

/** Why the limits may not work here as meant, or null. Only what a visitor cannot cause alone is worth more than a warning. */
export function visitorProblem(env: Settings, { headers }: Pick<Request, "headers">, address: string): string | null {
  if (address === UNKNOWN) return `No single address of a visitor came with a request${env.CLIENT_IP_HEADER ? `, although CLIENT_IP_HEADER is ${env.CLIENT_IP_HEADER}` : ""}. All such visitors share one limit`;
  if (env.CLIENT_IP_HEADER || env.PROXY_SECRET) return null;
  const hops = String(headers["x-forwarded-for"] ?? "").split(",").filter((hop) => hop.trim()).length;
  if (env.TRUST_PROXY_HOPS === 0 && hops > 0) return "Requests come with X-Forwarded-For, and TRUST_PROXY_HOPS is 0. Behind a proxy, all visitors then share one limit";
  return hops < env.TRUST_PROXY_HOPS ? "A request passed fewer proxies than TRUST_PROXY_HOPS says. Visitors can then choose the address that they are limited by" : null;
}
