import { chainName, profileOf } from "@kyro/core/networks";
import { type Address, type Hex, type PrivateKeyAccount, createPublicClient, erc20Abi, http, isHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { postJson } from "./api";
import { NETWORK } from "./network";

const PREFIX = "kyro:test-wallet:";

/**
 * The wallet that pays in a test environment. This browser makes its key, and the key stays here: it is in no file of the website,
 * and goes to no server. It holds nothing but worthless test tokens, and there is none for a chain that others use too.
 */
export function testWallet(chainId = NETWORK.chainId, storage: () => Storage = () => localStorage): PrivateKeyAccount {
  if (profileOf(chainId)) throw new Error(`There is no test wallet on ${chainName(chainId)}, which is a public chain`);
  const name = PREFIX + chainId;
  let key: string | null = null;
  try {
    key = storage().getItem(name);
  } catch {
    // Storage is off. Then the wallet lasts as long as this one payment.
  }
  if (!key || !isHex(key) || key.length !== 66) {
    key = generatePrivateKey();
    try {
      storage().setItem(name, key);
    } catch {
      // As above.
    }
  }
  return privateKeyToAccount(key as Hex);
}

/** Gets test tokens for the wallet if it cannot pay this price. The staging server gives a few to every new one. */
export async function fund(address: Address, token: Address, price: bigint): Promise<void> {
  const client = createPublicClient({ transport: http(NETWORK.rpcUrl, { timeout: 8000, retryCount: 1 }) });
  const balance = () => client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [address] });
  if ((await balance()) >= price) return;
  await postJson("/demo/fund", { address });
  if ((await balance()) < price) throw new Error("The test wallet has not received its test tokens yet. Try again in a moment");
}
