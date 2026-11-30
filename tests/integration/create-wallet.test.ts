import "reflect-metadata";
import { expect, test } from "bun:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { GetWallet } from "../../src/modules/wagering/application/get-wallet";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { ReconcileWallet } from "../../src/modules/wagering/application/reconcile-wallet";
import { GetLedger, GetWager } from "../../src/modules/wagering/application/queries";
import { WagerController, ProviderWagerController } from "../../src/modules/wagering/presentation/wager.controller";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { WalletController } from "../../src/modules/wagering/presentation/wallet.controller";
import { WagerTransactionStatus } from "../../src/modules/wagering/domain/wager-transaction";
import { loadEnvironment } from "../../src/config/environment";

test("HTTP wallet and wager contracts preserve balances and idempotency", async () => {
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
    const divergences: string[] = [];
    @Module({ controllers: [WalletController, WagerController, ProviderWagerController], providers: [{ provide: CreateWallet, useValue: new CreateWallet(uow) }, { provide: GetWallet, useValue: new GetWallet(uow) }, { provide: ProcessWager, useValue: new ProcessWager(uow) }, { provide: GetLedger, useValue: new GetLedger(uow) }, { provide: GetWager, useValue: new GetWager(uow) }, { provide: ReconcileWallet, useValue: new ReconcileWallet(uow, { divergence: id => divergences.push(id) }) }] })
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
      const wagerUrl = (await app.getUrl()) + "/wagering/transactions";
      const wagerData = { providerId: "test", externalTransactionId: "bet", playerId: player, walletId: created.id, roundId: "round", gameId: "game", kind: "BET", money: { amount: "25.00", currency: "BRL" } };
      const submit = (data: object, key?: string) => fetch(wagerUrl, { method: "POST", headers: { "content-type": "application/json", ...(key === undefined ? {} : { "idempotency-key": key }) }, body: JSON.stringify(data) });
      expect((await submit(wagerData)).status).toBe(400);
      const result = await submit(wagerData, "bet");
      expect(result.status).toBe(200);
      const original = await result.json() as { transactionId: string };
      expect(original).toMatchObject({ status: "PROCESSED", balance: { amount: "75.00" }, idempotentReplay: false });
      const replay = await submit(wagerData, "bet");
      expect(replay.status).toBe(200);
      expect(await replay.json()).toMatchObject({ ...original, idempotentReplay: true });
      expect((await submit({ ...wagerData, money: { amount: "26.00", currency: "BRL" } }, "bet")).status).toBe(409);
      expect((await submit(wagerData, "other")).status).toBe(409);
      const rejected = await submit({ ...wagerData, externalTransactionId: "reject", money: { amount: "100.00", currency: "BRL" } }, "reject");
      expect(rejected.status).toBe(422);
      expect(await rejected.json()).toMatchObject({ status: "REJECTED", failureCode: "INSUFFICIENT_FUNDS" });
      const pending = await submit({ ...wagerData, externalTransactionId: "pending", kind: "REFUND", referenceExternalTransactionId: "missing" }, "pending");
      expect(pending.status).toBe(202);
      expect(await pending.json()).toMatchObject({ status: "PENDING_REFERENCE" });
      expect((await submit({ ...wagerData, externalTransactionId: "missing-wallet", walletId: crypto.randomUUID() }, "missing-wallet")).status).toBe(404);
      const balance = await fetch(url + "/" + created.id);
      expect(await balance.json()).toMatchObject({ balance: { amount: "75.00" }, version: 2 });
      const byId = await fetch(wagerUrl + "/" + original.transactionId);
      expect(byId.status).toBe(200);
      const byIdBody = await byId.json();
      expect(byIdBody).toMatchObject({ id: original.transactionId, status: "PROCESSED", money: { amount: "25.00", currency: "BRL" } });
      const byExternal = await fetch((await app.getUrl()) + "/providers/test/wagering/transactions/bet");
      expect(byExternal.status).toBe(200);
      expect(await byExternal.json()).toEqual(byIdBody);
      expect((await fetch(wagerUrl + "/" + crypto.randomUUID())).status).toBe(404);
      const ledgerUrl = url + "/" + created.id + "/ledger";
      const page = await fetch(ledgerUrl + "?limit=1");
      expect(page.status).toBe(200);
      const firstPage = await page.json() as { items: { id: string; direction: string }[]; nextCursor: string };
      expect(firstPage.items).toHaveLength(1);
      expect(firstPage.items[0]?.direction).toBe("DEBIT");
      expect(typeof firstPage.nextCursor).toBe("string");
      const next = await fetch(ledgerUrl + "?limit=1&cursor=" + firstPage.nextCursor);
      expect(next.status).toBe(200);
      const secondPage = await next.json() as { items: { id: string; direction: string }[]; nextCursor: string | null };
      expect(secondPage.items).toHaveLength(1);
      expect(secondPage.items[0]?.direction).toBe("CREDIT");
      expect(secondPage.items[0]?.id).not.toBe(firstPage.items[0]?.id);
      expect(secondPage.nextCursor).toBeNull();
      const invalidCursor = await fetch(ledgerUrl + "?cursor=invalid");
      expect(invalidCursor.status).toBe(400);
      expect(await invalidCursor.json()).toMatchObject({ code: "INVALID_CURSOR" });
      expect((await fetch(ledgerUrl + "?limit=0")).status).toBe(400);
      const reconcile = (id: string) => fetch(url + "/" + id + "/reconciliation", { method: "POST" });
      const consistent = await reconcile(created.id);
      expect(consistent.status).toBe(200);
      expect(await consistent.json()).toMatchObject({ storedBalance: { amount: "75.00" }, calculatedBalance: { amount: "75.00" }, difference: { amount: "0.00" }, consistent: true, checkedEntries: 2 });
      expect(await (await reconcile(zeroWallet.id)).json()).toMatchObject({ calculatedBalance: { amount: "0.00" }, consistent: true, checkedEntries: 0 });
      expect((await reconcile(crypto.randomUUID())).status).toBe(404);
      // Divergência artificial somente no schema descartável do teste.
      await admin.em.fork().execute(`update ${schema}.wallets set balance = 74.00 where id = ?`, [created.id]);
      const inconsistent = await reconcile(created.id);
      expect(inconsistent.status).toBe(200);
      expect(await inconsistent.json()).toMatchObject({ storedBalance: { amount: "74.00" }, calculatedBalance: { amount: "75.00" }, difference: { amount: "-1.00" }, consistent: false, checkedEntries: 2 });
      expect(divergences).toEqual([created.id]);
      expect(await (await fetch(url + "/" + created.id)).json()).toMatchObject({ balance: { amount: "74.00" }, version: 2 });
      // Restaura apenas a alteração artificial do teste de divergência.
      await admin.em.fork().execute(`update ${schema}.wallets set balance = 75.00 where id = ?`, [created.id]);
      for (const id of [created.id, zeroWallet.id, exactWallet.id]) {
        expect(await (await reconcile(id)).json()).toMatchObject({ consistent: true, difference: { amount: "0.00" } });
      }
    } finally { await app.close(); }
  } finally {
    await orm?.close(true);
    try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); }
    finally { await admin.close(true); }
  }
}, 20_000);
