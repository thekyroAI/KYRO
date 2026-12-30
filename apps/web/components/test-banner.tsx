import { NETWORK } from "@/lib/network";

/** On every page of a test environment, and it cannot be closed. */
export function TestBanner() {
  if (!NETWORK.test) return null;
  return (
    <div className="test-banner" role="region" aria-label="Test environment">
      <strong>TEST ENVIRONMENT</strong>
      <span>This is {NETWORK.name}, not Robinhood Chain. Its prices, balances and USDG are test data without value. Signatures and payments work, on this chain only. Do not use a real wallet.</span>
    </div>
  );
}
