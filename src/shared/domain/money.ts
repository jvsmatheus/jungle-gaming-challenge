import Decimal from "decimal.js";

export interface MoneyProps {
  amount: string;
  currency: string;
}

export class InvalidMoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidMoneyError";
  }
}

export class CurrencyMismatchError extends Error {
  constructor() {
    super("Moedas incompatíveis");
    this.name = "CurrencyMismatchError";
  }
}

const ExactDecimal = Decimal.clone({ precision: 40 });
const MAX_AMOUNT = new ExactDecimal("999999999999999999.99");
const currencies = new Set(Intl.supportedValuesOf("currency"));

export class Money {
  private constructor(
    private readonly value: Decimal,
    public readonly currency: string,
  ) {}

  static from(props: MoneyProps): Money {
    Money.assertCurrency(props.currency);
    if (typeof props.amount !== "string" || !/^\d+\.\d{2}(?![\s\S])/.test(props.amount)) {
      throw new InvalidMoneyError("Valor monetário deve ser uma string decimal não negativa com duas casas");
    }
    const value = new ExactDecimal(props.amount);
    if (value.gt(MAX_AMOUNT)) {
      throw new InvalidMoneyError("Valor monetário excede o limite");
    }
    return new Money(value, props.currency);
  }

  static zero(currency: string): Money {
    Money.assertCurrency(currency);
    return new Money(new ExactDecimal("0.00"), currency);
  }

  add(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.value.plus(other.value), this.currency);
  }

  subtract(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.value.minus(other.value), this.currency);
  }

  negate(): Money {
    return new Money(this.value.negated(), this.currency);
  }

  isZero(): boolean { return this.value.isZero(); }
  isPositive(): boolean { return this.value.gt(0); }
  isNegative(): boolean { return this.value.lt(0); }

  isLessThan(other: Money): boolean {
    this.assertSameCurrency(other);
    return this.value.lt(other.value);
  }

  equals(other: Money): boolean {
    this.assertSameCurrency(other);
    return this.value.eq(other.value);
  }

  exceedsStorageLimit(): boolean {
    return this.value.abs().gt(MAX_AMOUNT);
  }

  toJSON(): MoneyProps {
    return { amount: this.toString(), currency: this.currency };
  }

  toString(): string {
    return this.value.isZero() ? "0.00" : this.value.toFixed(2);
  }

  private assertSameCurrency(other: Money): void {
    if (this.currency !== other.currency) throw new CurrencyMismatchError();
  }

  private static assertCurrency(currency: string): void {
    if (typeof currency !== "string" || !currencies.has(currency)) {
      throw new InvalidMoneyError("Código de moeda inválido");
    }
  }
}
