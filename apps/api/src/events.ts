import { KyroError, LOG_WINDOW, type Patience, firstBlockWith, logSpan, rpc, searchLogs } from "@kyro/core";
import { type Address, type Hex, type PublicClient, type RpcLog, erc20Abi, formatLog, isAddressEqual, isHash, numberToHex, pad, toEventSelector } from "viem";
import { usdgAbi } from "./contracts.js";

/** Where the chain has the use or the cancellation of an EIP-3009 authorization. */
export interface AuthorizationEvent { kind: "used" | "cancelled"; transactionHash: Hex; blockNumber: bigint }
type Authorization = { asset: Address; authorizer: Address; nonce: Hex };

const topicOf = (name: string) => toEventSelector(usdgAbi.find((item) => item.type === "event" && item.name === name) as Extract<(typeof usdgAbi)[number], { type: "event" }>);
const [USED, CANCELLED] = [topicOf("AuthorizationUsed"), topicOf("AuthorizationCanceled")];

/** Reads both events with one request. */
const eventsOf = (client: PublicClient, { asset, authorizer, nonce }: Authorization) => async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }): Promise<AuthorizationEvent[]> => {
  const topics = [[USED, CANCELLED], pad(authorizer).toLowerCase(), nonce.toLowerCase()];
  const logs = await client.request({ method: "eth_getLogs", params: [{ address: asset, topics, fromBlock: numberToHex(fromBlock), toBlock: numberToHex(toBlock) }] } as never) as RpcLog[];
  const invalid = () => new KyroError("UPSTREAM_INVALID", "The provider gave events that were not asked for");
  if (!Array.isArray(logs)) throw invalid();
  return logs.map((log) => {
    const { address, topics: [event, by, id], transactionHash, blockNumber, removed } = formatLog(log);
    if (!isAddressEqual(address, asset) || by?.toLowerCase() !== topics[1] || id?.toLowerCase() !== topics[2] || (event !== USED && event !== CANCELLED) || !transactionHash || !isHash(transactionHash) || blockNumber === null || removed) throw invalid();
    return { kind: event === USED ? "used" : "cancelled", transactionHash, blockNumber };
  });
};

export interface AuthorizationSearch extends Authorization, Patience {
  from: bigint;
  to: bigint;
  first: "oldest" | "newest";
  /** A transaction to look at first. It proves nothing. */
  hint?: Hex | null | undefined;
  /** If the state of the chain says that it was used before `from`, that is the answer, and nothing is searched. */
  notBefore?: boolean;
}

/**
 * Finds the event of an authorization that the token calls used, in these blocks. Null if they do not have it. Throws if they
 * could not all be searched.
 *
 * A provider that takes enough blocks at once is simply asked. With one that takes 10, thousands of blocks are hundreds of
 * requests. So first come two shortcuts to the block that has it: the transaction, if one is known, and the state of the token
 * at older blocks. Neither is believed: the event has to be in that block. If it is not, every block is searched after all.
 */
export async function findAuthorization(client: PublicClient, { asset, authorizer, nonce, from, to, first, hint, notBefore = false, ...patience }: AuthorizationSearch): Promise<AuthorizationEvent | null> {
  const started = performance.now();
  const left = (): Patience => ({ ...patience, withinMs: (patience.withinMs ?? Number.POSITIVE_INFINITY) - (performance.now() - started) });
  const read = eventsOf(client, { asset, authorizer, nonce });
  const search = async (a: bigint, b: bigint) => (await searchLogs(client, { from: a, to: b, first, read, ...left() }))[0] ?? null;
  if (to - from >= logSpan(client)) {
    if (hint) {
      const receipt = await rpc(client.getTransactionReceipt({ hash: hint }).catch((error: Error) => (error.name === "TransactionReceiptNotFoundError" ? null : Promise.reject(error))));
      const event = receipt && receipt.blockNumber >= from && receipt.blockNumber <= to ? await search(receipt.blockNumber, receipt.blockNumber) : null;
      if (event) return event;
    }
    const isSo = (blockNumber: bigint) => client.readContract({ address: asset, abi: usdgAbi, functionName: "authorizationState", args: [authorizer, nonce], blockNumber });
    const block = await firstBlockWith(client, { from, to, isSo, ...left() });
    if (block === null && notBefore) return null;
    const event = typeof block === "bigint" ? await search(block, block) : null;
    if (event) return event;
  }
  return search(from, to);
}

/** A search of 9,000 blocks must not take more requests than this. */
const MAX_REQUESTS = 900n;

/** Finds out how much this provider can search, and refuses one with which a payment could not be found again. */
export async function assertSearchable(client: PublicClient, asset: Address, authorizer: Address, patience: Patience): Promise<{ span: bigint; keepsState: boolean }> {
  const nonce: Hex = `0x${"0".repeat(64)}`;
  const head = await rpc(client.getBlockNumber({ cacheTime: 0 }));
  const from = head >= LOG_WINDOW ? head - LOG_WINDOW + 1n : 0n;
  let asked = false;
  const read = eventsOf(client, { asset, authorizer, nonce });
  // Ends with the first blocks that are answered for, whatever they have. By then it is known how many it takes at once.
  await searchLogs(client, { from, to: head, first: "newest", ...patience, read: async (range) => {
    await read(range);
    asked = true;
    return [{ blockNumber: range.toBlock }];
  } });
  const span = logSpan(client);
  if (!asked || span * MAX_REQUESTS < LOG_WINDOW) throw new KyroError("UPSTREAM_UNAVAILABLE", `The provider searches only ${span} blocks at once`);
  const keepsState = await client.readContract({ address: asset, abi: usdgAbi, functionName: "authorizationState", args: [authorizer, nonce], blockNumber: from }).then(() => true, () => false);
  return { span, keepsState };
}

/** More than this takes too long to wait for. It is almost 2 hours, and with 10 blocks at once, 6.7 hours of the chain. */
const MAX_TRANSFER_REQUESTS = 20_000;

/**
 * Every transfer of a token by or to somebody, in all of these blocks. Throws rather than leave one out, because somebody
 * decides by this whether money was already paid back.
 */
export async function allTransfers(client: PublicClient, { asset, by, fromBlock, toBlock }: { asset: Address; by: { from?: Address; to?: Address }; fromBlock: bigint; toBlock: bigint }) {
  // A server that has not reached the last block would leave it out without a word, and a reorganization could move a transfer
  // to where the search has been already.
  const last = async () => (await rpc(client.getBlock({ blockNumber: toBlock }))).hash;
  const before = await last();
  const events = await searchLogs(client, {
    from: fromBlock, to: toBlock, maxRequests: MAX_TRANSFER_REQUESTS,
    read: (range) => client.getContractEvents({ address: asset, abi: erc20Abi, eventName: "Transfer", args: by, strict: true, ...range }),
  });
  if ((await last()) !== before) throw new KyroError("UPSTREAM_UNAVAILABLE", "The last blocks of the chain changed during the search. Do it again");
  return events;
}
