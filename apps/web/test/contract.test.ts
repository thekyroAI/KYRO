import { readFileSync } from "node:fs";
import { isAddress } from "viem";
import { expect, it } from "vitest";
import { KYRO_CONTRACT } from "../lib/contract";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

it("the official contract address is whole, and is on the homepage and in the footer", () => {
  expect(KYRO_CONTRACT).toBe("0x134a4c8b1c068ae8d712846d02d6f1e7fc07a790");
  expect(isAddress(KYRO_CONTRACT)).toBe(true);
  for (const page of ["app/page.tsx", "app/layout.tsx"]) expect(read(page)).toContain("<ContractAddress />");
});
