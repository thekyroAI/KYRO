import type { Metadata } from "next";
import { Code } from "@/components/code";
import { Integration } from "@/components/integration";
import { PageHead } from "@/components/page-head";
import { ToolList } from "@/components/tool-list";
import { FREE } from "@/lib/network";
import { PAID_API } from "@/lib/paid";

export const metadata: Metadata = { title: "MCP" };

const PAYMENT = `const call = { name: "kyro_stock_quote", arguments: { symbol: "AAPL" } };
let result = await mcp.callTool(call);

if (result.isError && result.structuredContent?.x402Version) {
  // structuredContent holds the same terms as a REST 402 response.
  // createKyroPayment is in @kyro/core/pay. limits: the chain, the token, the vault and the most you will pay.
  const { payload, retrievalNonce } = await createKyroPayment(result.structuredContent, account, limits);
  // Save call, payload and retrievalNonce here, and repeat exactly this call if there is no answer or an error.
  // An error says in payment.status what became of the payment. Do not sign another unless it is never_charged_final.
  result = await mcp.callTool({ ...call, _meta: { "x402/payment": payload, "kyro/retrieval-nonce": retrievalNonce } });
}
// Then check it with verifyPaidResponse, as in the example above.
const envelope = result.structuredContent;`;

const PAID_CONFIG = `claude mcp add --transport http kyro-paid ${PAID_API.url}/mcp`;
const PAID_CALL = `import { USDG, createKyroPayment } from "kyro-x402";

const limits = {
  chainId: 4663, asset: USDG, maxAmount: 10_000n,
  payTo: "${PAID_API.payTo}",
  api: "${PAID_API.url}",
};
const call = { name: "kyro_wallet_state", arguments: { address: "0x…" } };
let result = await mcp.callTool(call);

if (result.isError && result.structuredContent?.x402Version) {
  // structuredContent holds the same terms as a REST 402 response.
  const { payload, retrievalNonce } = await createKyroPayment(result.structuredContent, account, limits);
  // Save call, payload and retrievalNonce here, and repeat exactly this call if there is no answer or an error.
  // An error says in payment.status what became of the payment. Do not sign another unless it is never_charged_final.
  result = await mcp.callTool({ ...call, _meta: { "x402/payment": payload, "kyro/retrieval-nonce": retrievalNonce } });
}
// Then check it with verifyDirectResponse, as in the example above.
const envelope = result.structuredContent;`;

export default function Page() {
  return (
    <>
      <PageHead title="MCP server">{FREE ? "Kyro's tools" : "Seven tools"} over Streamable HTTP. They run the same code as the REST API and return the same signed envelopes.</PageHead>
      <div className="wrap page">
        <section><div className="head"><h2>Connect your agent</h2></div><Integration /></section>
        <section className="section" style={{ paddingBottom: 0 }}><div className="head"><h2>Tools</h2></div><ToolList /></section>
        {FREE ? <section className="section stack" style={{ paddingBottom: 0 }}>
          <h2>Paying from an MCP client</h2>
          <p>The paid API has its own MCP server. A tool that needs payment returns its terms as an error result. Sign them and call the tool again.</p>
          <Code text={PAID_CONFIG} lang="sh" label="Claude Code command" />
          <Code text={PAID_CALL} lang="ts" label="MCP payment example" />
        </section> : <section className="section stack" style={{ paddingBottom: 0 }}>
          <h2>Paying from an MCP client</h2>
          <p>A tool that needs payment returns its terms as an error result. Sign them and call the tool again.</p>
          <Code text={PAYMENT} lang="ts" label="MCP payment example" />
        </section>}
      </div>
    </>
  );
}
