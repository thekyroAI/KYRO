import { type Address, type Hex, type Log, type PublicClient, isAddressEqual, parseAbi, parseEventLogs } from "viem";
import type { CanonicalEnvelope } from "../envelope.js";
import { checkAttestation } from "../verify.js";

const abi = parseAbi([
  "event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export interface AuthorizedTransfer {
  authorizer: Address;
  authorizationNonce: Hex;
  /** Null if the authorization moved nothing. */
  transfer: { from: Address; to: Address; value: bigint; logIndex: number } | null;
}

/**
 * Lists each EIP-3009 authorization a token executed in a transaction with the transfer it caused.
 *
 * The token emits AuthorizationUsed and then makes the transfer, with no outside call in between. So an authorization
 * owns the first of the token's transfers after it, and only if that comes before the next authorization. A later
 * transfer in the same transaction is somebody else's, even if its amount and recipient look right. Every transfer is
 * therefore owned by at most one authorization.
 */
export function authorizedTransfers(logs: Log[], asset: Address): AuthorizedTransfer[] {
  const events = parseEventLogs({ abi, logs, strict: true })
    .filter((log) => isAddressEqual(log.address, asset))
    .sort((a, b) => Number(a.logIndex) - Number(b.logIndex));
  const found: AuthorizedTransfer[] = [];
  for (const event of events) {
    const last = found.at(-1);
    if (event.eventName === "AuthorizationUsed")
      found.push({ authorizer: event.args.authorizer, authorizationNonce: event.args.nonce.toLowerCase() as Hex, transfer: null });
    else if (last && !last.transfer) last.transfer = { ...event.args, logIndex: Number(event.logIndex) };
  }
  return found;
}

export interface ExpectedPayment {
  asset: Address;
  payer: Address;
  payTo: Address;
  amount: bigint;
  authorizationNonce: string;
}

/**
 * Finds the transfer that this exact authorization made, and requires its payer, recipient and amount to match.
 * Null if anything differs or is ambiguous. `logIndex` identifies the transfer, so that a caller can refuse to
 * accept it twice.
 */
export function matchPayment(logs: Log[], expected: ExpectedPayment): { logIndex: number } | null {
  const mine = authorizedTransfers(logs, expected.asset).filter(
    (item) => item.authorizationNonce === expected.authorizationNonce.toLowerCase() && isAddressEqual(item.authorizer, expected.payer),
  );
  const transfer = mine.length === 1 ? mine[0]?.transfer : null;
  if (!transfer || !isAddressEqual(transfer.from, expected.payer) || !isAddressEqual(transfer.to, expected.payTo) || transfer.value !== expected.amount) return null;
  return { logIndex: transfer.logIndex };
}

export type PaymentCheck =
  | { status: "not_paid" }
  | { status: "confirmed"; payer: Address; amount: bigint; blockNumber: bigint; confirmations: bigint }
  | { status: "mismatch"; reason: string };

/**
 * Checks the payment an envelope names against the chain, using your own RPC. Verify the signature first. `asset` and
 * `payTo` must come from the terms you agreed to, not from the envelope. Throws if the RPC cannot be reached.
 */
export async function verifyEnvelopePayment(
  { attestation }: Pick<CanonicalEnvelope, "attestation">,
  client: Pick<PublicClient, "getTransactionReceipt" | "getBlockNumber">,
  terms: { asset: Address; payTo: Address; payer?: Address; amount?: bigint },
): Promise<PaymentCheck> {
  const { paymentTransactionHash: hash, paymentAuthorizationNonce: nonce } = attestation;
  if (!hash || !nonce) return { status: "not_paid" };
  const mismatch = (reason: string) => ({ status: "mismatch", reason }) as const;
  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: hash as Hex });
  } catch (error) {
    if ((error as Error).name === "TransactionReceiptNotFoundError") return mismatch("the transaction is not on the chain");
    throw error;
  }
  if (receipt.status !== "success") return mismatch("the transaction reverted");
  const mine = authorizedTransfers(receipt.logs, terms.asset).filter(
    (item) => item.authorizationNonce === nonce && (!terms.payer || isAddressEqual(item.authorizer, terms.payer)),
  );
  const [item] = mine;
  if (mine.length !== 1 || !item?.transfer) return mismatch("the transaction does not hold exactly one transfer for this authorization");
  const { authorizer: payer, transfer } = item;
  if (!matchPayment(receipt.logs, { asset: terms.asset, payer, payTo: terms.payTo, amount: terms.amount ?? transfer.value, authorizationNonce: nonce }))
    return mismatch("the transfer has a different recipient or amount");
  const head = await client.getBlockNumber({ cacheTime: 0 });
  return { status: "confirmed", payer, amount: transfer.value, blockNumber: receipt.blockNumber, confirmations: head - receipt.blockNumber + 1n };
}

export interface DirectTerms {
  /** The chain, the token and Kyro's receiving wallet, all from your own configuration and none from the response. */
  chainId: number;
  asset: Address;
  payTo: Address;
  /** The signer of Kyro's paid responses, which you already trust. */
  signer: Address;
  /** Your wallet and what you paid, if you know them. Without them, somebody else's payment passes as well. */
  payer?: Address;
  amount?: bigint;
  /** How many blocks deep the payment has to be. */
  confirmations?: number;
}
export type DirectCheck = { status: "valid" | "invalid" | "payment not verified"; reason: string | null; expired: boolean; staleNow: boolean };

/**
 * Checks a paid response of a Kyro that one operator runs alone, without keepers: that its signer made it, and that your
 * own provider of the chain shows the payment that it names. It does not show that this is the only response to that
 * payment, because nobody but Kyro records that. An answer of a Kyro with keepers is checked with `verifyPaidResponse`.
 */
export async function verifyDirectResponse(
  response: unknown,
  client: Pick<PublicClient, "getTransactionReceipt" | "getBlockNumber" | "getChainId">,
  { chainId, signer, confirmations = 10, ...terms }: DirectTerms,
  now = new Date(),
): Promise<DirectCheck> {
  const { valid, reason, expired, staleNow } = await checkAttestation(response, signer, { now, expectedChainId: chainId });
  const as = (status: DirectCheck["status"], why: string | null): DirectCheck => ({ status, reason: why, expired, staleNow });
  if (!valid) return as("invalid", reason);
  try {
    const serves = await client.getChainId();
    if (serves !== chainId) return as("payment not verified", `The provider serves chain ${serves}, and not ${chainId}`);
    const found = await verifyEnvelopePayment(response as CanonicalEnvelope, client, terms);
    if (found.status === "not_paid") return as("invalid", "This response says that nobody paid for it");
    // It can also be that the provider is behind, or that a reorganization moved the payment, so this is no forgery.
    if (found.status === "mismatch") return as("payment not verified", `The payment that this response names was not found: ${found.reason}`);
    if (found.confirmations < BigInt(confirmations)) return as("payment not verified", `The payment has ${found.confirmations} of ${confirmations} confirmations`);
  } catch {
    return as("payment not verified", "The chain could not be asked about the payment");
  }
  return as("valid", null);
}
