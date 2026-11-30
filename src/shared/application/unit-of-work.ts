import type { Wallet } from "../../modules/wagering/domain/wallet";
import type { WagerTransaction } from "../../modules/wagering/domain/wager-transaction";
import type { WalletLedgerEntry } from "../../modules/wagering/domain/wallet-ledger-entry";
import type { InboxMessage } from "../../modules/messaging/domain/inbox-message";
import type { OutboxMessage } from "../../modules/messaging/domain/outbox-message";

export interface WalletReconciliation { walletId: string; currency: string; storedBalance: string; calculatedBalance: string; difference: string; consistent: boolean; checkedEntries: number }

export interface WalletRepository {
  reconcile(id: string): Promise<WalletReconciliation | undefined>;
  findByIdForUpdate(id: string): Promise<Wallet | undefined>;
  findById(id: string): Promise<Wallet | undefined>;
  findByPlayer(playerId: string, currency: string): Promise<Wallet | undefined>;
  insert(wallet: Wallet): Promise<void>;
  update(wallet: Wallet): Promise<void>;
}

export interface ReferenceCandidate { id: string; walletId: string; attempts: number; nextAttemptAt?: Date }

export interface WagerTransactionRepository {
  findPendingReferences(now: Date, expiredBefore: Date, limit: number): Promise<ReferenceCandidate[]>;
  referenceSchedule(id: string): Promise<ReferenceCandidate | undefined>;
  scheduleReference(id: string, attempts: number, nextAttemptAt: Date): Promise<void>;
  reserve(transaction: WagerTransaction): Promise<boolean>;
  hasProcessedReversal(referenceId: string): Promise<boolean>;
  findByIdForUpdate(id: string): Promise<WagerTransaction | undefined>;
  findById(id: string): Promise<WagerTransaction | undefined>;
  findByExternalId(providerId: string, externalTransactionId: string): Promise<WagerTransaction | undefined>;
  findByIdempotencyKey(providerId: string, idempotencyKey: string): Promise<WagerTransaction | undefined>;
  insert(transaction: WagerTransaction): Promise<void>;
  update(transaction: WagerTransaction): Promise<void>;
}

export interface LedgerCursor { createdAt: Date; id: string }

export interface LedgerRepository {
  list(walletId: string, limit: number, cursor?: LedgerCursor): Promise<WalletLedgerEntry[]>;
  insert(entry: WalletLedgerEntry): Promise<void>;
  findByTransaction(walletId: string, transactionId: string): Promise<WalletLedgerEntry | undefined>;
}

export interface InboxRepository {
  reserve(message: InboxMessage): Promise<boolean>;
  find(consumerName: string, messageId: string): Promise<InboxMessage | undefined>;
  insert(message: InboxMessage): Promise<void>;
  update(message: InboxMessage): Promise<void>;
}

export interface OutboxRepository {
  lockDue(now: Date, limit: number): Promise<OutboxMessage[]>;
  findById(id: string): Promise<OutboxMessage | undefined>;
  insert(message: OutboxMessage): Promise<void>;
  update(message: OutboxMessage): Promise<void>;
}

export interface Repositories {
  wallets: WalletRepository;
  wagers: WagerTransactionRepository;
  ledger: LedgerRepository;
  inbox: InboxRepository;
  outbox: OutboxRepository;
}

export interface UnitOfWork {
  execute<T>(work: (repositories: Repositories) => Promise<T>): Promise<T>;
}
