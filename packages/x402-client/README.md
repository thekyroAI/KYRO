# kyro-x402

Pays [Kyro](https://kyroai.xyz) with USDG on Robinhood Chain, through an ordinary x402 v2 client, and checks what comes back.

Kyro's paid API is open to everyone, in early access. No account and no API key is needed.

| Request | Endpoint | Price |
|---|---|---|
| Wallet lookup | `GET /v1/wallet/state` | $0.01 |
| Transaction lookup | `GET /v1/tx/decode` | $0.01 |
| Normalize | `POST /v1/normalize` | $0.01 |

During early access a daily limit applies to all payments together. To try Kyro without paying, use the free sandbox at [kyroai.xyz](https://kyroai.xyz/sandbox).

## Install

```sh
npm install kyro-x402 @x402/fetch viem
```

## Pay for a request

Kyro needs its own `exact` scheme, because the payment's nonce has to commit to a secret of yours. Only whoever has that secret can fetch the response. The scheme that comes with the x402 library picks a random nonce, and Kyro refuses it without a charge.

```ts
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { USDG, kyroExactScheme, verifyDirectResponse } from "kyro-x402";
import { createPublicClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// What you agree to. Keep it in your own configuration, and never take it from a response.
const api = "https://kyro-mainnet-pay-production.up.railway.app";
const payTo = "0x7025313D9E9944014330Fd26dBe4F65E213E6B4C";
const signer = "0xE12EFD8F9Bc47A063c63Efb04D4ef220b29C0406";
const network = "eip155:4663";

const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as `0x${string}`);
const client = new x402Client()
  .setSpendControls({ allowedAssets: [{ network, asset: USDG, maxAmountPerPayment: "10000" }] })
  // The most is 0.01 USDG for each call.
  .register(network, kyroExactScheme(account, { chainId: 4663, asset: USDG, maxAmount: 10_000n, payTo, api }));
const pay = wrapFetchWithPayment(fetch, client);

const response = await pay(`${api}/v1/wallet/state?address=0x…`);
if (!response.ok) throw new Error(await response.text());
const envelope = await response.json();

// Check the signature, and the payment at your own provider of the chain.
const chain = createPublicClient({ transport: http(process.env.RPC_URL) });
const check = await verifyDirectResponse(envelope, chain, { chainId: 4663, asset: USDG, payTo, signer, payer: account.address });
if (check.status !== "valid" || check.expired) throw new Error(check.reason ?? "expired");
```

The account needs USDG on Robinhood Chain and no ETH, because Kyro submits the payment and pays the gas. The same address and signer are in the [API documentation](https://kyroai.xyz/docs#payment). A plain transfer of USDG to the address buys nothing: only a signed x402 payment does.

## If something goes wrong

- **The reply was lost, or the error is `PAYMENT_ERROR` or `PAYMENT_IN_PROGRESS`.** Send the same request with the same payment again. You get the same response and are charged once. Calling the wrapped `fetch` again signs a *new* payment, so for anything that has to survive a crash use `createKyroPayment`, save its result, and send its `headers` on every try.
- **`PAYMENTS_PAUSED`.** Kyro takes no new payment now. Nothing was charged, and nothing should be signed.
- **`REFUND_DUE`.** You were charged, and there will be no response. The operator pays it back by hand, to the wallet that paid.

What `valid` means: Kyro's paid signer made this response, and the chain shows the payment that it names. It does not show that nobody got a second response to the same payment.

## Licence

[MIT](LICENSE). It covers this package, and not the rest of Kyro's repository.
