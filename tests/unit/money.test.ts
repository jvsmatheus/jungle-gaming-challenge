import { describe, expect, test } from "bun:test";
import { Money, InvalidMoneyError, CurrencyMismatchError } from "../../src/shared/domain/money";

const brl = (amount: string) => Money.from({ amount, currency: "BRL" });

describe("Money", () => {
  test("preserves exact arithmetic and immutable operands", () => {
    const left = brl("0.10");
    const right = brl("0.20");
    const result = left.add(right);
    expect(result.toString()).toBe("0.30");
    expect(result).not.toBe(left);
    expect(left.toString()).toBe("0.10");
    expect(right.toString()).toBe("0.20");
    expect(result.subtract(right).equals(left)).toBe(true);
  });

  test("supports negative intermediate values and zero", () => {
    const negative = brl("0.10").subtract(brl("0.20"));
    expect(negative.isNegative()).toBe(true);
    expect(negative.toString()).toBe("-0.10");
    expect(negative.negate().isPositive()).toBe(true);
    expect(Money.zero("USD").negate().toString()).toBe("0.00");
    expect(brl("0.00").isPositive()).toBe(false);
    expect(brl("0.00").isNegative()).toBe(false);
    expect(brl("0.00").isZero()).toBe(true);
  });

  test("validates strict decimal format", () => {
    for (const amount of ["", "NaN", "Infinity", "25", "25.5", "25.123", "-0.01", "-0.00", "1e2", " 1.00", "1.00\n"]) {
      expect(() => brl(amount)).toThrow(InvalidMoneyError);
    }
  });

  test("validates storage limits without rounding intermediate results", () => {
    const max = brl("999999999999999999.99");
    expect(max.exceedsStorageLimit()).toBe(false);
    const overflow = max.add(brl("0.01"));
    expect(overflow.toString()).toBe("1000000000000000000.00");
    expect(overflow.exceedsStorageLimit()).toBe(true);
    expect(() => brl("1000000000000000000.00")).toThrow(InvalidMoneyError);
  });

  test("validates currencies and rejects currency mismatches", () => {
    const usd = Money.from({ amount: "1.00", currency: "USD" });
    const real = brl("1.00");
    expect(() => real.add(usd)).toThrow(CurrencyMismatchError);
    expect(() => real.subtract(usd)).toThrow(CurrencyMismatchError);
    expect(() => real.equals(usd)).toThrow(CurrencyMismatchError);
    expect(() => real.isLessThan(usd)).toThrow(CurrencyMismatchError);
    expect(() => Money.zero("ZZZ")).toThrow(InvalidMoneyError);
    expect(() => Money.zero("brl")).toThrow(InvalidMoneyError);
    expect(brl("0.01").isLessThan(real)).toBe(true);
  });

  test("serializes decimal strings without exposing internal state", () => {
    const money = brl("25.50");
    const dto = money.toJSON();
    dto.amount = "0.00";
    expect(money.toJSON()).toEqual({ amount: "25.50", currency: "BRL" });
    expect(JSON.stringify(money)).toBe('{"amount":"25.50","currency":"BRL"}');
  });
});
