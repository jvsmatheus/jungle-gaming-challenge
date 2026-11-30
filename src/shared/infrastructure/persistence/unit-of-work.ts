import type { EntityManager } from "@mikro-orm/postgresql";
import type { Repositories, UnitOfWork } from "../../application/unit-of-work";
import { walletMapper, wagerMapper, ledgerMapper, inboxMapper, outboxMapper } from "./mappers";
import { WalletRecordSchema, WagerTransactionRecordSchema, LedgerEntryRecordSchema, InboxMessageRecordSchema, OutboxMessageRecordSchema } from "./models";

function assertUpdated(count: number): void {
  if (count !== 1) throw new Error("Registro não encontrado para atualização");
}

export function createRepositories(em: EntityManager): Repositories {
  return {
    wallets: {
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
        const { balance, version, updatedAt } = walletMapper.toRecord(wallet);
        assertUpdated(await em.nativeUpdate(WalletRecordSchema, { id: wallet.id }, { balance, version, updatedAt }));
      },
    },
    wagers: {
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
        assertUpdated(await em.nativeUpdate(WagerTransactionRecordSchema, { id: wager.id }, { status, referenceTransactionId, failureCode, processedAt, resultSnapshot }));
      },
    },
    ledger: {
      async insert(entry) { await em.insert(LedgerEntryRecordSchema, ledgerMapper.toRecord(entry)); },
      async findByTransaction(walletId, transactionId) {
        const row = await em.findOne(LedgerEntryRecordSchema, { walletId, transactionId }, { refresh: true });
        return row ? ledgerMapper.toDomain(row) : undefined;
      },
    },
    inbox: {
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
  constructor(private readonly em: EntityManager) {}
  execute<T>(work: (repositories: Repositories) => Promise<T>): Promise<T> {
    // Cada execução recebe um contexto isolado; os repositórios compartilham a mesma transação.
    return this.em.fork({ clear: true, useContext: false }).transactional(tx => work(createRepositories(tx)));
  }
}
