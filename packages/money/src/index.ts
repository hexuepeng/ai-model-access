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

/** The amount_e4 that `formatYuan` actually shows: rounded to 0.01 yuan, half away from zero. */
function roundToCentE4(amount: AmountE4): AmountE4 {
  const sign = amount < 0 ? -1 : 1;
  const magnitude = Math.abs(assertAmount(amount));
  const remainder = magnitude % 100;
  const cents = (magnitude - remainder) / 100 + (remainder >= 50 ? 1 : 0);
  return sign * cents * 100;
}

/**
 * 余额, 预占 and 可用 for display. The exact 可用 stays `balance − hold`; its display is the
 * difference of the two displayed figures, so a reader always sees 可用 = 余额 − 预占.
 * Rounding each amount on its own can break that by 0.01.
 */
export function formatWallet(balanceE4: AmountE4, holdE4: AmountE4) {
  return {
    balance: toMoney(balanceE4),
    hold: toMoney(holdE4),
    available: {
      amountE4: subtractAmounts(balanceE4, holdE4),
      display: formatYuan(
        subtractAmounts(roundToCentE4(balanceE4), roundToCentE4(holdE4)),
      ),
    },
  };
}

export function addAmounts(a: AmountE4, b: AmountE4): AmountE4 {
  return assertAmount(assertAmount(a) + assertAmount(b));
}

export function subtractAmounts(a: AmountE4, b: AmountE4): AmountE4 {
  return assertAmount(assertAmount(a) - assertAmount(b));
}

export interface TokenPricing {
  inputTokens: number;
  outputTokens: number;
  /** 目录价 per million tokens. */
  inputPerMillionE4: AmountE4;
  outputPerMillionE4: AmountE4;
  /** Share of the 目录价 to pay, in basis points: 10000 is the full price, 8500 is 85%. */
  payBps?: number;
}

const TOKENS_PER_PRICE_UNIT = 1_000_000n;
const FULL_PRICE_BPS = 10_000n;

/**
 * The cost of a 用量 at a 目录价. This is the one place a token cost is rounded, and it
 * rounds once, on the final amount: "half-up" for a 实际费用, "up" for a conservative estimate.
 */
export function priceTokens(
  pricing: TokenPricing,
  rounding: "half-up" | "up" = "half-up",
): AmountE4 {
  const { inputTokens, outputTokens, payBps = 10_000 } = pricing;
  for (const count of [inputTokens, outputTokens, payBps]) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new MoneyError(`not a non-negative whole number: ${count}`);
    }
  }
  const exact =
    (BigInt(inputTokens) * BigInt(assertAmount(pricing.inputPerMillionE4)) +
      BigInt(outputTokens) * BigInt(assertAmount(pricing.outputPerMillionE4))) *
    BigInt(payBps);
  const divisor = TOKENS_PER_PRICE_UNIT * FULL_PRICE_BPS;
  const bias = rounding === "up" ? divisor - 1n : divisor / 2n;
  return assertAmount(Number((exact + bias) / divisor));
}
