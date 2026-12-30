import { type Address, erc20Abi, getAddress, isAddress, isAddressEqual, numberToHex, pad, parseAbiItem, toEventSelector } from "viem";
import { z } from "zod";
import { amountFromUnits } from "../decimal.js";
import type { HandlerResult, Warning } from "../envelope.js";
import { type ChainContext, chainSource, explorerLink, optionalRead, rpc, takeSnapshot } from "./config.js";
import { type TokenInfo, tokenInfo } from "./tokens.js";

export const addressInput = z
  .string()
  .refine((value) => isAddress(value), "Expected a valid address (check the checksum capitalization)")
  .transform((value) => getAddress(value));

/** Accepts an array, or the comma-separated form used in query strings. */
export const addressList = z
  .union([z.array(z.string()), z.string().transform((s) => s.split(",").map((part) => part.trim()).filter(Boolean))])
  .pipe(z.array(addressInput).max(25))
  .transform((list) => [...new Set(list)]);

export const walletInput = z.strictObject({
  address: addressInput.describe("Wallet or contract address"),
  tokens: addressList.default([]).describe("Extra ERC-20 addresses to read, at most 25 (comma-separated over REST)"),
});
export type WalletInput = z.infer<typeof walletInput>;

const TRANSFER = toEventSelector(parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)"));
const MAX_TRANSFERS = 25;

interface RawLog { address: Address; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string }

/** Token transfers of an address in the latest blocks. Null if the RPC does not serve them, which is not the same as none. */
async function recentTransfers({ client, config }: ChainContext, wallet: Address, tokens: TokenInfo[], toBlock: bigint) {
  if (config.historyBlocks === 0 || tokens.length === 0) return null;
  const fromBlock = toBlock >= BigInt(config.historyBlocks) ? toBlock - BigInt(config.historyBlocks) + 1n : 0n;
  const word = pad(wallet).toLowerCase() as `0x${string}`;
  const read = (topics: (string | null)[]) =>
    client.request({ method: "eth_getLogs", params: [{ address: tokens.map((t) => t.address), topics, fromBlock: numberToHex(fromBlock), toBlock: numberToHex(toBlock) }] } as never) as Promise<RawLog[]>;
  let found: RawLog[];
  try {
    found = (await Promise.all([read([TRANSFER, word]), read([TRANSFER, null, word])])).flat();
  } catch {
    // Public RPC servers limit how much history one request may cover.
    return null;
  }
  const known = new Map(tokens.map((t) => [getAddress(t.address), t]));
  const unique = [...new Map(found.map((log) => [`${log.transactionHash}:${log.logIndex}`, log])).values()].flatMap((log) => {
    const token = known.get(getAddress(log.address));
    const [, from, to] = log.topics;
    if (!token || !from || !to || !/^0x[0-9a-f]{64}$/i.test(log.data)) return [];
    const [sender, receiver] = [getAddress(`0x${from.slice(-40)}`), getAddress(`0x${to.slice(-40)}`)];
    const out = isAddressEqual(sender, wallet);
    return [{ block: BigInt(log.blockNumber), index: Number(log.logIndex), hash: log.transactionHash, direction: out ? (isAddressEqual(receiver, wallet) ? "self" : "out") : "in", counterparty: out ? receiver : sender, token, amount: BigInt(log.data) }];
  });
  unique.sort((a, b) => Number(b.block - a.block) || b.index - a.index);
  return {
    fromBlock: fromBlock.toString(), toBlock: toBlock.toString(), count: unique.length,
    transactionCount: new Set(unique.map((t) => t.hash)).size, incoming: unique.filter((t) => t.direction === "in").length, outgoing: unique.filter((t) => t.direction === "out").length,
    transfers: unique.slice(0, MAX_TRANSFERS).map(({ block, hash, direction, counterparty, token, amount }) => ({
      transactionHash: hash, blockNumber: block.toString(), direction, counterparty, token: token.address, symbol: token.symbol,
      amount: amountFromUnits(amount, token.decimals), explorerUrl: explorerLink(config, `tx/${hash}`),
    })),
  };
}

export async function readWallet(chain: ChainContext, input: WalletInput): Promise<HandlerResult> {
  const { client, config } = chain;
  const snapshot = await takeSnapshot(chain);
  const { blockNumber } = snapshot;
  const addresses: Address[] = [...new Set([config.usdg, ...(config.weth ? [config.weth] : []), ...Object.values(config.equities).map((e) => e.token), ...input.tokens].map((a) => getAddress(a)))];
  const requested = new Set<string>([getAddress(config.usdg), ...input.tokens]);
  const stocks = new Set<string>(Object.values(config.equities).map((e) => getAddress(e.token)));
  const metadata = (await Promise.all(addresses.map((address) => tokenInfo(chain, address)))).filter((info) => info !== null);

  const [native, nonce, code, recent, tokens] = await Promise.all([
    rpc(client.getBalance({ address: input.address, blockNumber })),
    rpc(client.getTransactionCount({ address: input.address, blockNumber })),
    rpc(client.getCode({ address: input.address, blockNumber })),
    recentTransfers(chain, input.address, metadata, blockNumber),
    Promise.all(
      addresses.map(async (address) => {
        const [info, balance] = await Promise.all([
          tokenInfo(chain, address),
          optionalRead(client.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [input.address], blockNumber })),
        ]);
        if (!info || balance === null)
          return requested.has(address) ? { address, status: "not_a_token", kind: null, symbol: null, name: null, balance: null } : null;
        // Tokens the caller did not name are listed only when held.
        if (balance === 0n && !requested.has(address)) return null;
        return { address, status: "ok", kind: stocks.has(address) ? "stock_token" : "erc20", symbol: info.symbol, name: info.name, balance: amountFromUnits(balance, info.decimals) };
      }),
    ),
  ]);

  // EIP-7702 delegated wallets have code but are still controlled by a key.
  const explorerUrl = explorerLink(config, `address/${input.address}`);
  const warnings: Warning[] = recent || config.historyBlocks === 0 ? [] : [{ code: "recent_activity_unavailable", field: "recentActivity", message: "The RPC did not return the token transfers of the latest blocks, so they are missing here. That does not mean that there are none" }];
  const delegated = code?.startsWith("0xef0100") ? getAddress(`0x${code.slice(8)}`) : null;
  return {
    request: { ...input },
    data: {
      address: input.address,
      accountType: delegated ? "delegated_wallet" : code && code !== "0x" ? "contract" : "wallet",
      delegatedTo: delegated,
      transactionCount: nonce,
      native: { symbol: "ETH", balance: amountFromUnits(native, 18) },
      tokens: tokens.filter((token) => token !== null),
      tokenCoverage: "USDG, WETH, configured Stock Tokens and requested tokens; other holdings are not listed",
      recentActivity: recent,
      activityCoverage: `Transfers of the tokens above and of every configured token in the latest ${config.historyBlocks} blocks, at most ${MAX_TRANSFERS} listed. Transfers of ETH, other tokens and failed transactions are not included`,
      blockNumber: blockNumber.toString(),
      explorerUrl,
    },
    sources: [chainSource(snapshot, explorerUrl)],
    checks: ["chain_id", "balances_at_one_block"],
    warnings,
  };
}
