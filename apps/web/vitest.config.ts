import { defineConfig } from "vitest/config";

// A page is always built for one chain, and says no chain by itself. These tests are about the page for Robinhood Chain, and ask nothing of it.
export default defineConfig({ test: { env: { NEXT_PUBLIC_CHAIN_ID: "4663" } } });
