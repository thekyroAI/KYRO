"use client";
import { API_URL, useApi } from "@/lib/api";
import { FREE } from "@/lib/network";
import { isOffered, paidPrice } from "@/lib/paid";

type Spec = { paths: Record<string, Record<string, { operationId?: string; description?: string; "x-price-usdg"?: string }>> };

export function ToolList() {
  const { data, error } = useApi<Spec>("/openapi.json");
  if (error) return <p className="notice bad">{error.message}</p>;
  if (!data) return <p className="muted">Loading tools from {API_URL}…</p>;
  const tools = Object.entries(data.paths).filter(([path]) => isOffered(path)).flatMap(([path, methods]) => Object.values(methods).map((op) => ({ ...op, paid: paidPrice(path) }))).filter((op) => op.operationId);
  tools.push({ operationId: "kyro_oracle_info", paid: null, description: FREE ? "Signer address, signing scheme, limits and configured data sources." : "Signer address, signing scheme, prices, payment terms, access tiers and configured data sources." });
  return (
    <div className="card scroll" role="region" aria-label="Tools" tabIndex={0}><table><thead><tr><th>Tool</th><th>What it does</th><th className="num">{FREE ? "Paid API" : "Price"}</th></tr></thead><tbody>
      {tools.map((t) => <tr key={t.operationId}><td className="mono">{t.operationId}</td><td className="wraps">{t.description?.replaceAll("`", "")}</td><td className="num">{FREE ? t.paid ?? "Free" : t["x-price-usdg"] ? `${t["x-price-usdg"]} USDG` : "Free"}</td></tr>)}
    </tbody></table></div>
  );
}
