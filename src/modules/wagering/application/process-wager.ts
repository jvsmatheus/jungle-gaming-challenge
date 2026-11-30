import { OutboxMessage } from "../../messaging/domain/outbox-message";
import { WalletBalanceChanged, WagerTransactionProcessed, WagerTransactionRejected, WagerTransactionPendingReference } from "../domain/wager-events";
import { WagerTransactionStatus } from "../domain/wager-transaction";
import type { Repositories, UnitOfWork } from "../../../shared/application/unit-of-work";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import { FailureCode } from "../domain/failure-code";
import { BalanceLimitExceededError, InsufficientFundsError, Wallet } from "../domain/wallet";
import { LedgerDirection, type WalletLedgerEntry } from "../domain/wallet-ledger-entry";
import { WagerTransaction } from "../domain/wager-transaction";
import { reserveWager, wagerResult } from "./wager-idempotency";
import { validateWager, type ValidatedWager } from "./wager-payload";

export class ProcessWager {
  constructor(private readonly uow: UnitOfWork) {}

  execute(input: unknown, idempotencyKey: unknown, correlationId: string = crypto.randomUUID()) {
    const payload = validateWager(input, idempotencyKey);
    return this.uow.execute(repos => this.executeInTransaction(repos, payload, correlationId));
  }

  async executeInTransaction(repos: Repositories, payload: ValidatedWager, correlationId: string = crypto.randomUUID()) {
    // A carteira é bloqueada antes da reserva e de qualquer decisão financeira.
    const wallet = await repos.wallets.findByIdForUpdate(payload.walletId);
    if (!wallet) throw new ApplicationError(ErrorCode.WalletNotFound, "Carteira não encontrada");
    const { wager, replay } = await reserveWager(repos.wagers, payload);
    if (replay) return wagerResult(wager, true);
    await this.apply(repos, wallet, wager, correlationId);
    return wagerResult(wager, false);
  }

  async apply(repos: Repositories, wallet: Wallet, wager: WagerTransaction, correlationId: string = crypto.randomUUID(), expired = false): Promise<WalletLedgerEntry | undefined> {
    if (wager.isTerminal()) throw new Error("Transação terminal não pode ser reaplicada");
    const context = (occurredAt = new Date()) => ({ eventId: crypto.randomUUID(), correlationId, occurredAt });
    const reject = async (code: FailureCode, includeBalance = true): Promise<undefined> => {
      wager.reject(code, includeBalance ? wallet.balance : undefined);
      await repos.wagers.update(wager);
      await repos.outbox.insert(OutboxMessage.enqueue(WagerTransactionRejected.from(wager, context())));
      return undefined;
    };
    if (wallet.id !== wager.walletId || wallet.playerId !== wager.playerId) return reject(FailureCode.WalletPlayerMismatch, false);
    if (wallet.currency !== wager.money.currency) return reject(FailureCode.CurrencyMismatch, false);
    const amountFailure = wager.validateAmount();
    if (amountFailure) return reject(amountFailure);
    const reference = wager.referenceExternalTransactionId
      ? await repos.wagers.findByExternalId(wager.providerId, wager.referenceExternalTransactionId)
      : undefined;
    const reversed = reference && wager.requiresReference() ? await repos.wagers.hasProcessedReversal(reference.id) : false;
    const validation = wager.validateReference(reference, reversed);
    if (validation.outcome === "REJECT") return reject(validation.code);
    if (expired) return reject(reference ? FailureCode.ReferenceProcessingTimeout : FailureCode.ReferenceNotFound);
    if (validation.outcome === "WAIT") {
      const alreadyPending = wager.status === WagerTransactionStatus.PendingReference;
      wager.markPendingReference();
      await repos.wagers.update(wager);
      if (!alreadyPending) await repos.outbox.insert(OutboxMessage.enqueue(WagerTransactionPendingReference.from(wager, context())));
      return;
    }
    const at = new Date();
    let entry: WalletLedgerEntry | undefined;
    if (wager.affectsBalance()) {
      const direction = wager.ledgerDirectionFor(reference);
      const movement = { transactionId: wager.id, ledgerEntryId: crypto.randomUUID(), money: wager.money, occurredAt: at };
      try {
        entry = direction === LedgerDirection.Debit ? wallet.debit(movement) : wallet.credit(movement);
      } catch (error) {
        if (error instanceof InsufficientFundsError) return reject(wager.requiresReference() ? FailureCode.ReversalInsufficientFunds : FailureCode.InsufficientFunds);
        if (error instanceof BalanceLimitExceededError) return reject(FailureCode.BalanceLimitExceeded);
        throw error;
      }
      await repos.wallets.update(wallet);
      await repos.ledger.insert(entry);
    }
    wager.markProcessed(reference?.id, at, wallet.balance);
    await repos.wagers.update(wager);
    await repos.outbox.insert(OutboxMessage.enqueue(WagerTransactionProcessed.from(wager, context(at))));
    if (entry) await repos.outbox.insert(OutboxMessage.enqueue(WalletBalanceChanged.from(wallet, entry, context(at))));
    return entry;
  }
}
