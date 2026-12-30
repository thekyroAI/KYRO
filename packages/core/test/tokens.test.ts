import { type Hex, concatHex, createPublicClient, custom, encodeAbiParameters, numberToHex, pad, parseAbiParameters, size, stringToHex, toFunctionSelector } from "viem";
import { describe, expect, it } from "vitest";
import type { ChainContext } from "../src/chain/config.js";
import { tokenInfo } from "../src/chain/tokens.js";
import { canonicalJson } from "../src/json.js";

const TOKEN = "0x00000000000000000000000000000000000d0001";
const word = (n: bigint | number) => numberToHex(n, { size: 32 });
const string = (text: string) => encodeAbiParameters(parseAbiParameters("string"), [text]);
const bytes32 = (text: string) => pad(stringToHex(text), { dir: "right", size: 32 });
const utf8 = (bytes: Hex) => concatHex([word(32), word(size(bytes)), pad(bytes, { dir: "right", size: 32 })]);

/** A chain with one token, which answers with these bytes. */
function chainWith(symbol: Hex | (() => Hex), name: Hex = string("Name")) {
  const answers: Record<string, () => Hex> = {
    [toFunctionSelector("symbol()")]: typeof symbol === "function" ? symbol : () => symbol,
    [toFunctionSelector("name()")]: () => name,
    [toFunctionSelector("decimals()")]: () => word(6),
  };
  const request = async ({ params }: { params: [{ data: Hex }] }) => (answers[params[0].data] as () => Hex)();
  return { client: createPublicClient({ transport: custom({ request: request as never }, { retryCount: 0 }) }) } as unknown as ChainContext;
}
const symbolOf = async (symbol: Hex) => (await tokenInfo(chainWith(symbol), TOKEN))?.symbol;

describe("the symbol of a token", () => {
  it.each([
    ["ASCII", "USDG"], ["ASCII with marks", "a.b-C_1 $x"], ["an emoji", "🚀"], ["an emoji after text", "MOON🚀"], ["many emoji", "🚀🌙💎🚀"],
    ["a variation selector", "\u2764\uFE0F"], ["no variation selector", "\u2764"], ["a keycap", "1\uFE0F\u20E3"], ["a skin tone", "👍🏽"], ["a flag", "🇳🇬"],
    ["a family", "👨\u200D👩\u200D👧"], ["a joined flag", "🏳\uFE0F\u200D🌈"], ["a flag made of tags", "🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}"],
    ["Chinese", "柴犬币"], ["Chinese outside the BMP", "𠮷野家"], ["Arabic", "عملة"], ["Hebrew", "מטבע"], ["Hindi", "सिक्का"], ["Persian with a non-joiner", "می\u200Cخواهم"], ["Sinhala with a joiner", "ක්\u200Dෂ"],
    ["an accent as one character", "caf\u00E9"], ["an accent as two", "cafe\u0301"], ["full-width letters", "ＵＳＤ"], ["a ligature", "\uFB01"],
  ])("is kept exactly: %s", async (_, text) => expect(await symbolOf(string(text))).toBe(text));

  it.each([["🚀", 63], ["🚀", 62], ["𠮷", 63], ["𝔸", 63], ["🇳🇬", 62], ["柴", 63]])("keeps up to 64 characters that end in %s", async (last, before) => {
    const text = "A".repeat(before) + last;
    expect(await symbolOf(string(text))).toBe(text);
  });
  it("keeps 64 emoji, and an odd offset before them", async () => {
    for (const text of ["🚀".repeat(64), `A${"🚀".repeat(63)}`]) expect(await symbolOf(string(text))).toBe(text);
  });
  it("cuts longer text between visible characters, and only there", async () => {
    const a = (n: number) => "A".repeat(n);
    for (const [text, kept] of [
      [a(65), a(64)], [a(500), a(64)], [`${a(64)}🚀`, a(64)], ["🚀".repeat(65), "🚀".repeat(64)], [`${a(63)}🇳🇬`, a(63)], [`${a(63)}e\u0301`, a(63)], [`${a(63)}\u2764\uFE0F`, a(63)],
      [`${a(62)}👨\u200D👩\u200D👧`, a(62)], [`${a(63)}柴犬`, `${a(63)}柴`],
      [`${"م".repeat(63)}\u200Cخ`, "م".repeat(63)], [`${"م".repeat(64)}\u200Cخ`, "م".repeat(63)],
    ] as const) expect(await symbolOf(string(text))).toBe(kept);
  });
  it.each([
    ["a family", "👨\u200D👩\u200D👧\u200D👦"], ["a family with skin tones", "👩🏽\u200D🤝\u200D👨🏿"], ["a profession", "🧑🏾\u200D🚀"], ["a skin tone", "👍🏽"], ["a flag", "🇳🇬"], ["a flag made of tags", "🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}"],
    ["a joined flag", "🏳\uFE0F\u200D🌈"], ["a variation selector", "\u2764\uFE0F"], ["a keycap", "1\uFE0F\u20E3"], ["one accent", "e\u0301"], ["three accents", "a\u0301\u0323\u0302"],
  ])("is cut around a whole character, wherever it falls: %s", async (_, unit) => {
    for (let before = 0; before <= 65; before++) {
      const symbol = await symbolOf(string("A".repeat(before) + unit.repeat(40)));
      // As many whole ones as fit, worked out without the code that cuts.
      const fit = Math.floor((64 - before) / [...unit].length);
      expect(symbol).toBe(before > 64 ? "A".repeat(64) : "A".repeat(before) + unit.repeat(fit) || null);
      expect(() => canonicalJson({ symbol })).not.toThrow();
    }
  });
  it.each([
    ["Chinese", "柴犬币基金会代币"], ["Korean", "대한민국토큰"], ["Korean in parts", "\u1112\u1161\u11AB\u1100\u116E\u11A8"], ["Japanese", "がぎぐ\u304B\u3099ゲーム"], ["Arabic with vowels", "عُمْلَةٌ رَقْمِيَّة"], ["Persian", "می\u200Cخواهم"], ["Hebrew", "מַטְבֵּעַ"],
    ["Hindi", "क्रिप्टो मुद्रा"], ["Tamil", "நாணயம்"], ["Sinhala", "ක්\u200Dෂණික"], ["Thai", "เหรียญที่นี่"], ["Russian", "криптовалюта"], ["rare Chinese", "𠮷𡈽𠮟"],
  ])("is the start of a long name, in whole characters: %s", async (_, word) => {
    const parts = (text: string) => [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)].map((part) => part.segment.replace(/[\u200C\u200D]$/, ""));
    for (let before = 0; before < 8; before++) {
      const text = "x".repeat(before) + word.repeat(20);
      const symbol = (await symbolOf(string(text))) as string;
      const kept = parts(symbol);
      expect(kept).toEqual(parts(text).slice(0, kept.length));
      expect([...symbol].length).toBeLessThanOrEqual(64);
      // Nothing more than one character is lost to the rounding.
      expect([...symbol].length).toBeGreaterThan(64 - 6);
      expect(() => canonicalJson({ symbol })).not.toThrow();
    }
  });
  it("is null if one character alone is over the limit, as part of it would be another", async () => {
    for (const text of [`e${"\u0301".repeat(100)}`, `👨${"\u200D👩".repeat(40)}`, `👍${"🏽".repeat(80)}`]) expect(await symbolOf(string(text))).toBeNull();
    // Up to the limit it is kept, and after other text only that is.
    expect(await symbolOf(string(`e${"\u0301".repeat(63)}`))).toBe(`e${"\u0301".repeat(63)}`);
    expect(await symbolOf(string(`USDG${"\u0301".repeat(100)}`))).toBe("USD");
  });
  it("still loses what nobody sees, also between kept characters", async () => {
    for (const [text, kept] of [
      ["US\u200DDG", "USDG"], ["US\u200BDG", "USDG"], ["US\u202EDG", "USDG"], ["US\u0000DG\n", "USDG"], ["\uFEFFUSDG", "USDG"], [" USDG ", "USDG"], ["\u200DUSDG\u200D", "USDG"],
      ["🚀\u200D", "🚀"], ["🚀\u200D\u200D🌙", "🚀🌙"], ["🚀\u202E🌙", "🚀🌙"],
      // Tags hide text in a flag, or behind any character.
      [`🏴${"\u{E0061}".repeat(20)}\u{E007F}`, "🏴"], ["USDG\u{E0061}\u{E0062}\u{E0063}", "USDG"],
    ] as const) expect(await symbolOf(string(text))).toBe(kept);
  });
  it("is null if it is empty or only hidden characters", async () => {
    for (const text of ["", "   ", "\u0000", "\u200B\u200D"]) expect(await symbolOf(string(text))).toBeNull();
  });
  it("is read from bytes32, also with emoji", async () => {
    for (const text of ["MKR", "🚀", "柴犬", "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"]) expect(await symbolOf(bytes32(text))).toBe(text);
    const info = await tokenInfo(chainWith(bytes32("MKR"), bytes32("Maker")), TOKEN);
    expect(info).toEqual({ address: TOKEN, symbol: "MKR", name: "Maker", decimals: 6 });
  });
  it("is null if the contract does not answer with text", async () => {
    const broken: Hex[] = ["0x", "0x01", word(0), word(5), `0x${"ff".repeat(32)}`, concatHex([word(32), word(500)]), concatHex([word(64), word(4)]), concatHex([word(2n ** 40n), word(4)]), concatHex([`0x${"ff".repeat(32)}`, word(4)])];
    for (const answer of broken) expect(await symbolOf(answer), answer).toBeNull();
  });
  it("shows broken UTF-8 in a string as such, which can be signed", async () => {
    expect(await symbolOf(utf8("0x55ff53"))).toBe("U\uFFFDS");
    for (const bytes of ["0xf09f9a", "0xeda0bd"] as Hex[]) expect(await symbolOf(utf8(bytes))).toMatch(/^\uFFFD+$/);
  });
  it("is not null in an outage, and is read again afterwards", async () => {
    let up = false;
    const chain = chainWith(() => {
      if (!up) throw new Error("no route to host");
      return string("🚀");
    });
    await expect(tokenInfo(chain, TOKEN)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    up = true;
    expect((await tokenInfo(chain, TOKEN))?.symbol).toBe("🚀");
  });
  it("does not depend on the name", async () => {
    const info = await tokenInfo(chainWith(string("USDG"), string(`${"A".repeat(63)}🚀🚀`)), TOKEN);
    expect(info).toMatchObject({ symbol: "USDG", name: `${"A".repeat(63)}🚀` });
  });
});
