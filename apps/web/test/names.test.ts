// What visitors and developers read says Kyro. The former name may stay only where an old payment or response needs it.
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

const ROOT = new URL("..", import.meta.url);
/** Never shown: where earlier versions of the website kept unfinished payments. Without them, those would be lost. */
const KEPT = ["canon:pending-payment", "canon:payment:"];

it("shows the former name nowhere on the website", () => {
  const files = ["app", "components", "lib", "public"].flatMap((folder) => (readdirSync(new URL(folder, ROOT), { recursive: true }) as string[]).map((name) => `${folder}/${name}`)).filter((name) => /\.(tsx?|css|json|svg|txt|webmanifest)$/.test(name));
  expect(files.length).toBeGreaterThan(30);
  const found = files.flatMap((name) => (readFileSync(new URL(name, ROOT), "utf8").match(/[\w@:/-]*canon(?!ical)[\w:/-]*/gi) ?? []).map((text) => [name, text]));
  expect(found).toEqual([["components/sandbox.tsx", KEPT[0]], ["lib/payments.ts", KEPT[1]]]);
});
