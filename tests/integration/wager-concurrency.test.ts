import { expect, test } from "bun:test";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { FailureCode } from "../../src/modules/wagering/domain/failure-code";
import { WagerTransactionStatus } from "../../src/modules/wagering/domain/wager-transaction";
import { loadEnvironment } from "../../src/config/environment";

test("concurrent wagers preserve funds, ledger, original snapshots and event uniqueness", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "wager_concurrency_" + crypto.randomUUID().replaceAll("-", "");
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
    for (let i = 0; i < 3; i++) instances.push(await MikroORM.init({ ...databaseOptions(), schema }));
    const units = instances.map(orm => new MikroOrmUnitOfWork(orm.em));
    const processors = units.map(uow => new ProcessWager(uow));
    const create = new CreateWallet(units[0]);
    const wallet = await create.execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "100.00", currency: "BRL" } }, "test");
    const other = await create.execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "100.00", currency: "BRL" } }, "test");
    const request = (target: typeof wallet, externalTransactionId: string, amount: string, kind = "BET") => ({
      providerId: "provider", externalTransactionId, walletId: target.id, playerId: target.playerId,
      roundId: "round", gameId: "game", kind, money: { amount, currency: "BRL" },
    });
    const a = request(wallet, "bet-a", "80.00");
    const b = request(wallet, "bet-b", "80.00");
    const disputed = await Promise.all([processors[0].execute(a, "a"), processors[1].execute(b, "b")]);
    expect(disputed.filter(r => r.status === WagerTransactionStatus.Processed)).toHaveLength(1);
    expect(disputed.filter(r => r.status === WagerTransactionStatus.Rejected)).toHaveLength(1);
    expect(disputed.find(r => r.status === WagerTransactionStatus.Rejected)?.failureCode).toBe(FailureCode.InsufficientFunds);
    const duplicate = request(other, "duplicate", "25.00");
    const replays = await Promise.all(Array.from({ length: 12 }, (_, i) => processors[i % processors.length].execute(duplicate, "duplicate")));
    expect(replays.filter(r => !r.idempotentReplay)).toHaveLength(1);
    expect(new Set(replays.map(r => r.transactionId)).size).toBe(1);
    expect(replays.every(r => r.status === WagerTransactionStatus.Processed && r.balance?.amount === "75.00")).toBe(true);
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => units[i % units.length].execute(async repos => { expect((await repos.wallets.reconcile(wallet.id))?.consistent).toBe(true); })),
      processors[0].execute(request(wallet, "credit-a", "10.00", "WIN"), "credit-a"),
      processors[2].execute(request(other, "credit-b", "5.00", "WIN"), "credit-b"),
    ]);
    const historical = await processors[1].execute(duplicate, "duplicate");
    expect(historical).toMatchObject({ balance: { amount: "75.00" }, idempotentReplay: true });
    const snapshot = await units[0].execute(async repos => ({
      first: await repos.wallets.findById(wallet.id), second: await repos.wallets.findById(other.id),
    }));
    expect(snapshot.first?.balance.toString()).toBe("30.00");
    expect(snapshot.second?.balance.toString()).toBe("80.00");
    expect(snapshot.first?.version).toBe(3);
    expect(snapshot.second?.version).toBe(3);
    const em = admin.em.fork();
    for (const target of [wallet, other]) {
      const rows = await em.execute<{ balance: string; entries: string; debits: string }[]>(`select coalesce(sum(case when direction = 'CREDIT' then amount else -amount end), 0)::text as balance, count(*)::text as entries, count(*) filter (where direction = 'DEBIT')::text as debits from ${schema}.wallet_ledger_entries where wallet_id = ?`, [target.id]);
      expect(rows[0]).toEqual({ balance: target.id === wallet.id ? "30.00" : "80.00", entries: "3", debits: "1" });
    }
    const events = await em.execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.outbox_messages where aggregate_id = ? and payload->'data'->>'transactionId' = ?`, [other.id, historical.transactionId]);
    expect(events[0]?.count).toBe("2");
    const wagers = await em.execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.wager_transactions where wallet_id = ? and external_transaction_id = ?`, [other.id, "duplicate"]);
    expect(wagers[0]?.count).toBe("1");
  } finally {
    await Promise.all(instances.map(orm => orm.close(true)));
    try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); }
    finally { await admin.close(true); }
  }
}, 30_000);
