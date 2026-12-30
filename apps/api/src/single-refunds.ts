import { type ChainContext, KyroError, matchPayment, rpc } from "@kyro/core";
import { type Address, type Hex, encodeFunctionData, erc20Abi, isAddressEqual, parseEventLogs } from "viem";
import type { Config } from "./config.js";
import type { PaymentRow, RefundRow, Store } from "./db/store.js";
import { allTransfers } from "./events.js";
import { type Fate, refundNonce } from "./refunds.js";

/**
 * Refunds for an API that one operator runs alone, with X402_MODE=single-operator: see docs/SINGLE-OPERATOR.md. The full
 * design in refunds.ts needs the witness and the keepers, and stays locked. Here a refund is an ordinary USDG transfer
 * that the owners of the receiving wallet make by hand. Nothing here holds a key or sends anything.
 *
 *   close     gives up the response. The running API then marks the payment as refund_due, unless it was answered first
 *   prepare   checks that nothing was paid back yet, and says exactly what to transfer
 *   sent      takes the transaction, and accepts it only if a finalized block shows exactly that transfer
 *
 * USDG makes no such transfer impossible to repeat, as an authorization would be. So `prepare` looks at every transfer from
 * the receiving wallet to this payer since the payment, and refuses if one of them is not accounted for.
 */

/** So few blocks, about 12 seconds, that the search for refunds is as good as up to date. */
const CAUGHT_UP = 100n;

const refuse = (message: string) => new KyroError("INVALID_REQUEST", message);
const unitsOf = (payment: PaymentRow) => BigInt(payment.paidUnits ?? payment.amountUnits);

/** Whether this finalized transaction holds the refund: this token, from this wallet, to the payer, and the exact amount. */
export async function transferFate({ client, assertChain }: ChainContext, store: Store, payment: PaymentRow, { wallet, reportedHash }: Pick<RefundRow, "wallet" | "reportedHash">): Promise<Fate> {
  if (!reportedHash) return { is: "unused" };
  await assertChain();
  const [final, receipt] = await Promise.all([
    rpc(client.getBlock({ blockTag: "finalized" })),
    rpc(client.getTransactionReceipt({ hash: reportedHash as Hex }).catch((error: Error) => {
      if (error.name === "TransactionReceiptNotFoundError") return null;
      throw error;
    })),
  ]);
  if (!receipt || receipt.blockNumber > final.number) return { is: "unused" };
  if (receipt.status !== "success") return { is: "other", why: `${reportedHash} failed, and moved nothing` };
  if (receipt.blockNumber < BigInt(payment.blockNumber ?? payment.claimedAtBlock)) return { is: "other", why: `${reportedHash} is older than the payment` };
  // One transaction can pay back several payments, and each of its transfers counts for one.
  const taken = payment.refundTransactionHash === receipt.transactionHash ? new Set<number | null>() : await store.knownRefunds(receipt.transactionHash);
  const match = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs }).find(({ address, args, logIndex }) =>
    isAddressEqual(address, payment.asset as Address) && isAddressEqual(args.from, wallet as Address) && isAddressEqual(args.to, payment.payer as Address) && args.value === unitsOf(payment)
    && (payment.refundTransactionHash === receipt.transactionHash ? payment.refundLogIndex === logIndex : !taken.has(logIndex)));
  return match ? { is: "paid", transactionHash: receipt.transactionHash, logIndex: match.logIndex } : { is: "other", why: `${reportedHash} has no transfer of exactly this refund that is not counted for another one` };
}

export class SingleRefunds {
  constructor(readonly config: Config, readonly chain: ChainContext, readonly store: Store) {}

  get #wallet(): Address {
    const { X402_PAY_TO, X402_MODE } = this.config.env;
    if (X402_MODE !== "single-operator") throw refuse("These commands are only for X402_MODE=single-operator. Otherwise use `refunds`");
    if (!X402_PAY_TO) throw refuse("Set X402_PAY_TO to the receiving wallet, from which refunds are paid");
    return X402_PAY_TO;
  }

  async #payment(id: string): Promise<PaymentRow> {
    if (await this.store.usedWitness()) throw refuse("This database was used with a witness, so its refunds are decided there. Use `refunds`");
    const payment = await this.store.findPayment({ id });
    if (!payment) throw new KyroError("NOT_FOUND", `No payment ${id}`);
    return payment;
  }

  /** Every payment that came in and has no response, oldest first. */
  async report(now = Date.now()) {
    const rows = [];
    for (const p of await this.store.unsignedPayments()) {
      const refund = await this.store.findRefund(p.id);
      const next = p.status === "refunded" ? "nothing: it was paid back" : p.status === "paid_otherwise" ? "look at it by hand: another amount came in than was agreed"
        : p.status === "settled" ? (p.finalizedAt === null ? "wait until its block is final" : p.retainUntil === 0 ? "wait for the API to mark it as refund_due" : "the payer can still collect it with the same payment. To refund it instead: close")
        : refund?.status === "sent" ? "sent again, once the block of the refund is final" : refund?.status === "approved" ? "make the transfer, then: sent" : "prepare";
      rows.push({
        id: p.id, status: p.status, hoursWaiting: Math.floor((now - p.createdAt) / 3_600_000), units: unitsOf(p).toString(), refundTo: p.payer, receivedBy: p.payTo, endpoint: p.endpoint, reason: p.failureReason,
        transactionHash: p.transactionHash, final: p.finalizedAt !== null, authorizationNonce: p.authorizationNonce, keptUntil: p.status === "settled" && p.retainUntil ? new Date(p.retainUntil).toISOString() : null,
        refund: refund && { status: refund.status, transactionHash: p.refundTransactionHash ?? refund.reportedHash, note: refund.note }, next,
      });
    }
    return rows;
  }

  /** From here on the running API gives no response once it has marked the payment. If it answers first, nothing is due. */
  async close(id: string): Promise<void> {
    this.#wallet;
    const payment = await this.#payment(id);
    if (payment.status !== "settled" || payment.finalizedAt === null) throw refuse(`Only a payment that is settled, in a finalized block, can be closed. This one is ${payment.status}${payment.finalizedAt === null ? " and not final" : ""}`);
    if (!(await this.store.giveUp(id, "given up by the operator"))) throw refuse("This payment changed just now. Look at the list again");
  }

  /** Transfers from the receiving wallet to this payer, of this amount, that count for no refund yet. */
  async #unaccounted(payment: PaymentRow, wallet: Address): Promise<Hex[]> {
    const { client } = this.chain;
    const headNow = () => rpc(client.getBlockNumber({ cacheTime: 0 }));
    const found: Hex[] = [];
    let [from, head] = [BigInt(payment.blockNumber ?? payment.claimedAtBlock), await headNow()];
    // With some providers this takes many minutes, in which another owner can pay. So it goes on until it has caught up.
    do {
      for (const event of await allTransfers(client, { asset: payment.asset as Address, by: { from: wallet, to: payment.payer as Address }, fromBlock: from, toBlock: head }))
        if (event.args.value === unitsOf(payment) && !(await this.store.knownRefunds(event.transactionHash)).has(event.logIndex)) found.push(event.transactionHash);
      [from, head] = [head + 1n, await headNow()];
    } while (head - from >= CAUGHT_UP);
    return found;
  }

  /** What to transfer by hand. Safe to repeat: it refuses as soon as the chain shows a transfer that could be this refund. */
  async prepare(id: string) {
    const wallet = this.#wallet;
    const payment = await this.#payment(id);
    if (payment.status !== "refund_due") throw refuse(`Payment ${id} is ${payment.status}, and only one that is refund_due is paid back${payment.status === "settled" ? ". Close it first" : ""}`);
    await this.chain.assertChain();
    if (!isAddressEqual(payment.payTo as Address, wallet)) throw refuse(`This payment went to ${payment.payTo}, and X402_PAY_TO is ${wallet}. Set it to the wallet that received the payment`);
    const received = await this.#received(payment);
    if (received) throw refuse(received);
    const before = await this.#unaccounted(payment, wallet);
    if (before.length) throw refuse(`The receiving wallet already sent this payer exactly this amount, in ${before.join(", ")}. If that was this refund, record it with \`sent\`. Do not pay again before you know what it was for`);
    const { id: deployment } = await this.store.deployment();
    const row = (await this.store.findRefund(id)) ?? (await this.store.startRefund({ paymentId: id, wallet, nonce: refundNonce(deployment, payment.authorizationKey), requestedBy: "single-operator", approvedBy: "single-operator", validBefore: 0 }));
    if (row?.status !== "approved") throw refuse(`This refund is ${row?.status ?? "being worked on by someone else"}. Look at the list`);
    const units = unitsOf(payment);
    return {
      from: wallet, token: payment.asset as Address, to: payment.payer as Address, units: units.toString(),
      transaction: { to: payment.asset as Address, value: "0", data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [payment.payer as Address, units] }) },
    };
  }

  /** Whether the money really came in, by the chain and not by our own record. Null if so. */
  async #received(payment: PaymentRow): Promise<string | null> {
    const { client } = this.chain;
    if (!payment.transactionHash) return "There is no transaction on record for this payment";
    const [final, receipt] = await Promise.all([rpc(client.getBlock({ blockTag: "finalized" })), rpc(client.getTransactionReceipt({ hash: payment.transactionHash as Hex }))]);
    const match = matchPayment(receipt.logs, { asset: payment.asset as Address, payer: payment.payer as Address, payTo: payment.payTo as Address, amount: unitsOf(payment), authorizationNonce: payment.authorizationNonce });
    return receipt.status === "success" && receipt.blockNumber <= final.number && match ? null : "No finalized block shows this payment as it is on record, so there is nothing to refund";
  }

  /** Takes the transaction of the transfer, and says what a finalized block shows. Repeat it until that is `refunded`. */
  async sent(id: string, hash: Hex): Promise<{ status: "refunded" | "waiting"; note: string }> {
    this.#wallet;
    const [payment, row] = [await this.#payment(id), await this.store.findRefund(id)];
    if (payment.status === "refunded") return { status: "refunded", note: `paid back in ${payment.refundTransactionHash}` };
    if (payment.status !== "refund_due" || !row) throw refuse("This refund was not prepared");
    const fate = await transferFate(this.chain, this.store, payment, { wallet: row.wallet, reportedHash: hash });
    if (fate.is === "other") throw refuse(`Not recorded: ${fate.why}`);
    if (!(await this.store.moveRefund(row, { status: fate.is === "paid" ? "refunded" : "sent", reportedHash: hash.toLowerCase(), note: null }))) throw refuse("Someone else is working on this refund");
    if (fate.is !== "paid") return { status: "waiting", note: "Noted. That transaction is not in a finalized block yet, which takes about 20 minutes. Then run this again" };
    // The unique index makes one transfer count for one payment, also if two people do this at once.
    await this.store.recordRefunded(id, { refundTransactionHash: fate.transactionHash, refundLogIndex: fate.logIndex });
    return { status: "refunded", note: `paid back in ${fate.transactionHash}` };
  }
}
