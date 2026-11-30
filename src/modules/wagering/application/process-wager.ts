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

  execute(input: unknown, idempotencyKey: unknown) {
    const payload = validateWager(input, idempotencyKey);
    return this.uow.execute(repos => this.executeInTransaction(repos, payload));
  }

  async executeInTransaction(repos: Repositories, payload: ValidatedWager) {
    // A carteira é bloqueada antes da reserva e de qualquer decisão financeira.
    const wallet = await repos.wallets.findByIdForUpdate(payload.walletId);
    if (!wallet) throw new ApplicationError(ErrorCode.WalletNotFound, "Carteira não encontrada");
    const { wager, replay } = await reserveWager(repos.wagers, payload);
    if (replay) return wagerResult(wager, true);
    await this.apply(repos, wallet, wager);
    return wagerResult(wager, false);
  }

  async apply(repos: Repositories, wallet: Wallet, wager: WagerTransaction): Promise<WalletLedgerEntry | undefined> {
    if (wager.isTerminal()) throw new Error("Transação terminal não pode ser reaplicada");
    const reject = async (code: FailureCode, includeBalance = true): Promise<undefined> => {
      wager.reject(code, includeBalance ? wallet.balance : undefined);
      await repos.wagers.update(wager);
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
    if (validation.outcome === "WAIT") {
      wager.markPendingReference();
      await repos.wagers.update(wager);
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
    return entry;
  }
}
