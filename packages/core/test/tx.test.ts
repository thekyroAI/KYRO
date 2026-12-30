import { readFileSync } from "node:fs";
import { type Hex, RpcRequestError, bytesToHex, encodeFunctionData, erc20Abi, getAddress, keccak256, numberToHex, pad, parseAbi, toEventSelector } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import type { ChainContext } from "../src/chain/config.js";
import { type RawReceipt, receiptsRoot } from "../src/chain/receipts.js";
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

interface Block { number: bigint; hash: Hex; timestamp: bigint; receiptsRoot: Hex; transactions: Hex[] }
const OTHER: Hex = `0x${"ef".repeat(32)}`;
const raw = (transactionHash: Hex, logs: Log[], logsBloom = bloom(logs)): RawReceipt => ({ transactionHash, blockHash: BLOCK, type: "0x2", status: "0x1", cumulativeGasUsed: "0x5208", logsBloom, logs });

/**
 * A chain that holds one transaction with the events `made`, second in its block after one with 7 events, and a provider
 * that gives `given` instead. `lie` changes what it says about the block.
 */
function chainWith(made: Log[], given: unknown = made, { input = "0x" as Hex, receipt = {} as Record<string, unknown>, lie = (_receipts: RawReceipt[], _block: Block): unknown => undefined } = {}) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const readContract = vi.fn(async ({ functionName }: { functionName: string }) => (functionName === "decimals" ? 6 : "TKN"));
  const getTransactionReceipt = vi.fn(async () => ({
    transactionHash: HASH, blockHash: BLOCK, blockNumber: 90n, transactionIndex: 1, status: "success", contractAddress: null, gasUsed: 1n, effectiveGasPrice: 1n, logsBloom: bloom(made), logs: given, ...receipt,
  }));
  const request = vi.fn(async (_: { method: string }): Promise<unknown> => {
    const receipts = structuredClone(await truth());
    const changed = lie(receipts, structuredClone(await header()));
    return changed === undefined ? receipts : changed;
  });
  const truth = async () => [raw(OTHER, transfers(7)), raw(HASH, made)];
  const header = async (): Promise<Block> => ({ number: 90n, hash: BLOCK, timestamp: now, receiptsRoot: await receiptsRoot(await truth()), transactions: [OTHER, HASH] });
  const getBlock = async ({ blockNumber }: { blockNumber?: bigint } = {}) => {
    if (blockNumber === undefined) return { number: 100n, timestamp: now };
    const block = await header();
    lie(structuredClone(await truth()), block);
    return block;
  };
  const client = {
    getBlock, request, readContract, getTransactionReceipt,
    getTransaction: async () => ({ from: token(1), to: token(2), value: 0n, nonce: 0, input }),
  };
  return { chain: { client, config: { chainId: 4663, explorerUrl: null }, assertChain: async () => {} } as unknown as ChainContext, readContract, getTransactionReceipt, request };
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
    expect(payload.validation).toEqual({ status: "passed", checks: ["data_schema", "chain_id", "transaction_found", "events_complete", "receipts_root"], warnings: [] });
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
    const { chain, request } = chainWith(transfers(20_000));
    await expect(readTransaction(chain, { hash: HASH })).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE", message: expect.stringMatching(/20000 events/) });
    // It needs no proof, so the rest of the block is not even asked for.
    expect(request).not.toHaveBeenCalled();
  });

  it("does not claim that events are complete for a transaction that is not in a block", async () => {
    const { chain, getTransactionReceipt, request } = chainWith([]);
    getTransactionReceipt.mockRejectedValue(Object.assign(new Error("none"), { name: "TransactionReceiptNotFoundError" }));
    const { data, checks } = await readTransaction(chain, { hash: HASH });
    expect(data).toMatchObject({ status: "pending", events: [], eventCount: 0 });
    expect(checks).toEqual(["chain_id", "transaction_found"]);
    expect(request).not.toHaveBeenCalled();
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

describe("the proof that the events are those of the block", () => {
  // All alike, so the checksum is the same whatever is missing, and only the proof can tell.
  const alike: Log[] = transfers(40).map((log) => ({ ...log, topics: [TRANSFER, word(1), word(1)] }));
  const renumbered = (logs: Log[]) => logs.map((log, i) => ({ ...log, logIndex: 7 + i }));
  const attacks: [string, Log[]][] = [
    ["the first is missing", alike.slice(1)],
    ["the first is missing, and the numbers hide it", renumbered(alike.slice(1))],
    ["the last is missing", alike.slice(0, -1)],
    ["one in the middle is missing, and the numbers hide it", renumbered(alike.toSpliced(20, 1))],
    ["one is there twice, and the numbers hide it", renumbered(alike.toSpliced(20, 0, alike[20]!))],
    ["one is invented", [...alike, { ...alike[39]!, logIndex: 47 }]],
    ["an amount was changed", alike.map((log, i) => (i === 5 ? { ...log, data: word(999_999) } : log))],
    ["two have changed places", renumbered(alike.with(3, alike[4]!).with(4, alike[3]!))],
    ["all are numbered too high", alike.map((log) => ({ ...log, logIndex: log.logIndex! + 1 }))],
  ];
  it("would not be needed if the checksum could tell", () => {
    for (const [, logs] of attacks) expect(bloom(logs)).toBe(bloom(alike));
  });
  it.each(attacks)("refuses when %s in the receipt", async (_, given) => {
    expect(await refused(alike)).toBe("answered");
    expect(await refused(alike, given)).toMatch(/^UPSTREAM_INVALID: .*events/);
  });
  it.each(attacks.slice(0, -1))("refuses when %s in the receipt and in the block alike", async (_, given) => {
    expect(await refused(alike, given, { lie: (receipts) => void (receipts[1]!.logs = given) })).toMatch(/^UPSTREAM_INVALID: .*do not match the hash/);
  });

  it.each<[string, (receipts: RawReceipt[], block: Block) => unknown]>([
    ["another transaction of the block was changed", (r) => void (r[0]!.logs[2]!.data = word(5))],
    ["a receipt of the block is missing", (r) => r.slice(1)],
    ["a receipt of the block is there twice", (r) => [...r, r[1]]],
    ["the receipts have changed places", (r) => r.reverse()],
    ["the status was changed", (r) => void (r[1]!.status = "0x0")],
    ["the gas was changed", (r) => void (r[1]!.cumulativeGasUsed = "0x5209")],
    ["the type was changed", (r) => void (r[1]!.type = "0x0")],
    ["the block has another hash of them", (_, block) => void (block.receiptsRoot = BLOCK)],
    ["the block has no hash of them", (_, block) => void (block.receiptsRoot = undefined as never)],
    ["it is another block", (_, block) => void (block.hash = OTHER)],
    ["the transaction is not in the block", (_, block) => void (block.transactions = [OTHER, OTHER])],
    ["the block has more transactions than receipts", (_, block) => void block.transactions.push(OTHER)],
    ["the receipts are none", () => []],
    ["they are no receipts", () => [{}, null]],
    ["they are no list", () => ({})],
    ["an event is not written as bytes", (r) => void (r[1]!.logs[0]!.data = "0x1" as Hex)],
  ])("refuses when %s", async (_, lie) => expect(await refused(alike, alike, { lie })).toMatch(/^UPSTREAM_INVALID: .*events/));

  it("refuses the receipt of another transaction of the same block under this hash", async () => {
    const swapped = transfers(7).map((log, i) => ({ ...log, logIndex: i }));
    expect(await refused(alike, swapped, { receipt: { transactionIndex: 0, logsBloom: bloom(swapped) } })).toMatch(/^UPSTREAM_INVALID: .*not where the block has/);
  });
  it("refuses a success that the block does not have", async () => expect(await refused(alike, alike, { receipt: { status: "reverted" } })).toMatch(/^UPSTREAM_INVALID: .*not the one/));

  it.each([
    ["the standard way", { code: -32601, message: "the method eth_getBlockReceipts does not exist/is not available" }],
    ["with the code of a malformed request", { code: -32600, message: "Unsupported method: eth_getBlockReceipts on SOME_CHAIN" }],
  ])("refuses, and says why, when the provider does not offer the receipts of a block and says so %s", async (_, { code, message }) => {
    const { chain, request } = chainWith(alike);
    request.mockRejectedValue(Object.assign(new Error("RPC Request failed"), { cause: new RpcRequestError({ body: {}, error: { code, message }, url: "http://secret.example" }) }));
    const error = await readTransaction(chain, { hash: HASH }).catch((e) => e);
    expect(error).toMatchObject({ code: "SOURCE_NOT_CONFIGURED", status: 501, message: expect.stringMatching(/eth_getBlockReceipts/) });
    expect(error.message).not.toMatch(/secret/);
  });
  it("can be asked again when the provider fails or does not have the block yet", async () => {
    const { chain, request } = chainWith(alike);
    request.mockRejectedValueOnce(new Error("socket hang up")).mockResolvedValueOnce(null);
    for (let i = 0; i < 2; i++) await expect(readTransaction(chain, { hash: HASH })).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    await expect(readTransaction(chain, { hash: HASH })).resolves.toMatchObject({ checks: expect.arrayContaining(["receipts_root"]) });
  });
});

describe("the hash of the receipts of a real block", () => {
  // From Robinhood Chain, with receipts of its own type, of a legacy transaction and of a failed one.
  const real = JSON.parse(readFileSync(new URL("fixtures/block.json", import.meta.url), "utf8")) as { receiptsRoot: Hex; receipts: RawReceipt[] };
  it("is the one in its header", async () => {
    expect(new Set(real.receipts.map((r) => r.type)).size).toBeGreaterThanOrEqual(3);
    expect(real.receipts.length).toBeGreaterThan(16);
    expect(await receiptsRoot(real.receipts)).toBe(real.receiptsRoot);
  });
  it("is another one without any single event, or with any one twice", async () => {
    for (const [i, receipt] of real.receipts.entries())
      for (const j of receipt.logs.keys())
        for (const logs of [receipt.logs.toSpliced(j, 1), receipt.logs.toSpliced(j, 0, receipt.logs[j]!)]) expect(await receiptsRoot(real.receipts.with(i, { ...receipt, logs }))).not.toBe(real.receiptsRoot);
  }, 60_000);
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
