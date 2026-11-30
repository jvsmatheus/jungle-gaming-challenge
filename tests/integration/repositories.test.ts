import { expect, test } from "bun:test";
import { createOrm } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { Money } from "../../src/shared/domain/money";
import { Wallet } from "../../src/modules/wagering/domain/wallet";
import { WagerTransaction, WagerTransactionKind } from "../../src/modules/wagering/domain/wager-transaction";
import { InboxMessage } from "../../src/modules/messaging/domain/inbox-message";
import { OutboxMessage } from "../../src/modules/messaging/domain/outbox-message";

test("persists and rehydrates all five records in one transaction and rolls back all writes on failure", async () => {
  const orm = await createOrm();
  const uow = new MikroOrmUnitOfWork(orm.em);
  const id = crypto.randomUUID(), playerId = crypto.randomUUID(), transactionId = crypto.randomUUID(), eventId = crypto.randomUUID(), messageId = crypto.randomUUID(), at = new Date();
  const money = Money.from({ amount: "999999999999999999.99", currency: "BRL" });
  const { wallet, ledgerEntry } = Wallet.open({ id, playerId, initialBalance: money, createdAt: at, opening: { transactionId, ledgerEntryId: crypto.randomUUID() } });
  if (!ledgerEntry) throw new Error("Ledger ausente");
  const wager = WagerTransaction.create({ id: transactionId, walletId: id, playerId, providerId: "INTERNAL", externalTransactionId: "opening:" + id, idempotencyKey: "opening:" + id, payloadHash: "hash", kind: WagerTransactionKind.Opening, money, createdAt: at });
  const inbox = InboxMessage.receive({ consumerName: "test", messageId, payloadHash: "hash", receivedAt: at });
  const outbox = OutboxMessage.rehydrate({ id: eventId, aggregateId: id, eventType: "Test", payload: { amount: money.toString() }, occurredAt: at, attempts: 0, nextAttemptAt: at });
  const rollback = new Error("Rollback intencional do teste");
  try {
    await uow.execute(async repos => {
      await repos.inbox.insert(inbox);
      await repos.wallets.insert(wallet);
      await repos.wagers.insert(wager);
      await repos.ledger.insert(ledgerEntry);
      await repos.outbox.insert(outbox);
      wager.markProcessed(undefined, at, wallet.balance);
      inbox.markProcessed(at);
      outbox.markPublished(at);
      await repos.wagers.update(wager);
      await repos.inbox.update(inbox);
      await repos.outbox.update(outbox);
      expect((await repos.wallets.findByPlayer(playerId, "BRL"))?.balance.toString()).toBe(money.toString());
      expect((await repos.wagers.findByIdempotencyKey("INTERNAL", "opening:" + id))?.resultSnapshot?.balance?.toString()).toBe(money.toString());
      expect((await repos.wagers.findByExternalId("INTERNAL", "opening:" + id))?.id).toBe(transactionId);
      expect((await repos.ledger.findByTransaction(id, transactionId))?.isBalanced()).toBe(true);
      expect((await repos.inbox.find("test", messageId))?.isProcessed()).toBe(true);
      const event = await repos.outbox.findById(eventId);
      expect(event?.isPending()).toBe(false);
      expect(event?.nextAttemptAt).toBeUndefined();
      expect((await repos.wallets.reconcile(id))?.consistent).toBe(true);
      throw rollback;
    }).then(() => { throw new Error("Rollback não ocorreu"); }, error => { if (error !== rollback) throw error; });
    await uow.execute(async repos => {
      expect(await repos.wallets.findById(id)).toBeUndefined();
      expect(await repos.wagers.findById(transactionId)).toBeUndefined();
      expect(await repos.ledger.findByTransaction(id, transactionId)).toBeUndefined();
      expect(await repos.inbox.find("test", messageId)).toBeUndefined();
      expect(await repos.outbox.findById(eventId)).toBeUndefined();
    });
  } finally { await orm.close(true); }
}, 20_000);
