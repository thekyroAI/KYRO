"use client";
import { type Info, useApi } from "@/lib/api";
import { FREE, NETWORK } from "@/lib/network";

/** Says "live" only while the API answers and takes payments, and on a test chain also where. */
export function LiveBadge() {
  const { data, error } = useApi<Info>("/v1/oracle/info", 60_000);
  // Not "live" before the API has said which chain it reads.
  if (FREE) {
    const up = data?.chain.id === NETWORK.chainId && !error;
    return <p className="live" role="status" data-live={up}>{up ? `Live on ${NETWORK.name}` : error ? "API not reachable" : NETWORK.name}</p>;
  }
  const live = Boolean(data?.payments.enforced) && !error;
  return <p className="live" role="status" data-live={live}>{live ? (NETWORK.test ? "x402 live on the test chain" : "x402 live") : error ? "x402 not reachable" : "x402"}</p>;
}
