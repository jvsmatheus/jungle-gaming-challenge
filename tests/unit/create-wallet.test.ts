import { expect, test } from "bun:test";
import type { UnitOfWork } from "../../src/shared/application/unit-of-work";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { parseOperationalMoney } from "../../src/shared/application/operational-money";
import { ApplicationError, ErrorCode } from "../../src/shared/application/error-code";

test("rejects invalid wallet contract before accessing the database", async () => {
  const uow: UnitOfWork = { async execute() { throw new Error("Não deve acessar banco"); } };
  const create = new CreateWallet(uow);
  await expect(create.execute({ playerId: "invalid", initialBalance: { amount: "1.00", currency: "BRL" } }, "test")).rejects.toMatchObject({ code: ErrorCode.InvalidPayload });
  await expect(create.execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "1.0", currency: "BRL" } }, "test")).rejects.toMatchObject({ code: ErrorCode.InvalidMoney });
  await expect(create.execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "1.00", currency: "USD" } }, "test")).rejects.toMatchObject({ code: ErrorCode.UnsupportedCurrency });
});

test("operational money accepts BRL zero and rejects invalid currency", () => {
  expect(parseOperationalMoney({ amount: "0.00", currency: "BRL" }).isZero()).toBe(true);
  expect(() => parseOperationalMoney({ amount: "1.00", currency: "brl" })).toThrow(ApplicationError);
});
