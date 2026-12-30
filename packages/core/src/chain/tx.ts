import { type Abi, type Address, type Hex, decodeEventLog, decodeFunctionData, erc20Abi, erc721Abi, getAddress, hexToBytes, keccak256, parseAbi } from "viem";
import { z } from "zod";
import { amountFromUnits } from "../decimal.js";
import type { HandlerResult, Warning } from "../envelope.js";
import { KyroError } from "../errors.js";
import { type ChainContext, chainSource, explorerLink, rpc, takeSnapshot } from "./config.js";
import { chainName } from "./networks.js";
import { type BlockHeader, type ProvenReceipt, incomplete, proveReceipt, readBlockReceipts } from "./receipts.js";
import { tokenInfo } from "./tokens.js";

export const txInput = z.strictObject({
  hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "Expected a 32-byte transaction hash").transform((h) => h.toLowerCase() as Hex)
    .describe("Transaction hash"),
});
export type TxInput = z.infer<typeof txInput>;

const functions = parseAbi([
  "function transfer(address to, uint256 value)",
  "function approve(address spender, uint256 value)",
  "function transferFrom(address from, address to, uint256 value)",
  "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)",
  "function deposit()",
  "function withdraw(uint256 amount)",
  "function multicall(bytes[] data)",
  "function multicall(uint256 deadline, bytes[] data)",
  "function execute(bytes commands, bytes[] inputs, uint256 deadline)",
  "function execute(bytes commands, bytes[] inputs)",
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)",
  "function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)",
  "function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) params)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)",
  "function stake(uint256 amount)",
  "function unstake(uint256 amount)",
  "function commitCheckpoint(bytes32 root, uint64 leafCount, uint64 periodStart, uint64 periodEnd)",
  "function routeFees()",
]);

const events = parseAbi([
  "event Approval(address indexed owner, address indexed spender, uint256 value)",
  "event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)",
  "event Deposit(address indexed dst, uint256 wad)",
  "event Withdrawal(address indexed src, uint256 wad)",
  "event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)",
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)",
  "event Sync(uint112 reserve0, uint112 reserve1)",
  "event CheckpointCommitted(uint256 indexed id, bytes32 indexed root, address indexed committer, uint64 leafCount, uint64 periodStart, uint64 periodEnd)",
  "event FeesRouted(address indexed caller, uint256 amount)",
]);

/** bigint has no JSON form, and small and large integers should look the same to a consumer. */
function plain(value: unknown): unknown {
  if (typeof value === "bigint" || typeof value === "number") return value.toString();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value ?? null;
}

const MAX_CALLS = 20;

/** `shortened` hears how many calls a multicall holds if they are not all listed. */
export function decodeCall(input: Hex, depth = 0, shortened?: (total: number) => void): Record<string, unknown> {
  if (input === "0x") return { status: "none", selector: null, name: null, args: null };
  const selector = input.slice(0, 10);
  try {
    const { functionName, args } = decodeFunctionData({ abi: functions as Abi, data: input });
    const item = { status: "decoded", selector, name: functionName, args: plain(args ?? []) };
    if (functionName !== "multicall" || depth > 0) return item;
    const calls = (args?.at(-1) ?? []) as Hex[];
    if (calls.length > MAX_CALLS) shortened?.(calls.length);
    return { ...item, calls: calls.slice(0, MAX_CALLS).map((call) => decodeCall(call, depth + 1)) };
  } catch {
    return { status: "unknown_selector", selector, name: null, args: null };
  }
}

type Log = { address: Address; topics: [Hex, ...Hex[]] | []; data: Hex; logIndex: number };

export function decodeLog(log: Log) {
  const base = { logIndex: log.logIndex, address: getAddress(log.address), topic: log.topics[0] ?? null };
  // ERC-20 and ERC-721 share the Transfer topic. Only the number of indexed fields tells them apart.
  for (const [standard, abi] of [["erc721", erc721Abi], ["erc20", erc20Abi], [null, events]] as [string | null, Abi][]) {
    try {
      const { eventName, args } = decodeEventLog({ abi, data: log.data, topics: log.topics, strict: true });
      return { ...base, status: "decoded", name: eventName ?? null, standard, args: args as unknown as Record<string, unknown> };
    } catch {}
  }
  return { ...base, status: "unknown_event", name: null, standard: null, args: null };
}

/** How many events are decoded before other requests get a turn. */
const BATCH = 200;
/** A receipt with more events than fit is refused. A list that was cut short would look like the whole. */
const MAX_LIST_CHARS = 2_000_000;
const MAX_TOKENS = 25;

type Receipt = { transactionHash: Hex; blockHash: Hex; logsBloom: Hex; logs: (Log & { transactionHash: Hex | null; blockHash: Hex | null })[] };

/** The checksum that a block keeps of the addresses and topics of a transaction's events. */
function bloomOf(logs: Log[]): Uint8Array {
  const bits = new Uint8Array(256);
  for (const item of new Set(logs.flatMap((log) => [log.address, ...log.topics]))) {
    const hash = keccak256(item, "bytes");
    for (const i of [0, 2, 4]) {
      const bit = (((hash[i] as number) << 8) | (hash[i + 1] as number)) & 2047;
      (bits[255 - (bit >> 3)] as number) |= 1 << (bit & 7);
    }
  }
  return bits;
}

/**
 * The chain gives all events of a transaction at once, so there are no pages to ask for. What a provider gives is checked:
 * events are numbered without gaps, and the receipt has a checksum of them. That finds most faults before anything else is
 * asked for. It can miss that the first or last event is gone, which `proveReceipt` cannot.
 */
function wholeLogs(receipt: Receipt, hash: Hex): Log[] {
  const { logs, logsBloom } = receipt;
  if (receipt.transactionHash !== hash || !Array.isArray(logs)) throw incomplete("the receipt does not belong to it, or has no list");
  const first = logs[0]?.logIndex ?? 0;
  if (logs.some((log, i) => log.logIndex !== first + i || log.transactionHash !== hash || log.blockHash !== receipt.blockHash))
    throw incomplete("some are missing, repeated or not its own");
  const given = /^0x[0-9a-f]{512}$/i.test(logsBloom) ? hexToBytes(logsBloom) : null;
  if (!given || bloomOf(logs).some((byte, i) => byte !== given[i])) throw incomplete("they do not match the checksum of the receipt");
  return logs;
}

const tooLarge = (count: number) => new KyroError("PAYLOAD_TOO_LARGE", `This transaction has ${count} events, more than fit into one answer of ${MAX_LIST_CHARS / 1e6} MB. None are given, because a shortened list could pass for the whole`);

async function decodeLogs(logs: Log[]) {
  const decoded = [];
  let chars = 0;
  for (let i = 0; i < logs.length; i += BATCH) {
    if (i) await new Promise((resolve) => setImmediate(resolve));
    const batch = logs.slice(i, i + BATCH).map((log) => {
      const { args, ...rest } = decodeLog(log);
      return { ...rest, args, event: { ...rest, args: plain(args) } };
    });
    chars += JSON.stringify(batch.map(({ event }) => event)).length;
    if (chars > MAX_LIST_CHARS) throw tooLarge(logs.length);
    decoded.push(...batch);
  }
  return { decoded, chars };
}

export async function readTransaction(chain: ChainContext, input: TxInput): Promise<HandlerResult> {
  const { client, config } = chain;
  const snapshot = await takeSnapshot(chain);
  const missing = (error: unknown): null => {
    if ((error as Error).name === "TransactionNotFoundError" || (error as Error).name === "TransactionReceiptNotFoundError") return null;
    throw error;
  };
  const [tx, receipt] = await rpc(
    Promise.all([
      client.getTransaction({ hash: input.hash }).catch(missing),
      client.getTransactionReceipt({ hash: input.hash }).catch(missing),
    ]),
  );
  if (!tx) throw new KyroError("NOT_FOUND", `No transaction ${input.hash} on ${chainName(config.chainId)}`);
  const { decoded: logs, chars } = await decodeLogs(receipt ? wholeLogs(receipt as Receipt, input.hash) : []);
  const [block, blockReceipts] = receipt ? await Promise.all([rpc(client.getBlock({ blockNumber: receipt.blockNumber })), readBlockReceipts(chain, receipt.blockNumber)]) : [null, []];
  if (receipt && block) await proveReceipt(receipt as ProvenReceipt, block as BlockHeader, blockReceipts);
  const transfers = logs.filter((log) => log.name === "Transfer" && log.args);
  const addresses = [...new Set(transfers.filter((t) => t.standard === "erc20").map((t) => t.address))];
  const tokens = new Map(await Promise.all(addresses.slice(0, MAX_TOKENS).map(async (a) => [a, await tokenInfo(chain, a)] as const)));
  const moved = transfers.map(({ address, logIndex, standard, args }) => {
    const { from, to, value, tokenId } = args as { from: string; to: string; value?: bigint; tokenId?: bigint };
    const token = tokens.get(address);
    return {
      logIndex, standard, token: address, symbol: token?.symbol ?? null, from, to,
      amount: value !== undefined && token ? amountFromUnits(value, token.decimals) : null,
      rawValue: value?.toString() ?? null,
      tokenId: tokenId?.toString() ?? null,
    };
  });
  if (chars + JSON.stringify(moved).length > MAX_LIST_CHARS) throw tooLarge(logs.length);
  const warnings: Warning[] = [];
  if (addresses.length > MAX_TOKENS)
    warnings.push({ code: "token_details_incomplete", field: "transfers", message: `Symbol and decimals were looked up for ${MAX_TOKENS} of ${addresses.length} tokens. Every transfer is listed, but those of the other tokens have only a rawValue` });
  const call = decodeCall(tx.input, 0, (total) => warnings.push({ code: "calls_incomplete", field: "call", message: `Only the first ${MAX_CALLS} of ${total} calls inside the multicall are listed` }));
  const explorerUrl = explorerLink(config, `tx/${input.hash}`);
  const fee = receipt ? receipt.gasUsed * receipt.effectiveGasPrice : null;

  return {
    request: { ...input },
    data: {
      hash: input.hash,
      status: receipt ? (receipt.status === "success" ? "success" : "reverted") : "pending",
      from: getAddress(tx.from),
      to: tx.to ? getAddress(tx.to) : null,
      contractCreated: receipt?.contractAddress ? getAddress(receipt.contractAddress) : null,
      value: amountFromUnits(tx.value, 18),
      fee: fee === null ? null : amountFromUnits(fee, 18),
      nonce: tx.nonce,
      blockNumber: receipt?.blockNumber.toString() ?? null,
      confirmations: receipt ? (snapshot.blockNumber > receipt.blockNumber ? snapshot.blockNumber - receipt.blockNumber + 1n : 1n).toString() : "0",
      timestamp: block ? new Date(Number(block.timestamp) * 1000).toISOString() : null,
      call,
      transfers: moved,
      events: logs.map(({ event }) => event),
      eventCount: logs.length,
      explorerUrl,
    },
    // A mined transaction does not go stale. What can be out of date is the chain head it was read against.
    sources: [chainSource(snapshot, explorerUrl)],
    checks: ["chain_id", "transaction_found", ...(receipt ? ["events_complete", "receipts_root"] : [])],
    warnings,
  };
}
