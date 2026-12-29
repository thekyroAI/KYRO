# The free API on Robinhood Chain

How to put the API and the website online on Robinhood Chain, chain ID 4663, **without payments**. It reads the chain, signs what it read, and sends no transaction. Nothing here deploys a contract, and nothing here is needed for the [staging demo](STAGING.md), which stays as it is.

For payments, [DEPLOYMENT.md](DEPLOYMENT.md) has much more that has to be true first.

| Part | What | Holds |
| --- | --- | --- |
| API | `Dockerfile.production` | The free signing key, and the RPC provider's key |
| Website | `Dockerfile.website` | Nothing secret. Visitors can read all of it |
| Database | Postgres with a certificate that anybody can check | One line for each signed response, never its contents |
| RPC | A provider of your own, and another one that stands in for it | |

## 1. Prepare

**The RPC provider.** Make an account at one that Robinhood [names](https://docs.robinhood.com/chain/connecting/), and copy its mainnet address. This is `RPC_URL`. The chain's own public endpoint may only be `RPC_URL_FALLBACK`: Robinhood limits it, and does not recommend it for production.

**The database.** Copy the *direct* address, not the one of a connection pool, because the API sets up its own tables. Replace everything after the `?` with `sslmode=verify-full`. Many providers suggest `sslmode=require`, which does not check who answers, and the API refuses it.

**The free signing key.** Make a new one on a computer that you trust, and use it for nothing else. Never send ETH or tokens to it. Whoever has it can sign false data in Kyro's name.

```bash
cast wallet new     # part of Foundry
```

Paste the private key straight into the host's secret store. Do not put it into a chat, an email or a file in the repository. Write down the **address**: the website and the checks need it, and it is public.

## 2. The API

Build `Dockerfile.production`. On Railway: a service of its own, in a project apart from staging, with `RAILWAY_DOCKERFILE_PATH=Dockerfile.production`, the health check path `/health`, one replica, and the restart policy "always". "Always", because the API ends if no RPC provider answers within 30 seconds of its start.

| Setting | Value | |
| --- | --- | --- |
| `CHAIN_ID` | `4663` | |
| `FREE_SIGNER_PRIVATE_KEY` | | **Secret** |
| `RPC_URL` | Your provider's https address | **Secret**, because the key is in it |
| `RPC_URL_FALLBACK` | `https://rpc.mainnet.chain.robinhood.com`, or a second provider | |
| `DATABASE_URL` | `postgres://…?sslmode=verify-full` | **Secret** |
| `PUBLIC_API_URL` | `https://api.example.com` | |
| `CORS_ORIGINS` | `https://example.com`, the website | |
| `CLIENT_IP_HEADER` | `x-real-ip` on Railway | Without it all visitors could share one limit, so the API does not start |
| `MAINTENANCE_INTERVAL_SECONDS` | `3600` | Lets a database sleep that is paid by the hour |
| `MAX_CONCURRENT_READS` | `4` with free plans of both providers | More reads at once run into their limits. The rest waits in line for up to 10 seconds |
| `SEC_USER_AGENT` | Optional | The SEC asks for a contact. Without it, SEC documents are not read |

`NODE_ENV`, `HOST` and `PORT` are in the image. Leave out `ORACLE_PRIVATE_KEY`, `X402_ENFORCE`, `CHECKPOINT_INTERVAL_SECONDS` and every address of a contract. If something is missing or wrong, the API ends before it listens and says which setting it is, without its value.

With a proxy of your own in front of the host, such as a Cloudflare Worker, every visitor seems to come from Cloudflare. Then set `PROXY_SECRET`, the same in both places, and have the proxy send `X-Kyro-Proxy-Secret` and the visitor's address in `X-Kyro-Visitor-Ip`. It is simpler to give the API a name of its own, such as `api.example.com`, that leads straight to the host.

## 3. Check it, before anybody knows about it

```bash
pnpm --filter @kyro/api check:deployment https://api.example.com 0xAddressThatYouWroteDown https://example.com
```

It asks every endpoint, checks each signature, compares prices, balances and a transaction with the chain itself, tries to pass off a forgery, and sends nothing. Then:

1. Open `https://api.example.com/v1/oracle/info` with a phone on its mobile network, and at the same time send more than 60 requests in a minute from your computer to `/v1/quote?symbol=AAPL`. The computer gets HTTP 429, and the phone must not.
2. Look for `share one limit` in the log. It must not be there.
3. `/health` has to name both RPC providers. `not_asked_yet` for the fallback is right: it is asked only when the first one fails. The log says `RPC provider` whenever one stops or starts to be used.

## 4. The website

Build `Dockerfile.website` with `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_KYRO_SIGNER`, the address from step 1. On Railway they are variables of the service, with `RAILWAY_DOCKERFILE_PATH=Dockerfile.website`. They are fixed when it is built, so change one and build again. It describes no payments, because there are none.

On Vercel there is no Dockerfile. Make a project of its own, with root directory `apps/web`, files outside it included, Node 22 and production branch `claude/adoring-bell-kuzaf7`. `apps/web/vercel.json` has the rest. Set these for Production only: `KYRO_MAINNET_WEBSITE=true`, `NEXT_PUBLIC_CHAIN_ID=4663`, `NEXT_PUBLIC_FREE=true`, `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_KYRO_SIGNER`. A build with one of them missing or wrong is refused. Then add the website's address to `CORS_ORIGINS` of the API, or browsers cannot read its answers.

The website sends requests for the API on to `NEXT_PUBLIC_API_URL` with a 307, which keeps their method and body: `/api/*` without the `/api` prefix, `/openapi.json`, `/llms.txt`, `/health`, and `/mcp` for machines (a POST, or an `Accept` without `text/html`). A browser that opens `/mcp` still gets the page. To send them to another address, set `KYRO_API_REDIRECT_URL` on the website's server.

## 5. Watch it

| Watch | Every | Tell somebody if |
| --- | --- | --- |
| `/v1/oracle/info` from outside | 5 minutes | It is not HTTP 200. It does not wake the database |
| `/health` | Hour | It is not HTTP 200, `status` is not `ok`, or `providers.primary` is `unavailable` twice in a row |
| The log | | `RPC provider … serves another chain`, or `level` 50 |
| The host's and the database's usage | Week | More than half is used by the middle of the month. Set the host's spending limit |

## 6. Go back

The API holds nothing that a visitor needs later: each response proves itself. So going back is safe at any time.

| What happened | What to do |
| --- | --- |
| A new version is wrong | Roll back to the last deployment that worked. The host brings its image and its settings back. This release adds no migration. Before a later one, read what it says about its own |
| The data is wrong | **Stop the service.** No answer is better than a wrong one that is signed. Signed responses expire after minutes |
| The RPC provider is down | Nothing: the other one answers. If it takes hours, change `RPC_URL` |
| The database is gone | Point `DATABASE_URL` at a new empty one. The API sets it up. The public list of receipts starts again at zero, and responses can still be verified |
| The free key may have leaked | Stop the API. Make a new key, set it, build the website again with the new address, and publish that the old address no longer counts, and since when. Nobody can take back what the old key signed, but no money depends on it |
| Everything | Remove the domain from the service. Staging has its own and is not touched |

## What this does not promise

- The three prices come from Chainlink on the chain. The feeds update when a price moves by 0.5%, or after 24 hours, and not while US markets are closed. Each response says when the price was observed. On weekends it has the signed warning `market_closed`. Holidays have no warning.
- A quote is refused with `UPSTREAM_UNAVAILABLE` while the latest block that a provider knows is more than two minutes old.
- Kyro reads the chain through its providers and believes them. If both lie in the same way, Kyro signs that.
- There is one instance. While the host replaces it, requests fail for some seconds.
