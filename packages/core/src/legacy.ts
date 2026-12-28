import { z } from "zod";
import { contentHash } from "./authority.js";
import { type CanonicalEnvelope, attestationSchema, payloadSchema } from "./envelope.js";
import { parseArchive } from "./register.js";
import { type CheckOptions, type Format, type VerificationResult, checkAttestation } from "./verify.js";

/**
 * Responses in the formats that Kyro signed under its former name, CANON. They are only read, never written. `canon/2` had
 * one signature, so whoever steals that key could make more of them, with any date. `canon/3` had a release by the
 * keepers of a former deployment, whose records are signed under names that nothing accepts any more. That is why neither
 * counts unless it is on the list that two operators fixed at the changeover, and why even then it is a record of what
 * Kyro sent, and never proof of a payment.
 */
export const LEGACY_VERSIONS = ["canon/2", "canon/3"] as const;
export type LegacyVersion = (typeof LEGACY_VERSIONS)[number];
export const isLegacyVersion = (version: unknown): version is LegacyVersion => LEGACY_VERSIONS.includes(version as LegacyVersion);
const legacyFormat = (schemaVersion: LegacyVersion): Format => ({
  schema: payloadSchema.extend({ schemaVersion: z.literal(schemaVersion), attestation: attestationSchema }),
  signing: { domain: "CANON", version: schemaVersion.slice(-1), type: "CanonAttestation" },
  release: schemaVersion === "canon/3",
});
export const LEGACY_FORMATS: Record<LegacyVersion, Format> = { "canon/2": legacyFormat("canon/2"), "canon/3": legacyFormat("canon/3") };

/** Whether an old response is intact and has this signer's signature. By itself, that shows nothing any more. */
export function checkLegacyAttestation(envelope: unknown, signer: string, options: CheckOptions = {}): Promise<VerificationResult> {
  const { schemaVersion } = (envelope ?? {}) as { schemaVersion?: unknown };
  return checkAttestation(envelope, signer, options, LEGACY_FORMATS[isLegacyVersion(schemaVersion) ? schemaVersion : "canon/2"]);
}

export type ArchiveCheck = { status: "genuine record"; reason: string } | { status: "not on record"; reason: string };
/** `hash` is `terms.archive` of the operators' list that you trust. `text` can come from anyone. */
export async function verifyArchived(envelope: unknown, { text, hash }: { text: string; hash: string }): Promise<ArchiveCheck> {
  const no = (reason: string) => ({ status: "not on record", reason }) as const;
  if (contentHash(text) !== hash) return no("This is not the archive that the operators approved");
  const archive = parseArchive(text);
  const { attestation } = (envelope ?? {}) as Partial<CanonicalEnvelope>;
  const signer = String(attestation?.signer).toLowerCase();
  if (!archive.signers.includes(signer)) return no("Nobody whose responses are in the archive signed it");
  const checked = await checkLegacyAttestation(envelope, signer, { expectedChainId: archive.chainId });
  if (!checked.valid) return no(checked.reason ?? "It cannot be read");
  if (!archive.responses.includes(contentHash(attestation!.signature))) return no("It is not in the archive. Its signature alone shows nothing, because the key could have been stolen since");
  return { status: "genuine record", reason: "Kyro sent this response before the changeover. This does not show that anyone paid for it" };
}
