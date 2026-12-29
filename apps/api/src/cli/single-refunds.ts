/**
 * Paid calls that were never answered, and their refunds, for X402_MODE=single-operator: see docs/SINGLE-OPERATOR.md. It
 * holds no key and sends nothing. Needs DATABASE_URL, RPC_URL, CHAIN_ID, X402_MODE and X402_PAY_TO.
 *
 *   single-refunds                       list payments that came in and have no response
 *   single-refunds close <payment id>    give up the response, so that the payment can be refunded
 *   single-refunds prepare <payment id>  check it against the chain, and print the transfer to make by hand
 *   single-refunds sent <payment id> <transaction hash>   record the transfer, once a finalized block shows it
 *   single-refunds unexplained <first block>   list transfers to the receiving wallet that no payment on record explains
 */
import { amountFromUnits, createChain, useEnvironmentProxy } from "@kyro/core";
import type { Hex } from "viem";
import { loadConfig } from "../config.js";
import { openStore } from "../db/store.js";
import { Refunds } from "../refunds.js";
import { SingleRefunds } from "../single-refunds.js";

const config = loadConfig({ ...process.env, X402_ENFORCE: "false" });
if (config.env.OUTBOUND_USE_ENV_PROXY) useEnvironmentProxy();
const [command = "list", id = "", value = ""] = process.argv.slice(2).filter((arg) => arg !== "--");
const print = (data: unknown) => console.log(JSON.stringify(data, null, 2));
const usdg = (units: string) => amountFromUnits(BigInt(units), 6).decimal;

const store = await openStore(config.env.DATABASE_URL, { readOnly: true });
try {
  const chain = createChain(config.chain);
  const refunds = new SingleRefunds(config, chain, store);
  if (command === "list") {
    const rows = await refunds.report();
    if (!rows.length) console.log("Every payment that came in was answered.");
    for (const { units, ...row } of rows) print({ ...row, amountUsdg: usdg(units) });
  } else if (command === "close" && id) {
    await refunds.close(id);
    console.log("Given up. The running API marks it as refund_due within a minute, unless it answers first. Then run `prepare`.");
  } else if (command === "prepare" && id) {
    const { units, ...rest } = await refunds.prepare(id);
    print({ ...rest, units, amountUsdg: usdg(units), then: `single-refunds sent ${id} <transaction hash>` });
  } else if (command === "sent" && /^0x[0-9a-fA-F]{64}$/.test(value)) print(await refunds.sent(id, value as Hex));
  else if (command === "unexplained" && /^\d+$/.test(id) && config.env.X402_PAY_TO) {
    const none = { current: null, refund: () => null, refunds: [], vaults: [], wallets: [] };
    print(await new Refunds(config, chain, store, async () => [], none).unexplained(config.env.X402_PAY_TO, BigInt(id)));
  } else throw new Error("Usage: single-refunds [list | close <id> | prepare <id> | sent <id> <transaction hash> | unexplained <first block>]");
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await store.close();
}
