import { canonicalJson, verifyCanonicalEnvelope } from "@kyro/core";
import { type Address, type Hex, encodeAbiParameters, getAddress, numberToHex, pad, parseAbiParameters, size, stringToHex, toEventSelector, toFunctionSelector } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Api, type Chain, USDG, accounts, startApi, startChain } from "./harness.js";

// Whoever deploys a token chooses its symbol. Whatever that is, a transaction with the token has to stay readable.
let chain: Chain;
let api: Api;
beforeAll(async () => {
  chain = await startChain();
  api = await startApi({ RPC_URL: chain.rpcUrl, TIER_RATE_LIMITS: "1000,2000,3000,4000" });
  await chain.test.impersonateAccount({ address: accounts.stranger.address });
}, 60_000);
afterAll(async () => {
  await api?.close();
  chain?.stop();
});

const string = (text: string) => encodeAbiParameters(parseAbiParameters("string"), [text]);
const hex = (n: number, bytes: number) => numberToHex(n, { size: bytes }).slice(2);

/** A contract that answers each function with fixed bytes, and any other call with a transfer of one unit to the caller. */
function tokenCode(answers: [name: string, answer: Hex][]): Hex {
  const transfer = `60015f5233337f${toEventSelector("Transfer(address,address,uint256)").slice(2)}60205fa300`;
  const answersAt = answers.length * 15 + transfer.length / 2;
  let [jumps, returns, data] = ["", "", ""];
  answers.forEach(([name, answer], i) => {
    jumps += `5f3560e01c63${toFunctionSelector(name).slice(2)}1461${hex(answersAt + i * 14, 2)}57`;
    returns += `5b61${hex(size(answer), 2)}61${hex(answersAt + answers.length * 14 + data.length / 2, 2)}5f3961${hex(size(answer), 2)}5ff3`;
    data += answer.slice(2);
  });
  return `0x${jumps}${transfer}${returns}${data}`;
}

let count = 0;
/** Puts a token with this symbol on the chain, and makes a transaction that transfers it. */
async function transferOf(symbol: Hex, name: Hex = string("Name")): Promise<{ token: Address; hash: string }> {
  const token = getAddress(pad(numberToHex(0xd0000 + count++), { size: 20 }));
  const word = (n: number) => numberToHex(n, { size: 32 });
  await chain.test.setCode({ address: token, bytecode: tokenCode([["symbol()", symbol], ["name()", name], ["decimals()", word(6)], ["balanceOf(address)", word(5)]]) });
  const hash = (await chain.test.request({ method: "eth_sendTransaction", params: [{ from: accounts.stranger.address, to: token, data: "0x12345678", gas: "0x30000" }] } as never)) as string;
  return { token, hash };
}
const get = async (path: string) => {
  const response = await fetch(api.url + path);
  return { status: response.status, body: (await response.json()) as any };
};
const reason = async (envelope: unknown) => (await verifyCanonicalEnvelope(envelope, accounts.oracle.address)).reason;

describe("a transaction with a token", () => {
  it.each([
    ["ASCII", "MOON"], ["one emoji", "🚀"], ["several emoji", "🚀🌙💎"], ["a variation selector", "\u2764\uFE0F"], ["a family", "👨\u200D👩\u200D👧"], ["a joined flag", "🏳\uFE0F\u200D🌈"],
    ["Chinese", "柴犬币"], ["Arabic", "عملة"], ["Persian", "می\u200Cخواهم"], ["two code points for one letter", "cafe\u0301"],
    ["an emoji as the 64th character", `${"A".repeat(63)}🚀`], ["emoji at odd offsets", `A${"🚀".repeat(32)}`], ["a rare Chinese character as the 64th", `${"A".repeat(63)}𠮷`],
  ])("is signed with the exact symbol: %s", async (_, symbol) => {
    const { token, hash } = await transferOf(string(symbol));
    const { status, body } = await get(`/v1/tx/decode?hash=${hash}`);
    expect(status).toBe(200);
    expect(await reason(body)).toBeNull();
    expect(body.data.transfers).toMatchObject([{ standard: "erc20", token, symbol, amount: { units: "1", decimals: 6 }, rawValue: "1" }]);
    const wallet = await get(`/v1/wallet/state?address=${accounts.payer.address}&tokens=${token}`);
    expect(await reason(wallet.body)).toBeNull();
    expect(wallet.body.data.tokens).toContainEqual(expect.objectContaining({ address: token, status: "ok", symbol }));
  });
  it("is readable if a longer symbol or name has an emoji at the limit", async () => {
    const long = `${"A".repeat(63)}👨\u200D👩\u200D👧`;
    const { token, hash } = await transferOf(string(long), string(long));
    const { body } = await get(`/v1/tx/decode?hash=${hash}`);
    expect(await reason(body)).toBeNull();
    expect(body.data.transfers[0].symbol).toBe("A".repeat(63));
    expect((await get(`/v1/wallet/state?address=${accounts.payer.address}&tokens=${token}`)).status).toBe(200);
  });
  it("is readable without a usable symbol", async () => {
    for (const symbol of [string(""), "0x", "0x01", numberToHex(5, { size: 32 }), `0x${"ff".repeat(32)}`] as Hex[]) {
      const { body } = await get(`/v1/tx/decode?hash=${(await transferOf(symbol)).hash}`);
      expect(await reason(body)).toBeNull();
      expect(body.data.transfers).toMatchObject([{ symbol: null, amount: { units: "1" } }]);
    }
  });
  it("keeps everything else in the answer when one of its tokens has no usable symbol", async () => {
    const [good, broken] = [await transferOf(string("🚀")), await transferOf(`0x${"ff".repeat(32)}`)];
    const router = getAddress(pad(numberToHex(0xe0000), { size: 20 }));
    // Calls each token without data, so each makes a transfer.
    const call = (token: Address) => `5f5f5f5f5f73${token.slice(2)}5af150`;
    await chain.test.setCode({ address: router, bytecode: `0x${call(good.token)}${call(broken.token)}${call(good.token)}00` });
    const hash = await chain.test.request({ method: "eth_sendTransaction", params: [{ from: accounts.stranger.address, to: router, data: "0x12345678", gas: "0x60000" }] } as never);
    const { body } = await get(`/v1/tx/decode?hash=${hash}`);
    expect(await reason(body)).toBeNull();
    const transfer = { standard: "erc20", from: router, to: router, amount: { decimal: "0.000001", units: "1", decimals: 6 }, rawValue: "1", tokenId: null };
    expect(body.data.transfers).toEqual([{ ...transfer, logIndex: 0, token: good.token, symbol: "🚀" }, { ...transfer, logIndex: 1, token: broken.token, symbol: null }, { ...transfer, logIndex: 2, token: good.token, symbol: "🚀" }]);
    expect(body.data).toMatchObject({ status: "success", from: accounts.stranger.address, to: router, call: { status: "unknown_selector", selector: "0x12345678" }, eventCount: 3, fee: { decimals: 18 } });
    expect(body.data.events).toHaveLength(3);
  });
  it("reads a symbol in bytes32", async () => {
    for (const symbol of ["MKR", "🚀", "👨\u200D👩\u200D👧", "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"]) {
      const { hash } = await transferOf(pad(stringToHex(symbol), { dir: "right", size: 32 }));
      const { body } = await get(`/v1/tx/decode?hash=${hash}`);
      expect(await reason(body)).toBeNull();
      expect(body.data.transfers[0].symbol).toBe(symbol);
    }
  });
  it("gives each transaction the symbol of its own token, and looks up by hash only", async () => {
    // The last two look the same, and are different text.
    const symbols = ["🚀", "🚀🚀", "USDG", "caf\u00E9", "cafe\u0301"];
    const made = [];
    for (const symbol of symbols) made.push({ symbol, ...(await transferOf(string(symbol))) });
    for (const { symbol, token, hash } of made) expect((await get(`/v1/tx/decode?hash=${hash}`)).body.data.transfers).toMatchObject([{ token, symbol }]);
    // A symbol proves nothing: the address tells this token from the real one.
    expect(made[2]?.token).not.toBe(USDG);
    expect((await get(`/v1/tx/decode?hash=${made[0]?.hash}&symbol=${encodeURIComponent("🚀")}`)).status).toBe(400);
    expect((await get(`/v1/tx/decode?hash=${encodeURIComponent("🚀")}`)).status).toBe(400);
    expect((await get(`/v1/tx/decode?hash=0x${"ab".repeat(32)}`)).status).toBe(404);
  });
  it("has a signature that covers every code point of the symbol", async () => {
    const symbol = "👨\u200D👩\u200D👧\u2764\uFE0F";
    const { body } = await get(`/v1/tx/decode?hash=${(await transferOf(string(symbol))).hash}`);
    expect(await reason(body)).toBeNull();
    expect(await reason(JSON.parse(canonicalJson(body)))).toBeNull();
    for (const other of [symbol.replaceAll("\u200D", ""), symbol.replace("\uFE0F", ""), "👨", null]) {
      const changed = structuredClone(body);
      changed.data.transfers[0].symbol = other;
      expect(await reason(changed)).not.toBeNull();
    }
  });
});
