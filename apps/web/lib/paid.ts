import { FREE, NETWORK } from "./network";

/** The API that takes payments, apart from the free one behind the sandbox. All of this is public, and the API states the same in /v1/oracle/info. */
export const PAID_API = {
  url: "https://kyro-mainnet-pay-production.up.railway.app",
  payTo: "0x7025313D9E9944014330Fd26dBe4F65E213E6B4C",
  signer: "0xE12EFD8F9Bc47A063c63Efb04D4ef220b29C0406",
  usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  /** In USDG. */
  price: "0.01",
} as const;

export const OFFERS = [
  { name: "Wallet lookup", path: "/v1/wallet/state", tool: "kyro_wallet_state", text: "ETH, USDG, WETH, Stock Token and other ERC-20 balances of an address, all read at one block." },
  { name: "Transaction lookup", path: "/v1/tx/decode", tool: "kyro_tx_decode", text: "Status, fee, decoded call, token transfers and events of a transaction." },
  { name: "Normalize", path: "/v1/normalize", tool: "kyro_normalize", text: "JSON, CSV, XML, SQL, RSS, Atom and SEC EDGAR documents as clean, typed records." },
] as const;

/** Paths that the mainnet website does not present: data that Kyro does not offer there, and the list of keepers, which it does not have. */
const NOT_OFFERED = ["/v1/quote", "/v1/dex/liquidity", "/v1/operators"];
export const isOffered = (path: string) => !FREE || !NOT_OFFERED.includes(path);
export const paidPrice = (path: string) => (OFFERS.some((offer) => offer.path === path) ? `$${PAID_API.price}` : null);

/** The version of the npm package that these pages describe. */
const PACKAGE_VERSION = "0.1.1";
export const PACKAGE_URL = `https://www.npmjs.com/package/kyro-x402/v/${PACKAGE_VERSION}`;
export const paidInstall = `npm install kyro-x402@${PACKAGE_VERSION} @x402/fetch viem`;
export const paidExample = `import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { USDG, kyroExactScheme, verifyDirectResponse } from "kyro-x402";
import { createPublicClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// What you agree to. Keep it in your own configuration,
// and never take it from a response.
const api = "${PAID_API.url}";
const payTo = "${PAID_API.payTo}";
const signer = "${PAID_API.signer}";
const network = "eip155:${NETWORK.chainId}";

const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY);
const client = new x402Client()
  .setSpendControls({ allowedAssets: [
    { network, asset: USDG, maxAmountPerPayment: "10000" },
  ] })
  .register(network, kyroExactScheme(account, {
    // The most is ${PAID_API.price} USDG for each call.
    chainId: ${NETWORK.chainId}, asset: USDG, maxAmount: 10_000n, payTo, api,
  }));
const pay = wrapFetchWithPayment(fetch, client);

const response = await pay(api + "/v1/wallet/state?address=0x…");
if (!response.ok) throw new Error(await response.text());
const envelope = await response.json();

// Check the signature, and the payment at your own provider.
const chain = createPublicClient({ transport: http(process.env.RPC_URL) });
const check = await verifyDirectResponse(envelope, chain, {
  chainId: ${NETWORK.chainId}, asset: USDG, payTo, signer, payer: account.address,
});
if (check.status !== "valid" || check.expired)
  throw new Error(check.reason ?? "expired");
console.log(envelope.data);`;
