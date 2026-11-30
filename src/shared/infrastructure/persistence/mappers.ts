import { Money } from "../../domain/money";
import { Wallet } from "../../../modules/wagering/domain/wallet";
import { WalletLedgerEntry, LedgerDirection } from "../../../modules/wagering/domain/wallet-ledger-entry";
import { WagerTransaction, WagerTransactionKind, WagerTransactionStatus } from "../../../modules/wagering/domain/wager-transaction";
import { FailureCode } from "../../../modules/wagering/domain/failure-code";
import { InboxMessage } from "../../../modules/messaging/domain/inbox-message";
import { OutboxMessage } from "../../../modules/messaging/domain/outbox-message";
import type { WalletRecord, LedgerEntryRecord, WagerTransactionRecord, InboxMessageRecord, OutboxMessageRecord } from "./models";

const money = (amount: string, currency: string) => Money.from({ amount, currency });

function enumValue<T extends string>(values: Record<string, T>, value: unknown): T {
  const result = Object.values(values).find(candidate => candidate === value);
  if (result === undefined) throw new Error("Valor persistido inválido");
  return result;
}

export const walletMapper = {
  toRecord(wallet: Wallet): WalletRecord {
    return { id: wallet.id, playerId: wallet.playerId, currency: wallet.currency, balance: wallet.balance.toString(), version: wallet.version, createdAt: wallet.createdAt, updatedAt: wallet.updatedAt };
  },
  toDomain(row: WalletRecord): Wallet {
    return Wallet.rehydrate({ ...row, balance: money(row.balance, row.currency) });
  },
};

export const ledgerMapper = {
  toRecord(entry: WalletLedgerEntry): LedgerEntryRecord {
    return { id: entry.id, walletId: entry.walletId, transactionId: entry.transactionId, direction: entry.direction, amount: entry.money.toString(), currency: entry.money.currency, balanceBefore: entry.balanceBefore.toString(), balanceAfter: entry.balanceAfter.toString(), createdAt: entry.createdAt };
  },
  toDomain(row: LedgerEntryRecord): WalletLedgerEntry {
    return WalletLedgerEntry.rehydrate({ ...row, direction: enumValue(LedgerDirection, row.direction), money: money(row.amount, row.currency), balanceBefore: money(row.balanceBefore, row.currency), balanceAfter: money(row.balanceAfter, row.currency) });
  },
};

export const wagerMapper = {
  toRecord(wager: WagerTransaction): WagerTransactionRecord {
    const snapshot = wager.resultSnapshot;
    return {
      id: wager.id, providerId: wager.providerId, externalTransactionId: wager.externalTransactionId,
      idempotencyKey: wager.idempotencyKey, payloadHash: wager.payloadHash, walletId: wager.walletId,
      playerId: wager.playerId, roundId: wager.roundId, gameId: wager.gameId, kind: wager.kind,
      amount: wager.money.toString(), currency: wager.money.currency, status: wager.status,
      referenceExternalTransactionId: wager.referenceExternalTransactionId, referenceTransactionId: wager.referenceTransactionId,
      failureCode: wager.failureCode, createdAt: wager.createdAt, processedAt: wager.processedAt,
      resultSnapshot: snapshot && { transactionId: snapshot.transactionId, status: snapshot.status, balance: snapshot.balance?.toJSON(), failureCode: snapshot.failureCode },
      referenceAttempts: 0,
    };
  },
  toDomain(row: WagerTransactionRecord): WagerTransaction {
    const snapshot = row.resultSnapshot;
    const balance = snapshot?.balance;
    let snapshotBalance: Money | undefined;
    if (balance != null) {
      if (typeof balance !== "object" || !("amount" in balance) || !("currency" in balance) || typeof balance.amount !== "string" || typeof balance.currency !== "string") throw new Error("Snapshot monetário inválido");
      snapshotBalance = money(balance.amount, balance.currency);
    }
    return WagerTransaction.rehydrate({
      id: row.id, providerId: row.providerId, externalTransactionId: row.externalTransactionId, idempotencyKey: row.idempotencyKey, payloadHash: row.payloadHash, walletId: row.walletId, playerId: row.playerId, createdAt: row.createdAt, kind: enumValue(WagerTransactionKind, row.kind), status: enumValue(WagerTransactionStatus, row.status),
      money: money(row.amount, row.currency), roundId: row.roundId ?? undefined, gameId: row.gameId ?? undefined,
      referenceExternalTransactionId: row.referenceExternalTransactionId ?? undefined, referenceTransactionId: row.referenceTransactionId ?? undefined,
      failureCode: row.failureCode == null ? undefined : enumValue(FailureCode, row.failureCode), processedAt: row.processedAt ?? undefined,
      resultSnapshot: snapshot == null ? undefined : {
        transactionId: row.id, status: enumValue(WagerTransactionStatus, snapshot.status),
        balance: snapshotBalance, failureCode: snapshot.failureCode == null ? undefined : enumValue(FailureCode, snapshot.failureCode),
      },
    });
  },
};

export const inboxMapper = {
  toRecord(message: InboxMessage): InboxMessageRecord {
    return { consumerName: message.consumerName, messageId: message.messageId, payloadHash: message.payloadHash, receivedAt: message.receivedAt, processedAt: message.processedAt };
  },
  toDomain(row: InboxMessageRecord): InboxMessage { return InboxMessage.rehydrate({ ...row, processedAt: row.processedAt ?? undefined }); },
};

export const outboxMapper = {
  toRecord(message: OutboxMessage): OutboxMessageRecord {
    return { id: message.id, aggregateId: message.aggregateId, eventType: message.eventType, payload: { ...message.payload }, occurredAt: message.occurredAt, attempts: message.attempts, nextAttemptAt: message.nextAttemptAt, publishedAt: message.publishedAt };
  },
  toDomain(row: OutboxMessageRecord): OutboxMessage { return OutboxMessage.rehydrate({ ...row, nextAttemptAt: row.nextAttemptAt ?? undefined, publishedAt: row.publishedAt ?? undefined }); },
};
