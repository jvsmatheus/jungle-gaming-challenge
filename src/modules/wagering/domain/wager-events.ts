import { IntegrationEvent, type EventContext } from "../../../shared/domain/integration-event";
import type { MoneyProps } from "../../../shared/domain/money";
import type { FailureCode } from "./failure-code";
import { WagerTransaction, WagerTransactionStatus, type WagerTransactionKind } from "./wager-transaction";
import type { Wallet } from "./wallet";
import type { WalletLedgerEntry, LedgerDirection } from "./wallet-ledger-entry";

interface TransactionEventData {
  transactionId: string;
  walletId: string;
  providerId: string;
  externalTransactionId: string;
  kind: WagerTransactionKind;
  money: MoneyProps;
}

function transactionData(tx: WagerTransaction): TransactionEventData {
  return { transactionId: tx.id, walletId: tx.walletId, providerId: tx.providerId,
    externalTransactionId: tx.externalTransactionId, kind: tx.kind, money: tx.money.toJSON() };
}

function assertStatus(tx: WagerTransaction, status: WagerTransactionStatus): void {
  if (tx.status !== status) throw new Error("Estado incompatível com o evento");
}

export class WagerTransactionProcessed extends IntegrationEvent<TransactionEventData & { balance?: MoneyProps }> {
  readonly eventType = "WagerTransactionProcessed";
  readonly version = 1;

  static from(tx: WagerTransaction, ctx: EventContext): WagerTransactionProcessed {
    assertStatus(tx, WagerTransactionStatus.Processed);
    return new WagerTransactionProcessed({ ...ctx, aggregateId: tx.walletId,
      data: { ...transactionData(tx), balance: tx.resultSnapshot?.balance?.toJSON() } });
  }
}

export class WagerTransactionRejected extends IntegrationEvent<TransactionEventData & { failureCode: FailureCode }> {
  readonly eventType = "WagerTransactionRejected";
  readonly version = 1;

  static from(tx: WagerTransaction, ctx: EventContext): WagerTransactionRejected {
    assertStatus(tx, WagerTransactionStatus.Rejected);
    if (!tx.failureCode) throw new Error("Rejeição sem código de falha");
    return new WagerTransactionRejected({ ...ctx, aggregateId: tx.walletId,
      data: { ...transactionData(tx), failureCode: tx.failureCode } });
  }
}

export class WagerTransactionPendingReference extends IntegrationEvent<TransactionEventData & { referenceExternalTransactionId: string }> {
  readonly eventType = "WagerTransactionPendingReference";
  readonly version = 1;

  static from(tx: WagerTransaction, ctx: EventContext): WagerTransactionPendingReference {
    assertStatus(tx, WagerTransactionStatus.PendingReference);
    if (!tx.referenceExternalTransactionId) throw new Error("Referência ausente");
    return new WagerTransactionPendingReference({ ...ctx, aggregateId: tx.walletId,
      data: { ...transactionData(tx), referenceExternalTransactionId: tx.referenceExternalTransactionId } });
  }
}

export interface WalletBalanceChangedData {
  walletId: string;
  transactionId: string;
  direction: LedgerDirection;
  money: MoneyProps;
  balanceBefore: MoneyProps;
  balanceAfter: MoneyProps;
  walletVersion: number;
}

export class WalletBalanceChanged extends IntegrationEvent<WalletBalanceChangedData> {
  readonly eventType = "WalletBalanceChanged";
  readonly version = 1;

  static from(wallet: Wallet, entry: WalletLedgerEntry, ctx: EventContext): WalletBalanceChanged {
    if (entry.walletId !== wallet.id || !entry.isBalanced() ||
        entry.balanceBefore.equals(entry.balanceAfter) || !wallet.balance.equals(entry.balanceAfter)) {
      throw new Error("Movimentação incompatível com a carteira");
    }
    return new WalletBalanceChanged({
      ...ctx, aggregateId: wallet.id,
      data: { walletId: wallet.id, transactionId: entry.transactionId,
        direction: entry.direction, money: entry.money.toJSON(),
        balanceBefore: entry.balanceBefore.toJSON(), balanceAfter: entry.balanceAfter.toJSON(),
        walletVersion: wallet.version },
    });
  }
}
