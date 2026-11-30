import { expect, test } from "bun:test";
import { GetWallet } from "../../src/modules/wagering/application/get-wallet";
import type { UnitOfWork } from "../../src/shared/application/unit-of-work";

test("rejects invalid wallet identifiers before accessing persistence", async () => {
  const uow: UnitOfWork = { async execute() { throw new Error("Não deve acessar banco"); } };
  await expect(new GetWallet(uow).execute("invalid")).rejects.toMatchObject({ code: "INVALID_PAYLOAD" });
});
