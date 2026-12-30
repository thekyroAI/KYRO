import { type Hex, concatHex, keccak256, numberToHex, toRlp } from "viem";
import { KyroError } from "../errors.js";
import { type ChainContext, rpc } from "./config.js";

/** A receipt as eth_getBlockReceipts gives it, with the fields that matter here. */
export interface RawReceipt {
  transactionHash: Hex; blockHash: Hex; type: Hex; status: Hex; cumulativeGasUsed: Hex; logsBloom: Hex;
  logs: { address: Hex; topics: Hex[]; data: Hex }[];
}
/** The receipt that is to be proven, as viem gives it. */
export interface ProvenReceipt {
  transactionHash: Hex; blockHash: Hex; transactionIndex: number; status: "success" | "reverted";
  logs: { address: Hex; topics: readonly Hex[]; data: Hex; logIndex: number }[];
}
export interface BlockHeader { hash: Hex; receiptsRoot: Hex; transactions: readonly Hex[] }

/** How many events are encoded before other requests get a turn. */
const BATCH = 200;

export const incomplete = (why: string, cause?: unknown) => new KyroError("UPSTREAM_INVALID", `The RPC of the chain did not give the events of this transaction completely: ${why}`, { cause });

const bytes = (value: Hex): Hex => {
  if (typeof value !== "string" || !/^0x(?:[0-9a-f]{2})*$/i.test(value)) throw new TypeError("not bytes");
  return value;
};
/** RLP writes a number without leading zeros, and zero as nothing. */
const quantity = (value: Hex | number): Hex => (BigInt(value) === 0n ? "0x" : numberToHex(BigInt(value)));

/** What the block commits to for one transaction: status, gas, the checksum and every event, but not the transaction's hash. */
function encodeReceipt({ type, status, cumulativeGasUsed, logsBloom, logs }: RawReceipt): Hex {
  const body = toRlp([quantity(status), quantity(cumulativeGasUsed), bytes(logsBloom), logs.map((log) => [bytes(log.address), log.topics.map(bytes), bytes(log.data)])]);
  return BigInt(type) === 0n ? body : concatHex([numberToHex(BigInt(type), { size: 1 }), body]);
}

type Entry = [path: string, value: Hex];
/** The path of a node in half-bytes, after a mark for its length and kind. */
const compact = (path: string, leaf: boolean): Hex => `0x${path.length % 2 ? (leaf ? "3" : "1") : leaf ? "20" : "00"}${path}`;
/** The hash of a node of the Merkle-Patricia trie. A receipt is longer than 32 bytes, so no node is ever written into its parent. */
function nodeHash(entries: Entry[]): Hex {
  const [[path, value]] = entries as [Entry];
  if (entries.length === 1) return keccak256(toRlp([compact(path, true), value]));
  let shared = 0;
  while (entries.every(([other]) => other[shared] === path[shared])) shared++;
  if (shared) return keccak256(toRlp([compact(path.slice(0, shared), false), nodeHash(entries.map(([other, v]) => [other.slice(shared), v]))]));
  const branch = Array.from("0123456789abcdef", (digit): Hex => {
    const below = entries.filter(([other]) => other[0] === digit).map(([other, v]): Entry => [other.slice(1), v]);
    return below.length ? nodeHash(below) : "0x";
  });
  return keccak256(toRlp([...branch, "0x"]));
}

/** The receiptsRoot of a block with these receipts, in this order. */
export async function receiptsRoot(receipts: RawReceipt[]): Promise<Hex> {
  const entries: Entry[] = [];
  let sinceTurn = 0;
  for (const [i, receipt] of receipts.entries()) {
    entries.push([toRlp(quantity(i)).slice(2), encodeReceipt(receipt)]);
    sinceTurn += 1 + receipt.logs.length;
    if (sinceTurn < BATCH) continue;
    sinceTurn = 0;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return nodeHash(entries);
}

const isUnsupported = (error: unknown): boolean => {
  for (let e = error, n = 0; e instanceof Error && n < 10; e = e.cause, n++) {
    const { code, details } = e as Error & { code?: unknown; details?: unknown };
    // The second is what Alchemy says, with the code of a malformed request.
    if (code === -32601 || code === -32004 || /unsupported method/i.test(String(details ?? ""))) return true;
  }
  return false;
};

export async function readBlockReceipts({ client }: ChainContext, blockNumber: bigint): Promise<RawReceipt[]> {
  const receipts = await rpc(
    (client.request({ method: "eth_getBlockReceipts", params: [numberToHex(blockNumber)] } as never) as Promise<RawReceipt[] | null>).catch((error: unknown) => {
      if (isUnsupported(error)) throw new KyroError("SOURCE_NOT_CONFIGURED", "The RPC of the chain does not offer eth_getBlockReceipts, so nothing can show that the events of a transaction are complete, and none are given", { cause: error });
      throw error;
    }),
  );
  if (!receipts) throw new KyroError("UPSTREAM_UNAVAILABLE", "The RPC of the chain does not have the receipts of this block yet");
  return receipts;
}

/**
 * Proves the events and the status of a receipt. A block commits to all its receipts with one hash, so they are all needed.
 * It covers every event with its place, address, topics and data. The provider's word is still taken for the block's header
 * and for the order of its transactions.
 */
export async function proveReceipt(receipt: ProvenReceipt, block: BlockHeader, receipts: RawReceipt[]): Promise<void> {
  const { transactionHash: hash, transactionIndex: index } = receipt;
  if (block.hash !== receipt.blockHash) throw incomplete("the block is another one than the receipt names");
  const root = await (async () => receiptsRoot(receipts))().catch((error: unknown) => {
    throw incomplete("the receipts of its block cannot be read", error);
  });
  if (root !== block.receiptsRoot) throw incomplete("the receipts of its block do not match the hash that the block has of them");
  const own = receipts[index];
  if (!own || receipts.length !== block.transactions.length || block.transactions[index] !== hash || own.transactionHash !== hash) throw incomplete("its receipt is not where the block has the transaction");
  const plain = (logs: { address: Hex; topics: readonly Hex[]; data: Hex }[]) => JSON.stringify(logs.map(({ address, topics, data }) => [address, topics, data])).toLowerCase();
  if ((BigInt(own.status) === 1n) !== (receipt.status === "success") || plain(own.logs) !== plain(receipt.logs)) throw incomplete("its receipt is not the one that the block commits to");
  // Numbers are not in the hash, but follow from it: they count through the whole block.
  const first = receipts.slice(0, index).reduce((sum, { logs }) => sum + logs.length, 0);
  if (receipt.logs.some((log, i) => log.logIndex !== first + i)) throw incomplete("their numbers are not those that they have in the block");
}
