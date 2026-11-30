import { expect, test } from "bun:test";
import { InboxMessage } from "../../src/modules/messaging/domain/inbox-message";
import { OutboxMessage } from "../../src/modules/messaging/domain/outbox-message";
import { Money } from "../../src/shared/domain/money";
import { Wallet } from "../../src/modules/wagering/domain/wallet";
import { FailureCode } from "../../src/modules/wagering/domain/failure-code";
import { WagerTransaction, WagerTransactionKind as Kind } from "../../src/modules/wagering/domain/wager-transaction";
import { WalletBalanceChanged, WagerTransactionProcessed, WagerTransactionRejected, WagerTransactionPendingReference } from "../../src/modules/wagering/domain/wager-events";

const now = new Date("2026-01-01T00:00:00Z");
const context = { eventId: "event", correlationId: "correlation", occurredAt: now };
const money = Money.from({ amount: "20.00", currency: "BRL" });
const create = (kind = Kind.Loss, referenceExternalTransactionId?: string) => WagerTransaction.create({
  id: "tx", providerId: "provider", externalTransactionId: "external",
  idempotencyKey: "key", payloadHash: "hash", walletId: "wallet", playerId: "player",
  roundId: "round", gameId: "game", kind, money, createdAt: now, referenceExternalTransactionId,
});

test("Inbox tracks identity, content and immutable processing timestamp", () => {
  const inbox = InboxMessage.receive({ messageId: "msg", consumerName: "consumer", payloadHash: "hash", receivedAt: now });
  expect(inbox.isProcessed()).toBe(false);
  expect(inbox.matchesPayload("hash")).toBe(true);
  expect(inbox.matchesPayload("other")).toBe(false);
  inbox.markProcessed(now);
  expect(inbox.isProcessed()).toBe(true);
  inbox.processedAt?.setFullYear(2030);
  expect(inbox.processedAt?.getFullYear()).toBe(2026);
  expect(() => inbox.markProcessed(now)).toThrow();
});

test("creates versioned events for processed, rejected and pending transactions", () => {
  const processed = create();
  expect(() => WagerTransactionProcessed.from(processed, context)).toThrow();
  processed.markProcessed(undefined, now, money);
  const event = WagerTransactionProcessed.from(processed, context);
  expect(event.toJSON().eventType).toBe("WagerTransactionProcessed");
  expect(event.toJSON().version).toBe(1);
  expect(event.toJSON().data.money).toEqual({ amount: "20.00", currency: "BRL" });
  const rejected = create(Kind.Bet);
  rejected.reject(FailureCode.InsufficientFunds);
  expect(WagerTransactionRejected.from(rejected, context).data.failureCode).toBe(FailureCode.InsufficientFunds);
  const pending = create(Kind.Refund, "reference");
  pending.markPendingReference();
  expect(WagerTransactionPendingReference.from(pending, context).data.referenceExternalTransactionId).toBe("reference");
});

test("balance event serializes ledger data and rejects inconsistent state", () => {
  const { wallet } = Wallet.open({ id: "wallet", playerId: "player", initialBalance: Money.zero("BRL"), createdAt: now });
  const entry = wallet.credit({ transactionId: "tx", ledgerEntryId: "ledger", money, occurredAt: now });
  const event = WalletBalanceChanged.from(wallet, entry, context);
  expect(event.data.balanceAfter.amount).toBe("20.00");
  expect(event.data.walletVersion).toBe(2);
  expect(Object.isFrozen(event.data.balanceAfter)).toBe(true);
  expect(event.toJSON().occurredAt).toBe(now.toISOString());
});

test("Outbox preserves event identity across retries and rehydration", () => {
  const tx = create();
  tx.markProcessed(undefined, now, money);
  const event = WagerTransactionProcessed.from(tx, context);
  const outbox = OutboxMessage.enqueue(event);
  expect(outbox.id).toBe(event.eventId);
  expect(outbox.isDue(now)).toBe(true);
  outbox.scheduleRetry(now, { baseMs: 1000, maxMs: 1500 }, () => 0.5);
  expect(outbox.attempts).toBe(1);
  expect(outbox.nextAttemptAt?.getTime()).toBe(now.getTime() + 500);
  expect(outbox.isDue(now)).toBe(false);
  outbox.scheduleRetry(now, { baseMs: 1000, maxMs: 1500 }, () => 0.5);
  expect(outbox.nextAttemptAt?.getTime()).toBe(now.getTime() + 750);
  const restored = OutboxMessage.rehydrate({
    id: outbox.id, eventType: outbox.eventType, aggregateId: outbox.aggregateId,
    payload: outbox.payload, occurredAt: now, attempts: outbox.attempts, nextAttemptAt: outbox.nextAttemptAt,
  });
  expect(restored.payload).toEqual(JSON.parse(JSON.stringify(event)));
  expect(restored.attempts).toBe(2);
  restored.markPublished(now);
  expect(restored.isPending()).toBe(false);
  expect(restored.isDue(now)).toBe(false);
  expect(() => restored.scheduleRetry(now, { baseMs: 1000, maxMs: 1500 })).toThrow();
});
