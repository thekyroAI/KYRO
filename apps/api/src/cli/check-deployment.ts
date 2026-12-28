/**
 * Checks a deployed free API on Robinhood Chain from outside, the way a stranger sees it. It only reads, and pays nothing.
 *
 *   pnpm --filter @kyro/api check:deployment <https://api…> <address of FREE_SIGNER_PRIVATE_KEY> [https://website…]
 *
 * RPC_URL is asked for the same facts, so that the API is not its own witness. Give the address from your own records, not
 * from the API.
 */
import { ROBINHOOD_CHAIN_ID, chainName, profileOf, useEnvironmentProxy } from "@kyro/core";
import { verifyCanonicalEnvelope } from "@kyro/core/verify";
import { createPublicClient, http, isAddress, isAddressEqual, parseAbi } from "viem";

const [base = "", signer = "", website] = process.argv.slice(2);
if (!URL.canParse(base) || !isAddress(signer)) {
  console.error("Usage: check:deployment <https://api...> <signer address> [https://website...]");
  process.exit(2);
}
if (process.env.OUTBOUND_USE_ENV_PROXY === "true") useEnvironmentProxy();
const profile = profileOf(ROBINHOOD_CHAIN_ID)!;
const client = createPublicClient({ transport: http(process.env.RPC_URL || profile.rpcUrl, { retryCount: 3 }) });
const feedAbi = parseAbi(["function getRoundData(uint80) view returns (uint80, int256, uint256, uint256, uint80)"]);

let failed = 0;
async function check(name: string, run: () => Promise<string>) {
  try {
    console.log(`ok    ${name}: ${await run()}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${(error as Error).message.split("\n")[0]}`);
  }
}
function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const ask = async (path: string, init: RequestInit = {}) => {
  const response = await fetch(new URL(path, base), { ...init, signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: response.status, headers: response.headers, body };
};
const post = (path: string, body: unknown) => ask(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A public endpoint is many servers, and not all of them know the newest block yet. */
const patiently = async <T,>(read: () => Promise<T>, attempts = 6): Promise<T> => {
  for (; ; attempts--)
    try {
      return await read();
    } catch (error) {
      if (attempts <= 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
};
const seen: any[] = [];
/** Every answer has to pass the same check that a customer would make. */
async function signed(answer: Awaited<ReturnType<typeof ask>>) {
  ensure(answer.status === 200, `HTTP ${answer.status}: ${JSON.stringify(answer.body?.error ?? "")}`);
  const result = await verifyCanonicalEnvelope(answer.body, signer);
  ensure(result.valid && !result.expired, `the signature is refused: ${result.reason ?? "expired"}`);
  ensure(answer.body.attestation.chainId === ROBINHOOD_CHAIN_ID, "signed for another chain");
  ensure(answer.body.attestation.paymentTransactionHash === null, "names a payment");
  seen.push(answer.body);
  return answer.body;
}

let block: bigint | null = null;
await check("chain, as RPC_URL sees it", async () => {
  ensure((await client.getChainId()) === ROBINHOOD_CHAIN_ID, "RPC_URL serves another chain");
  block = await client.getBlockNumber();
  return `${ROBINHOOD_CHAIN_ID} at block ${block}`;
});
await check("health", async () => {
  const { status, body } = await ask("/health");
  ensure(status === 200 && body.status === "ok", JSON.stringify(body));
  ensure(body.payments === "disabled", `payments are ${body.payments}`);
  ensure(body.rpc.providers, "there is no second RPC provider");
  if (block) {
    const apart = Number(BigInt(body.rpc.blockNumber) - block);
    ensure(Math.abs(apart) < 1200, `its block is ${apart} away from the one of RPC_URL`);
  }
  return `block ${body.rpc.blockNumber}, primary RPC ${body.rpc.providers.primary}, fallback ${body.rpc.providers.fallback}`;
});
await check("what it says about itself", async () => {
  const { body } = await ask("/v1/oracle/info");
  ensure(body.chain.id === ROBINHOOD_CHAIN_ID && body.chain.isMainnet && body.chain.name === chainName(ROBINHOOD_CHAIN_ID), "names another chain");
  ensure(isAddressEqual(body.signer.free, signer), `free answers are signed by ${body.signer.free}`);
  ensure(isAddressEqual(body.payments.asset.address, profile.usdg!), "names another USDG");
  ensure(!body.payments.enforced && !body.payments.payTo && !body.contracts.registry && !body.contracts.staking, "payments or contracts are set");
  return `free, no contracts, quotes from ${body.sources.quotes.join(", ")}`;
});
for (const [symbol, { feed }] of Object.entries(profile.equities))
  await check(`price of ${symbol}`, async () => {
    const { data, observedAt, isStale } = await signed(await ask(`/v1/quote?symbol=${symbol}`));
    ensure(isAddressEqual(data.feed, feed!), `comes from ${data.feed}`);
    // The very same round, from the contract itself.
    const [, price, , updatedAt] = await patiently(() => client.readContract({ address: feed!, abi: feedAbi, functionName: "getRoundData", args: [BigInt(data.roundId)] }));
    ensure(String(price) === data.price.units, `the contract says ${price} and the API ${data.price.units}`);
    ensure(Number(updatedAt) * 1000 === Date.parse(observedAt), "the contract has another time");
    return `${data.price.decimal} USD, as in the contract, from ${observedAt}${isStale ? ", and marked as stale" : ""}`;
  });
await check("DEX liquidity", async () => {
  const { data } = await signed(await ask(`/v1/dex/liquidity?token=${profile.weth}`));
  ensure(data.pools.length > 0 && isAddressEqual(data.pair.address, profile.usdg!), "no pools of WETH and USDG");
  return `${data.pools.length} pools at ${data.venues.filter((venue: any) => venue.status === "ok").length} of ${data.venues.length} venues`;
});
await check("wallet", async () => {
  const { data, sources } = await signed(await ask(`/v1/wallet/state?address=${profile.weth}`));
  const at = BigInt(sources[0].blockNumber);
  const balance = await patiently(() => client.getBalance({ address: profile.weth!, blockNumber: at }));
  ensure(String(balance) === data.native.balance.units, `the chain says ${balance} and the API ${data.native.balance.units}`);
  return `${data.native.balance.decimal} ETH at block ${at}, as on the chain`;
});
await check("transaction", async () => {
  const { transactions } = await client.getBlock({ blockNumber: (block ?? (await client.getBlockNumber())) - 50n });
  const hash = transactions.at(-1)!;
  const [{ data }, receipt] = await Promise.all([ask(`/v1/tx/decode?hash=${hash}`).then(signed), patiently(() => client.getTransactionReceipt({ hash }))]);
  ensure(JSON.stringify(data).includes(String(receipt.blockNumber)), "is in another block");
  return `${hash.slice(0, 10)}… in block ${receipt.blockNumber}`;
});
await check("document", async () => {
  const { data } = await signed(await post("/v1/normalize", { format: "json", template: "key_value", content: '{"revenue":"12.50"}' }));
  return `${JSON.stringify(data).length} characters, signed`;
});
await check("forgery", async () => {
  const [answer] = seen;
  ensure(answer, "there is no answer to change");
  const forged = structuredClone(answer);
  forged.data.price.units = "1";
  ensure(!(await verifyCanonicalEnvelope(forged, signer)).valid, "a changed price passes");
  ensure(!(await verifyCanonicalEnvelope(answer, `0x${"1".repeat(40)}`)).valid, "another signer passes");
  const [good, bad] = await Promise.all([answer, forged].map(async (envelope) => (await post("/v1/verify", { envelope, expectedSigner: signer })).body.signature.valid));
  ensure(good === true && bad === false, "/v1/verify does not tell them apart");
  return "a changed price and another signer are refused, here and by /v1/verify";
});
await check("errors", async () => {
  const cases: [string, number][] = [["/v1/quote?symbol=ZZZZ", 404], [`/v1/tx/decode?hash=0x${"0".repeat(63)}1`, 404], ["/v1/wallet/state?address=nonsense", 400], ["/v1/nothing", 404]];
  for (const [path, expected] of cases) {
    const { status, body } = await ask(path);
    ensure(status === expected && body.error?.code && !body.attestation, `${path} gives HTTP ${status}`);
  }
  return "are errors, and never a signed answer";
});
await check("receipts", async () => {
  const { body } = await ask("/v1/receipts?limit=100");
  const hashes = new Set(body.receipts.map((receipt: any) => receipt.payloadHash));
  ensure(seen.length > 0 && seen.every((answer) => hashes.has(answer.attestation.payloadHash)), "an answer from just now is missing");
  ensure(body.receipts.every((receipt: any) => receipt.payment.status === "not_paid"), "one names a payment");
  return `all ${seen.length} answers of this check are recorded`;
});
await check("limits", async () => {
  const { headers } = await ask("/v1/oracle/info");
  ensure(Number(headers.get("x-ratelimit-limit")) > 0, "there are none");
  return `${headers.get("x-ratelimit-remaining")} of ${headers.get("x-ratelimit-limit")} requests left. Ask from a second network too: its count has to be its own`;
});
if (website)
  await check("website", async () => {
    const response = await fetch(website, { signal: AbortSignal.timeout(30_000) });
    ensure(response.ok, `HTTP ${response.status}`);
    const { origin } = new URL(website);
    const allowed = (await ask("/v1/oracle/info", { headers: { origin } })).headers.get("access-control-allow-origin");
    ensure(allowed === origin, `the API does not let it in: CORS_ORIGINS has to contain ${origin}`);
    return "is up, and may ask the API";
  });
console.log(failed ? `\n${failed} checks failed` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
