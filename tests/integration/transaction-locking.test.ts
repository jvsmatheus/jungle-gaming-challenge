import { expect, test } from "bun:test";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { Money } from "../../src/shared/domain/money";
import { Wallet } from "../../src/modules/wagering/domain/wallet";
import { WagerTransaction, WagerTransactionKind } from "../../src/modules/wagering/domain/wager-transaction";
import { loadEnvironment } from "../../src/config/environment";

test("serializes concurrent wallet credits and retries a real lock timeout", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "locking_test_" + crypto.randomUUID().replaceAll("-", "");
  const role = '"' + config.database.user.replaceAll('"', '""') + '"';
  let orm: Awaited<ReturnType<typeof createOrm>> | undefined;
  try {
    await admin.em.fork().transactional(async tx => {
      await tx.execute(`create schema ${schema}`);
      await tx.execute(`set local search_path to ${schema}`);
      for (const migration of ["001-initial", "002-integrity"]) {
        const sql = await Bun.file(new URL(`../../migrations/${migration}.up.sql`, import.meta.url)).text();
        for (const statement of sql.split(migration.startsWith("001") ? ";" : "-- statement-break").map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
      }
      await tx.execute(`grant usage on schema ${schema} to ${role}`);
      await tx.execute(`grant select, insert, update on wallets, wager_transactions to ${role}`);
      await tx.execute(`grant select, insert on wallet_ledger_entries to ${role}`);
    });
    orm = await MikroORM.init({ ...databaseOptions(), schema });
    const uow = new MikroOrmUnitOfWork(orm.em, { attempts: 3, lockTimeoutMs: 100, retry: { baseMs: 10, maxMs: 50 } });
    const id = crypto.randomUUID(), playerId = crypto.randomUUID();
    const { wallet } = Wallet.open({ id, playerId, initialBalance: Money.zero("BRL"), createdAt: new Date() });
    await uow.execute(repos => repos.wallets.insert(wallet));
    const credit = async (repos: Parameters<Parameters<typeof uow.execute>[0]>[0]) => {
      const current = await repos.wallets.findByIdForUpdate(id);
      if (!current) throw new Error("Carteira ausente");
      const transactionId = crypto.randomUUID(), at = new Date();
      const amount = Money.from({ amount: "1.00", currency: "BRL" });
      const transaction = WagerTransaction.create({ id: transactionId, providerId: "test", externalTransactionId: transactionId, idempotencyKey: transactionId, payloadHash: "hash", walletId: id, playerId, roundId: "round", gameId: "game", kind: WagerTransactionKind.Win, money: amount, createdAt: at });
      const entry = current.credit({ transactionId, ledgerEntryId: crypto.randomUUID(), money: amount, occurredAt: at });
      transaction.markProcessed(undefined, at, current.balance);
      await repos.wagers.insert(transaction);
      await repos.wallets.update(current);
      await repos.ledger.insert(entry);
    };
    const locked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const first = uow.execute(async repos => {
      await repos.wallets.findByIdForUpdate(id);
      locked.resolve();
      await release.promise;
      await credit(repos);
    });
    await Promise.race([locked.promise, first]);
    let attempts = 0;
    try {
      const second = uow.execute(async repos => {
        if (++attempts === 2) release.resolve();
        await credit(repos);
      });
      await Promise.all([first, second]);
    } finally {
      release.resolve();
      await first;
    }
    expect(attempts).toBeGreaterThanOrEqual(2);
    const result = await uow.execute(repos => repos.wallets.findById(id));
    expect(result?.balance.toString()).toBe("2.00");
    expect(result?.version).toBe(3);
    expect(await uow.execute(repos => repos.wallets.reconcile(id))).toMatchObject({ storedBalance: "2.00", calculatedBalance: "2.00", consistent: true, checkedEntries: 2 });
  } finally {
    await orm?.close(true);
    try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); }
    finally { await admin.close(true); }
  }
}, 20_000);
