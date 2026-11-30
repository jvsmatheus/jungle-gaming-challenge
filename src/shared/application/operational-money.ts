import { Money, InvalidMoneyError } from "../domain/money";
import { ApplicationError, ErrorCode } from "./error-code";

export function parseOperationalMoney(input: unknown): Money {
  if (typeof input !== "object" || input === null || !("amount" in input) || !("currency" in input) ||
      typeof input.amount !== "string" || typeof input.currency !== "string") {
    throw new ApplicationError(ErrorCode.InvalidMoney, "Valor monetário inválido");
  }
  let money: Money;
  try { money = Money.from({ amount: input.amount, currency: input.currency }); }
  catch (error) {
    if (error instanceof InvalidMoneyError) throw new ApplicationError(ErrorCode.InvalidMoney, "Valor monetário inválido");
    throw error;
  }
  if (money.currency !== "BRL") throw new ApplicationError(ErrorCode.UnsupportedCurrency, "Moeda não suportada");
  return money;
}
