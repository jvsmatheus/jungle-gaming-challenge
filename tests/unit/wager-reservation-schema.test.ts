import { expect, test, spyOn } from "bun:test";
import { MikroORM } from "@mikro-orm/postgresql";
import { persistenceEntities } from "../../src/shared/infrastructure/persistence/models";
import { createRepositories } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { WagerTransaction, WagerTransactionKind } from "../../src/modules/wagering/domain/wager-transaction";
import { Money } from "../../src/shared/domain/money";

test("reservation uses configured schema when the fork has no explicit schema", async () => {
  const orm = await MikroORM.init({ dbName: "test", schema: "isolated_test", entities: persistenceEntities });
  try {
    const em = orm.em.fork();
    const wager = WagerTransaction.create({ id: crypto.randomUUID(), playerId: crypto.randomUUID(), walletId: crypto.randomUUID(), providerId: "test", externalTransactionId: "external", idempotencyKey: "key", payloadHash: "hash", kind: WagerTransactionKind.Bet, money: Money.from({ amount: "1.00", currency: "BRL" }), roundId: "round", gameId: "game", createdAt: new Date() });
    const execute = spyOn(em, "execute").mockResolvedValue([{ id: wager.id }]);
    try {
      expect(await createRepositories(em).wagers.reserve(wager)).toBe(true);
      expect(execute.mock.calls[0]?.[0]).toContain('insert into "isolated_test"."wager_transactions"');
      em.schema = "override_test";
      await createRepositories(em).wagers.reserve(wager);
      expect(execute.mock.calls[1]?.[0]).toContain('insert into "override_test"."wager_transactions"');
    } finally { execute.mockRestore(); }
  } finally { await orm.close(true); }
});
