import { describe, expect, test } from "vitest";
import {
  MoneyError,
  addAmounts,
  formatYuan,
  parseYuan,
  priceTokens,
  subtractAmounts,
  toMoney,
} from "../src/index";

describe("parseYuan: yuan string to amount_e4", () => {
  test.each([
    ["100", 1_000_000],
    ["100.50", 1_005_000],
    ["0.0001", 1],
    ["0", 0],
    ["5000", 50_000_000],
  ])("%s yuan is %d", (yuan, expected) => {
    expect(parseYuan(yuan)).toBe(expected);
  });

  test.each([
    ["0.00005", 1],
    ["0.00004", 0],
    ["1.23455", 12_346],
    ["1.23454", 12_345],
    ["-0.00005", -1],
  ])("rounds %s half away from zero to %d", (yuan, expected) => {
    expect(parseYuan(yuan)).toBe(expected);
  });

  test.each(["", "abc", "1e3", "1,000", "1.", ".5", "１００", "NaN", "0x10"])(
    "rejects %j",
    (input) => {
      expect(() => parseYuan(input)).toThrow(MoneyError);
    },
  );

  test("rejects amounts too large to hold exactly", () => {
    expect(() => parseYuan("9007199254740993")).toThrow(MoneyError);
  });
});

describe("formatYuan: amount_e4 to zh-CN two decimals", () => {
  test.each([
    [0, "0.00"],
    [1_000_000, "100.00"],
    [12_345_678, "1,234.57"],
    [50, "0.01"],
    [49, "0.00"],
    [10_000_000_000, "1,000,000.00"],
    [-15_000, "-1.50"],
    [-49, "0.00"],
  ])("%d is %s", (amount, expected) => {
    expect(formatYuan(amount)).toBe(expected);
  });

  test("pairs the exact amount with its display form", () => {
    expect(toMoney(1_005_000)).toEqual({
      amountE4: 1_005_000,
      display: "100.50",
    });
  });
});

describe("arithmetic is exact", () => {
  test("0.1 + 0.2 is exactly 0.3", () => {
    expect(addAmounts(parseYuan("0.1"), parseYuan("0.2"))).toBe(3000);
    expect(addAmounts(parseYuan("0.1"), parseYuan("0.2"))).toBe(
      parseYuan("0.3"),
    );
  });

  test("adding 0.01 yuan one hundred thousand times is exactly 1,000.00", () => {
    let total = 0;
    for (let i = 0; i < 100_000; i += 1)
      total = addAmounts(total, parseYuan("0.01"));
    expect(total).toBe(10_000_000);
    expect(formatYuan(total)).toBe("1,000.00");
  });

  test("subtracts", () => {
    expect(subtractAmounts(parseYuan("1000"), parseYuan("0.0001"))).toBe(
      9_999_999,
    );
  });

  test("refuses values that are not exact integers", () => {
    expect(() => addAmounts(0.5, 1)).toThrow(MoneyError);
    expect(() => addAmounts(Number.MAX_SAFE_INTEGER, 1)).toThrow(MoneyError);
    expect(() => formatYuan(1.5)).toThrow(MoneyError);
  });
});

describe("priceTokens: 目录价 × 用量, rounded once", () => {
  const standard = { inputPerMillionE4: 40_000, outputPerMillionE4: 160_000 };
  const lite = { inputPerMillionE4: 10_000, outputPerMillionE4: 20_000 };

  test("250,000 input at ¥4/M plus 60,000 output at ¥16/M is ¥1.96", () => {
    expect(
      priceTokens({ inputTokens: 250_000, outputTokens: 60_000, ...standard }),
    ).toBe(19_600);
  });

  test.each([
    [49, 0],
    [50, 1],
    [149, 1],
    [150, 2],
  ])(
    "%d input tokens at ¥1/M round half up to %d amount_e4",
    (inputTokens, expected) => {
      expect(priceTokens({ inputTokens, outputTokens: 0, ...lite })).toBe(
        expected,
      );
    },
  );

  test("input and output are summed before the single rounding", () => {
    // 30 × 1 + 10 × 2 = 50 millionths of a yuan-e4 unit ×10⁴ → exactly half a unit → 1.
    expect(priceTokens({ inputTokens: 30, outputTokens: 10, ...lite })).toBe(1);
  });

  test("a pay rate applies before rounding: 85% of ¥1.96 is ¥1.666", () => {
    const usage = { inputTokens: 250_000, outputTokens: 60_000, ...standard };
    expect(priceTokens({ ...usage, payBps: 8_500 })).toBe(16_660);
  });

  test("rounding up never yields less than the exact cost", () => {
    expect(
      priceTokens({ inputTokens: 1, outputTokens: 0, ...lite }, "up"),
    ).toBe(1);
    expect(
      priceTokens({ inputTokens: 0, outputTokens: 0, ...lite }, "up"),
    ).toBe(0);
    expect(
      priceTokens({ inputTokens: 1_000_000, outputTokens: 0, ...lite }, "up"),
    ).toBe(10_000);
  });

  test("refuses negative or fractional token counts", () => {
    expect(() =>
      priceTokens({ inputTokens: -1, outputTokens: 0, ...lite }),
    ).toThrow(MoneyError);
    expect(() =>
      priceTokens({ inputTokens: 1.5, outputTokens: 0, ...lite }),
    ).toThrow(MoneyError);
  });
});
