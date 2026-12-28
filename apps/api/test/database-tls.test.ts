// On Robinhood Chain, whatever goes to a database is encrypted, and the database has to prove who it is.
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, type Server as TcpServer, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { type LoadOptions, loadConfig } from "../src/config.js";
import { openStore } from "../src/db/store.js";
import { connectionTo } from "../src/db/tls.js";
import { Witness } from "../src/witness.js";
import { type Authority, authority, certificateFor, encrypt } from "./tls-postgres.js";
import { HAS_CLUSTERS, Server } from "./witness/cluster.js";

type Settings = Record<string, string | undefined>;
const deployment = { serves: "deployment" } as const;
const development = { serves: "development" } as const;
const production: Settings = { NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL_FALLBACK: "https://fallback.example.net", RPC_URL: "https://node.example.com", FREE_SIGNER_PRIVATE_KEY: `0x${"2".repeat(64)}`, CLIENT_IP_HEADER: "x-real-ip", PUBLIC_API_URL: "https://api.example.com", CORS_ORIGINS: "https://example.com" };
const refusal = (settings: Settings, options: LoadOptions = deployment): string | null => {
  try {
    loadConfig(settings, options);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};
const at = (host: string, rest = "") => `postgres://api:password-of-ours@${host}/kyro${rest}`;
const FULL = "?sslmode=verify-full";

describe("the address of a database on Robinhood Chain in production", () => {
  it.each([
    at("db.example.com", FULL), at("db.example.com:6432", `${FULL}&application_name=kyro&connect_timeout=5&channel_binding=require`), at("db.example.com", `${FULL}&sslnegotiation=direct`), at("10.0.0.5", FULL), at("127.0.0.1", FULL), at("[fd00::5]", FULL),
    at("db.example.com", FULL).replace("postgres:", "postgresql:"),
  ])("is accepted: %s", (DATABASE_URL) => expect(refusal({ ...production, DATABASE_URL })).toBeNull());

  it.each<[string, string, RegExp]>([
    ["nothing said", at("db.example.com"), /sslmode=verify-full/],
    ...["disable", "allow", "prefer", "require", "verify-ca", "no-verify", "VERIFY-FULL", ""].map((mode): [string, string, RegExp] => [`sslmode=${mode}`, at("db.example.com", `?sslmode=${mode}`), /sslmode=verify-full/]),
    ["the name in capitals, which the driver ignores", at("db.example.com", "?SSLMODE=verify-full"), /sslmode=verify-full/],
    ["a second sslmode, which would win", at("db.example.com", `${FULL}&sslmode=no-verify`), /sslmode twice/],
    ["the same one, written with an escape", at("db.example.com", `${FULL}&ssl%6dode=disable`), /sslmode twice/],
    ["ssl beside it", at("db.example.com", `${FULL}&ssl=0`), /must not set ssl /],
    ["ssl in its place", at("db.example.com", "?ssl=true"), /must not set ssl /],
    ["the other meaning of sslmode", at("db.example.com", `${FULL}&uselibpqcompat=true`), /must not set uselibpqcompat/],
    ["another host behind the question mark", at("db.example.com", `${FULL}&host=evil.example.net`), /must not set host/],
    ["another port behind the question mark", at("db.example.com", `${FULL}&port=1`), /must not set port/],
    ["no server", "postgres:///kyro?sslmode=verify-full", /must name its server|not a valid address/],
    ["a certificate that is not there", at("db.example.com", `${FULL}&sslrootcert=/nowhere/of-ours.pem`), /certificate or key that cannot be read/],
    ["not an address", "postgres://db example com:x:y/?sslmode=verify-full", /not a valid address/],
    ["a private network", at("10.0.0.5"), /no private network is exempt/], ["a name in a private network", at("postgres.railway.internal"), /no private network is exempt/], ["a neighbouring container", at("db"), /no private network is exempt/],
    ["the same machine", at("127.0.0.1"), /sslmode=verify-full/], ["a socket of the same machine", "postgres://api@/kyro?host=/var/run/postgresql", /not a valid address|must not set host/],
    ["a file", "file:./kyro.db", /must be Postgres in production/], ["memory", ":memory:", /must be Postgres in production/],
  ])("is refused with %s, and the message does not repeat it", (_, DATABASE_URL, why) => {
    const message = refusal({ ...production, DATABASE_URL });
    expect(message).toMatch(new RegExp(`^Invalid configuration:\\n {2}DATABASE_URL: .*(${why.source})`));
    expect(message?.split("\n")).toHaveLength(2);
    expect(message).not.toMatch(/password-of-ours|db\.example|evil|10\.0\.0\.5|railway|of-ours/);
  });
  it("is refused when it is missing, because the default is a file", () => {
    for (const DATABASE_URL of [undefined, ""]) expect(refusal({ ...production, DATABASE_URL })).toMatch(/DATABASE_URL: must be Postgres in production/);
  });
  it("counts for the witness too, and for the commands, which may still go without a database", () => {
    const DATABASE_URL = at("db.example.com", FULL);
    expect(refusal({ ...production, DATABASE_URL, WITNESS_DATABASE_URL: at("witness.example.org", FULL) })).toBeNull();
    expect(refusal({ ...production, DATABASE_URL, WITNESS_DATABASE_URL: at("witness.example.org") })).toMatch(/\n {2}WITNESS_DATABASE_URL: must end with/);
    expect(refusal({ ...production, DATABASE_URL: at("db.example.com") }, {})).toMatch(/DATABASE_URL: must end with/);
    expect(refusal(production, {})).toBeNull();
  });
});

describe("outside production, and on other chains", () => {
  const local = { ...production, NODE_ENV: "development", PUBLIC_API_URL: undefined, FREE_SIGNER_PRIVATE_KEY: undefined };
  it("development on Robinhood Chain keeps its file, and a database on the same machine", () => {
    for (const DATABASE_URL of [undefined, "file:./kyro.db", ":memory:", at("127.0.0.1"), at("localhost:5433"), at("[::1]"), "postgres://api@localhost/kyro?host=/var/run/postgresql"])
      for (const options of [development, {}]) expect(refusal({ ...local, DATABASE_URL }, options), DATABASE_URL).toBeNull();
  });
  it("what leaves the machine is encrypted there too, whatever NODE_ENV says", () => {
    for (const DATABASE_URL of [at("db.example.com"), at("10.0.0.5"), at("192.168.1.5"), at("db"), at("127.0.0.1.example.com"), "postgres://api@localhost/kyro?host=db.example.com"])
      for (const NODE_ENV of [undefined, "development", "test"]) expect(refusal({ ...local, NODE_ENV, DATABASE_URL }, {}), DATABASE_URL).toMatch(/DATABASE_URL: must/);
    expect(refusal({ ...local, DATABASE_URL: at("db.example.com", FULL) }, development)).toBeNull();
  });
  it("the testnet and staging stay as they were", () => {
    const OWN = { USDG_ADDRESS: `0x${"5".repeat(40)}`, RPC_URL: "http://127.0.0.1:1" };
    for (const CHAIN_ID of ["46630", "846630999"])
      for (const NODE_ENV of [undefined, "development", "test", "production"])
        for (const DATABASE_URL of [undefined, ":memory:", at("db.example.com"), at("10.0.0.5"), at("db.example.com", "?sslmode=no-verify")]) expect(refusal({ ...production, ...OWN, ORACLE_PRIVATE_KEY: `0x${"6".repeat(64)}`, NODE_ENV, CHAIN_ID, DATABASE_URL })).toBeNull();
  });
});

it("an address that says less reaches the driver as it is, and one that says verify-full cannot be weakened", () => {
  for (const url of [at("db.example.com"), at("10.0.0.5", "?sslmode=no-verify")]) expect(connectionTo(url).config).toEqual({ connectionString: url });
  const { config } = connectionTo(at("db.example.com:6432", FULL));
  expect(config).toMatchObject({ host: "db.example.com", port: 6432, user: "api", password: "password-of-ours", database: "kyro", ssl: { rejectUnauthorized: true } });
  expect(config).not.toHaveProperty("connectionString");
  for (const stream of [{}, { encrypted: true }, { encrypted: true, authorized: false }, { authorized: true }]) expect(() => connectionTo(at("db.example.com", FULL)).check({ connection: { stream } })).toThrow(/not encrypted and verified/);
});

it("addresses of databases and of both RPC providers are taken out of the log", async () => {
  const lines: string[] = [];
  const config = loadConfig({ NODE_ENV: "test", RPC_URL: "https://one.example.com/key-one", RPC_URL_SECOND: "https://two.example.net/key-two", WITNESS_DATABASE_URL: at("witness.example.org", FULL), DATABASE_URL: at("db.example.com", FULL) });
  const { app } = await buildApp(config, await openStore(":memory:"), { write: (line) => void lines.push(line) });
  const { DATABASE_URL, WITNESS_DATABASE_URL, RPC_URL, RPC_URL_SECOND } = config.env;
  app.log.error({ err: new Error(`${DATABASE_URL} and ${RPC_URL_SECOND}`, { cause: new Error(`${WITNESS_DATABASE_URL} and ${RPC_URL}`) }) }, "it failed");
  await app.close();
  const line = lines.find((l) => l.includes("it failed"));
  expect(line).toContain("[redacted] and [redacted]");
  expect(lines.join("")).not.toMatch(/password-of-ours|key-one|key-two/);
});

const failure = (work: Promise<unknown>) => work.then(() => "it worked", (error: Error & { code?: string }) => [error, error.cause as typeof error | undefined].map((e) => `${e?.code ?? ""} ${e?.message ?? ""}`).join("; "));
const quiet = new Proxy({}, { get: () => () => {} }) as FastifyBaseLogger;
const witnessAt = (url: string, why: string[]) => new Witness(url, null as never, { ...quiet, error: (o: { why: string }) => why.push(o.why), warn() {}, info() {}, fatal() {} } as unknown as FastifyBaseLogger, false, { pin: { version: 1, hash: "0x" }, problem: () => null, trust: () => ({ charges: true, claims: true }), signer: { address: null, sign: async () => "" }, checker: {} } as never);

describe("a server that offers no encryption", () => {
  let server: TcpServer;
  const heard: Buffer[] = [];
  let says = "N";
  const url = (rest: string) => `postgres://user-of-ours:password-of-ours@127.0.0.1:${(server.address() as AddressInfo).port}/kyro${rest}`;
  beforeAll(async () => {
    server = createServer((socket) => socket.on("error", () => {}).on("data", (data) => (heard.push(data), says ? socket.write(says) : socket.end())));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => void server.close());
  it.each([["says no", "N"], ["answers nonsense", "?"], ["pretends that the login worked", "R\0\0\0\x08\0\0\0\0Z\0\0\0\x05I"], ["hangs up", ""]])("hears nothing but the question for it when it %s, from the store and from the witness", async (_, answer) => {
    says = answer;
    heard.length = 0;
    for (const readOnly of [false, true]) {
      const work = openStore(url(FULL), { readOnly, timeoutMs: 1_000 }).then((store) => store.ping().finally(() => store.close()));
      expect(await failure(work)).not.toBe("it worked");
    }
    const witness = witnessAt(url(FULL), []);
    witness.start();
    await expect.poll(() => heard.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(3);
    await witness.close();
    // SSLRequest: eight bytes, without a name in them.
    for (const data of heard) expect(data.toString("hex")).toBe("0000000804d2162f");
  }, 20_000);
  it("would have heard the login without the rule", async () => {
    says = "";
    heard.length = 0;
    await failure(openStore(url(""), { timeoutMs: 1_000 }));
    expect(Buffer.concat(heard).toString()).toContain("user-of-ours");
  });
});

describe.skipIf(!HAS_CLUSTERS)("a real server", () => {
  const folder = mkdtempSync(join(tmpdir(), "kyro-database-tls-"));
  let server: Server;
  let [ours, stranger]: Authority[] = [];
  const url = (rest = `${FULL}&sslrootcert=${folder}/ca.pem`, host = "localhost") => `postgres://postgres:password-of-ours@${host}:${server.port}/postgres${rest}`;
  const use = async (names: string, by = ours as Authority, validity?: string[]) => encrypt(server, certificateFor(folder, "server", names, by, validity));
  const open = async (address: string) => {
    const store = await openStore(address, { timeoutMs: 5_000 });
    try {
      await store.ping();
      return await server.sql<{ ssl: boolean }>("SELECT s.ssl FROM pg_stat_ssl s JOIN pg_stat_activity a USING (pid) WHERE a.client_port > 0 AND pid <> pg_backend_pid()");
    } finally {
      await store.close();
    }
  };
  beforeAll(async () => {
    [ours, stranger] = [authority(folder), authority(folder, "stranger")];
    server = await Server.create();
  }, 60_000);
  afterAll(async () => {
    await server?.destroy();
    rmSync(folder, { recursive: true, force: true });
  });

  it("without encryption gets no connection, and one without the rule still works", async () => {
    expect(await failure(open(url()))).toMatch(/does not support SSL/);
    expect(await open(url(""))).toEqual([{ ssl: false }]);
  }, 30_000);
  it("with a certificate for its name, by the authority that was named, is used encrypted, for migrations and for requests", async () => {
    await use("DNS:localhost");
    expect(await open(url())).toEqual([{ ssl: true }]);
    expect(await server.sql("SELECT 1 AS ok FROM information_schema.tables WHERE table_name = 'payments'")).toEqual([{ ok: 1 }]);
  }, 30_000);
  it("is refused by an authority that nobody named, also when NODE_TLS_REJECT_UNAUTHORIZED=0", async () => {
    expect(await failure(open(url(FULL)))).toMatch(/certificate/i);
    const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    try {
      expect(await failure(open(url(FULL)))).toMatch(/certificate/i);
      expect(await failure(open(url(undefined, "127.0.0.1")))).toMatch(/altnames|IP/i);
    } finally {
      if (before === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = before;
    }
    await use("DNS:localhost", stranger);
    expect(await failure(open(url()))).toMatch(/certificate/i);
  }, 30_000);
  it("is refused with a certificate for another name, or for a name when an IP address was asked for, and accepted with one for that address", async () => {
    await use("DNS:db.example.com");
    expect(await failure(open(url()))).toMatch(/ERR_TLS_CERT_ALTNAME_INVALID/);
    await use("DNS:localhost");
    expect(await failure(open(url(undefined, "127.0.0.1")))).toMatch(/ERR_TLS_CERT_ALTNAME_INVALID/);
    await use("IP:127.0.0.1");
    expect(await open(url(undefined, "127.0.0.1"))).toEqual([{ ssl: true }]);
  }, 30_000);
  it("is refused with an expired certificate", async () => {
    await use("DNS:localhost", ours, ["-days", "-1"]);
    expect(await failure(open(url()))).toMatch(/CERT_HAS_EXPIRED/);
  }, 30_000);
  it("is asked again for each new connection, so one that loses its encryption later is not used", async () => {
    await use("DNS:localhost");
    const store = await openStore(url(), { timeoutMs: 5_000 });
    try {
      await store.ping();
      await server.stop();
      server.settings.push("ssl=off");
      await server.start();
      expect(await failure(store.ping())).not.toBe("it worked");
      expect(await failure(store.ping())).toMatch(/does not support SSL/);
      server.settings.pop();
      await server.stop();
      await server.start();
      await expect.poll(() => failure(store.ping()), { timeout: 5_000 }).toBe("it worked");
    } finally {
      await store.close();
    }
  }, 30_000);
});
