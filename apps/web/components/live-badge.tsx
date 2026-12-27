"use client";
import { type Info, useApi } from "@/lib/api";

/** Says "live" only while the API answers and takes payments. The MCP server is part of the API. */
export function LiveBadge() {
  const { data, error } = useApi<Info>("/v1/oracle/info", 60_000);
  const live = Boolean(data?.payments.enforced) && !error;
  return <p className="live" role="status" data-live={live}>{live ? "x402 + MCP live" : error ? "x402 + MCP not reachable" : "x402 + MCP"}</p>;
}
