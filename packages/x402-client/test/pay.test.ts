// An ordinary x402 client pays a running Kyro with this package, as it is published: built, packed and unpacked somewhere else.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Api, type Chain, accounts, key, startApi, startChain } from "../../../apps/api/test/harness.js";

const here = fileURLToPath(new URL("..", import.meta.url));
const treasury = privateKeyToAccount(key(77)).address;
const network = "eip155:4663";
let folder: string;
let chain: Chain;
let api: Api;
let kyro: typeof import("../src/index.js");

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "kyro-x402-"));
  execFileSync("npm", ["run", "build"], { cwd: here, stdio: "pipe" });
  const [{ filename }] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", folder], { cwd: here, encoding: "utf8", stdio: "pipe" }));
  execFileSync("tar", ["-xzf", join(folder, filename), "-C", folder]);
  // What `npm install` would put next to it.
  symlinkSync(join(here, "node_modules"), join(folder, "node_modules"));
  kyro = await import(/* @vite-ignore */ pathToFileURL(join(folder, "package", "dist", "x402-client", "src", "index.js")).href);
  chain = await startChain();
  api = await startApi({ RPC_URL: chain.rpcUrl, X402_ENFORCE: "true", X402_MODE: "single-operator", X402_PAY_TO: treasury, X402_FACILITATOR_PRIVATE_KEY: key(4) });
}, 90_000);
afterAll(async () => {
  await api?.close();
  chain?.stop();
  rmSync(folder, { recursive: true, force: true });
});

const held = () => chain.read("MockUSDG", "MockUSDG", kyro.USDG, "balanceOf", [treasury]) as Promise<bigint>;
const limits = (change = {}) => ({ chainId: kyro.ROBINHOOD_CHAIN_ID, asset: kyro.USDG, maxAmount: 20_000n, payTo: treasury, api: "http://kyro.test", ...change }) as const;
const wrapped = (change = {}) =>
  wrapFetchWithPayment(fetch, new x402Client().setSpendControls({ allowedAssets: [{ network, asset: kyro.USDG, maxAmountPerPayment: "20000" }] }).register(network, kyro.kyroExactScheme(accounts.payer as never, limits(change)) as never));

describe("the package", () => {
  it("holds what it needs, and nothing of the server", () => {
    const text = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? text(join(dir, e.name)) : readFileSync(join(dir, e.name), "utf8"))).join("\n");
    const code = text(join(folder, "package", "dist"));
    expect(new Set([...code.matchAll(/from "([^."][^"]*)"/g)].map(([, name]) => name))).toEqual(new Set(["viem", "zod", "canonicalize"]));
    expect(code).not.toMatch(/PRIVATE_KEY|DATABASE_URL/);
  });
  it("lets the standard fetch wrapper pay, and the response checks out at the client's own provider", async () => {
    const before = await held();
    const response = await wrapped()(`${api.url}/v1/wallet/state?address=${kyro.USDG}`);
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(await held()).toBe(before + 10_000n);
    expect(await kyro.verifyDirectResponse(body, chain.test as never, { ...limits(), signer: accounts.oracle.address, payer: accounts.payer.address, amount: 10_000n, confirmations: 1 })).toMatchObject({ status: "valid", expired: false });
  });
  it("signs nothing for another wallet, another API or a higher price", async () => {
    const before = await held();
    for (const change of [{ payTo: accounts.stranger.address }, { api: "https://other.example" }, { maxAmount: 9_999n }]) await expect(wrapped(change)(`${api.url}/v1/wallet/state?address=${kyro.USDG}`)).rejects.toThrow();
    expect(await held()).toBe(before);
  });
  it("sends one payment as often as needed, for one charge and one response", async () => {
    const url = `${api.url}/v1/wallet/state?address=${treasury}`;
    const before = await held();
    const { headers } = await kyro.createKyroPayment(await (await fetch(url)).json(), accounts.payer as never, limits());
    const texts = [await (await fetch(url, { headers })).text(), await (await fetch(url, { headers })).text()];
    expect(texts[0]).toBe(texts[1]);
    expect(await held()).toBe(before + 10_000n);
  });
});
