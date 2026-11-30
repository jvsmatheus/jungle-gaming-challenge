import { EntitySchema, DecimalType } from "@mikro-orm/core";

export interface WalletRecord {
  id: string;
  playerId: string;
  currency: string;
  balance: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
export const WalletRecordSchema = new EntitySchema<WalletRecord>({
  name: "WalletRecord", tableName: "wallets", properties: {
    id: { type: "uuid", fieldName: "id", primary: true },
    playerId: { type: "uuid", fieldName: "player_id" },
    currency: { type: "string", columnType: "text", fieldName: "currency" },
    balance: { type: new DecimalType("string"), precision: 20, scale: 2, fieldName: "balance" },
    version: { type: "integer", fieldName: "version" },
    createdAt: { type: "Date", columnType: "timestamptz", fieldName: "created_at" },
    updatedAt: { type: "Date", columnType: "timestamptz", fieldName: "updated_at" },
  },
});

export interface WagerTransactionRecord {
  id: string;
  providerId: string;
  externalTransactionId: string;
  idempotencyKey: string;
  payloadHash: string;
  walletId: string;
  playerId: string;
  roundId?: string;
  gameId?: string;
  kind: string;
  amount: string;
  currency: string;
  referenceExternalTransactionId?: string;
  referenceTransactionId?: string;
  status: string;
  failureCode?: string;
  createdAt: Date;
  processedAt?: Date;
  resultSnapshot?: Record<string, unknown>;
  referenceAttempts: number;
  nextAttemptAt?: Date;
}
export const WagerTransactionRecordSchema = new EntitySchema<WagerTransactionRecord>({
  name: "WagerTransactionRecord", tableName: "wager_transactions", properties: {
    id: { type: "uuid", fieldName: "id", primary: true },
    providerId: { type: "string", columnType: "text", fieldName: "provider_id" },
    externalTransactionId: { type: "string", columnType: "text", fieldName: "external_transaction_id" },
    idempotencyKey: { type: "string", columnType: "text", fieldName: "idempotency_key" },
    payloadHash: { type: "string", columnType: "text", fieldName: "payload_hash" },
    walletId: { type: "uuid", fieldName: "wallet_id" },
    playerId: { type: "uuid", fieldName: "player_id" },
    roundId: { type: "string", columnType: "text", fieldName: "round_id", nullable: true },
    gameId: { type: "string", columnType: "text", fieldName: "game_id", nullable: true },
    kind: { type: "string", columnType: "text", fieldName: "kind" },
    amount: { type: new DecimalType("string"), precision: 20, scale: 2, fieldName: "amount" },
    currency: { type: "string", columnType: "text", fieldName: "currency" },
    referenceExternalTransactionId: { type: "string", columnType: "text", fieldName: "reference_external_transaction_id", nullable: true },
    referenceTransactionId: { type: "uuid", fieldName: "reference_transaction_id", nullable: true },
    status: { type: "string", columnType: "text", fieldName: "status" },
    failureCode: { type: "string", columnType: "text", fieldName: "failure_code", nullable: true },
    createdAt: { type: "Date", columnType: "timestamptz", fieldName: "created_at" },
    processedAt: { type: "Date", columnType: "timestamptz", fieldName: "processed_at", nullable: true },
    resultSnapshot: { type: "json", columnType: "jsonb", fieldName: "result_snapshot", nullable: true },
    referenceAttempts: { type: "integer", fieldName: "reference_attempts" },
    nextAttemptAt: { type: "Date", columnType: "timestamptz", fieldName: "next_attempt_at", nullable: true },
  },
});

export interface LedgerEntryRecord {
  id: string;
  walletId: string;
  transactionId: string;
  direction: string;
  amount: string;
  currency: string;
  balanceBefore: string;
  balanceAfter: string;
  createdAt: Date;
}
export const LedgerEntryRecordSchema = new EntitySchema<LedgerEntryRecord>({
  name: "LedgerEntryRecord", tableName: "wallet_ledger_entries", properties: {
    id: { type: "uuid", fieldName: "id", primary: true },
    walletId: { type: "uuid", fieldName: "wallet_id" },
    transactionId: { type: "uuid", fieldName: "transaction_id" },
    direction: { type: "string", columnType: "text", fieldName: "direction" },
    amount: { type: new DecimalType("string"), precision: 20, scale: 2, fieldName: "amount" },
    currency: { type: "string", columnType: "text", fieldName: "currency" },
    balanceBefore: { type: new DecimalType("string"), precision: 20, scale: 2, fieldName: "balance_before" },
    balanceAfter: { type: new DecimalType("string"), precision: 20, scale: 2, fieldName: "balance_after" },
    createdAt: { type: "Date", columnType: "timestamptz", fieldName: "created_at" },
  },
});

export interface InboxMessageRecord {
  consumerName: string;
  messageId: string;
  payloadHash: string;
  receivedAt: Date;
  processedAt?: Date;
}
export const InboxMessageRecordSchema = new EntitySchema<InboxMessageRecord>({
  name: "InboxMessageRecord", tableName: "inbox_messages", properties: {
    consumerName: { type: "string", columnType: "text", fieldName: "consumer_name", primary: true },
    messageId: { type: "string", columnType: "text", fieldName: "message_id", primary: true },
    payloadHash: { type: "string", columnType: "text", fieldName: "payload_hash" },
    receivedAt: { type: "Date", columnType: "timestamptz", fieldName: "received_at" },
    processedAt: { type: "Date", columnType: "timestamptz", fieldName: "processed_at", nullable: true },
  },
});

export interface OutboxMessageRecord {
  id: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
  attempts: number;
  nextAttemptAt?: Date;
  publishedAt?: Date;
}
export const OutboxMessageRecordSchema = new EntitySchema<OutboxMessageRecord>({
  name: "OutboxMessageRecord", tableName: "outbox_messages", properties: {
    id: { type: "uuid", fieldName: "id", primary: true },
    aggregateId: { type: "uuid", fieldName: "aggregate_id" },
    eventType: { type: "string", columnType: "text", fieldName: "event_type" },
    payload: { type: "json", columnType: "jsonb", fieldName: "payload" },
    occurredAt: { type: "Date", columnType: "timestamptz", fieldName: "occurred_at" },
    attempts: { type: "integer", fieldName: "attempts" },
    nextAttemptAt: { type: "Date", columnType: "timestamptz", fieldName: "next_attempt_at", nullable: true },
    publishedAt: { type: "Date", columnType: "timestamptz", fieldName: "published_at", nullable: true },
  },
});

export const persistenceEntities = [WalletRecordSchema, WagerTransactionRecordSchema, LedgerEntryRecordSchema, InboxMessageRecordSchema, OutboxMessageRecordSchema];
