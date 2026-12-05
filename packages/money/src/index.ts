/**
 * The only place that converts or formats money (ADR-0004).
 * An amount is an integer count of 1/10000 yuan; it never passes through a fractional float.
 */
export type AmountE4 = number;

export interface Money {
  amountE4: AmountE4;
  display: string;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

const YUAN_PATTERN = /^(-?)(\d+)(?:\.(\d+))?$/;
const UNITS_PER_YUAN = 10_000n;

function assertAmount(value: number): AmountE4 {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`not an exact amount_e4 integer: ${value}`);
  }
  return value;
}

/** round(yuan × 10000), half away from zero, computed on the decimal digits. */
export function parseYuan(input: string): AmountE4 {
  const match = YUAN_PATTERN.exec(input);
  if (!match)
    throw new MoneyError(`not a yuan amount: ${JSON.stringify(input)}`);
  const [, sign, whole = "0", fraction = ""] = match;
  let units =
    BigInt(whole) * UNITS_PER_YUAN +
    BigInt(fraction.slice(0, 4).padEnd(4, "0"));
  if (fraction.length > 4 && fraction.charAt(4) >= "5") units += 1n;
  if (sign) units = -units;
  if (
    units > BigInt(Number.MAX_SAFE_INTEGER) ||
    units < BigInt(Number.MIN_SAFE_INTEGER)
  ) {
    throw new MoneyError(`yuan amount out of range: ${input}`);
  }
  return Number(units);
}

/** zh-CN display: grouping separators and exactly two decimals, half away from zero. */
export function formatYuan(amount: AmountE4): string {
  const magnitude = Math.abs(assertAmount(amount));
  const remainder = magnitude % 100;
  const cents = (magnitude - remainder) / 100 + (remainder >= 50 ? 1 : 0);
  const fraction = cents % 100;
  const whole = (cents - fraction) / 100;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = amount < 0 && cents > 0 ? "-" : "";
  return `${sign}${grouped}.${String(fraction).padStart(2, "0")}`;
}

export function toMoney(amount: AmountE4): Money {
  return { amountE4: assertAmount(amount), display: formatYuan(amount) };
}

export function addAmounts(a: AmountE4, b: AmountE4): AmountE4 {
  return assertAmount(assertAmount(a) + assertAmount(b));
}

export function subtractAmounts(a: AmountE4, b: AmountE4): AmountE4 {
  return assertAmount(assertAmount(a) - assertAmount(b));
}
