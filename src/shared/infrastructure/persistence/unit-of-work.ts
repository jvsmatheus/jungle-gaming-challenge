import { IsolationLevel, LockMode } from "@mikro-orm/core";
import { loadEnvironment } from "../../../config/environment";
import { retrySql, type SqlRetryPolicy } from "./sql-retry";
import type { EntityManager } from "@mikro-orm/postgresql";
import type { Repositories, UnitOfWork, WalletReconciliation } from "../../application/unit-of-work";
import { walletMapper, wagerMapper, ledgerMapper, inboxMapper, outboxMapper } from "./mappers";
import { WalletRecordSchema, WagerTransactionRecordSchema, LedgerEntryRecordSchema, InboxMessageRecordSchema, OutboxMessageRecordSchema } from "./models";

function assertUpdated(count: number): void {
  if (count !== 1) throw new Error("Registro não encontrado para atualização");
}

export function createRepositories(em: EntityManager): Repositories {
  const lockedWallets = new Set<string>();
  return {
    wallets: {
      async reconcile(id) {
        const schema = em.schema ?? em.config.getSchema();
        const prefix = schema ? '"' + schema.replaceAll('"', '""') + '".' : "";
        // Um único snapshot SQL compara o saldo materializado e a soma exata do ledger.
        const rows = await em.execute<(Omit<WalletReconciliation, "checkedEntries"> & { checkedEntries: string })[]>(`
          select w.id as "walletId", w.currency, w.balance::text as "storedBalance",
                 a.total::text as "calculatedBalance", (w.balance - a.total)::text as difference,
                 w.balance = a.total as consistent, a.entries::text as "checkedEntries"
          from ${prefix}wallets w
          cross join lateral (
            select coalesce(sum(case when direction = 'CREDIT' then amount else -amount end), 0.00) as total,
                   count(*) as entries
            from ${prefix}wallet_ledger_entries where wallet_id = w.id
          ) a where w.id = ?
        `, [id]);
        const row = rows[0];
        if (!row) return undefined;
        const checkedEntries = Number(row.checkedEntries);
        if (!Number.isSafeInteger(checkedEntries)) throw new Error("Contagem de ledger excede limite seguro");
        return { ...row, checkedEntries };
      },
      async findByIdForUpdate(id) {
        const row = await em.findOne(WalletRecordSchema, { id }, { refresh: true, lockMode: LockMode.PESSIMISTIC_WRITE });
        if (row) lockedWallets.add(row.id);
        return row ? walletMapper.toDomain(row) : undefined;
      },
      async findById(id) {
        const row = await em.findOne(WalletRecordSchema, { id }, { refresh: true });
        return row ? walletMapper.toDomain(row) : undefined;
      },
      async findByPlayer(playerId, currency) {
        const row = await em.findOne(WalletRecordSchema, { playerId, currency }, { refresh: true });
        return row ? walletMapper.toDomain(row) : undefined;
      },
      async insert(wallet) { await em.insert(WalletRecordSchema, walletMapper.toRecord(wallet)); },
      async update(wallet) {
        if (!lockedWallets.has(wallet.id)) throw new Error("Atualização exige bloqueio da carteira");
        const { balance, version, updatedAt } = walletMapper.toRecord(wallet);
        assertUpdated(await em.nativeUpdate(WalletRecordSchema, { id: wallet.id }, { balance, version, updatedAt }));
      },
    },
    wagers: {
      async findPendingReferences(now, expiredBefore, limit) {
        const rows = await em.find(WagerTransactionRecordSchema, { status: "PENDING_REFERENCE", $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }, { createdAt: { $lte: expiredBefore } }] },
          { orderBy: { createdAt: "ASC", id: "ASC" }, limit, refresh: true });
        return rows.map(row => ({ id: row.id, walletId: row.walletId, attempts: row.referenceAttempts, nextAttemptAt: row.nextAttemptAt ?? undefined }));
      },
      async referenceSchedule(id) {
        const row = await em.findOne(WagerTransactionRecordSchema, { id }, { refresh: true });
        return row ? { id: row.id, walletId: row.walletId, attempts: row.referenceAttempts, nextAttemptAt: row.nextAttemptAt ?? undefined } : undefined;
      },
      async scheduleReference(id, attempts, nextAttemptAt) {
        assertUpdated(await em.nativeUpdate(WagerTransactionRecordSchema, { id, status: "PENDING_REFERENCE" }, { referenceAttempts: attempts, nextAttemptAt }));
      },
      async hasProcessedReversal(referenceId) {
        return (await em.count(WagerTransactionRecordSchema, { referenceTransactionId: referenceId, status: "PROCESSED", kind: { $in: ["REFUND", "ROLLBACK"] } })) > 0;
      },
      async reserve(wager) {
        const row = wagerMapper.toRecord(wager);
        // O schema do ORM pode estar na configuração global, sem estar definido no fork.
        const schema = em.schema ?? em.config.getSchema();
        const table = schema ? '"' + schema.replaceAll('"', '""') + '"."wager_transactions"' : '"wager_transactions"';
        const result = await em.execute<{ id: string }[]>(`insert into ${table} (id, provider_id, external_transaction_id, idempotency_key, payload_hash, wallet_id, player_id, round_id, game_id, kind, amount, currency, reference_external_transaction_id, status, created_at, reference_attempts) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0) on conflict do nothing returning id`,
          [row.id, row.providerId, row.externalTransactionId, row.idempotencyKey, row.payloadHash, row.walletId, row.playerId, row.roundId ?? null, row.gameId ?? null, row.kind, row.amount, row.currency, row.referenceExternalTransactionId ?? null, row.status, row.createdAt]);
        return result.length === 1;
      },
      async findByIdForUpdate(id) {
        const row = await em.findOne(WagerTransactionRecordSchema, { id }, { refresh: true, lockMode: LockMode.PESSIMISTIC_WRITE });
        return row ? wagerMapper.toDomain(row) : undefined;
      },
      async findById(id) {
        const row = await em.findOne(WagerTransactionRecordSchema, { id }, { refresh: true });
        return row ? wagerMapper.toDomain(row) : undefined;
      },
      async findByExternalId(providerId, externalTransactionId) {
        const row = await em.findOne(WagerTransactionRecordSchema, { providerId, externalTransactionId }, { refresh: true });
        return row ? wagerMapper.toDomain(row) : undefined;
      },
      async findByIdempotencyKey(providerId, idempotencyKey) {
        const row = await em.findOne(WagerTransactionRecordSchema, { providerId, idempotencyKey }, { refresh: true });
        return row ? wagerMapper.toDomain(row) : undefined;
      },
      async insert(wager) { await em.insert(WagerTransactionRecordSchema, wagerMapper.toRecord(wager)); },
      async update(wager) {
        const { status, referenceTransactionId, failureCode, processedAt, resultSnapshot } = wagerMapper.toRecord(wager);
        assertUpdated(await em.nativeUpdate(WagerTransactionRecordSchema, { id: wager.id }, { status, referenceTransactionId, failureCode, processedAt, resultSnapshot, ...(wager.isTerminal() ? { nextAttemptAt: null } : {}) }));
      },
    },
    ledger: {
      async list(walletId, limit, cursor) {
        const where = cursor ? { walletId, $or: [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { $lt: cursor.id } }] } : { walletId };
        const rows = await em.find(LedgerEntryRecordSchema, where, { orderBy: { createdAt: "DESC", id: "DESC" }, limit });
        return rows.map(ledgerMapper.toDomain);
      },
      async insert(entry) { await em.insert(LedgerEntryRecordSchema, ledgerMapper.toRecord(entry)); },
      async findByTransaction(walletId, transactionId) {
        const row = await em.findOne(LedgerEntryRecordSchema, { walletId, transactionId }, { refresh: true });
        return row ? ledgerMapper.toDomain(row) : undefined;
      },
    },
    inbox: {
      async reserve(message) {
        const schema = em.schema ?? em.config.getSchema();
        const table = schema ? '"' + schema.replaceAll('"', '""') + '"."inbox_messages"' : '"inbox_messages"';
        const rows = await em.execute<{ message_id: string }[]>(`insert into ${table} (consumer_name, message_id, payload_hash, received_at) values (?, ?, ?, ?) on conflict do nothing returning message_id`, [message.consumerName, message.messageId, message.payloadHash, message.receivedAt]);
        return rows.length === 1;
      },
      async find(consumerName, messageId) {
        const row = await em.findOne(InboxMessageRecordSchema, { consumerName, messageId }, { refresh: true });
        return row ? inboxMapper.toDomain(row) : undefined;
      },
      async insert(message) { await em.insert(InboxMessageRecordSchema, inboxMapper.toRecord(message)); },
      async update(message) {
        assertUpdated(await em.nativeUpdate(InboxMessageRecordSchema, { consumerName: message.consumerName, messageId: message.messageId }, { processedAt: message.processedAt }));
      },
    },
    outbox: {
      async lockDue(now, limit) {
        const rows = await em.find(OutboxMessageRecordSchema, { publishedAt: null, $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }] },
          { orderBy: { occurredAt: "ASC", id: "ASC" }, limit, lockMode: LockMode.PESSIMISTIC_PARTIAL_WRITE, refresh: true });
        return rows.map(outboxMapper.toDomain);
      },
      async findById(id) {
        const row = await em.findOne(OutboxMessageRecordSchema, { id }, { refresh: true });
        return row ? outboxMapper.toDomain(row) : undefined;
      },
      async insert(message) { await em.insert(OutboxMessageRecordSchema, outboxMapper.toRecord(message)); },
      async update(message) {
        assertUpdated(await em.nativeUpdate(OutboxMessageRecordSchema, { id: message.id }, { attempts: message.attempts, nextAttemptAt: message.nextAttemptAt ?? null, publishedAt: message.publishedAt ?? null }));
      },
    },
  };
}

export class MikroOrmUnitOfWork implements UnitOfWork {
  constructor(private readonly em: EntityManager, private readonly policy: SqlRetryPolicy = loadEnvironment().sql) {}
  execute<T>(work: (repositories: Repositories) => Promise<T>): Promise<T> {
    // O retry ocorre depois do rollback, com outro contexto e novas leituras.
    return retrySql(() => this.em.fork({ clear: true, useContext: false }).transactional(async tx => {
      await tx.execute("select set_config('lock_timeout', ?, true)", [this.policy.lockTimeoutMs + "ms"]);
      return work(createRepositories(tx));
    }, { isolationLevel: IsolationLevel.READ_COMMITTED }), this.policy);
  }
}