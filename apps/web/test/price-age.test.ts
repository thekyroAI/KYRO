import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FEED_SCHEDULE, ageOf, priceAge } from "../lib/price-age";

const text = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const quote = (data: object, warnings: { code: string; message: string; field: null }[] = []) => ({ endpoint: "/v1/quote", observedAt: "2026-12-28T14:42:30.000Z", data, validation: { status: "passed", checks: [], warnings } }) as unknown as Parameters<typeof priceAge>[0];

it("says how old a price is, and never makes it younger than an hour or a day less", () => {
  const now = Date.parse("2026-12-29T08:01:00Z");
  const ages = { "2026-12-29T08:00:30Z": "less than a minute", "2026-12-29T07:22:15Z": "38 min", "2026-12-28T14:42:30Z": "17 h", "2026-12-27T08:02:00Z": "47 h", "2026-12-24T18:18:00Z": "4 days", "2026-12-29T08:05:00Z": "less than a minute" };
  for (const [iso, age] of Object.entries(ages)) expect(ageOf(iso, now), iso).toBe(age);
});

it("takes the time of the price, also from a response that names several sources, and says when the feed updates", () => {
  expect(priceAge(quote({ provider: "chainlink" }))).toEqual({ observedAt: "2026-12-28T14:42:30.000Z", schedule: FEED_SCHEDULE, closed: null });
  const [onchain, offchain] = [{ observedAt: "2026-12-27T00:00:00.000Z" }, { observedAt: "2026-12-26T00:00:00.000Z" }];
  expect(priceAge(quote({ provider: "hybrid", priceSource: "chainlink", onchain, offchain }))).toMatchObject({ observedAt: onchain.observedAt, schedule: FEED_SCHEDULE });
  expect(priceAge(quote({ provider: "hybrid", priceSource: "finnhub", onchain: null, offchain }))).toMatchObject({ observedAt: offchain.observedAt, schedule: null });
  expect(priceAge(quote({ provider: "finnhub" }))?.schedule).toBeNull();
  expect(priceAge(quote({ provider: "chainlink" }, [{ code: "market_closed", message: "Closed", field: null }]))?.closed).toBe("Closed");
  expect(priceAge({ ...quote({}), endpoint: "/v1/wallet/state" })).toBeNull();
});

it("says in the footer that Kyro belongs to neither Robinhood nor Chainlink", () => expect(text("../app/layout.tsx")).toContain("It is not affiliated with Robinhood or Chainlink."));
