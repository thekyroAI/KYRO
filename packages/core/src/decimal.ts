/** An exact quantity: `units` / 10^`decimals` === `decimal`. */
export interface Amount {
  decimal: string;
  units: string;
  decimals: number;
}

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const MAX_DIGITS = 400;

/** Rewrites a numeric literal as a plain decimal string without going through floating point. */
export function exactDecimal(literal: string): string | null {
  const fixed = fixedDecimal(literal);
  if (fixed === null || !fixed.includes(".")) return fixed;
  const plain = fixed.replace(/\.?0+$/, "");
  return plain === "-0" ? "0" : plain;
}

/** Like `exactDecimal`, but keeps every decimal place that was written: "1.50" stays "1.50". */
export function fixedDecimal(literal: string): string | null {
  const match = DECIMAL.exec(literal);
  if (!match) return null;
  const [, sign, whole = "", fraction = "", exponentText] = match;
  const exponent = Number(exponentText ?? 0);
  // Bounds the output, so "1e999999999" cannot be used to exhaust memory.
  if (Math.abs(exponent) > MAX_DIGITS || whole.length + fraction.length > MAX_DIGITS) return null;
  const digits = whole + fraction;
  const point = whole.length + exponent;
  let integer: string;
  let rest: string;
  if (point <= 0) [integer, rest] = ["0", "0".repeat(-point) + digits];
  else if (point >= digits.length) [integer, rest] = [digits + "0".repeat(point - digits.length), ""];
  else [integer, rest] = [digits.slice(0, point), digits.slice(point)];
  integer = integer.replace(/^0+(?=\d)/, "");
  const plain = rest ? `${integer}.${rest}` : integer;
  return sign === "-" && /[1-9]/.test(plain) ? `-${plain}` : plain;
}

export function amountFromUnits(units: bigint, decimals: number): Amount {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(decimals + 1, "0");
  const integer = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  const plain = fraction ? `${integer}.${fraction}` : integer;
  return { decimal: negative ? `-${plain}` : plain, units: units.toString(), decimals };
}

/** Parses a decimal literal at its own precision, or at `decimals` if given. Throws rather than round. */
export function amountFromDecimal(literal: string, decimals?: number): Amount {
  const plain = exactDecimal(literal);
  if (plain === null) throw new RangeError(`not a decimal number: ${literal.slice(0, 40)}`);
  const [integer = "0", fraction = ""] = plain.split(".");
  const scale = decimals ?? fraction.length;
  if (fraction.length > scale) throw new RangeError(`${plain} has more than ${scale} decimal places`);
  return amountFromUnits(BigInt(integer + fraction.padEnd(scale, "0")), scale);
}

/** How far `value` is from `base`, in hundredths of a percent, rounded to the nearest. Null if there is nothing to compare with. */
export function deviationBps(value: Amount, base: Amount): number | null {
  const scale = Math.max(value.decimals, base.decimals);
  const [v, b] = [value, base].map((a) => BigInt(a.units) * 10n ** BigInt(scale - a.decimals)) as [bigint, bigint];
  if (b <= 0n) return null;
  const doubled = ((v - b) * 20_000n) / b;
  const rounded = (doubled + (doubled < 0n ? -1n : 1n)) / 2n;
  return rounded > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(rounded);
}

/** numerator / denominator, truncated to `decimals` places. */
export function ratio(numerator: bigint, denominator: bigint, decimals = 18): Amount {
  if (denominator === 0n) throw new RangeError("division by zero");
  return amountFromUnits((numerator * 10n ** BigInt(decimals)) / denominator, decimals);
}
