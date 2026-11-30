import "reflect-metadata";
import { expect, test } from "bun:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { GetWallet } from "../../src/modules/wagering/application/get-wallet";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { WalletController } from "../../src/modules/wagering/presentation/wallet.controller";
import { WagerTransactionStatus } from "../../src/modules/wagering/domain/wager-transaction";
import { loadEnvironment } from "../../src/config/environment";

test("POST /wallets creates zero and positive wallets atomically and conflicts on duplicates", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "wallet_test_" + crypto.randomUUID().replaceAll("-", "");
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
      await tx.execute(`grant select, insert, update on wallets, wager_transactions, inbox_messages, outbox_messages to ${role}`);
      await tx.execute(`grant select, insert on wallet_ledger_entries to ${role}`);
    });
    orm = await MikroORM.init({ ...databaseOptions(), schema });
    const uow = new MikroOrmUnitOfWork(orm.em);
    @Module({ controllers: [WalletController], providers: [{ provide: CreateWallet, useValue: new CreateWallet(uow) }, { provide: GetWallet, useValue: new GetWallet(uow) }] })
    class TestModule {}
    const app = await NestFactory.create(TestModule, { logger: false });
    try {
      await app.listen(0, "127.0.0.1");
      const url = (await app.getUrl()) + "/wallets";
      const post = (playerId: string, amount: string, currency = "BRL") => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ playerId, initialBalance: { amount, currency } }) });
      const player = crypto.randomUUID();
      const [a, b] = await Promise.all([post(player, "100.00"), post(player, "100.00")]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const created = await (a.status === 201 ? a : b).json() as { id: string; version: number; balance: { amount: string } };
      const conflict = await (a.status === 409 ? a : b).json();
      expect(conflict).toMatchObject({ code: "WALLET_ALREADY_EXISTS" });
      expect(created.version).toBe(1);
      expect(created.balance.amount).toBe("100.00");
      const zero = await post(crypto.randomUUID(), "0.00");
      expect(zero.status).toBe(201);
      const zeroWallet = await zero.json() as { id: string };
      await uow.execute(async repos => {
        const opening = await repos.wagers.findByExternalId("INTERNAL", "opening:" + created.id);
        expect(opening?.status).toBe(WagerTransactionStatus.Processed);
        expect(opening?.resultSnapshot?.balance?.toString()).toBe("100.00");
        if (!opening) throw new Error("Abertura ausente");
        expect((await repos.ledger.findByTransaction(created.id, opening.id))?.money.toString()).toBe("100.00");
        expect(await repos.wagers.findByExternalId("INTERNAL", "opening:" + zeroWallet.id)).toBeUndefined();
      });
      const queried = await fetch(url + "/" + created.id.toUpperCase());
      expect(queried.status).toBe(200);
      expect(await queried.json()).toEqual(created);
      const zeroQuery = await fetch(url + "/" + zeroWallet.id);
      expect(zeroQuery.status).toBe(200);
      expect(await zeroQuery.json()).toMatchObject({ balance: { amount: "0.00", currency: "BRL" }, version: 1 });
      const missing = await fetch(url + "/" + crypto.randomUUID());
      expect(missing.status).toBe(404);
      expect(await missing.json()).toMatchObject({ code: "WALLET_NOT_FOUND" });
      expect((await fetch(url + "/invalid")).status).toBe(400);
      const exact = await post(crypto.randomUUID(), "999999999999999999.99");
      expect(exact.status).toBe(201);
      const exactWallet = await exact.json() as { id: string };
      const exactQuery = await fetch(url + "/" + exactWallet.id);
      expect(await exactQuery.json()).toMatchObject({ balance: { amount: "999999999999999999.99", currency: "BRL" } });
      const counts = await admin.em.fork().execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.outbox_messages`);
      expect(counts[0]?.count).toBe("4");
      expect((await post(crypto.randomUUID(), "1.00", "USD")).status).toBe(400);
    } finally { await app.close(); }
  } finally {
    await orm?.close(true);
    try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); }
    finally { await admin.close(true); }
  }
}, 20_000);
