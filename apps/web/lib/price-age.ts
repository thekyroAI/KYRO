import type { CanonicalEnvelope } from "@kyro/core/verify";

/** What Chainlink publishes about the feeds of the Stock Tokens. */
export const FEED_SCHEDULE = "The Chainlink feed updates when the price moves by 0.5%, or after 24 hours. It does not update while US markets are closed.";

/** For people, in whole minutes, hours or days, rounded down. */
export function ageOf(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1440)} days`;
}

export interface PriceAge { observedAt: string | null; schedule: string | null; closed: string | null }

/** When the price in a quote was set. Null for every other response. */
export function priceAge({ endpoint, observedAt, data, validation }: Pick<CanonicalEnvelope, "endpoint" | "observedAt" | "data" | "validation">): PriceAge | null {
  if (endpoint !== "/v1/quote") return null;
  const quote = data as { provider?: string; priceSource?: string; onchain?: { observedAt: string | null } | null; offchain?: { observedAt: string | null } | null };
  const isHybrid = quote.provider === "hybrid";
  const fromFeed = (isHybrid ? quote.priceSource : quote.provider) === "chainlink";
  return {
    // A hybrid response as a whole goes by its source that ages first, which are the pools and not the price.
    observedAt: isHybrid ? ((fromFeed ? quote.onchain : quote.offchain)?.observedAt ?? null) : observedAt,
    schedule: fromFeed ? FEED_SCHEDULE : null,
    closed: validation.warnings.find(({ code }) => code === "market_closed")?.message ?? null,
  };
}
