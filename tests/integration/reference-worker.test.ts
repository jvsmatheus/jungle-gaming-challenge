import { expect, test } from "bun:test";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { RetryReferences } from "../../src/modules/wagering/application/retry-references";
import { reserveWager } from "../../src/modules/wagering/application/wager-idempotency";
import { validateWager } from "../../src/modules/wagering/application/wager-payload";
import { WagerTransactionStatus } from "../../src/modules/wagering/domain/wager-transaction";
import { FailureCode } from "../../src/modules/wagering/domain/failure-code";
import { loadEnvironment } from "../../src/config/environment";

test("retries out-of-order references once and rejects expired missing or pending references", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "reference_test_" + crypto.randomUUID().replaceAll("-", "");
  const role = '"' + config.database.user.replaceAll('"', '""') + '"';
  const instances: Awaited<ReturnType<typeof createOrm>>[] = [];
  try {
    await admin.em.fork().transactional(async tx => {
      await tx.execute(`create schema ${schema}`);
      await tx.execute(`set local search_path to ${schema}`);
      for (const migration of ["001-initial", "002-integrity"]) {
        const sql = await Bun.file(new URL(`../../migrations/${migration}.up.sql`, import.meta.url)).text();
        for (const statement of sql.split(migration.startsWith("001") ? ";" : "-- statement-break").map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
      }
      await tx.execute(`grant usage on schema ${schema} to ${role}`);
      await tx.execute(`grant select, insert, update on wallets, wager_transactions, inbox_messages, outbox_messages to ${role}`);
      await tx.execute(`grant select, insert on wallet_ledger_entries to ${role}`);
    });
    for (let i = 0; i < 2; i++) instances.push(await MikroORM.init({ ...databaseOptions(), schema }));
    const units = instances.map(orm => new MikroOrmUnitOfWork(orm.em));
    const processor = new ProcessWager(units[0]);
    const wallet = await new CreateWallet(units[0]).execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "100.00", currency: "BRL" } }, "test");
    const data = (kind: string, externalTransactionId: string, referenceExternalTransactionId?: string) => ({ providerId: "test", walletId: wallet.id, playerId: wallet.playerId, gameId: "game", roundId: "round", kind, externalTransactionId, referenceExternalTransactionId, money: { amount: "10.00", currency: "BRL" } });
    const refund = await processor.execute(data("REFUND", "refund", "bet"), "refund");
    expect(refund).toMatchObject({ status: "PENDING_REFERENCE" });
    let now = new Date();
    const policy = { ttlMs: 900000, retry: { baseMs: 1000, maxMs: 60000 } };
    const workers = units.map(unit => new RetryReferences(unit, new ProcessWager(unit), policy, () => now, () => 0.5));
    await workers[0].runBatch();
    const schedule = await units[0].execute(repos => repos.wagers.referenceSchedule(refund.transactionId));
    expect(schedule?.attempts).toBe(1);
    expect(await workers[0].runBatch()).toBe(0);
    await processor.execute(data("BET", "bet"), "bet");
    now = new Date(now.getTime() + 1000);
    await Promise.all(workers.map(worker => worker.runBatch()));
    expect(await processor.execute(data("REFUND", "refund", "bet"), "refund")).toMatchObject({ status: "PROCESSED", balance: { amount: "100.00" }, idempotentReplay: true });
    const delayedRollback = await processor.execute(data("ROLLBACK", "early-rollback", "late-win"), "early-rollback");
    expect(delayedRollback.status).toBe(WagerTransactionStatus.PendingReference);
    await processor.execute(data("WIN", "late-win"), "late-win");
    now = new Date(Date.now() + 1000);
    await workers[0].runBatch();
    expect(await processor.execute(data("ROLLBACK", "early-rollback", "late-win"), "early-rollback")).toMatchObject({ status: "PROCESSED", balance: { amount: "100.00" }, idempotentReplay: true });
    const absent = await processor.execute(data("REFUND", "absent", "never"), "absent");
    await units[0].execute(async repos => { await repos.wallets.findByIdForUpdate(wallet.id); await reserveWager(repos.wagers, validateWager(data("BET", "pending-bet"), "pending-bet")); });
    const pending = await processor.execute(data("WIN", "pending-win", "pending-bet"), "pending-win");
    now = new Date(Date.now() + policy.ttlMs + 1000);
    await workers[0].runBatch();
    await units[0].execute(async repos => {
      expect((await repos.wagers.findById(absent.transactionId))?.failureCode).toBe(FailureCode.ReferenceNotFound);
      expect((await repos.wagers.findById(pending.transactionId))?.failureCode).toBe(FailureCode.ReferenceProcessingTimeout);
      expect((await repos.wallets.findById(wallet.id))?.balance.toString()).toBe("100.00");
      expect((await repos.wallets.reconcile(wallet.id))?.consistent).toBe(true);
    });
    const rows = await admin.em.fork().execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.outbox_messages where payload->'data'->>'transactionId' = ?`, [refund.transactionId]);
    expect(rows[0]?.count).toBe("3");
  } finally {
    await Promise.all(instances.map(orm => orm.close(true)));
    try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); } finally { await admin.close(true); }
  }
}, 30000);
