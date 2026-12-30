import { type Hex, bytesToHex, encodeFunctionData, erc20Abi, getAddress, keccak256, numberToHex, pad, parseAbi, toEventSelector } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { ChainContext } from "../src/chain/config.js";
import { readTransaction } from "../src/chain/tx.js";
import { DATA_SCHEMAS } from "../src/data.js";
import { buildPayload } from "../src/payload.js";
import { signEnvelope } from "../src/sign.js";
import { verifyCanonicalEnvelope } from "../src/verify.js";

const HASH: Hex = `0x${"ab".repeat(32)}`;
const BLOCK: Hex = `0x${"cd".repeat(32)}`;
const TRANSFER = toEventSelector("event Transfer(address indexed from, address indexed to, uint256 value)");
const word = (n: number) => numberToHex(n, { size: 32 });
const token = (n: number) => pad(numberToHex(0x1000 + n), { size: 20 });

interface Log { address: Hex; topics: Hex[]; data: Hex; logIndex: number | null; transactionHash: Hex; blockHash: Hex }
/** The first event of a transaction is rarely the first of its block, so the numbers start at 7. */
const transfers = (count: number, of = (_: number) => token(0)): Log[] =>
  Array.from({ length: count }, (_, i) => ({ address: of(i), topics: [TRANSFER, word(1), word(i + 1)], data: word(i), logIndex: 7 + i, transactionHash: HASH, blockHash: BLOCK }));

function bloom(logs: Log[]): Hex {
  const bits = new Uint8Array(256);
  for (const item of logs.flatMap((log) => [log.address, ...log.topics])) {
    const hash = keccak256(item, "bytes");
    for (const i of [0, 2, 4]) {
      const bit = ((hash[i]! << 8) | hash[i + 1]!) & 2047;
      bits[255 - (bit >> 3)]! |= 1 << (bit & 7);
    }
  }
  return bytesToHex(bits);
}

/** A chain that holds one transaction with the events `made`, and a provider that answers with `given`. */
function chainWith(made: Log[], given: unknown = made, { input = "0x" as Hex, receipt = {} as Record<string, unknown> } = {}) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const readContract = vi.fn(async ({ functionName }: { functionName: string }) => (functionName === "decimals" ? 6 : "TKN"));
  const getTransactionReceipt = vi.fn(async () => ({
    transactionHash: HASH, blockHash: BLOCK, blockNumber: 90n, status: "success", contractAddress: null, gasUsed: 1n, effectiveGasPrice: 1n, logsBloom: bloom(made), logs: given, ...receipt,
  }));
  const client = {
    getBlock: async () => ({ number: 100n, timestamp: now }), readContract, getTransactionReceipt,
    getTransaction: async () => ({ from: token(1), to: token(2), value: 0n, nonce: 0, input }),
  };
  return { chain: { client, config: { chainId: 4663, explorerUrl: null }, assertChain: async () => {} } as unknown as ChainContext, readContract, getTransactionReceipt };
}
const read = async (...args: Parameters<typeof chainWith>) => buildPayload("/v1/tx/decode", await readTransaction(chainWith(...args).chain, { hash: HASH }));
const refused = (...args: Parameters<typeof chainWith>) => read(...args).then(() => "answered", (error) => `${error.code}: ${error.message}`);
const listed = (payload: Awaited<ReturnType<typeof read>>) => payload.data as { events: { logIndex: number }[]; transfers: { logIndex: number; rawValue: string; amount: unknown; symbol: string | null }[]; eventCount: number };

describe("the events of a transaction", () => {
  it.each([0, 1, 199, 200, 201, 400, 401, 1_000])("lists all of %i, in order, and says that they are all there", async (count) => {
    const payload = await read(transfers(count));
    const { events, transfers: moved, eventCount } = listed(payload);
    expect(eventCount).toBe(count);
    const expected = Array.from({ length: count }, (_, i) => 7 + i);
    expect(events.map((e) => e.logIndex)).toEqual(expected);
    expect(moved.map((t) => [t.logIndex, t.rawValue])).toEqual(expected.map((index, i) => [index, String(i)]));
    expect(payload.validation).toEqual({ status: "passed", checks: ["data_schema", "chain_id", "transaction_found", "events_complete"], warnings: [] });
  });

  it("lets other work go on between the batches of a large one", async () => {
    let turns = 0;
    let done = false;
    const count = () => { if (!done) { turns++; setImmediate(count); } };
    setImmediate(count);
    await read(transfers(2_000));
    done = true;
    expect(turns).toBeGreaterThanOrEqual(9);
  });

  it("refuses a transaction whose events do not fit into one answer, rather than leave some out", async () => {
    expect(await refused(transfers(20_000))).toMatch(/^PAYLOAD_TOO_LARGE: .*20000 events/);
  });

  it("does not claim that events are complete for a transaction that is not in a block", async () => {
    const { chain, getTransactionReceipt } = chainWith([]);
    getTransactionReceipt.mockRejectedValue(Object.assign(new Error("none"), { name: "TransactionReceiptNotFoundError" }));
    const { data, checks } = await readTransaction(chain, { hash: HASH });
    expect(data).toMatchObject({ status: "pending", events: [], eventCount: 0 });
    expect(checks).not.toContain("events_complete");
  });
});

describe("a provider that gives other events than the transaction has", () => {
  const made = transfers(450);
  const without = (...gone: number[]) => made.filter((_, i) => !gone.includes(i));
  it.each<[string, unknown]>([
    ["one is missing in the middle", without(230)],
    ["everything after the first 200 is missing", made.slice(0, 200)],
    ["all are missing", []],
    ["one is there twice", [...made.slice(0, 201), ...made.slice(200)]],
    ["a batch is there twice", [...made.slice(0, 200), ...made]],
    ["two are in the wrong order", [made[1], made[0], ...made.slice(2)]],
    ["one was replaced by a copy of another", made.map((log, i) => (i === 300 ? { ...made[299]!, logIndex: 307 } : log))],
    ["one belongs to another transaction", made.map((log, i) => (i === 3 ? { ...log, transactionHash: BLOCK } : log))],
    ["one belongs to another block", made.map((log, i) => (i === 3 ? { ...log, blockHash: HASH } : log))],
    ["one has no number", made.map((log, i) => (i === 3 ? { ...log, logIndex: null } : log))],
    ["there is no list", null],
  ])("is refused when %s", async (_, given) => expect(await refused(made, given)).toMatch(/^UPSTREAM_INVALID: .*events/));

  it("is refused when the first or last of a few is missing", async () => {
    // Without the first, whose sender and receiver occur in the others too: the checksum would be the same without it.
    const few = transfers(13).slice(1);
    expect(await refused(few, few.slice(1))).toMatch(/^UPSTREAM_INVALID: .*checksum/);
    expect(await refused(few, few.slice(0, -1))).toMatch(/^UPSTREAM_INVALID: .*checksum/);
  });
  it("is refused when the receipt is of another transaction, or has no checksum", async () => {
    expect(await refused(made, made, { receipt: { transactionHash: BLOCK } })).toMatch(/^UPSTREAM_INVALID/);
    expect(await refused(made, made, { receipt: { logsBloom: undefined } })).toMatch(/^UPSTREAM_INVALID/);
  });
  it("is not asked for the rest when the receipt cannot be read", async () => {
    const { chain, getTransactionReceipt } = chainWith(made);
    getTransactionReceipt.mockRejectedValue(new Error("socket hang up"));
    await expect(readTransaction(chain, { hash: HASH })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
});

describe("what a signed answer can say about events", () => {
  it("signs all of them, and a changed list is found", async () => {
    const signer = privateKeyToAccount(word(2));
    const envelope = JSON.parse(JSON.stringify(await signEnvelope(await read(transfers(450)), { chainId: 4663, ttlSeconds: 300, nonce: word(5), payment: null }, signer)));
    expect(envelope.data.events).toHaveLength(450);
    expect(await verifyCanonicalEnvelope(envelope, signer.address)).toMatchObject({ valid: true });
    for (const change of [(e: any) => e.data.events.pop(), (e: any) => { e.data.eventCount = 449; }, (e: any) => { e.validation.checks.pop(); }]) {
      const changed = structuredClone(envelope);
      change(changed);
      expect(await verifyCanonicalEnvelope(changed, signer.address)).toMatchObject({ valid: false });
    }
  });

  it("is never built from a list that is short, has gaps or repeats, whoever made it", async () => {
    const result = await readTransaction(chainWith(transfers(250)).chain, { hash: HASH });
    const data = result.data as any;
    const build = (change: object) => () => buildPayload("/v1/tx/decode", { ...result, data: { ...data, ...change } });
    expect(build({})).not.toThrow();
    expect(build({ events: data.events.slice(0, 200) })).toThrow(/outside its published schema at eventCount/);
    expect(build({ events: data.events.toSpliced(100, 1), eventCount: 249 })).toThrow(/outside its published schema at events/);
    expect(build({ events: data.events.toSpliced(100, 1, data.events[99]) })).toThrow(/outside its published schema at events/);
    expect(build({ transfers: data.transfers.slice(0, 200) })).toThrow(/outside its published schema at transfers/);
  });
  it("keeps the published shape", () => expect(Object.keys(DATA_SCHEMAS["/v1/tx/decode"].shape)).toEqual(["hash", "status", "from", "to", "contractCreated", "value", "fee", "nonce", "blockNumber", "confirmations", "timestamp", "call", "transfers", "events", "eventCount", "explorerUrl"]));
});

describe("the other limits of the lookup", () => {
  it("looks up 25 tokens, and says for which transfers the details are missing", async () => {
    const at = (tokens: number) => chainWith(transfers(300, (i) => token(i % tokens)));
    const enough = at(25);
    expect((await readTransaction(enough.chain, { hash: HASH })).warnings).toEqual([]);
    const over = at(30);
    const payload = buildPayload("/v1/tx/decode", await readTransaction(over.chain, { hash: HASH }));
    expect(payload.validation).toMatchObject({ status: "passed_with_warnings", warnings: [{ code: "token_details_incomplete", field: "transfers", message: expect.stringMatching(/25 of 30 tokens/) }] });
    const { transfers: moved } = listed(payload);
    expect(moved).toHaveLength(300);
    expect(moved.filter((t) => t.amount === null)).toHaveLength(50);
    expect(moved.every((t) => t.rawValue !== null)).toBe(true);
    // Three reads for each token.
    expect(over.readContract).toHaveBeenCalledTimes(75);
  });
  it("lists 20 calls of a multicall, and says when there are more", async () => {
    const inner = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [getAddress(token(1)), 1n] });
    const input = (count: number) => encodeFunctionData({ abi: parseAbi(["function multicall(bytes[] data)"]), args: [Array(count).fill(inner)] });
    expect((await read([], [], { input: input(20) })).validation.warnings).toEqual([]);
    const { data, validation } = await read([], [], { input: input(21) });
    expect((data.call as any).calls).toHaveLength(20);
    expect(validation.warnings).toMatchObject([{ code: "calls_incomplete", field: "call", message: expect.stringMatching(/20 of 21 calls/) }]);
  });
});
