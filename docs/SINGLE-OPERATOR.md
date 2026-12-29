# Payments with a single operator

`X402_MODE=single-operator` is off unless it is set: without it, `X402_MODE` is `full`. It lets one person take small x402 payments on Robinhood Chain without the witness and the two keepers of the full design. It is for a capped launch. Everything else about payments stays as strict as in the full design, and hard limits bound what can go wrong.

## What is given up

- **Nobody but this API records which response a payment got.** After an old copy of the database was restored, a payment made since that copy can be answered a second time, and one that was refunded can be answered. This is risk M11, and the operator accepts it. The payer is never charged twice, because USDG takes each authorization once.
- **Whoever steals the key for paid responses can sign false ones.** A client can still check that its own payment is on the chain, and `/v1/verify` counts only responses on record here.
- **One person decides about refunds.** The money stays under the owners of the receiving wallet, whose keys are never on the server.

After a restore, keep `X402_PAUSED=true` until `single-refunds unexplained` was looked at. The daily limit forgets what the database forgot, so up to one more day's limit can come in.

## Settings

| Setting | Value | |
|---|---|---|
| `X402_ENFORCE` | `true` | |
| `X402_MODE` | `single-operator` | Never the default |
| `X402_PAY_TO` | The receiving wallet | Use a multisig. It must not be a wallet whose key is on the server |
| `X402_FACILITATOR_PRIVATE_KEY` | A wallet with a little ETH, and nothing else | Hosted facilitators are refused in this mode |
| `ORACLE_PRIVATE_KEY`, `FREE_SIGNER_PRIVATE_KEY` | Two more keys | They sign paid and free responses |
| `DATABASE_URL` | Postgres, `sslmode=verify-full` | One database for this API alone, with backups |
| `RPC_URL` | Your own provider | It must search at least 10 blocks for events with one request. Otherwise no payment is offered. See below for one that takes fewer than 9,000 |
| `CLIENT_IP_HEADER` | `x-real-ip` on Railway | |
| `X402_DAILY_CAP` | 5 USDG, at most 25 | All payments together, in any 24 hours |
| `X402_MAX_PRICE` | 0.02 USDG, at most 0.05 | No price may be over it |
| `X402_MIN_GAS_ETH` | 0.0005, at least 0.0001 | New payments stop below this, and below ten settlements at the present fee |
| `X402_PAUSED` | `false` | `true` stops new payments. Those on record are still finished |

Remove `RPC_URL_FALLBACK`, which a free API needs and a paid one refuses. Keep `NODE_ENV=production`, `CHAIN_ID=4663`, `PUBLIC_API_URL` and `CORS_ORIGINS` as they are.

`/v1/normalize`, `/v1/wallet/state` and `/v1/tx/decode` cost 0.01 USDG each, unless `PRICE_…` says otherwise. `/v1/quote` and `/v1/dex/liquidity` are not offered in this mode: both use price data from Chainlink, and no licence to sell it is settled. They answer 404 before any payment is asked for or looked at, and they are missing from the MCP tools and the documents. No setting turns them on. That takes a change of `SINGLE_DISABLED` in `apps/api/src/config.ts`. `WITNESS_DATABASE_URL`, `KEEPER_URLS` and all that belongs to them must be empty.

### Contracts and checkpoints

Deploy them with [packages/contracts/README.md](../packages/contracts/README.md) and commit `packages/contracts/deployments/4663.json`. The API then reads `REGISTRY_ADDRESS`, `FEE_VAULT_ADDRESS` and `STAKING_ADDRESS` from it, unless they are set, and does not start if one of them holds no contract. `/v1/oracle/info` shows them under `contracts`, and the website links each one to Blockscout.

| Setting | Value | |
|---|---|---|
| `CHECKPOINT_INTERVAL_SECONDS` | `3600` | Commits a Merkle root of receipts to `KyroRegistry` this often |
| `CHECKPOINT_PRIVATE_KEY` | Empty, or a key that the owner authorized with `setSigner` | Without it, `ORACLE_PRIVATE_KEY` sends them |

The wallet that sends checkpoints needs a little ETH. While it has none, each run is skipped with a warning, and `/v1/oracle/info` says `"hasGas": false` under `checkpoints`. Once it has some, the next run commits everything not yet anchored.

### Quotes from Finnhub and Twelve Data

Only an API without this mode has quotes. With `X402_MODE=single-operator` these two keys turn nothing on.

`FINNHUB_API_KEY` and `TWELVE_DATA_API_KEY` go on the API service, never on the website. Each key alone turns its provider on: `source=finnhub`, `source=twelvedata` and `source=hybrid`, which compares it with the Chainlink price and adds `spreadBps`, `liquidityUsd` and `secUrl`. `/v1/oracle/info` lists the providers that are on under `sources.quotes`. For SEC documents, set `SEC_USER_AGENT` to a name and an email address, as the SEC asks.

### All settings on Railway, by name

API service: `NODE_ENV`, `CHAIN_ID`, `PUBLIC_API_URL`, `CORS_ORIGINS`, `CLIENT_IP_HEADER`, `DATABASE_URL`, `RPC_URL`, `X402_ENFORCE`, `X402_MODE`, `X402_PAY_TO`, `X402_FACILITATOR_PRIVATE_KEY`, `ORACLE_PRIVATE_KEY`, `FREE_SIGNER_PRIVATE_KEY`, `X402_DAILY_CAP`, `X402_MAX_PRICE`, `X402_MIN_GAS_ETH`, `X402_PAUSED`, `CHECKPOINT_INTERVAL_SECONDS`, and if you have them `FINNHUB_API_KEY`, `TWELVE_DATA_API_KEY`, `SEC_USER_AGENT`. Remove `RPC_URL_FALLBACK`.

Website (Vercel): nothing new. `/api/*`, `/mcp` for machines, `/openapi.json`, `/llms.txt` and `/health` go to `NEXT_PUBLIC_API_URL`, or to `KYRO_API_REDIRECT_URL` if that is set.

### A provider that searches few blocks at once

Alchemy's free plan takes 10 blocks for each search. The API notices this by itself, says so in the log when it starts, and searches in parts. It asks for at most 3 parts a second, waits when the provider limits requests, and asks for more blocks again after an hour, in case the plan changed.

- A payment is normally found with one search, because its transaction is known. One that was interrupted is found by the state of the token at older blocks, with about 15 requests. Alchemy keeps that state. With a provider that does not, all blocks since the payment are searched, which takes 5 minutes for 9,000.
- Nothing is decided by a search that did not finish. The payer is told that the payment may be charged and to try again with the same one, and the API goes on by itself.
- Refunds need every transfer since the payment, so there is no shortcut. With 10 blocks at once, an hour of the chain takes about 17 minutes to search, and more than about 6 hours are refused. For an older payment, run the `single-refunds` command with `RPC_URL` set to a provider that takes more blocks. The API itself can stay with the one that it has.

Run one instance, and keep it running: an API that sleeps does not finish interrupted payments.

When a limit is reached, calls get HTTP 503 with `PAYMENTS_PAUSED` instead of an offer, `/health` says `"payments": "paused"`, and the log has one error. A payment that is on record already is never stopped by a limit.

## Payments without an answer

An API that crashes between the charge and the response leaves a paid call unanswered. The payer can collect the response for 30 days with the same payment. After that, or once you give it up, a refund is due. The log then says `refund due`.

Run these on your own computer, with `DATABASE_URL`, `CHAIN_ID=4663`, `RPC_URL`, `X402_MODE=single-operator` and `X402_PAY_TO`. No key is needed, and none is ever asked for.

1. `pnpm --filter @kyro/api single-refunds` lists every payment that came in and has no response, and what to do next.
2. `single-refunds close <id>` gives up the response. Within a minute the API marks the payment as `refund_due`, unless it answered first. From then on it never answers.
3. `single-refunds prepare <id>` checks on the chain that the payment came in and that nothing went back yet. It prints the transfer to make. Make exactly that one in the multisig, once. The refund goes only to the wallet that paid.
4. `single-refunds sent <id> <transaction hash>` records it, once a finalized block shows it. That takes about 20 minutes. Another amount, sender or recipient is refused, and so is a transfer that already counts for another refund.

`prepare` cannot see a transfer that the owners have signed and not sent. Look at the queue of the multisig first.

`single-refunds unexplained <first block>` lists transfers to the receiving wallet that no payment on record explains, such as those that a restored database forgot. Such a payment was perhaps answered already, so look into it before you pay it back.

## Turning it off

`X402_PAUSED=true` stops new payments at the next start. Keep the API, its database and its keys until the list of unanswered payments is empty, because payers can collect for 30 days. Do not switch this installation to `X402_ENFORCE=false`: a free API on Robinhood Chain needs other settings and does not start with these, and nobody could collect.
