// Each visitor has a limit of their own behind the proxies that Kyro is deployed behind, and nobody can choose whose limit they use.
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { UNKNOWN, visitorAddress, visitorProblem } from "../src/visitors.js";
import { type Api, startApi } from "./harness.js";

const SECRET = "s".repeat(40);
const [ONE, TWO] = ["203.0.113.7", "198.51.100.9"];
const railway = { CLIENT_IP_HEADER: "x-real-ip" as const, PROXY_SECRET: undefined, TRUST_PROXY_HOPS: 0 };
const at = (peer: string, headers: Record<string, string | string[]>, env: Parameters<typeof visitorAddress>[0] = railway) => visitorAddress(env, { ip: peer, headers: headers as never, peer });

describe("whose request it is", () => {
  it("believes the host's proxy, which has a private address", () => {
    for (const peer of ["100.64.0.3", "10.1.2.3", "::ffff:10.1.2.3", "fd12::1", "127.0.0.1"]) expect(at(peer, { "x-real-ip": ONE }), peer).toBe(ONE);
    expect(at("10.0.0.1", { "x-real-ip": "2001:db8::1" })).toBe("2001:db8::1");
  });
  it("believes nobody else, so a visitor who gets around the proxy gains nothing", () => {
    for (const peer of ["8.8.8.8", "::ffff:8.8.8.8", "100.128.0.1", "2001:db8::5"]) expect(at(peer, { "x-real-ip": ONE }), peer).toBe(peer.replace("::ffff:", ""));
  });
  it("counts everybody without one single address as the same visitor", () => {
    for (const headers of [{}, { "x-real-ip": "" }, { "x-real-ip": `${ONE}, ${TWO}` }, { "x-real-ip": "nonsense" }, { "x-real-ip": [ONE, TWO] }]) expect(at("10.0.0.1", headers as never)).toBe(UNKNOWN);
  });
  it("believes Kyro's own proxy only with the secret", () => {
    const env = { ...railway, PROXY_SECRET: SECRET };
    const via = (secret: string | undefined) => at("10.0.0.1", { "x-real-ip": TWO, "x-kyro-visitor-ip": ONE, ...(secret !== undefined && { "x-kyro-proxy-secret": secret }) }, env);
    expect(via(SECRET)).toBe(ONE);
    for (const wrong of [undefined, "", SECRET.slice(1), `${SECRET}s`, "S".repeat(40)]) expect(via(wrong)).toBe(TWO);
    expect(at("10.0.0.1", { "x-real-ip": TWO, "x-kyro-visitor-ip": ONE, "x-kyro-proxy-secret": SECRET })).toBe(TWO);
    expect(at("10.0.0.1", { "x-real-ip": TWO, "x-kyro-proxy-secret": SECRET }, env)).toBe(UNKNOWN);
  });
  it("says when the settings do not fit what comes in", () => {
    const none = { CLIENT_IP_HEADER: undefined, PROXY_SECRET: undefined, TRUST_PROXY_HOPS: 0 };
    expect(visitorProblem(none, { headers: { "x-forwarded-for": ONE } }, ONE)).toMatch(/share one limit/);
    expect(visitorProblem(none, { headers: {} }, ONE)).toBeNull();
    expect(visitorProblem({ ...none, TRUST_PROXY_HOPS: 2 }, { headers: { "x-forwarded-for": ONE } }, ONE)).toMatch(/fewer proxies/);
    expect(visitorProblem({ ...none, TRUST_PROXY_HOPS: 1 }, { headers: { "x-forwarded-for": ONE } }, ONE)).toBeNull();
    expect(visitorProblem(railway, { headers: {} }, UNKNOWN)).toMatch(/CLIENT_IP_HEADER is x-real-ip/);
    expect(visitorProblem(railway, { headers: { "x-forwarded-for": ONE } }, ONE)).toBeNull();
  });
});

describe("the settings on Robinhood Chain", () => {
  const valid = { NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL_FALLBACK: "https://127.0.0.1:1", RPC_URL: "https://node.example.com", FREE_SIGNER_PRIVATE_KEY: `0x${"5".repeat(64)}`, PUBLIC_API_URL: "https://api.example.com", CORS_ORIGINS: "https://example.com", DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full" };
  const load = (change: object, options: object = { serves: "deployment" }) => () => loadConfig({ ...valid, ...change }, options);
  it("have to say who a visitor is", () => {
    expect(load({})).toThrow(/CLIENT_IP_HEADER or TRUST_PROXY_HOPS: set one/);
    expect(load({ TRUST_PROXY_HOPS: "", CLIENT_IP_HEADER: "" })).toThrow(/CLIENT_IP_HEADER or TRUST_PROXY_HOPS: set one/);
    expect(load({}, {})).not.toThrow();
  });
  it("may say it in one way only", () => {
    expect(load({ TRUST_PROXY_HOPS: "1", CLIENT_IP_HEADER: "x-real-ip" })).toThrow(/set only one/);
    expect(load({ CLIENT_IP_HEADER: "x-anything" })).toThrow(/CLIENT_IP_HEADER/);
    expect(load({ CLIENT_IP_HEADER: "x-real-ip", PROXY_SECRET: "short-secret" })).toThrow(/PROXY_SECRET: must have at least 32/);
  });
});

describe("the limits of a running API", () => {
  let api: Api | undefined;
  const log: string[] = [];
  afterEach(() => api?.close());
  const count = async (headers: () => Record<string, string>, times: number) => {
    const statuses: number[] = [];
    for (let i = 0; i < times; i++) statuses.push((await fetch(`${api!.url}/v1/operators`, { headers: headers() })).status);
    return statuses.filter((status) => status !== 429).length;
  };
  it("are apart for two visitors behind the host's proxy and behind Kyro's own, and no header buys more", async () => {
    log.length = 0;
    api = await startApi({ RPC_URL: "http://127.0.0.1:1", TIER_RATE_LIMITS: "5,300,1200,6000", CLIENT_IP_HEADER: "x-real-ip", PROXY_SECRET: SECRET, LOG_LEVEL: "info" }, { write: (line) => void log.push(line) });
    expect(await count(() => ({ "x-real-ip": ONE }), 8)).toBe(5);
    expect(await count(() => ({ "x-real-ip": TWO }), 8)).toBe(5);
    // The one who is over the limit makes up addresses.
    let n = 0;
    const made = () => `192.0.2.${++n}`;
    expect(await count(() => ({ "x-real-ip": ONE, "x-forwarded-for": made(), "x-kyro-visitor-ip": made(), "cf-connecting-ip": made(), "x-kyro-proxy-secret": "guess" }), 8)).toBe(0);
    const worker = (visitor: string) => () => ({ "x-real-ip": "104.16.0.1", "x-kyro-visitor-ip": visitor, "x-kyro-proxy-secret": SECRET });
    expect(await count(worker("192.0.2.201"), 8)).toBe(5);
    expect(await count(worker("192.0.2.202"), 8)).toBe(5);
    expect(log.join("")).not.toContain(SECRET);
  });
  it("are shared by all who come without an address, and the log says so once", async () => {
    log.length = 0;
    api = await startApi({ RPC_URL: "http://127.0.0.1:1", TIER_RATE_LIMITS: "5,300,1200,6000", CLIENT_IP_HEADER: "x-real-ip", LOG_LEVEL: "warn" }, { write: (line) => void log.push(line) });
    expect(await count(() => ({}), 4)).toBe(4);
    expect(await count(() => ({ "x-real-ip": "nonsense" }), 4)).toBe(1);
    expect(log.filter((line) => line.includes("share one limit"))).toHaveLength(1);
  });
});
