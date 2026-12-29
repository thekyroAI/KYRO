# kyro-x402

Pays [Kyro](https://kyroai.xyz) with USDG on Robinhood Chain, through an ordinary x402 v2 client, and checks what comes back.

> **Kyro takes no payments on mainnet yet.** The API at kyroai.xyz is free and read-only, so there is nothing to pay for with this package today. `KYRO_API`, `KYRO_RECEIVING_WALLET` and `KYRO_PAID_SIGNER` below stand for values that Kyro will announce when paid calls start. Do not send USDG to an address that somebody else gives you for them.

Kyro needs its own `exact` scheme, because the payment's nonce has to commit to a secret of yours. Only whoever has that secret can fetch the response. The scheme that comes with the x402 library picks a random nonce, and Kyro refuses it without a charge.

```ts
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { USDG, kyroExactScheme, verifyDirectResponse } from "kyro-x402";

const network = "eip155:4663";
// From the operator, over a way that you trust. Never from a response.
const limits = { chainId: 4663, asset: USDG, maxAmount: 20_000n, payTo: KYRO_RECEIVING_WALLET, api: KYRO_API };

const client = new x402Client()
  .setSpendControls({ allowedAssets: [{ network, asset: USDG, maxAmountPerPayment: "20000" }] })
  .register(network, kyroExactScheme(account, limits));
const response = await wrapFetchWithPayment(fetch, client)(`${KYRO_API}/v1/wallet/state?address=0x…`);

const check = await verifyDirectResponse(await response.json(), publicClient, {
  chainId: 4663, asset: USDG, payTo: KYRO_RECEIVING_WALLET, signer: KYRO_PAID_SIGNER, payer: account.address,
});
if (check.status !== "valid" || check.expired) throw new Error(check.reason ?? "expired");
```

`publicClient` is viem's, at your own provider of the chain.

## If something goes wrong

- **The reply was lost, or the error is `PAYMENT_ERROR` or `PAYMENT_IN_PROGRESS`.** Send the same request with the same payment again. You get the same response and are charged once. Calling the wrapped `fetch` again signs a *new* payment, so for anything that has to survive a crash use `createKyroPayment`, save its result, and send its `headers` on every try.
- **`PAYMENTS_PAUSED`.** Kyro takes no new payment now. Nothing was charged, and nothing should be signed.
- **`REFUND_DUE`.** You were charged, and there will be no response. The operator pays it back by hand, to the wallet that paid.

What `valid` means: Kyro's paid signer made this response, and the chain shows the payment that it names. It does not show that nobody got a second response to the same payment.

## Licence

[MIT](LICENSE). It covers this package, and not the rest of Kyro's repository.
