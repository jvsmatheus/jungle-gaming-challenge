import { CurrencyMismatchError, Money } from "../../../shared/domain/money";
import { LedgerDirection, WalletLedgerEntry } from "./wallet-ledger-entry";

export class InsufficientFundsError extends Error {
  constructor() {
    super("Saldo insuficiente");
    this.name = "InsufficientFundsError";
  }
}

export class BalanceLimitExceededError extends Error {
  constructor() {
    super("Limite de saldo excedido");
    this.name = "BalanceLimitExceededError";
  }
}

export class InvalidWalletAmountError extends Error {
  constructor() {
    super("Valor inválido para movimentação da carteira");
    this.name = "InvalidWalletAmountError";
  }
}

export interface WalletState {
  id: string;
  playerId: string;
  currency: string;
  balance: Money;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface OpenWalletProps {
  id: string;
  playerId: string;
  initialBalance: Money;
  createdAt: Date;
  opening?: { transactionId: string; ledgerEntryId: string };
}

export interface WalletMovement {
  transactionId: string;
  ledgerEntryId: string;
  money: Money;
  occurredAt: Date;
}

export class Wallet {
  private constructor(
    public readonly id: string,
    public readonly playerId: string,
    public readonly currency: string,
    private _balance: Money,
    private _version: number,
    private readonly createdTimestamp: number,
    private updatedTimestamp: number,
  ) {}

  static open(props: OpenWalletProps): { wallet: Wallet; ledgerEntry?: WalletLedgerEntry } {
    const balance = props.initialBalance;
    if (balance.isNegative()) throw new InvalidWalletAmountError();
    if (balance.exceedsStorageLimit()) throw new BalanceLimitExceededError();
    const wallet = Wallet.rehydrate({
      id: props.id, playerId: props.playerId, currency: balance.currency,
      balance, version: 1, createdAt: props.createdAt, updatedAt: props.createdAt,
    });
    if (balance.isZero()) return { wallet };
    if (!props.opening) throw new InvalidWalletAmountError();
    const ledgerEntry = WalletLedgerEntry.create({
      id: props.opening.ledgerEntryId, walletId: wallet.id,
      transactionId: props.opening.transactionId,
      direction: LedgerDirection.Credit, money: balance,
      balanceBefore: Money.zero(balance.currency), balanceAfter: balance,
      createdAt: props.createdAt,
    });
    return { wallet, ledgerEntry };
  }

  static rehydrate(state: WalletState): Wallet {
    return new Wallet(
      state.id, state.playerId, state.currency, state.balance, state.version,
      state.createdAt.getTime(), state.updatedAt.getTime(),
    );
  }

  get balance(): Money { return this._balance; }
  get version(): number { return this._version; }
  get createdAt(): Date { return new Date(this.createdTimestamp); }
  get updatedAt(): Date { return new Date(this.updatedTimestamp); }

  debit(movement: WalletMovement): WalletLedgerEntry {
    return this.applyMovement(movement, LedgerDirection.Debit);
  }

  credit(movement: WalletMovement): WalletLedgerEntry {
    return this.applyMovement(movement, LedgerDirection.Credit);
  }

  private applyMovement(movement: WalletMovement, direction: LedgerDirection): WalletLedgerEntry {
    const money = movement.money;
    if (money.currency !== this.currency) throw new CurrencyMismatchError();
    if (!money.isPositive() || money.exceedsStorageLimit()) throw new InvalidWalletAmountError();
    const next = direction === LedgerDirection.Debit
      ? this._balance.subtract(money)
      : this._balance.add(money);
    if (next.isNegative()) throw new InsufficientFundsError();
    if (next.exceedsStorageLimit()) throw new BalanceLimitExceededError();

    // O lançamento é validado antes de alterar o estado da carteira.
    const ledgerEntry = WalletLedgerEntry.create({
      id: movement.ledgerEntryId, walletId: this.id,
      transactionId: movement.transactionId, direction,
      money, balanceBefore: this._balance, balanceAfter: next,
      createdAt: movement.occurredAt,
    });
    this._balance = next;
    this._version++;
    this.updatedTimestamp = movement.occurredAt.getTime();
    return ledgerEntry;
  }
}
