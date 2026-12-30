import type { Metadata } from "next";
import { ApiReference } from "@/components/api-reference";
import { Code } from "@/components/code";
import { PageHead } from "@/components/page-head";
import { FREE, NETWORK } from "@/lib/network";
import { OFFERS, PACKAGE_URL, PAID_API, paidExample, paidInstall } from "@/lib/paid";

// Not from lib/api, which is for the browser.
const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/$/, "");

export const metadata: Metadata = { title: "API Docs" };

const ENVELOPE = `{
  "schemaVersion": "kyro.v1",
  "endpoint": "/v1/quote",
  "sourceType": "web | onchain | inline | mixed",
  "request": { … },       // the request this answers
  "sources": [ … ],       // where, when, latency, block or content hash
  "observedAt": "…", "maxAgeSeconds": 86400, "isStale": false,
  "data": { … },          // the normalized result
  "validation": { "status": "passed", "checks": [ … ], "warnings": [ … ] },
  "attestation": {
    "chainId": ${NETWORK.chainId}, "signer": "0x…",
    "payloadHash": "0x…", // keccak256 of the RFC 8785 form of everything above
    "nonce": "0x…",
    "paymentTransactionHash": "0x…", "paymentAuthorizationNonce": "0x…", // null if free
    "issuedAt": "…", "expiresAt": "…",
    "signature": "0x…"    // EIP-712
  },
  "release": { … }        // paid responses only: what shows that this one counts
}`;
/** Neither API of the mainnet website has keepers, so there is no release. */
const FREE_ENVELOPE = ENVELOPE.replace('"/v1/quote"', '"/v1/wallet/state"').replace(/,\n {2}"release".*/, "");
const FREE_VERIFY = `import { ReplayGuard, verifyCanonicalEnvelope } from "@kyro/core/verify";

const check = await verifyCanonicalEnvelope(envelope, SIGNER); // the signer from your own configuration
if (!check.valid) throw new Error(check.reason);
if (check.expired) throw new Error("too old to act on"); // authentic, but past expiresAt
if (!replayGuard.accept(envelope)) throw new Error("already used");`;
const VERIFY = `import { followLists, verifyPaidResponse } from "@kyro/core/register";
import { ReplayGuard } from "@kyro/core/verify";

const { lists } = await (await fetch(API_URL + "/v1/operators")).json();
const rules = await followLists(TRUSTED_LIST, lists);   // { version, hash } from your own configuration
const check = await verifyPaidResponse(envelope, { rules, client, payer, endpoint }); // client: your own viem client
if (check.status !== "valid") throw new Error(check.reason); // "invalid", or "payment not verified"
if (check.expired) throw new Error("too old to act on"); // authentic, but past expiresAt
if (!replayGuard.accept(envelope)) throw new Error("already used");`;
const ACCESS = `const timestamp = Math.floor(Date.now() / 1000);
const signature = await account.signTypedData({
  domain: { name: "KYRO Access", version: "1", chainId: ${NETWORK.chainId} },
  types: { AccessRequest: [
    { name: "wallet", type: "address" },
    { name: "audience", type: "string" },   // this API's public URL
    { name: "timestamp", type: "uint64" },
  ] },
  primaryType: "AccessRequest",
  message: { wallet: account.address, audience: API_URL, timestamp: BigInt(timestamp) },
});
// Headers: x-kyro-wallet, x-kyro-timestamp, x-kyro-signature`;

function PaymentStates() {
  return (
      <div className="card scroll" role="region" aria-label="Payment states" tabIndex={0}><table><thead><tr><th>payment.status</th><th>Meaning</th><th>What to do</th></tr></thead><tbody>
        {[["not_submitted", "Kyro has not submitted it. It can still be used until it expires.", "Repeat the request with the same payment. Sign another only if the answer is a 402."], ["may_be_charged", "It is not certain yet, or could not be checked.", "Repeat the request with the same payment. Do not sign another."], ["charged_not_final", "It was charged, and a reorganization could still undo that.", "Repeat the request with the same payment. Do not sign another."], ["charged_final", "It was charged, for good.", "Repeat the request with the same payment, unless the error is RESPONSE_EXPIRED or REFUND_DUE."], ["never_charged_final", "It was not charged and never will be. A finalized block shows it.", "Sign a new payment if you still want the data."]].map(([status, meaning, todo]) => <tr key={status}><td className="mono">{status}</td><td className="wraps">{meaning}</td><td className="wraps">{todo}</td></tr>)}
      </tbody></table></div>
  );
}

export default function Page() {
  return (
    <>
      <PageHead title="API documentation">{FREE ? "Three" : "Five"} data endpoints return signed envelopes. Everything else is free and unsigned.{NETWORK.test && ` This is a test environment: every example here is for ${NETWORK.name}.`}</PageHead>
      <div className="wrap page">
        <div className="doc">
          <nav className="toc" aria-label="On this page"><a href="#endpoints">Endpoints</a><a href="#envelope">Envelope</a><a href="#verify">Verification</a><a href="#payment">{FREE ? "Paid API" : "Payment"}</a>{!FREE && <a href="#access">Access tiers</a>}<a href="#errors">Errors</a></nav>
          <div className="stack wide">
            <section id="endpoints" className="stack"><h2>Endpoints</h2><ApiReference part="endpoints" /></section>
            <section id="envelope" className="stack">
              <h2>Envelope</h2>
              <p>Prices, balances and other quantities are exact decimal strings. Token amounts also give integer <code>units</code> and <code>decimals</code>. JSON numbers are used only for small integers.</p>
              <Code text={FREE ? FREE_ENVELOPE : ENVELOPE} lang="json" label="envelope outline" />
            </section>
            <section id="verify" className="stack">
              <h2>Verification</h2>
              {FREE ? <>
              <p>Each response has one signature. Check it against the signer in your own configuration, and never against the one that the response names.</p>
              <p>For a response of the free API, use <code>verifyCanonicalEnvelope</code> from <code>@kyro/core/verify</code>, a package in <a className="link" href="https://github.com/thekyroAI/kyro">Kyro&apos;s repository</a>. For one that you paid for, use <code>verifyDirectResponse</code> from <a className="link" href={PACKAGE_URL}>kyro-x402</a>, which also looks up your payment on the chain.</p>
              <p>To check a signature without this package, follow the steps in <a className="link" href={`${PAID_API.url}/llms.txt`}>llms.txt</a>.</p>
              <Code text={FREE_VERIFY} lang="ts" label="verification example" />
              <p>A valid signature proves that Kyro released exactly this response. It does not prove that the source was right.</p>
              </> : <>
              <p>A paid response counts only if the API, the payment checker and two keepers all signed it, if your own provider of the chain shows the payment, and if the response is in the public register. Whose signatures count follows from the list of operators in your own configuration, never from the response that you are checking.</p>
              <p>Without a connection to the chain the answer is <code>payment not verified</code>, and never <code>valid</code>. A response that nobody paid for has null payment fields and one signature, by another key: check that one with <code>verifyCanonicalEnvelope</code> from <code>@kyro/core/verify</code>. If you paid, do not accept it.</p>
              <p className="muted">Responses in formats older than <code>kyro.v1</code> can still have their signatures checked with <code>@kyro/core/legacy</code>, which proves less. Kyro makes no new ones.</p>
              <p>To check a signature without this package, follow the steps in <a className="link" href={`${API_URL}/llms.txt`}>llms.txt</a>. Take exactly <code>attestation</code> and <code>release</code> out before you hash the rest.</p>
              <Code text={VERIFY} lang="ts" label="verification example" />
              <p>Three separate things can be proven, and none stands in for another:</p>
              <ol className="steps">
                <li><strong>Signatures.</strong> Kyro released this exact response. They do not prove that the source was right.</li>
                <li><strong>Payment.</strong> A USDG transfer paid for the call. The response names the transaction, but only the chain proves it.</li>
                <li><strong>Checkpoint proof.</strong> The receipt was included in a Merkle root committed to the registry.</li>
              </ol>
              </>}
            </section>
            {FREE ? <section id="payment" className="stack">
              <div><span className="badge">Early access</span></div>
              <h2>Paid API</h2>
              <p>Pay for each request in USDG on Robinhood Chain, with x402 version 2 and its <code>exact</code> scheme. There is no account, no API key and no subscription.</p>
              <div className="card scroll" role="region" aria-label="Prices" tabIndex={0}><table><thead><tr><th>Request</th><th>Endpoint</th><th className="num">Price</th></tr></thead><tbody>
                {OFFERS.map(({ name, path }) => <tr key={path}><td>{name}</td><td className="mono">{path}</td><td className="num">${PAID_API.price}</td></tr>)}
              </tbody></table></div>
              <dl className="facts">
                <dt>API</dt><dd className="mono">{PAID_API.url}</dd>
                <dt>Pay to</dt><dd className="mono">{PAID_API.payTo}</dd>
                <dt>Signer, paid responses</dt><dd className="mono">{PAID_API.signer}</dd>
                <dt>USDG</dt><dd className="mono">{PAID_API.usdg}</dd>
              </dl>
              <p>An unpaid request gets a 402 response with the price and the terms. Sign them with <a className="link" href={PACKAGE_URL}>kyro-x402</a> and send the same request again. A plain transfer to the address above buys nothing: only a signed x402 payment does.</p>
              <Code text={paidInstall} lang="sh" label="install" />
              <Code text={paidExample} lang="ts" label="x402 example" />
              <p>Kyro submits your payment only once it has a response for you, and pays the gas. If the reply is lost, send the same request with the same payment again, for up to 30 days: you get the same response and are charged once. Calling <code>pay</code> again signs a new payment, so for anything that has to survive a crash use <code>createKyroPayment</code>, save its result, and send its headers on every try.</p>
              <p>If you were charged and Kyro cannot deliver a response, it refunds the wallet that paid. Refunds are sent by hand.</p>
              <p>During early access a daily limit applies to all payments together. When it is reached, the API answers <code>PAYMENTS_PAUSED</code> and asks for no payment.</p>
              <p>Every error about a request with a payment has a <code>payment</code> field. Its <code>status</code> says what the chain shows, whatever the error is:</p>
              <PaymentStates />
            </section> : <><section id="payment" className="stack">
              <h2>Payment</h2>
              <p>Paid calls use x402 version 2 with the <code>exact</code> scheme and USDG. An unpaid request gets a 402 response with terms in the <code>PAYMENT-REQUIRED</code> header. Sign them with <code>createKyroPayment</code> from <code>@kyro/core/pay</code>, and retry with <code>PAYMENT-SIGNATURE</code> and <code>X-Kyro-Retrieval-Nonce</code>. The response then includes <code>PAYMENT-RESPONSE</code> with the transaction hash.</p>
              <p>The retrieval nonce is a random 32-byte secret that you make for each payment: <code>0x</code> and 64 lowercase hex digits. Over MCP it goes in <code>_meta["kyro/retrieval-nonce"]</code>. The nonce of the payment itself is made from this secret and from the deployment named in the terms, so a payment with a random one is refused before it is submitted. For the standard x402 client, <code>kyroExactScheme</code> from the same package makes the right one, and sends the secret inside the payment instead of in a header. Payments are public onchain, so this secret is what proves that a response is yours.</p>
              <p>Kyro submits your payment only after the exact response has been saved. If the reply is lost, repeat the same request with the same payment and nonce, for up to 30 days. You get the same bytes, and the token accepts a payment only once.</p>
              <p>Every error about a request with a payment has a <code>payment</code> field. Its <code>status</code> says what the chain shows, whatever the error is:</p>
              <PaymentStates />
              <p>The details are only for a request that proves to come from the payer. Any other request about a payment on record gets <code>may_be_charged</code>. Keep a payment and its nonce until you have the response or the status is <code>never_charged_final</code>.</p>
            </section>
            <section id="access" className="stack">
              <h2>Access tiers</h2>
              <p>Staking raises your rate limit and lowers prices. Prove control of the staking wallet by signing a request that is valid for five minutes.</p>
              <ApiReference part="tiers" />
              <p>Limits and queue priority apply within one API instance. If the operator runs several, a busy instance does not see requests waiting at another.</p>
              <Code text={ACCESS} lang="ts" label="access example" />
            </section></>}
            <section id="errors" className="stack">
              <h2>Errors</h2>
              <p>Errors look like <code>{`{"error": {"code": "…", "message": "…"}}`}</code>. If a source is down or not configured, you get an error and never a substitute value.</p>
              <div className="card scroll" role="region" aria-label="Error codes" tabIndex={0}><table><thead><tr><th>Code</th><th>HTTP</th><th>Meaning</th></tr></thead><tbody>
                {[["INVALID_REQUEST", 400, "The input is wrong."], ["UNAUTHORIZED", 401, "The access signature or origin was rejected."], ["NOT_FOUND", 404, "The source has no such item."], ["PAYMENT_MISMATCH", 403, "The payment belongs to another request or another retrieval nonce."], ["NONCE_REUSED", 409, "The X-Kyro-Nonce was used before."], ["PAYMENT_IN_PROGRESS", 409, "Another request is working on this payment. Retry with the same payment."], ["PAYMENT_HELD", 409, "The payment waits for the operator. Do not sign another."], ["RESPONSE_EXPIRED", 410, "The response was signed, but is no longer kept."], ["REFUND_DUE", 410, "No response was signed for this payment. The operator refunds it by hand."], ["PAYMENTS_PAUSED", 503, "Kyro takes no new payment now. Nothing was charged. Try again later."], ["PARSE_FAILED", 422, "The document does not match its format."], ["RATE_LIMITED", 429, FREE ? "Too many requests. Wait a minute." : "Wait, or stake for a higher limit."], ["OVERLOADED", 503, "The service is busy. Retry shortly."], ["SOURCE_NOT_CONFIGURED", 501, "The operator has not set up this source."], ["UPSTREAM_INVALID", 502, "A source answered with something that failed Kyro's checks."], ["PAYMENT_ERROR", 502, "The payment is not complete, or was not accepted. Retry with the same payment and retrieval nonce."], ["UPSTREAM_UNAVAILABLE", 503, "A source could not be reached."]].filter(([code]) => FREE || code !== "PAYMENTS_PAUSED").map(([code, http, meaning]) => <tr key={code}><td className="mono">{code}</td><td>{http}</td><td className="wraps">{meaning}</td></tr>)}
              </tbody></table></div>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
