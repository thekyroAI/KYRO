import { type Hex, getAddress, isAddress, isAddressEqual, keccak256, recoverTypedDataAddress, stringToHex, zeroHash } from "viem";
import { type Attestation, type CanonicalEnvelope, type CanonicalPayload, assessFreshness, attestationSchema, envelopeSchema, inconsistency } from "./envelope.js";
import { canonicalJson } from "./json.js";

export type { CanonicalEnvelope } from "./envelope.js";

/** KyroRegistry hashes this same type under the same domain. */
const FIELDS = [
  { name: "payloadHash", type: "bytes32" },
  { name: "endpoint", type: "string" },
  { name: "nonce", type: "bytes32" },
  { name: "paymentTransactionHash", type: "bytes32" },
  { name: "paymentAuthorizationNonce", type: "bytes32" },
  { name: "issuedAt", type: "uint64" },
  { name: "expiresAt", type: "uint64" },
] as const;
export const ATTESTATION_TYPES = { KyroAttestation: FIELDS } as const;

/** What a signature is made for. The names of an older format differ: see legacy.ts. */
export interface Signing {
  domain: string;
  version: string;
  type: string;
}
export const SIGNING: Signing = { domain: "Kyro", version: "1", type: "KyroAttestation" };
export const attestationDomain = (chainId: number) => ({ name: "Kyro", version: "1", chainId }) as const;

export const unixSeconds = (iso: string): bigint => BigInt(Math.floor(Date.parse(iso) / 1000));

/**
 * What the payload hash covers: everything but `attestation`, which holds the hash, and `release`, which others sign once
 * the hash exists. This is the only place that says so, for whoever signs and for whoever checks.
 */
export function signedPart(envelope: object): CanonicalPayload {
  const { attestation: _, release: __, ...payload } = envelope as Record<string, unknown>;
  return payload as unknown as CanonicalPayload;
}

export function hashPayload(payload: CanonicalPayload): Hex {
  return keccak256(stringToHex(canonicalJson(payload)));
}

/** No payment is null in JSON and zero in the signed message. */
export function attestationTypedData(endpoint: string, attestation: Omit<Attestation, "signature">, signing: Signing = SIGNING) {
  return {
    domain: { name: signing.domain, version: signing.version, chainId: attestation.chainId },
    types: { [signing.type]: FIELDS },
    primaryType: signing.type,
    message: {
      payloadHash: attestation.payloadHash as Hex,
      endpoint,
      nonce: attestation.nonce as Hex,
      paymentTransactionHash: (attestation.paymentTransactionHash ?? zeroHash) as Hex,
      paymentAuthorizationNonce: (attestation.paymentAuthorizationNonce ?? zeroHash) as Hex,
      issuedAt: unixSeconds(attestation.issuedAt),
      expiresAt: unixSeconds(attestation.expiresAt),
    },
  };
}

export interface VerificationResult {
  /** True only if the envelope is intact and was signed by `expectedSigner`. Says nothing about age. */
  valid: boolean;
  /** Past its `expiresAt`: still authentic, but not to be acted on as current. */
  expired: boolean;
  /** Whether the data is too old now, as opposed to `isStale`, which describes when it was fetched. */
  staleNow: boolean;
  /** Who really signed it, whom the response names as its signer, and whom it was checked against. */
  recoveredSigner: string | null;
  claimedSigner: string | null;
  expectedSigner: string;
  computedPayloadHash: string | null;
  /**
   * `signature`: it was made for exactly this content, by the signer that the response names or by the expected one.
   * `signer`: both of those are the expected one.
   */
  checks: { schema: boolean; payloadHash: boolean; consistency: boolean; signature: boolean; signer: boolean };
  reason: string | null;
}

const HALF_ORDER = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
/** One message has one valid signature by a key: neither its high-s twin nor another way to write `v` counts, as in the contract. */
const isCanonical = (signature: string) => BigInt(`0x${signature.slice(66, 130)}`) <= HALF_ORDER && /1[bc]$/.test(signature);

/**
 * Verifies the answer to a call that nobody paid for, offline. `expectedSigner` must come from somewhere you trust, never
 * from the envelope being checked. An answer that names a payment is refused, because no signature of the API can show
 * that anyone paid: check that one with `verifyPaidResponse`. You know which of the two you asked for.
 */
export async function verifyCanonicalEnvelope(envelope: unknown, expectedSigner: string, options: CheckOptions = {}): Promise<VerificationResult> {
  const result = await checkAttestation(envelope, expectedSigner, options);
  if (!result.valid || (envelope as CanonicalEnvelope).attestation.paymentTransactionHash === null) return result;
  return { ...result, valid: false, reason: "This response names a payment, and its signature alone does not prove one. Check it with verifyPaidResponse" };
}

/** What no honest answer exceeds. Without a limit, whoever once got hold of a key could sign answers that stay valid for decades. */
export const MAX_VALIDITY_MS = 24 * 60 * 60_000;
/** How far the clock of whoever signed may be ahead of the one here. */
export const MAX_CLOCK_LEAD_MS = 5 * 60_000;

export interface CheckOptions {
  now?: Date;
  expectedChainId?: number;
}
/** Another format than the current one: see legacy.ts. */
export interface Format {
  schema: { safeParse(value: unknown): { success: true } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };
  signing: Signing;
  /** Whether `release` can stand beside what was signed. */
  release: boolean;
}

/**
 * Whether an envelope is intact, and `expectedSigner` signed it. This is one step of checking a paid response, and shows
 * nothing about the payment.
 */
export async function checkAttestation(envelope: unknown, expectedSigner: string, options: CheckOptions = {}, format: Format = { schema: envelopeSchema, signing: SIGNING, release: true }): Promise<VerificationResult> {
  const now = options.now ?? new Date();
  const result: VerificationResult = {
    valid: false,
    expired: false,
    staleNow: true,
    recoveredSigner: null,
    claimedSigner: null,
    expectedSigner,
    computedPayloadHash: null,
    checks: { schema: false, payloadHash: false, consistency: false, signature: false, signer: false },
    reason: null,
  };
  const fail = (reason: string) => ({ ...result, reason });

  const { release: _, ...rest } = (typeof envelope === "object" && envelope !== null ? envelope : {}) as Record<string, unknown>;
  const parsed = format.schema.safeParse(format.release && typeof envelope === "object" && envelope !== null && !Array.isArray(envelope) ? rest : envelope);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(`Malformed envelope at ${issue?.path.join(".") || "root"}: ${issue?.message}`);
  }
  // Hash what was received, not the parser's copy, so nothing can be dropped before hashing.
  const { attestation } = envelope as CanonicalEnvelope;
  const payload = signedPart(envelope as object);
  result.claimedSigner = attestation.signer;
  if ((attestation.paymentTransactionHash === null) !== (attestation.paymentAuthorizationNonce === null))
    return fail("The two payment fields must both be set or both be null");
  const [issuedAt, expiresAt] = [Date.parse(attestation.issuedAt), Date.parse(attestation.expiresAt)];
  if (expiresAt <= issuedAt) return fail("expiresAt is not after issuedAt");
  if (expiresAt - issuedAt > MAX_VALIDITY_MS) return fail("The response claims to be valid for more than 24 hours");
  if (issuedAt - now.getTime() > MAX_CLOCK_LEAD_MS) return fail("The response is dated more than 5 minutes in the future. Check the clock of this machine");
  result.expired = expiresAt < now.getTime();
  if (options.expectedChainId !== undefined && attestation.chainId !== options.expectedChainId)
    return fail(`Envelope is for chain ${attestation.chainId}, expected ${options.expectedChainId}`);
  result.checks.schema = true;

  try {
    result.computedPayloadHash = hashPayload(payload);
  } catch (error) {
    return fail(`Payload cannot be canonicalized: ${(error as Error).message}`);
  }
  if (result.computedPayloadHash !== attestation.payloadHash) return fail("Payload hash does not match the envelope contents");
  result.checks.payloadHash = true;

  const problem = inconsistency(payload);
  if (problem) return fail(`Inconsistent envelope: ${problem}`);
  result.checks.consistency = true;
  result.staleNow = assessFreshness(payload.sources, now).isStale;

  const { signature } = attestation;
  try {
    if (!isCanonical(signature)) return fail("Signature is not in canonical form");
    result.recoveredSigner = await recoverTypedDataAddress({ ...attestationTypedData(payload.endpoint, attestation, format.signing), signature: signature as Hex });
  } catch {
    return fail("Signature is not recoverable");
  }
  if (!isAddress(expectedSigner, { strict: false })) return fail("Expected signer is not a valid address");
  const recovered = result.recoveredSigner as Hex;
  // Recovering finds some address for any signature. Only an address that somebody named makes it one for this content.
  const [isClaimed, isExpected] = [isAddressEqual(recovered, attestation.signer as Hex), isAddressEqual(recovered, expectedSigner)];
  const who = `recovered ${recovered}, expected ${getAddress(expectedSigner)}, and the response names ${getAddress(attestation.signer)}`;
  if (!isClaimed && !isExpected) return fail(`Signature does not match the content: ${who}`);
  result.checks.signature = true;
  if (!isClaimed) return fail(`The response names another signer than the one who signed it: ${who}`);
  if (!isExpected) return fail(`Signed by somebody else than expected: ${who}`);
  result.checks.signer = true;
  result.valid = true;
  return result;
}

/**
 * Checks, offline, the corrected attestation in a receipt. Kyro signs one if a chain reorganization moved a payment to
 * another transaction after the response was signed. It repeats the envelope's attestation with the new transaction.
 * It is evidence about the payment only: the envelope itself does not change, and does not become valid for longer.
 */
export async function verifyCorrection(envelope: unknown, correction: unknown, expectedSigner: string): Promise<{ valid: boolean; paymentTransactionHash: string | null; reason: string | null }> {
  const fail = (reason: string) => ({ valid: false, paymentTransactionHash: null, reason });
  const original = await checkAttestation(envelope, expectedSigner);
  if (!original.valid) return fail(`The envelope is not valid: ${original.reason}`);
  const { attestation, endpoint } = envelope as CanonicalEnvelope;
  const parsed = attestationSchema.safeParse(correction);
  if (!parsed.success) return fail("Malformed correction");
  const { signature, paymentTransactionHash, ...rest } = parsed.data;
  if (attestation.paymentTransactionHash === null || paymentTransactionHash === null) return fail("Only the payment of a paid response can be corrected");
  if (paymentTransactionHash === attestation.paymentTransactionHash) return fail("The correction names the same transaction");
  for (const [name, value] of Object.entries(rest)) if (attestation[name as keyof Attestation] !== value) return fail(`The correction has a different ${name}`);
  if (!isCanonical(signature)) return fail("Signature is not in canonical form");
  const signer = await recoverTypedDataAddress({ ...attestationTypedData(endpoint, parsed.data), signature: signature as Hex }).catch(() => null);
  if (!signer || !isAddressEqual(signer, expectedSigner as Hex)) return fail(`Signed by ${signer}, expected ${expectedSigner}`);
  return { valid: true, paymentTransactionHash, reason: null };
}

/** Rejects envelopes already seen. Keeps each nonce only until its envelope expires. */
export class ReplayGuard {
  readonly #seen = new Map<string, number>();

  /** Returns true the first time an unexpired envelope is presented, false for repeats and expired ones. */
  accept({ attestation }: Pick<CanonicalEnvelope, "attestation">, now = Date.now()): boolean {
    for (const [key, expiry] of this.#seen) if (expiry < now) this.#seen.delete(key);
    const expiry = Date.parse(attestation.expiresAt);
    const key = `${attestation.signer.toLowerCase()}:${attestation.nonce}`;
    if (!(expiry >= now) || this.#seen.has(key)) return false;
    this.#seen.set(key, expiry);
    return true;
  }
}
