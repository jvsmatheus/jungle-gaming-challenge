import { expect, test } from "bun:test";
import { Money } from "../../src/shared/domain/money";
import { Wallet } from "../../src/modules/wagering/domain/wallet";
import { WagerTransaction, WagerTransactionKind } from "../../src/modules/wagering/domain/wager-transaction";
import { walletMapper, wagerMapper, ledgerMapper, inboxMapper, outboxMapper } from "../../src/shared/infrastructure/persistence/mappers";
import { InboxMessage } from "../../src/modules/messaging/domain/inbox-message";
import { OutboxMessage } from "../../src/modules/messaging/domain/outbox-message";

test("maps wallet, wager snapshot and ledger without losing monetary precision", () => {
  const id = crypto.randomUUID(), playerId = crypto.randomUUID(), transactionId = crypto.randomUUID(), createdAt = new Date();
  const initialBalance = Money.from({ amount: "999999999999999999.99", currency: "BRL" });
  const { wallet, ledgerEntry } = Wallet.open({ id, playerId, createdAt, initialBalance, opening: { transactionId, ledgerEntryId: crypto.randomUUID() } });
  const wager = WagerTransaction.create({ id: transactionId, walletId: id, playerId, providerId: "INTERNAL", externalTransactionId: "opening:" + id, idempotencyKey: "opening:" + id, payloadHash: "hash", kind: WagerTransactionKind.Opening, money: initialBalance, createdAt });
  wager.markProcessed(undefined, createdAt, wallet.balance);
  expect(walletMapper.toDomain(walletMapper.toRecord(wallet)).balance.toString()).toBe(initialBalance.toString());
  expect(wagerMapper.toDomain(wagerMapper.toRecord(wager)).resultSnapshot?.balance?.toString()).toBe(initialBalance.toString());
  if (!ledgerEntry) throw new Error("Ledger ausente");
  expect(ledgerMapper.toDomain(ledgerMapper.toRecord(ledgerEntry)).isBalanced()).toBe(true);
});

test("maps message lifecycle and payload without changing identities", () => {
  const at = new Date();
  const inbox = InboxMessage.receive({ consumerName: "worker", messageId: "message", payloadHash: "hash", receivedAt: at });
  inbox.markProcessed(at);
  expect(inboxMapper.toDomain(inboxMapper.toRecord(inbox)).processedAt).toEqual(at);
  const outbox = OutboxMessage.rehydrate({ id: crypto.randomUUID(), aggregateId: crypto.randomUUID(), eventType: "Test", payload: { amount: "0.10" }, occurredAt: at, attempts: 0 });
  outbox.markPublished(at);
  const result = outboxMapper.toDomain(outboxMapper.toRecord(outbox));
  expect(result.payload).toEqual({ amount: "0.10" });
  expect(result.publishedAt).toEqual(at);
});
