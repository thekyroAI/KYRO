import { type Address, erc20Abi, hexToString, parseAbi, zeroAddress } from "viem";
import { KyroError } from "../errors.js";
import { type ChainContext, optionalRead } from "./config.js";
import { chainName } from "./networks.js";

export interface TokenInfo {
  address: Address;
  symbol: string | null;
  name: string | null;
  decimals: number;
}

const bytes32Abi = parseAbi(["function symbol() view returns (bytes32)", "function name() view returns (bytes32)"]);

/** Metadata never changes for a given token, so successful reads are kept for the life of the process. */
const cache = new WeakMap<ChainContext, Map<string, TokenInfo>>();

const MAX_CHARACTERS = 64;

/**
 * Characters that nobody sees, which can make one name look like another. Kept are the ones that text needs: a
 * joiner between two characters outside ASCII, as in family emoji, Persian and Sinhala, and the tags of a flag.
 */
const HIDDEN =
  /(\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{3,6}\u{E007F}|(?<=[^\p{ASCII}\p{Cc}\p{Cf}\p{Cs}\p{Z}])[\u200C\u200D](?=[^\p{ASCII}\p{Cc}\p{Cf}\p{Cs}\p{Z}]))|[\p{Cc}\p{Cf}\p{Cs}]/gu;

/**
 * At most 64 code points, cut between visible characters (grapheme clusters), as part of one can look like another or
 * cannot be signed. Empty if the first one alone is longer. A joiner at the end joins nothing, so it goes too.
 */
function shorten(text: string): string {
  // A code point has at most two units, so this holds more than 64 if the text does.
  const points = [...text.slice(0, 2 * MAX_CHARACTERS + 2)];
  if (points.length <= MAX_CHARACTERS) return text;
  const end = points.slice(0, MAX_CHARACTERS).join("").length;
  const cut = new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text.slice(0, end + 2)).containing(end)?.index;
  return text.slice(0, cut ?? 0).replace(/[\u200C\u200D]$/, "");
}

/** Token names are chosen by whoever deployed the token, so hidden characters and long text are removed. */
const clean = (text: string | null) => (text === null ? null : shorten(text.replace(HIDDEN, "$1").trim()) || null);

const UNDECODABLE = new Set(["AbiDecodingDataSizeTooSmallError", "IntegerOutOfRangeError", "NegativeOffsetError", "PositionOutOfBoundsError", "RecursiveReadLimitExceededError"]);

/** Null also if the contract answered with something of another type. An outage still throws. */
const readText = <T>(call: Promise<T>) =>
  optionalRead(
    call.catch((error: unknown) => {
      for (let e = error; e instanceof Error; e = e.cause) if (UNDECODABLE.has(e.name)) return null;
      throw error;
    }),
  );

export async function tokenInfo(chain: ChainContext, address: Address): Promise<TokenInfo | null> {
  if (address === zeroAddress) return { address, symbol: "ETH", name: "Ether", decimals: 18 };
  let known = cache.get(chain);
  if (!known) cache.set(chain, (known = new Map()));
  const hit = known.get(address);
  if (hit) return hit;
  const read = async (functionName: "symbol" | "name") => {
    const text = await readText(chain.client.readContract({ address, abi: erc20Abi, functionName }));
    if (text !== null) return clean(text);
    // Some early tokens return bytes32 instead of string.
    const raw = await readText(chain.client.readContract({ address, abi: bytes32Abi, functionName }));
    const short = raw === null ? null : hexToString(raw, { size: 32 });
    // Text starts at the first byte and is UTF-8. Anything else is a number or a broken string.
    return short === null || /^\0|\uFFFD/.test(short) ? null : clean(short);
  };
  const [decimals, symbol, name] = await Promise.all([
    optionalRead(chain.client.readContract({ address, abi: erc20Abi, functionName: "decimals" })),
    read("symbol"),
    read("name"),
  ]);
  if (decimals === null) return null;
  const info = { address, symbol, name, decimals };
  if (known.size > 5000) known.clear();
  known.set(address, info);
  return info;
}

export async function requireToken(chain: ChainContext, address: Address): Promise<TokenInfo> {
  const info = await tokenInfo(chain, address);
  if (!info) throw new KyroError("NOT_FOUND", `${address} is not an ERC-20 token on ${chainName(chain.config.chainId)}`);
  return info;
}
