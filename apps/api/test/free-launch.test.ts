// An API on the real chain without payments: production mode, https and a provider of its own, or this machine only.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type IncomingHttpHeaders, type RequestListener, type Server, createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LoadOptions, loadConfig } from "../src/config.js";
import { isForwarded } from "../src/startup.js";
import { encrypt } from "./tls-postgres.js";
import { HAS_CLUSTERS, Server as Postgres, freePort } from "./witness/cluster.js";

type Settings = Record<string, string | undefined>;
const ORACLE = `0x${"2".repeat(64)}` as const;
const ADDRESS = `0x${"5".repeat(40)}`;
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
const deployment = { serves: "deployment" } as const;
const development = { serves: "development" } as const;
const example = parseEnv(readFileSync(new URL("../../../.env.example", import.meta.url), "utf8")) as Settings;

/** A free API on Robinhood Chain, as it is to be deployed. */
const valid: Settings = { NODE_ENV: "production", CHAIN_ID: "4663", RPC_URL_FALLBACK: "https://fallback.example.net", RPC_URL: "https://node.example.com/rpc-key-of-ours", FREE_SIGNER_PRIVATE_KEY: ORACLE, CLIENT_IP_HEADER: "x-real-ip", PUBLIC_API_URL: "https://api.example.com", CORS_ORIGINS: "https://example.com", HOST: "0.0.0.0",
  DATABASE_URL: "postgres://api@db.example.com/kyro?sslmode=verify-full" };
const refusal = (change: Settings = {}, options: LoadOptions = deployment, base: Settings = valid): string | null => {
  try {
    loadConfig({ ...base, ...change }, options);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};

describe("a free API on Robinhood Chain in production", () => {
  it("starts with a provider of its own", () => {
    expect(refusal()).toBeNull();
    expect(loadConfig(valid, deployment)).toMatchObject({ env: { NODE_ENV: "production", X402_ENFORCE: false }, localOnly: false });
    expect(refusal({ RPC_URL_SECOND: "https://node.another.example" })).toBeNull();
    // The chain's own endpoint may be the second one, and never the only one.
    expect(refusal({ RPC_URL_SECOND: PUBLIC_RPC })).toBeNull();
  });
  it.each(["RPC_URL", "RPC_URL_SECOND"])("is refused with plain http in %s, by the commands too", (name) => {
    for (const url of ["http://insecure.example.org", "http://127.0.0.1:8545", "http://10.0.0.5:8545"])
      for (const options of [deployment, development, {}]) expect(refusal({ [name]: url }, options)).toBe(`Invalid configuration:\n  ${name}: an https URL is required in production`);
  });
  it("is refused with the chain's public endpoint as its provider, under any of its names", () => {
    for (const RPC_URL of [undefined, "", PUBLIC_RPC, `${PUBLIC_RPC}/`, `${PUBLIC_RPC}:443/x`, "https://RPC.mainnet.chain.robinhood.com", "https://rpc.mainnet.chain.robinhood.com.", "https://other.chain.robinhood.com"])
      for (const options of [deployment, development]) expect(refusal({ RPC_URL }, options)).toMatch(/RPC_URL: must be a server of your own.*dedicated RPC provider/);
  });
});

describe("the program that is deployed", () => {
  it.each([[undefined, "not set"], ["", "not set"], ["development", "development"], ["test", "test"]])("does not start on Robinhood Chain with NODE_ENV=%s, although all else is in order", (NODE_ENV, mode) => {
    expect(refusal({ NODE_ENV })).toBe(`Invalid configuration:\n  NODE_ENV: must be set to production for an API on Robinhood Chain, and it is ${mode}. For development on this machine there is pnpm dev`);
  });
  it("does not go by its address, because a proxy can make any address public", () => {
    for (const NODE_ENV of [undefined, "", "development", "test"])
      for (const HOST of [undefined, "", "127.0.0.1", "localhost", "::1", "0.0.0.0", "::", "10.0.0.5"])
        for (const PUBLIC_API_URL of [undefined, "", "http://localhost:4000", "https://api.example.com"])
          for (const CHAIN_ID of [undefined, "", "4663"]) expect(refusal({ NODE_ENV, HOST, PUBLIC_API_URL, CHAIN_ID })).toMatch(/NODE_ENV: must be set to production for an API on Robinhood Chain/);
  });
  it("does not start with a copy of .env.example, whether or not somebody filled in the address", () => {
    expect(refusal({}, deployment, example)).toMatch(/NODE_ENV: must be set to production.*it is development/);
    expect(refusal({ HOST: "0.0.0.0", PUBLIC_API_URL: "https://api.example.com" }, deployment, example)).toMatch(/NODE_ENV: must be set to production.*it is development/);
  });
  it("has no other way in: the build has no development program, and only the two programs say what they are", () => {
    const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    expect(JSON.parse(read("tsconfig.build.json")).include).toEqual(["src"]);
    expect(JSON.parse(read("package.json")).scripts).toMatchObject({ start: "node --env-file-if-exists=../../.env dist/main.js", dev: "tsx watch --env-file-if-exists=../../.env dev.ts" });
    expect(read("src/main.ts")).toContain('serve("deployment")');
    expect(read("src/main.ts")).not.toContain("process.env");
    expect(read("dev.ts")).toContain('serve("development")');
  });
});

describe("development on Robinhood Chain", () => {
  it("works with .env.example as it is", () => {
    expect(refusal({}, development, example)).toBeNull();
    expect(loadConfig(example, development)).toMatchObject({ localOnly: true, env: { NODE_ENV: "development", HOST: "127.0.0.1" }, chain: { rpcUrl: PUBLIC_RPC } });
    for (const HOST of ["127.0.0.1", "localhost", "::1"]) expect(refusal({ HOST, PUBLIC_API_URL: "http://localhost:4000", RPC_URL: "http://127.0.0.1:8545" }, development, example)).toBeNull();
  });
  it("has to be asked for", () => {
    for (const NODE_ENV of [undefined, ""]) expect(refusal({ NODE_ENV }, development, example)).toMatch(/NODE_ENV: must be set on Robinhood Chain/);
  });
  it.each<[string, string]>([
    ["HOST", "0.0.0.0"], ["HOST", "::"], ["HOST", "10.0.0.5"], ["HOST", "127.0.0.1.example.com"], ["PUBLIC_API_URL", "https://api.example.com"], ["PUBLIC_API_URL", "http://10.0.0.5:4000"], ["TRUST_PROXY_HOPS", "1"],
    ["ORACLE_PRIVATE_KEY", ORACLE], ["FREE_SIGNER_PRIVATE_KEY", ORACLE], ["CHECKPOINT_PRIVATE_KEY", ORACLE],
  ])("is refused with %s=%s, on its own", (name, value) => {
    for (const NODE_ENV of ["development", "test"]) {
      const why = refusal({ NODE_ENV, [name]: value }, development, example);
      expect(why).toMatch(new RegExp(`^Invalid configuration:\\n {2}${name}: must be `));
      expect(why?.split("\n")).toHaveLength(2);
      expect(why).not.toContain(value === "1" ? "is 1" : value);
    }
  });
  it("tells what a proxy passes on from what comes from this machine", () => {
    for (const host of ["localhost", "localhost:4000", "LOCALHOST:4000", "127.0.0.1:4000", "[::1]:4000"]) expect(isForwarded({ host, origin: "http://localhost:3000" })).toBe(false);
    for (const host of [undefined, "", "api.example.com", "10.0.0.5:4000", "localhost.example.com", "127.0.0.1.example.com:4000", "localhost:4000@example.com"]) expect(isForwarded({ host }), String(host)).toBe(true);
    for (const name of ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "via", "x-real-ip", "cf-connecting-ip", "cf-ray", "true-client-ip"]) expect(isForwarded({ host: "localhost:4000", [name]: "x" }), name).toBe(true);
  });
});

describe("what stays as it was", () => {
  const staging: Settings = { CHAIN_ID: "846630999", RPC_URL: "http://127.0.0.1:8545", USDG_ADDRESS: USDG, HOST: "0.0.0.0", PUBLIC_API_URL: "https://staging.example.com", CORS_ORIGINS: "*", ORACLE_PRIVATE_KEY: ORACLE };
  it("staging and the testnet, over plain http, public, in every mode that they could use", () => {
    for (const options of [deployment, development, {}])
      for (const NODE_ENV of [undefined, "", "development", "test"])
        for (const network of [{}, { CHAIN_ID: "46630", USDG_ADDRESS: ADDRESS }, { CHAIN_ID: "46630", USDG_ADDRESS: ADDRESS, RPC_URL: undefined }]) {
          expect(refusal({ NODE_ENV, ...network }, options, staging)).toBeNull();
          expect(loadConfig({ ...staging, NODE_ENV, ...network }, options).localOnly).toBe(false);
        }
    for (const network of [{}, { CHAIN_ID: "46630", USDG_ADDRESS: ADDRESS }]) expect(refusal({ NODE_ENV: "production", CORS_ORIGINS: "https://example.com", ...network }, deployment, staging)).toBeNull();
  });
  it("the commands, which answer nobody, and read Robinhood Chain in any mode", () => {
    for (const NODE_ENV of [undefined, "development", "test"]) expect(refusal({ NODE_ENV }, {}, { ORACLE_PRIVATE_KEY: ORACLE })).toBeNull();
  });
});

it("saying which program it is only adds checks, and no message has a value in it", () => {
  const changes: Settings[] = [{}, { NODE_ENV: undefined }, { NODE_ENV: "staging-by-mistake" }, { NODE_ENV: "development" }, { RPC_URL: "http://node.example.com/rpc-key-of-ours" }, { RPC_URL_SECOND: "http://user:password-of-ours@node.example.net" }, { FREE_SIGNER_PRIVATE_KEY: undefined }, { FREE_SIGNER_PRIVATE_KEY: "not-a-key" },
    { X402_ENFORCE: "true" }, { X402_ENFORCE: "true", NODE_ENV: undefined }, { CHAIN_ID: "46630" }, { PUBLIC_API_URL: "http://api.example.com" }, { CORS_ORIGINS: "*" }, { HOST: "10.11.12.13", NODE_ENV: "test" }];
  for (const change of changes)
    for (const options of [deployment, development]) {
      const [without, why] = [refusal(change, {}), refusal(change, options)];
      for (const line of without?.split("\n") ?? []) expect(why).toContain(line);
      for (const value of ["rpc-key-of-ours", "password-of-ours", "not-a-key", "staging-by-mistake", ORACLE.slice(2), "example", "10.11.12.13"]) expect(why ?? "", JSON.stringify(change)).not.toContain(value === "example" ? "node.example" : value);
    }
});

// Both programs, each in a process of its own. Every server is on this machine, and none is Robinhood's.
describe.skipIf(!HAS_CLUSTERS)("the programs", () => {
  const folder = mkdtempSync(join(tmpdir(), "kyro-free-launch-"));
  const [certificate, privateKey] = [join(folder, "cert.pem"), join(folder, "key.pem")];
  const running = new Set<() => void>();
  const servers: Server[] = [];
  let asked = 0;
  let database: Postgres;
  let live: Settings;
  const listen = async (server: Server) => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    return (server.address() as AddressInfo).port;
  };
  beforeAll(async () => {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", privateKey, "-out", certificate], { stdio: "ignore" });
    const rpc: RequestListener = (request, response) => {
      asked++;
      let body = "";
      request.on("data", (data) => (body += data)).on("end", () => {
        const one = ({ id, method }: { id: number; method: string }) => ({ jsonrpc: "2.0", id, ...(method === "eth_chainId" ? { result: "0x1237" } : { error: { code: -32601, message: "not here" } }) });
        const calls = JSON.parse(body);
        response.setHeader("content-type", "application/json").end(JSON.stringify(Array.isArray(calls) ? calls.map(one) : one(calls)));
      });
    };
    const port = await listen(createServer({ cert: readFileSync(certificate), key: readFileSync(privateKey) }, rpc) as unknown as Server);
    database = await Postgres.create();
    await encrypt(database, { certificate, key: privateKey });
    live = { ...valid, HOST: "127.0.0.1", NODE_EXTRA_CA_CERTS: certificate, RPC_URL: `https://localhost:${port}`, DATABASE_URL: `postgres://postgres@localhost:${database.port}/postgres?sslmode=verify-full` };
  }, 60_000);
  afterAll(async () => {
    for (const end of running) end();
    for (const server of servers) server.close();
    await database?.destroy();
    rmSync(folder, { recursive: true, force: true });
  });

  /** Starts one of the two, and waits until it answers or ends. */
  async function run(program: "src/main.ts" | "dev.ts", settings: Settings) {
    const port = await freePort();
    asked = 0;
    const { PATH = "", HOME = "" } = process.env;
    const env = Object.fromEntries(Object.entries({ PATH, HOME, ...settings, PORT: String(port) }).filter(([, value]) => value !== undefined)) as NodeJS.ProcessEnv;
    const child = spawn(process.execPath, ["--import", "tsx", "--conditions=development", program], { cwd: fileURLToPath(new URL("..", import.meta.url)), env, stdio: ["ignore", "pipe", "pipe"] });
    const kill = () => void child.kill("SIGKILL");
    running.add(kill);
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
    let code: number | null | undefined;
    const ended = new Promise<void>((resolve) => child.once("close", (c) => {
      code = c;
      running.delete(kill);
      resolve();
    }));
    let answered = false;
    while (code === undefined && !answered) {
      answered = await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
      if (!answered) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { port, answered, code, output, stop: () => (child.kill("SIGTERM"), ended) };
  }
  /** What `fetch` cannot do: a request with any Host. */
  const ask = (port: number, path: string, headers: Record<string, string>) => new Promise<{ status: number; body: any }>((resolve, reject) => {
    httpRequest({ host: "127.0.0.1", port, path, headers }, (response) => {
      let body = "";
      response.on("data", (data) => (body += data)).on("end", () => resolve({ status: response.statusCode as number, body: JSON.parse(body) }));
    }).on("error", reject).end();
  });
  /** A proxy on this machine in front of the API, with the headers it sends on. */
  const proxy = (target: number, headersFor: (given: IncomingHttpHeaders) => Record<string, string>) => listen(createHttpServer((request, response) => {
    httpRequest({ host: "127.0.0.1", port: target, path: request.url, method: request.method, headers: headersFor(request.headers) }, (answer) => {
      response.writeHead(answer.statusCode as number, { "content-type": "application/json" });
      answer.pipe(response);
    }).end();
  }));
  const signerOf = ({ body }: { body: any }) => String(body.signer?.address ?? body.signer).toLowerCase();

  it("the deployed one starts in production without payments, and signs with the key it was given", async () => {
    const api = await run("src/main.ts", live);
    expect(api, api.output).toMatchObject({ answered: true, code: undefined });
    const info = await ask(api.port, "/v1/oracle/info", { host: "api.example.com", "x-forwarded-for": "192.0.2.1" });
    expect(info.status).toBe(200);
    expect(signerOf(info)).toBe(privateKeyToAccount(ORACLE).address.toLowerCase());
    await api.stop();
  }, 30_000);

  it.each<[string, Settings, RegExp]>([
    ["NODE_ENV is missing", { NODE_ENV: undefined }, /NODE_ENV: must be set to production.*it is not set/],
    ["NODE_ENV is empty", { NODE_ENV: "" }, /NODE_ENV: must be set to production.*it is not set/],
    ["everything is local, as behind a proxy", { NODE_ENV: "development", HOST: "127.0.0.1", PUBLIC_API_URL: undefined, FREE_SIGNER_PRIVATE_KEY: undefined }, /NODE_ENV: must be set to production.*it is development/],
    ["NODE_ENV is test", { NODE_ENV: "test" }, /NODE_ENV: must be set to production.*it is test/],
    ["the RPC has plain http", { RPC_URL: "http://127.0.0.1:1" }, /RPC_URL: an https URL is required/],
    ["the second RPC has plain http", { RPC_URL_SECOND: "http://127.0.0.1:1" }, /RPC_URL_SECOND: an https URL is required/],
    ["the RPC is not set", { RPC_URL: undefined }, /RPC_URL: must be a server of your own/],
  ])("the deployed one ends before it asks or answers anybody when %s", async (_, change, why) => {
    const api = await run("src/main.ts", { ...live, ...change });
    expect(api).toMatchObject({ answered: false, code: 1 });
    expect(api.output).toMatch(why);
    expect(api.output).not.toContain(ORACLE.slice(2));
    expect(asked).toBe(0);
  }, 30_000);

  it("the one for development answers this machine, refuses what a proxy passes on, and behind a proxy that hides itself has no key of Kyro's", async () => {
    const api = await run("dev.ts", { ...live, NODE_ENV: "development", PUBLIC_API_URL: undefined, FREE_SIGNER_PRIVATE_KEY: undefined });
    expect(api, api.output).toMatchObject({ answered: true, code: undefined });
    const here = await ask(api.port, "/v1/oracle/info", { host: `localhost:${api.port}`, origin: "http://localhost:3000" });
    expect(here.status).toBe(200);
    const visitor = { host: "kyro.example.com" };
    const keepsTheName = await proxy(api.port, (given) => ({ host: given.host as string }));
    const saysSo = await proxy(api.port, () => ({ host: `127.0.0.1:${api.port}`, "x-forwarded-for": "192.0.2.1" }));
    const hides = await proxy(api.port, () => ({ host: `127.0.0.1:${api.port}` }));
    for (const port of [keepsTheName, saysSo])
      for (const path of ["/health", "/v1/oracle/info", "/openapi.json", `/v1/wallet/state?address=${ADDRESS}`, "/mcp", "/nothing"]) {
        const answer = await ask(port, path, visitor);
        expect(answer, path).toMatchObject({ status: 401, body: { error: { message: expect.stringMatching(/development mode and answers its own machine only/) } } });
      }
    // This one cannot be told from a program on this machine. What it gets is signed by a key that nobody knows.
    const hidden = await ask(hides, "/v1/oracle/info", visitor);
    expect(hidden.status).toBe(200);
    expect(signerOf(hidden)).toMatch(/^0x[0-9a-f]{40}$/);
    expect(signerOf(hidden)).not.toBe(privateKeyToAccount(ORACLE).address.toLowerCase());
    await api.stop();
  }, 30_000);

  it("the one for development ends with a public address or one of Kyro's keys", async () => {
    const local = { ...live, NODE_ENV: "development", PUBLIC_API_URL: undefined, FREE_SIGNER_PRIVATE_KEY: undefined };
    for (const [name, value] of [["HOST", "0.0.0.0"], ["PUBLIC_API_URL", "https://api.example.com"], ["ORACLE_PRIVATE_KEY", ORACLE]] as const) {
      const api = await run("dev.ts", { ...local, [name]: value });
      expect(api).toMatchObject({ answered: false, code: 1 });
      expect(api.output).toContain(`${name}: must be `);
      expect(api.output).not.toContain(ORACLE.slice(2));
    }
  }, 30_000);
});
