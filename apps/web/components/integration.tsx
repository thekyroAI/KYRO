"use client";
import { API_URL } from "@/lib/api";
import { FREE, NETWORK } from "@/lib/network";
import { PAID_API, paidExample, paidInstall } from "@/lib/paid";
import { Code } from "./code";

const USDG = NETWORK.usdg ?? "0x…";
export const mcpConfig = JSON.stringify({ mcpServers: { kyro: { type: "http", url: `${API_URL}/mcp` } } }, null, 2);
export const cliConfig = `claude mcp add --transport http kyro ${API_URL}/mcp`;
export const curlExample = `# 1. Ask. The answer is a 402, with the price and the terms.
curl -i "${API_URL}/v1/quote?symbol=AAPL"

# 2. Sign the terms with the code below, and ask again with both headers.
curl -i "${API_URL}/v1/quote?symbol=AAPL" \\
  -H "PAYMENT-SIGNATURE: $PAYMENT" \\
  -H "X-Kyro-Retrieval-Nonce: $RETRIEVAL_NONCE"`;
export const x402Example = `import { kyroExactScheme } from "@kyro/core/pay";
import { x402Client } from "@x402/core/client";
import { x402HTTPClient } from "@x402/core/http";
import { privateKeyToAccount } from "viem/accounts";

const url = "${API_URL}/v1/quote?symbol=AAPL";
const network = "eip155:${NETWORK.chainId}";
const usdg = "${USDG}";
// What you agree to, from your own configuration and not from the terms.
// The most is 0.01 USDG for each call.
const limits = {
  chainId: ${NETWORK.chainId}, asset: usdg,
  maxAmount: 10_000n, payTo: process.env.KYRO_VAULT,
};
const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY);
const client = new x402HTTPClient(new x402Client()
  .setSpendControls({ allowedAssets: [
    { network, asset: usdg, maxAmountPerPayment: "10000" },
  ] })
  .register(network, kyroExactScheme(account, limits)));

const unpaid = await fetch(url);
const terms = client.getPaymentRequiredResponse(
  (name) => unpaid.headers.get(name));
const payment = await client.createPaymentPayload(terms);
const headers = client.encodePaymentSignatureHeader(payment);
// Keep url and headers until you have the response. The same ones
// bring the same response, and are never charged twice.
const response = await fetch(url, { headers });
if (!response.ok) throw new Error(await response.text());
const envelope = await response.json();
// Now check it before you use it. See "Verification" in the API docs.
console.log(envelope.data.price.decimal);`;

const freeCurl = `curl "${API_URL}/v1/wallet/state?address=${PAID_API.payTo}"`;
export function Integration() {
  if (FREE)
    return (
      <div className="pair">
        <div className="stack">
          <h3>Start with the free API</h3>
          <p>Works with any MCP client that supports Streamable HTTP. No key and no account is needed.</p>
          <Code text={mcpConfig} lang="json" label="MCP configuration" />
          <p>Or add it to Claude Code:</p>
          <Code text={cliConfig} lang="sh" label="Claude Code command" />
          <p>Or call it over REST:</p>
          <Code text={freeCurl} lang="sh" label="curl example" />
        </div>
        <div className="stack">
          <h3>Pay per request with x402</h3>
          <p>In early access: ${PAID_API.price} in USDG on Robinhood Chain for each request. You sign, and Kyro submits the payment, so you need no ETH for gas.</p>
          <Code text={paidInstall} lang="sh" label="install" />
          <Code text={paidExample} lang="ts" label="x402 example" />
        </div>
      </div>
    );
  return (
    <div className="pair">
      <div className="stack">
        <h3>MCP client configuration</h3>
        <p>Works with any client that supports Streamable HTTP. No key is needed.</p>
        <Code text={mcpConfig} lang="json" label="MCP configuration" />
        <p>Or add it to Claude Code:</p>
        <Code text={cliConfig} lang="sh" label="Claude Code command" />
        <h3>x402 with curl</h3>
        <p>Without a payment the API answers with its terms, so you can try the first command now.</p>
        <Code text={curlExample} lang="sh" label="curl example" />
      </div>
      <div className="stack">
        <h3>Pay per call with x402</h3>
        <p>This is the standard x402 client with Kyro&apos;s payment scheme. The scheme that comes with the library does not work here: its payments cannot show who asks, so Kyro refuses them before any money moves. The package <code>@kyro/core</code> is in the repository, and not on npm yet.</p>
        <Code text={x402Example} lang="ts" label="x402 example" />
      </div>
    </div>
  );
}
