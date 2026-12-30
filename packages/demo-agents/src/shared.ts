import { type KyroPayment as Payment, type CanonicalEnvelope, type EndpointPath, ROBINHOOD_CHAIN_ID, ReplayGuard, addressOfOther, amountFromDecimal, amountFromUnits, chainName, createKyroPayment, followLists, profileOf, serverOfOther, useEnvironmentProxy, verifyCanonicalEnvelope, verifyPaidResponse } from "@kyro/core";
import type { PaymentRequired } from "@x402/core/types";
import { type Hex, createPublicClient, http, isAddress, isAddressEqual } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const env = (name: string) => process.env[name] || undefined;
if (env("OUTBOUND_USE_ENV_PROXY") === "true") useEnvironmentProxy();
export const API_URL = (env("KYRO_API_URL") ?? "http://localhost:4000").replace(/\/$/, "");
const CHAIN_ID = Number(env("KYRO_CHAIN_ID") ?? ROBINHOOD_CHAIN_ID);
if (!Number.isSafeInteger(CHAIN_ID) || CHAIN_ID < 1) throw new Error("KYRO_CHAIN_ID must be a chain ID");
/** What is known about that chain. A private one for tests has no profile, so it needs a provider and a USDG of its own. */
const profile = profileOf(CHAIN_ID);
const RPC_URL = env("KYRO_RPC_URL") ?? profile?.rpcUrl;
if (!RPC_URL) throw new Error("Set KYRO_RPC_URL as well when KYRO_CHAIN_ID is set");
if (serverOfOther(CHAIN_ID, RPC_URL)) throw new Error(`KYRO_RPC_URL belongs to ${serverOfOther(CHAIN_ID, RPC_URL)}, and KYRO_CHAIN_ID is ${CHAIN_ID}`);
const usdg = env("KYRO_USDG_ADDRESS") ?? profile?.usdg ?? null;
if (usdg !== null && !isAddress(usdg)) throw new Error("KYRO_USDG_ADDRESS must be an address");
if (usdg && addressOfOther(CHAIN_ID, usdg)) throw new Error(`KYRO_USDG_ADDRESS belongs to ${addressOfOther(CHAIN_ID, usdg)}, and KYRO_CHAIN_ID is ${CHAIN_ID}`);
/** Null if nobody has verified one on this chain. Then the agents pay nothing. */
export const USDG = usdg;
const NETWORK = `eip155:${CHAIN_ID}` as const;
const account = env("AGENT_PRIVATE_KEY") ? privateKeyToAccount(env("AGENT_PRIVATE_KEY") as Hex) : null;
const vault = env("KYRO_VAULT") as Hex | undefined;
const maxPerCall = BigInt(amountFromDecimal(env("AGENT_MAX_USDG_PER_CALL") ?? "0.05", 6).units);
const guard = new ReplayGuard();
export type { Payment };

export const log = (step: string, detail: string) => console.log(`  ${step.padEnd(12)} ${detail}`);

/** Who signs the responses that nobody paid for. Without KYRO_SIGNER this asks the API, which cannot detect an impostor. */
export async function trustedSigner(): Promise<string> {
  const pinned = env("KYRO_SIGNER");
  if (pinned) return pinned;
  const response = await fetch(`${API_URL}/v1/oracle/info`);
  if (!response.ok) throw new Error(`Could not read oracle info: HTTP ${response.status}`);
  const { signer } = (await response.json()) as { signer: { free: string } };
  log("warning", `KYRO_SIGNER is not set, so trusting the signer the API reports for free responses: ${signer.free}`);
  return signer.free;
}

/** The lists of operators, from the one that this agent was told to trust. They say whose signatures count, and what a call may cost. */
async function trustedRules() {
  const pin = /^([1-9]\d{0,8}):(0x[0-9a-f]{64})$/.exec(env("KYRO_OPERATOR_LIST") ?? "");
  if (!pin) throw new Error("Set KYRO_OPERATOR_LIST to the list of operators to trust. Take it from Kyro's documentation, not from the API's answer");
  const response = await fetch(`${API_URL}/v1/operators`);
  if (!response.ok) throw new Error(`Could not read the lists of operators: HTTP ${response.status}`);
  return followLists({ version: Number(pin[1]), hash: pin[2] as Hex }, ((await response.json()) as { lists: Parameters<typeof followLists>[1] }).lists);
}

/**
 * Signs a payment only if it is USDG on the expected chain, to the vault this agent knows, and within its own limit. The result holds a secret:
 * whoever has it can fetch the response. So a real agent saves it before sending it, and shows it to nobody.
 */
export async function pay(required: PaymentRequired): Promise<Payment> {
  if (!account) throw new Error("This API requires payment. Set AGENT_PRIVATE_KEY to a wallet that holds USDG.");
  if (!vault || !isAddress(vault)) throw new Error("Set KYRO_VAULT to the vault that Kyro is paid at. Take it from Kyro's documentation, not from the API's answer");
  if (!USDG) throw new Error(`No USDG is known on ${chainName(CHAIN_ID)}. Set KYRO_USDG_ADDRESS`);
  const terms = required.accepts.find((t) => t.network === NETWORK && t.scheme === "exact" && isAddressEqual(t.asset as Hex, USDG));
  if (!terms) throw new Error(`The API did not offer USDG on ${chainName(CHAIN_ID)}`);
  await trustedRules(); // Without them no response could be checked, so there is no point in paying for one.
  const price = amountFromUnits(BigInt(terms.amount), 6).decimal;
  if (BigInt(terms.amount) > maxPerCall) throw new Error(`Price ${price} USDG is over this agent's limit per call`);
  log("payment", `authorizing ${price} USDG from ${account.address}`);
  return createKyroPayment(required, account, { chainId: CHAIN_ID, asset: USDG, maxAmount: maxPerCall, payTo: vault });
}

/**
 * Sends a paid request until it is answered. Every attempt uses the same payment and retrieval nonce, so it is charged
 * once and always gets the same response. `attempt` returns null if the answer is lost or not ready.
 */
export async function collect<T>(attempt: () => Promise<T | null>): Promise<T> {
  for (let tries = 1; tries <= 20; tries++) {
    const answer = await attempt();
    if (answer !== null) return answer;
    log("waiting", "no answer yet, asking again with the same payment");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("No answer to a paid request. Keep the payment and its retrieval nonce, and ask again later");
}

/** Checks everything an agent needs to know before it acts on a response. */
export async function accept(value: unknown, signer: string, expected: { endpoint: EndpointPath; request: Record<string, unknown>; payment: Payment | null }): Promise<CanonicalEnvelope> {
  const envelope = value as CanonicalEnvelope;
  // Which of the two checks applies follows from what this agent did, and not from what the response says.
  if (expected.payment) {
    const client = createPublicClient({ transport: http(RPC_URL) });
    const check = await verifyPaidResponse(value, { rules: await trustedRules(), client, payer: expected.payment.payload.payload.authorization.from, endpoint: expected.endpoint });
    if (check.status !== "valid") throw new Error(`Rejected response: ${check.reason}`);
  } else {
    const check = await verifyCanonicalEnvelope(value, signer, { expectedChainId: CHAIN_ID });
    if (!check.valid) throw new Error(`Rejected response: ${check.reason}`);
  }
  if (envelope.endpoint !== expected.endpoint) throw new Error(`Rejected response: expected ${expected.endpoint}, got ${envelope.endpoint}`);
  const paidWith = expected.payment?.payload.payload.authorization.nonce ?? null;
  if (envelope.attestation.paymentAuthorizationNonce !== paidWith) throw new Error("Rejected response: it names a different payment");
  for (const [name, wanted] of Object.entries(expected.request))
    if (envelope.request[name] !== wanted) throw new Error(`Rejected response: it answers a different ${name}`);
  if (!guard.accept(envelope)) throw new Error("Rejected response: expired or already used");
  log("verified", `${envelope.endpoint} ${expected.payment ? "paid for, and in the public register" : "signed, and free"}, data is ${envelope.isStale ? "stale" : "fresh"}`);
  return envelope;
}

export async function main(name: string, run: () => Promise<void>): Promise<void> {
  console.log(`\n${name}`);
  try {
    await run();
  } catch (error) {
    console.error(`  failed       ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
