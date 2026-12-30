/**
 * The one door of the staging stack. Everything else listens on this machine only.
 *   /       the website       /api/   the API and its MCP server       /rpc   the test chain, without anvil's own commands
 *   /v1/*, /mcp, /health, /openapi.json and /llms.txt are the API's as well, as POST /verify is.
 *   /api/demo/fund   gives a new test wallet a few worthless test tokens to pay with
 *
 * With `password`, nobody gets anything without it. With `public`, visitors get the website and what its pages need, within
 * limits. Whatever is not named here still needs the password.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { type IncomingMessage, type ServerResponse, createServer, request as forward } from "node:http";
import { BlockList, isIP } from "node:net";
import { type Address, type Hex, getAddress, isAddress, zeroAddress } from "viem";
import { callerOf } from "../src/callers.js";

/** Where the parts of the stack listen. Until they are known, visitors see that it is starting. */
export interface Targets { web: string; api: string; rpc: string }
/**
 * Gives worthless test tokens to an address. Every visitor pays with a wallet of their own, whose key was made in their browser
 * and stays there, so whoever signed a payment is also who pays it on the chain. The key that gives the tokens stays here.
 */
export type Faucet = (address: Address) => Promise<{ transactionHash: Hex | null; amount: string }>;
export interface GatewayOptions extends Partial<Targets> {
  host: string; port: number; password: string | null; access?: "password" | "public"; faucet?: Faucet; limits?: Partial<typeof LIMITS>;
  /** What a visitor may read on the chain: calls to the register, and the events of both. */
  contracts?: { register: Address; token: Address };
}

/** A minute, for one visitor and for all together. People in one office are often one visitor. The last two are for a day. */
export const LIMITS = {
  // Not below what the API gives its highest tier here, or that tier would not get what the API says.
  page: [600, 3000], read: [300, 1200], call: [300, 900], pay: [12, 40], fund: [3, 20], chain: [600, 2400], guess: [10, 300], payDaily: [300, 1500], fundDaily: [60, 1000],
} satisfies Record<string, [number, number]>;
type Limit = keyof typeof LIMITS;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** So that nobody can fill the memory by changing address. Whoever comes after these shares one count. */
const MAX_VISITORS = 5_000;

export class Limiter {
  #counts = new Map<string, { until: number; all: number; each: Map<string, number> }>();
  constructor(private readonly limits: Record<Limit, [number, number]>, private readonly now: () => number = Date.now) {}
  #at(limit: Limit) {
    let count = this.#counts.get(limit);
    if (!count || count.until <= this.now()) this.#counts.set(limit, (count = { until: this.now() + (limit.endsWith("Daily") ? DAY : MINUTE), all: 0, each: new Map() }));
    return count;
  }
  /** The seconds to wait, or 0 if there is room for `n` more. */
  full(limit: Limit, visitor: string, n = 1): number {
    const count = this.#at(limit);
    const who = count.each.has(visitor) || count.each.size < MAX_VISITORS ? visitor : "others";
    const [each, all] = this.limits[limit];
    return (count.each.get(who) ?? 0) + n > each || count.all + n > all ? Math.max(1, Math.ceil((count.until - this.now()) / 1000)) : 0;
  }
  take(limit: Limit, visitor: string, n = 1): number {
    const wait = this.full(limit, visitor, n);
    if (wait) return wait;
    const count = this.#at(limit);
    const who = count.each.has(visitor) || count.each.size < MAX_VISITORS ? visitor : "others";
    count.each.set(who, (count.each.get(who) ?? 0) + n);
    count.all += n;
    return 0;
  }
}

const PROXIES = new BlockList();
for (const [net, prefix] of [["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) PROXIES.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::1", 128], ["fc00::", 7]] as const) PROXIES.addSubnet(net, prefix, "ipv6");
/**
 * Whom to count a request for. X-Forwarded-For is never read, because anybody can write into it. X-Real-IP is what the
 * hosting service says, so it counts only if the connection comes from a private address, as the one of its proxy does. If it
 * is not one single address, all such requests are one visitor. The limits for all together hold whatever anybody sends.
 */
export function visitorOf(peer: string | undefined, realIp: string | string[] | undefined): string {
  const from = (peer ?? "").replace(/^::ffff:(?=\d+\.)/i, "");
  const isProxy = isIP(from) !== 0 && PROXIES.check(from, isIP(from) === 4 ? "ipv4" : "ipv6");
  if (!isProxy || realIp === undefined) return isIP(from) ? callerOf(from, []).unit : "unknown";
  return typeof realIp === "string" && isIP(realIp.trim()) ? callerOf(realIp.trim(), []).unit : "unknown";
}

/**
 * What the website, the agents and a wallet need: reading, and sending a transaction that somebody has signed already. Not
 * here: `anvil_*`, `evm_*`, `hardhat_*`, `debug_*`, and `eth_sendTransaction`, with which anybody could act as any account.
 */
export const RPC_METHODS: ReadonlySet<string> = new Set([
  "web3_clientVersion", "net_version", "eth_chainId", "eth_syncing", "eth_blockNumber", "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getLogs",
  "eth_getTransactionByHash", "eth_getTransactionReceipt", "eth_getTransactionCount", "eth_getBalance", "eth_getCode", "eth_getStorageAt",
  "eth_call", "eth_estimateGas", "eth_gasPrice", "eth_maxPriorityFeePerGas", "eth_feeHistory", "eth_sendRawTransaction",
]);
const MAX_BATCH = 50;
const MAX_RPC_BYTES = 256 * 1024;
/** eth_call and eth_estimateGas also take a third and fourth value that replace the state. Nobody here needs them. */
const PARAMETERS: Record<string, number> = { eth_call: 2, eth_estimateGas: 2 };

/** The error for a call that is not let through, or null. */
export function rpcProblem(call: unknown): string | null {
  const { method, params } = (call ?? {}) as { method?: unknown; params?: unknown };
  if (typeof call !== "object" || Array.isArray(call) || typeof method !== "string") return "Not a JSON-RPC call";
  if (!RPC_METHODS.has(method)) return "This method is not available on the staging chain";
  if (params !== undefined && !Array.isArray(params)) return "Parameters must be a list";
  return params && params.length > (PARAMETERS[method] ?? 8) ? "Too many parameters" : null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const VISITOR_BATCH = 20;
const VISITOR_METHODS: ReadonlySet<string> = new Set([
  "eth_chainId", "eth_blockNumber", "eth_getBlockByNumber", "eth_getTransactionByHash", "eth_getTransactionReceipt", "eth_call", "eth_getLogs",
]);
/** What a visitor may ask the chain: only what the page needs to check a response by itself, and nothing that makes it work hard. */
export function visitorRpcProblem(call: unknown, contracts: GatewayOptions["contracts"]): string | null {
  const wrong = rpcProblem(call);
  if (wrong) return wrong;
  const { method, params = [] } = call as { method: string; params?: unknown[] };
  const closed = "This is not available in the public demo";
  if (!VISITOR_METHODS.has(method)) return closed;
  const [first, second] = params;
  const names = (allowed: string[]) => isObject(first) && Object.keys(first).every((name) => allowed.includes(name));
  const isOne = (...of: (Address | undefined)[]) => isObject(first) && of.some((a) => a && a.toLowerCase() === String(first.to ?? first.address).toLowerCase());
  if (method === "eth_getBlockByNumber" && second !== false) return closed;
  // Of the token only a balance, so that a test wallet can see whether it needs more test tokens.
  const isRead = isOne(contracts?.register) || (isOne(contracts?.token) && /^0x70a08231[0-9a-f]{64}$/i.test(String((first as { data?: unknown }).data)));
  if (method === "eth_call" && !(names(["to", "data"]) && isRead && String((first as { data?: unknown }).data).length <= 1_000)) return closed;
  if (method === "eth_getLogs" && !(names(["address", "topics", "fromBlock", "toBlock"]) && isOne(contracts?.register, contracts?.token))) return closed;
  return null;
}

const digest = (text: string) => createHash("sha256").update(text).digest();
/** Any user name, with the shared password. */
export function isAllowed(header: string | undefined, password: string | null): boolean {
  if (password === null) return true;
  const [, encoded] = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header ?? "") ?? [];
  if (!encoded) return false;
  const text = Buffer.from(encoded, "base64").toString("utf8");
  return timingSafeEqual(digest(text.slice(text.indexOf(":") + 1)), digest(password));
}

type Sent = { status: number; code: string; message: string; wait?: number };
/** In the shape of the API's own errors, so that the website shows the message. Never one for which a browser asks its visitor for a password. */
const refuse = (response: ServerResponse, { status, code, message, wait }: Sent) => {
  // A page of another website has to be able to read why, as it can read every other answer of the API.
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-expose-headers", "Retry-After");
  if (wait) response.setHeader("retry-after", String(wait));
  response.setHeader("cache-control", "no-store");
  json(response, status, { error: { code, message } });
};
const CLOSED: Sent = { status: 403, code: "NOT_IN_PUBLIC_DEMO", message: "This is not available in the public demo" };
const busy = (wait: number, what = "requests"): Sent => ({ status: 429, code: "RATE_LIMITED", message: `Too many ${what} in the public demo. Try again in ${wait > 120 ? `${Math.ceil(wait / 60)} minutes` : `${wait} seconds`}`, wait });

const json = (response: ServerResponse, status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

/** Looks like the website, but brings everything along, because nothing else can be loaded yet. The symbol is the one in the website's logo.tsx. */
const SYMBOL = "M723.3 738.7C628.5 757.2 531.3 701.4 486.3 619.6C441.4 538.3 448.2 431.3 452.4 330.4C454.4 279.7 455.9 230.5 471.4 186.8C486.6 143.7 515.5 105.9 552.7 78.8C590.4 51.3 636.7 34.9 685.4 35.2C733.4 35.4 783.9 51.8 815.5 86.6C847.6 121.9 860.4 176.1 844.8 217.4C829.3 258.7 785.3 287.2 741.9 305.4C698.3 323.6 655.2 331.3 606.6 343.8C582.7 350 557.4 357.2 544.2 373.8C537.6 382.1 534.1 392.7 538.6 400.6C543.2 408.5 555.8 413.6 567.9 418.2C617 436.9 656.7 445.9 702.4 459.3C747.5 472.4 798.4 489.8 826.3 526.1C854.5 562.9 858.9 619.3 837.4 661.2C816.3 702.5 770.1 729.6 723.3 738.7ZM191.7 777C145.6 778.1 98.8 768.9 63.5 742.7C28.1 716.5 4.2 673.4 1.3 628.5C-1.7 583.7 16.2 537.1 42.4 501.6C55.7 483.6 71.2 468.5 84.6 450.7C97.7 433.4 109 413.7 110.4 394.3C113.5 355 76.3 317.4 47.2 281.7C32.5 263.7 19.8 246.2 11.5 225.1C3.3 204.5 -0.7 180.5 0.1 157.6C1.8 111.2 23.7 69.1 57.7 41.4C91.2 14.1 136.6 0.9 181.9 0C227.9 -0.8 273.8 11 308.5 38.5C343.1 66 366.5 109.3 368.9 153C371.3 196.7 352.8 240.9 325.7 276.3C312 294.2 296 309.8 282.5 327.4C269.3 344.5 258.4 363.5 257.3 382.8C256.3 402.6 265.7 422.8 278.9 441.6C291.6 460 307.9 477.2 321.2 495.2C334.9 513.7 345.6 533.1 353.6 553.3C361.4 573.1 366.6 593.7 366.9 615.1C367.6 658.6 348.2 705.6 315.8 735C283.3 764.3 237.9 775.8 191.7 777ZM821 388.5a52.7 52.7 0 1 0 105.4 0a52.7 52.7 0 1 0 -105.4 0Z";
const STARTING = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="3">
<title>TEST | Kyro is starting</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:18px;background:#f4f4f0;font:16px/1.55 system-ui,sans-serif}
main{position:relative;isolation:isolate;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;width:min(1000px,100%);min-height:min(600px,calc(100vh - 36px));padding:clamp(24px,4vw,40px);border:8px solid #fff;border-radius:26px;color:#e3eadc;background:#fff;box-shadow:0 44px 60px -34px #101a1242}
main::before{content:"";position:absolute;inset:0;z-index:-2;background:radial-gradient(70% 96% at 2% 102%,#11221a 0,#1b3122 40%,#2f472b 60%,#51703a 70%,#a9cf68 77%,#dbf592 85%,#effbcd 92%,#fff0 100%)}
.dial{position:absolute;z-index:-1;left:46%;top:30%;width:97%}.hand{transform-origin:433px 433px;animation:s 6s linear infinite}h1{margin:0;color:#fff;font-size:clamp(2rem,5vw,3.4rem);font-weight:350;letter-spacing:-.045em;line-height:1.12}p{margin:12px 0 0;max-width:25em}
@media(max-width:700px){main::before{background:radial-gradient(240% 74% at 0 103%,#11221a 0,#1b3122 44%,#2f472b 66%,#51703a 76%,#a9cf68 83%,#dbf592 90%,#fff0 100%)}.dial{z-index:-3;left:14%;top:12%;width:150%}}
@keyframes s{to{transform:rotate(1turn)}}@media(prefers-reduced-motion:reduce){.hand{animation:none}}</style></head>
<body><main role="status"><svg class="dial" viewBox="0 0 866 866" aria-hidden="true" fill="none"><circle cx="433" cy="433" r="432" fill="#fcfdf8" stroke="#dde1d3"/><circle cx="433" cy="433" r="364" stroke="#3b4a3a" stroke-opacity=".4" stroke-width="18" pathLength="540" stroke-dasharray=".16 .84"/><circle cx="433" cy="433" r="362" stroke="#1d2a1f" stroke-width="32" pathLength="36" stroke-dasharray=".016 .984" stroke-dashoffset=".008"/><circle cx="433" cy="433" r="316" fill="#e8efd6"/><path class="hand" d="M433 117V29" stroke="#8fcf0d" stroke-width="2.5"/></svg>
<div><svg height="28" viewBox="0 0 926.4 777.1" role="img" aria-label="Kyro" style="display:block;margin-bottom:18px"><path fill="#B7F51A" d="${SYMBOL}"/></svg><h1>Kyro is starting</h1><p>The demo sleeps when nobody uses it. It is ready in under a minute, and this page opens it by itself.</p></div></main></body></html>`;
function starting(incoming: IncomingMessage, response: ServerResponse): void {
  response.setHeader("retry-after", "3");
  if (!/\btext\/html\b/.test(incoming.headers.accept ?? "")) return refuse(response, { status: 503, code: "STARTING", message: "Kyro is starting. Try again in a moment", wait: 3 });
  response.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" }).end(STARTING);
}

const VISITOR_HEADERS = /^(host|accept|accept-language|accept-encoding|content-type|user-agent|if-none-match|if-modified-since|range|rsc|next-router-[a-z-]+|next-url|origin|access-control-request-(method|headers)|payment-signature|x-kyro-(retrieval-nonce|nonce|wallet|timestamp|signature)|mcp-(protocol-version|session-id))$/;
interface Passing { body?: string | null; headers?: Record<string, string>; visitor?: string }
function pass(incoming: IncomingMessage, response: ServerResponse, target: string, path: string, { body, headers: more, visitor }: Passing = {}): void {
  const to = new URL(target);
  // The password is for this door, and nobody behind it has to see it.
  const { authorization: _, connection: __, ...all } = incoming.headers;
  const headers = visitor === undefined ? all : Object.fromEntries(Object.entries(all).filter(([name]) => VISITOR_HEADERS.test(name)));
  Object.assign(headers, more);
  headers["x-forwarded-for"] = visitor ?? [headers["x-forwarded-for"], incoming.socket.remoteAddress].filter(Boolean).join(", ");
  if (body !== undefined) {
    delete headers["content-length"];
    delete headers["transfer-encoding"];
    if (body !== null) headers["content-length"] = String(Buffer.byteLength(body));
  }
  const outgoing = forward({ host: to.hostname, port: to.port, method: incoming.method, path, headers }, (answer) => {
    response.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(response);
  });
  outgoing.on("error", () => (response.headersSent ? response.destroy() : json(response, 502, { error: { code: "STAGING_DOWN", message: "This part of the staging stack is not running" } })));
  response.on("close", () => outgoing.destroy());
  if (body === undefined) incoming.pipe(outgoing);
  else {
    incoming.resume();
    outgoing.end(body ?? undefined);
  }
}

/** The body as text, or null if it is over the limit. */
async function read(incoming: IncomingMessage, most: number): Promise<string | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of incoming) {
    size += (part as Buffer).length;
    if (size > most) return null;
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts).toString("utf8");
}

async function rpc(incoming: IncomingMessage, response: ServerResponse, target: string, visitor?: { contracts: GatewayOptions["contracts"]; take: (n: number) => number }): Promise<void> {
  if (incoming.method !== "POST") return void json(response, 405, { error: "POST only" });
  const text = await read(incoming, visitor ? MAX_RPC_BYTES / 8 : MAX_RPC_BYTES);
  if (text === null) return void json(response, 413, { error: "Too large" });
  let asked: unknown;
  try {
    asked = JSON.parse(text);
  } catch {
    return void json(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON" } });
  }
  const calls = Array.isArray(asked) ? asked : [asked];
  const most = visitor ? VISITOR_BATCH : MAX_BATCH;
  const problem = calls.length === 0 || calls.length > most ? `Between 1 and ${most} calls at once` : calls.map((call) => (visitor ? visitorRpcProblem(call, visitor.contracts) : rpcProblem(call))).find(Boolean);
  // One call that is refused refuses all of them, so nothing gets through in the company of others.
  if (problem) return void json(response, 403, { jsonrpc: "2.0", id: (calls[0] as { id?: unknown } | null)?.id ?? null, error: { code: -32601, message: problem } });
  const wait = visitor?.take(calls.length);
  if (wait) return refuse(response, busy(wait));
  // What was checked is what is sent: written again, so that a name given twice cannot mean something else to the chain.
  pass(incoming, response, target, "/", { body: JSON.stringify(asked), ...(visitor && { visitor: "127.0.0.1" }) });
}

/** The endpoints that take a payment. */
const PAID: Record<string, string> = { "/api/v1/normalize": "POST", "/api/v1/quote": "GET", "/api/v1/dex/liquidity": "GET", "/api/v1/wallet/state": "GET", "/api/v1/tx/decode": "GET" };
const READ = /^\/api\/(health|v1\/(stats|operators|oracle\/info|receipts(\/[\w-]{1,64})?)|openapi\.json|llms\.txt)$/;
const MAX_VISITOR_BYTES = 128 * 1024;

/** What an MCP client may ask without the password. The rest of the protocol is not in use here. */
const MCP_METHODS = /^(initialize|ping|tools\/(list|call)|notifications\/[\w/]{1,40})$/;
const PAYMENT_META = "x402/payment";
/** Everything but a document that comes along makes this server fetch something from the internet. */
const bringsItsDocument = (input: unknown) => isObject(input) && typeof input.content === "string" && ["url", "cik", "ticker"].every((name) => !(name in input));
const NO_FETCHING: Sent = { ...CLOSED, message: "The public demo reads only a document that you paste. Fetching one from an address or from the SEC is not available" };

/** One request of an MCP client: refused, free, or with a payment. */
export function mcpRequest(body: unknown): Sent | { isPaid: boolean } {
  if (Array.isArray(body)) return { status: 400, code: "INVALID_REQUEST", message: "Batches are not supported. Send requests one at a time" };
  if (!isObject(body) || typeof body.method !== "string" || !MCP_METHODS.test(body.method)) return CLOSED;
  if (body.method !== "tools/call") return { isPaid: false };
  const { name, arguments: input, _meta: meta } = isObject(body.params) ? body.params : {};
  if (name === "kyro_normalize" && !bringsItsDocument(input)) return NO_FETCHING;
  return { isPaid: isObject(meta) && meta[PAYMENT_META] !== undefined };
}

/** The path that the API knows, for each of its addresses: under /api, and the public ones at the root as well. Null for the website's own. */
function apiPath(method: string, path: string, wantsPage: boolean): string | null {
  if (path === "/api" || path.startsWith("/api/")) return path;
  if (/^\/(v1\/.*|openapi\.json|llms\.txt|health)$/.test(path)) return `/api${path}`;
  // The same address is a page for people who open it, which Next.js also loads ahead in parts, and the server for everybody else.
  if (path === "/mcp" && !(["GET", "HEAD"].includes(method) && wantsPage)) return "/api/mcp";
  return path === "/verify" && ["POST", "OPTIONS"].includes(method) ? "/api/v1/verify" : null;
}

export async function startGateway(options: GatewayOptions) {
  const { password, contracts, access = "password" } = options;
  let { faucet } = options;
  let targets: Targets | null = options.web && options.api && options.rpc ? { web: options.web, api: options.api, rpc: options.rpc } : null;
  let readable = contracts;
  const isPublic = access === "public";
  if (isPublic && (password?.length ?? 0) < 12) throw new Error("The public demo needs a password of at least 12 characters, for everything that is not public");
  const limiter = new Limiter({ ...LIMITS, ...options.limits });

  const answer = async (incoming: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = incoming.url ?? "/";
    const path = url.split("?")[0] as string;
    const visitor = visitorOf(incoming.socket.remoteAddress, incoming.headers["x-real-ip"]);
    if (isPublic) response.setHeader("x-robots-tag", "noindex, nofollow");
    if (path === "/healthz") {
      if (!targets) return starting(incoming, response);
      // The hosting service's own question has no visitor's address, and must get its answer also while the limits are used up.
      const wait = isPublic && incoming.headers["x-real-ip"] !== undefined ? limiter.take("read", visitor) : 0;
      if (wait) return refuse(response, busy(wait));
      return pass(incoming, response, targets.api, "/health", isPublic ? { body: null, visitor } : {});
    }
    const { authorization } = incoming.headers;
    // Without limits here, a public door would be a place to guess the password.
    const mayTry = !isPublic || (authorization !== undefined && !limiter.full("guess", visitor));
    const isKnown = mayTry && isAllowed(authorization, password);
    if (isPublic && mayTry && !isKnown) limiter.take("guess", visitor);
    if (!isPublic && !isKnown) {
      response.writeHead(401, { "www-authenticate": 'Basic realm="Kyro test environment", charset="UTF-8"', "content-type": "text/plain" }).end("This test environment needs the shared password");
      return;
    }
    if (!targets) return starting(incoming, response);

    const method = incoming.method ?? "";
    const apiAt = apiPath(method, path, /\btext\/html\b/.test(incoming.headers.accept ?? "") || incoming.headers.rsc !== undefined);
    const over = (limit: Limit, n = 1, what?: string) => {
      const wait = isKnown ? 0 : limiter.take(limit, visitor, n);
      if (wait) refuse(response, busy(wait, what));
      return wait > 0;
    };
    if (path === "/rpc") return rpc(incoming, response, targets.rpc, isKnown ? undefined : { contracts: readable, take: (n) => limiter.take("chain", visitor, n) });
    if (apiAt === null) {
      if (isKnown) return pass(incoming, response, targets.web, url);
      // Making other sizes of pictures is work, and the website never asks for it.
      if (!["GET", "HEAD"].includes(method) || path.startsWith("/_next/image")) return refuse(response, CLOSED);
      return over("page") ? undefined : pass(incoming, response, targets.web, url, { body: null, visitor });
    }

    const inApi = (apiAt + url.slice(path.length)).slice(4).replace(/^(?!\/)/, "/");
    const isPaid = PAID[apiAt] === method;
    const isMcp = apiAt === "/api/mcp";
    if (apiAt === "/api/demo/fund" && faucet) {
      if (method !== "POST") return refuse(response, { status: 405, code: "INVALID_REQUEST", message: "POST only" });
      const text = await read(incoming, 1024);
      let address: unknown;
      try {
        ({ address } = JSON.parse(text ?? "") as { address?: unknown });
      } catch {
        address = null;
      }
      if (typeof address !== "string" || !isAddress(address) || address.toLowerCase() === zeroAddress) return refuse(response, { status: 400, code: "INVALID_REQUEST", message: 'Send {"address": "0x…"}, the address of a test wallet' });
      const wait = limiter.full("fundDaily", visitor) || limiter.take("fund", visitor);
      if (wait) return refuse(response, busy(wait, "requests for test tokens"));
      limiter.take("fundDaily", visitor);
      try {
        response.setHeader("cache-control", "no-store");
        return void json(response, 200, await faucet(getAddress(address)));
      } catch {
        return refuse(response, { status: 503, code: "UPSTREAM_UNAVAILABLE", message: "The test tokens could not be sent. Try again in a moment", wait: 5 });
      }
    }
    if (isKnown) return pass(incoming, response, targets.api, inApi);

    /** What a payment costs this chain: a transaction each. Whether it is a good one, the API finds out. */
    const mayPay = (): boolean => {
      const wait = limiter.full("payDaily", visitor) || limiter.take("pay", visitor);
      if (wait) return refuse(response, busy(wait, "payments")), false;
      return limiter.take("payDaily", visitor) === 0;
    };
    const isCheck = method === "POST" && apiAt === "/api/v1/verify";
    // The API answers a preflight by itself. It does nothing, so it counts as reading.
    const isKnownPath = READ.test(apiAt) || apiAt in PAID || apiAt === "/api/v1/verify" || isMcp;
    if (method === "OPTIONS" && isKnownPath) return over("read") ? undefined : pass(incoming, response, targets.api, inApi, { body: null, visitor });
    if ((method === "GET" && READ.test(apiAt)) || (isMcp && ["GET", "DELETE"].includes(method))) return over("read") ? undefined : pass(incoming, response, targets.api, inApi, { body: null, visitor });
    if (!isPaid && !isCheck && !(isMcp && method === "POST")) return refuse(response, CLOSED);
    if (over("call")) return;
    const holdsPayment = isPaid && incoming.headers["payment-signature"] !== undefined;
    if (method === "GET") return !holdsPayment || mayPay() ? pass(incoming, response, targets.api, inApi, { body: null, visitor }) : undefined;
    const text = await read(incoming, MAX_VISITOR_BYTES);
    if (text === null) return refuse(response, { status: 413, code: "PAYLOAD_TOO_LARGE", message: `The public demo takes at most ${MAX_VISITOR_BYTES / 1024} KB` });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(response, { status: 400, code: "INVALID_REQUEST", message: "Not JSON" });
    }
    if (isPaid && !bringsItsDocument(body)) return refuse(response, NO_FETCHING);
    const tool = isMcp ? mcpRequest(body) : null;
    if (tool && "code" in tool) return refuse(response, tool);
    if ((holdsPayment || tool?.isPaid) && !mayPay()) return;
    pass(incoming, response, targets.api, inApi, { body: JSON.stringify(body), headers: { "content-type": "application/json" }, visitor });
  };
  const server = createServer({ requestTimeout: 60_000, headersTimeout: 20_000 }, (incoming, response) => void answer(incoming, response).catch(() => response.destroy()));
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(options.port, options.host, resolve));
  return {
    port: (server.address() as { port: number }).port,
    /** From now on it passes requests on. */
    open(ready: Targets & Pick<GatewayOptions, "faucet" | "contracts">): void {
      ({ faucet, contracts: readable } = ready);
      targets = ready;
    },
    close: () => (server.closeAllConnections(), new Promise((resolve) => server.close(resolve))),
  };
}
