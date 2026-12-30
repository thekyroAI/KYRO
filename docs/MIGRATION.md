# Updating a client that uses the old names

The product was called Kyro before its technical names were. Now they agree. **The names are part of what gets signed, so this is a new protocol and not a new label.** Nothing that was signed under an old name is valid under a new one, and nothing translates between them.

## What changed

| What | Before | Now |
| --- | --- | --- |
| Packages | `@canon/core/*`, `@canon/api` and so on | `@kyro/core/*`, `@kyro/api` and so on |
| Envelope, `schemaVersion` | `canon/3` | `kyro.v1` |
| Signing domain | `{name: "CANON", version: "3"}` | `{name: "Kyro", version: "1"}` |
| Signed type | `CanonAttestation` | `KyroAttestation`, with the same fields |
| Headers | `X-Canon-*` | `X-Kyro-*` |
| Retrieval nonce over MCP | `_meta["canon/retrieval-nonce"]` | `_meta["kyro/retrieval-nonce"]` |
| Payment nonce | `CANON payment/2`, `extra.canon` | `KYRO payment/2`, `extra.kyro` |
| MCP tools | `canon_*` | `kyro_*` |
| Settings | `CANON_VAULT`, `CANON_OPERATOR_LIST` | `KYRO_VAULT`, `KYRO_OPERATOR_LIST` |
| Access tiers | domain `CANON Access` | domain `KYRO Access` |
| Operators, journal, register | `CANON operators/1` and the like | `KYRO operators/1` and the like |
| Contracts | `CanonRegistry`, `CanonFeeVault`, `CanonStaking` | `KyroRegistry`, `KyroFeeVault`, `KyroStaking` |
| Event in the browser | `canon:receipt` | `kyro:receipt` |

The names inside the databases (`canon_witness_*`, `canon_keeper_*`, `canon_operator`) and the old migration files stay. Nobody outside sees them, and the hashes of the schema are checked at every start.

## What still works

| | |
| --- | --- |
| Checking a response in `canon/2` or `canon/3` | Yes, with `@kyro/core/legacy` and `POST /v1/verify`. It checks the one signature, says that the format is old, and never that a payment was made. Tested with responses that the old code signed |
| Payments that a browser had saved under the old name | The website takes them over, so that they are not lost. The new API does not accept them |
| An old client that wants to pay a new API | It stops before it signs, because it does not know the terms. Tested |
| An old client that checks a new response | It says that the response is invalid |
| Old headers, old MCP tool names, old settings | **No.** There are no aliases. A payment without its nonce under the new name is refused before it is submitted, so it costs nothing |

## What a client has to do

1. Take the new package, and change the imports, header names, tool names and settings above.
2. Set the vault, the operators' list and the signer of the new deployment. Take them from the operator, not from the API.
3. Finish or give up every payment to the old deployment first. Its responses can only be fetched there.

## What an operator has to do

The contracts have new names in their signing domain, and the lists, the journal and the register begin with other words. So a new deployment is needed: contracts, witness, keepers and list 1 of the operators. The old one is kept to read, and its responses are archived. See [the changeover](DEPLOYMENT.md#the-changeover).

**Tested on local chains only.** No deployment with real data has made this change.

## Other changes in the same release

- An expired response no longer has the standing `free` or `confirmed` at `/v1/verify`. It has `expired`. `stale` is separate.
- `/v1/verify` gives `recoveredSigner`, `claimedSigner` and `expectedSigner`.
- Numbers in normalized documents keep the zeros that they were written with: `1.50` stays `1.50`.
- An SEC file that was sent as text has the check `edgar_structure` and the warning `not_fetched_from_sec`, in place of `edgar_document`.
- `chain.explorerUrl`, and the explorer links of payments, are null on a chain without a public explorer.
- `payments.keepers` is null, and `payments.facilitator` is `private`, if they cannot be reached from outside.
- `TIER_RATE_LIMITS` has to increase from tier to tier.
- Every route also works under `/api`, and `POST /verify` is `POST /v1/verify`.
