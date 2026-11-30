import { expect, test } from "bun:test";
import { createOrm } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { validateWager } from "../../src/modules/wagering/application/wager-payload";
import { reserveWager, wagerResult } from "../../src/modules/wagering/application/wager-idempotency";
import { Wallet } from "../../src/modules/wagering/domain/wallet";
import { Money } from "../../src/shared/domain/money";

test("reserves identities and distinguishes replays and conflicts in PostgreSQL", async () => {
  const orm = await createOrm();
  const uow = new MikroOrmUnitOfWork(orm.em);
  const walletId = crypto.randomUUID(), playerId = crypto.randomUUID();
  const data = { providerId: crypto.randomUUID(), externalTransactionId: "external", playerId, walletId, roundId: "round", gameId: "game", kind: "LOSS", money: { amount: "0.00", currency: "BRL" } };
  const rollback = new Error("Rollback intencional");
  try {
    await uow.execute(async repos => {
      await repos.wallets.insert(Wallet.open({ id: walletId, playerId, initialBalance: Money.zero("BRL"), createdAt: new Date() }).wallet);
      const submit = (payload: unknown, key: string) => reserveWager(repos.wagers, validateWager(payload, key));
      const first = await submit(data, "key");
      expect(first.replay).toBe(false);
      const pending = await submit(data, "key");
      expect(pending.replay).toBe(true);
      expect(pending.wager.id).toBe(first.wager.id);
      first.wager.markProcessed(undefined, new Date(), Money.zero("BRL"));
      await repos.wagers.update(first.wager);
      const terminal = await submit(data, "key");
      expect(wagerResult(terminal.wager, terminal.replay)).toMatchObject({ status: "PROCESSED", balance: { amount: "0.00", currency: "BRL" }, idempotentReplay: true });
      await expect(submit({ ...data, roundId: "other" }, "key")).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
      await expect(submit(data, "other-key")).rejects.toMatchObject({ code: "EXTERNAL_TRANSACTION_CONFLICT" });
      expect((await submit({ ...data, providerId: crypto.randomUUID() }, "key")).replay).toBe(false);
      expect(await repos.wallets.reconcile(walletId)).toMatchObject({ storedBalance: "0.00", calculatedBalance: "0.00", consistent: true, checkedEntries: 0 });
      throw rollback;
    }).then(() => { throw new Error("Rollback ausente"); }, error => { if (error !== rollback) throw error; });
    expect(await uow.execute(repos => repos.wallets.findById(walletId))).toBeUndefined();
  } finally { await orm.close(true); }
}, 20000);
