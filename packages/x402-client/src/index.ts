/**
 * Pays a Kyro API that asks for x402 payments, and checks the response. This is Kyro's own code from packages/core, and only
 * the parts that a client needs: the build copies them in, so that the package depends on nothing that is not public.
 */
export { type KyroPayment, type PaymentBinding, type PaymentLimits, type PaymentSigner, type PaymentTerms, createKyroPayment, kyroExactScheme, paymentNonce } from "../../core/src/chain/x402.js";
export { type DirectCheck, type DirectTerms, verifyDirectResponse } from "../../core/src/chain/payment.js";
export { ROBINHOOD_CHAIN_ID } from "../../core/src/chain/networks.js";

/** USDG on Robinhood Chain. */
export const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
