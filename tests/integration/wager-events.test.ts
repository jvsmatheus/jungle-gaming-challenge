import { expect, test } from "bun:test";
import { createOrm } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { validateWager } from "../../src/modules/wagering/application/wager-payload";
import { WagerTransactionStatus } from "../../src/modules/wagering/domain/wager-transaction";
import { Wallet } from "../../src/modules/wagering/domain/wallet";
import { Money } from "../../src/shared/domain/money";
import type { UnitOfWork } from "../../src/shared/application/unit-of-work";

test("persists events atomically, without duplicates on replay, and rolls back on outbox failure", async () => {
  const orm = await createOrm();
  const uow = new MikroOrmUnitOfWork(orm.em);
  const useCase = new ProcessWager(uow);
  const walletId = crypto.randomUUID(), playerId = crypto.randomUUID(), providerId = crypto.randomUUID();
  const data = { providerId, walletId, playerId, roundId: "round", gameId: "game", kind: "WIN", externalTransactionId: "win", money: { amount: "10.00", currency: "BRL" } };
  const rollback = new Error("Rollback intencional");
  const outboxFailure = new Error("Falha intencional da Outbox");
  try {
    await uow.execute(async repos => {
      await repos.wallets.insert(Wallet.open({ id: walletId, playerId, initialBalance: Money.zero("BRL"), createdAt: new Date() }).wallet);
      // A transação interna usa o mesmo contexto SQL do teste.
      const events: string[] = [];
      const eventRepos = { ...repos, outbox: { ...repos.outbox, async insert(message: Parameters<typeof repos.outbox.insert>[0]) { events.push(message.eventType); await repos.outbox.insert(message); expect((await repos.outbox.findById(message.id))?.payload).toEqual(message.payload); } } };
      const submit = (input: unknown, key: string) => useCase.executeInTransaction(eventRepos, validateWager(input, key), "correlation-test");
      const win = await submit(data, "win");
      expect((await submit(data, "win")).idempotentReplay).toBe(true);
      await submit({ ...data, externalTransactionId: "loss", kind: "LOSS", money: { amount: "0.00", currency: "BRL" } }, "loss");
      await submit({ ...data, externalTransactionId: "reject", kind: "BET", money: { amount: "100.00", currency: "BRL" } }, "reject");
      const pending = await submit({ ...data, externalTransactionId: "pending", kind: "REFUND", referenceExternalTransactionId: "missing" }, "pending");
      expect(pending.status).toBe(WagerTransactionStatus.PendingReference);
      expect(events).toEqual(["WagerTransactionProcessed", "WalletBalanceChanged", "WagerTransactionProcessed", "WagerTransactionRejected", "WagerTransactionPendingReference"]);
      const wager = await repos.wagers.findById(pending.transactionId);
      const wallet = await repos.wallets.findByIdForUpdate(walletId);
      if (!wager || !wallet) throw new Error("Registro ausente");
      const eventIds: string[] = [];
      const capturing = { ...repos, outbox: { ...repos.outbox, async insert(message: Parameters<typeof repos.outbox.insert>[0]) { eventIds.push(message.id); await repos.outbox.insert(message); } } };
      await useCase.apply(capturing, wallet, wager, "correlation-test");
      expect(eventIds).toEqual([]);
      expect((await repos.wallets.findById(walletId))?.balance.toString()).toBe("10.00");
      expect((await repos.ledger.findByTransaction(walletId, win.transactionId))?.money.toString()).toBe("10.00");
      expect((await repos.wallets.reconcile(walletId))?.consistent).toBe(true);
      throw rollback;
    }).then(() => { throw new Error("Rollback ausente"); }, error => { if (error !== rollback) throw error; });
    const rows = await orm.em.fork().execute<{ count: string }[]>("select count(*)::text as count from outbox_messages where aggregate_id = ?", [walletId]);
    expect(rows[0]?.count).toBe("0");

    const failing: UnitOfWork = { execute: work => uow.execute(async repos => {
      await repos.wallets.insert(Wallet.open({ id: walletId, playerId, initialBalance: Money.zero("BRL"), createdAt: new Date() }).wallet);
      return work({ ...repos, outbox: { ...repos.outbox, async insert(message) { await repos.outbox.insert(message); throw outboxFailure; } } });
    }) };
    await expect(new ProcessWager(failing).execute(data, "win")).rejects.toThrow(outboxFailure.message);
    await uow.execute(async repos => {
      expect(await repos.wallets.findById(walletId)).toBeUndefined();
      expect(await repos.wagers.findByExternalId(providerId, "win")).toBeUndefined();
    });
    const after = await orm.em.fork().execute<{ count: string }[]>("select count(*)::text as count from outbox_messages where aggregate_id = ?", [walletId]);
    expect(after[0]?.count).toBe("0");
    const ledger = await orm.em.fork().execute<{ count: string }[]>("select count(*)::text as count from wallet_ledger_entries where wallet_id = ?", [walletId]);
    expect(ledger[0]?.count).toBe("0");
  } finally { await orm.close(true); }
}, 20000);
