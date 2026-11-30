import { describe, expect, test } from "bun:test";
import { Money, CurrencyMismatchError } from "../../src/shared/domain/money";
import { Wallet, InsufficientFundsError, BalanceLimitExceededError, InvalidWalletAmountError } from "../../src/modules/wagering/domain/wallet";
import { LedgerDirection, WalletLedgerEntry, InvalidLedgerEntryError } from "../../src/modules/wagering/domain/wallet-ledger-entry";

const brl = (amount: string) => Money.from({ amount, currency: "BRL" });
const date = new Date("2026-01-01T00:00:00Z");
const open = (amount: string) => Wallet.open({
  id: "wallet", playerId: "player", initialBalance: brl(amount), createdAt: date,
  opening: { transactionId: "opening", ledgerEntryId: "opening-ledger" },
});
const movement = (amount: string) => ({
  transactionId: "tx", ledgerEntryId: "entry", money: brl(amount),
  occurredAt: new Date("2026-01-02T00:00:00Z"),
});

describe("Wallet", () => {
  test("opens a zero wallet without ledger and starts at version one", () => {
    const { wallet, ledgerEntry } = open("0.00");
    expect(wallet.balance.toString()).toBe("0.00");
    expect(wallet.version).toBe(1);
    expect(ledgerEntry).toBeUndefined();
  });

  test("opens a funded wallet with a matching opening ledger", () => {
    const { wallet, ledgerEntry } = open("100.00");
    expect(wallet.version).toBe(1);
    expect(ledgerEntry?.direction).toBe(LedgerDirection.Credit);
    expect(ledgerEntry?.balanceBefore.toString()).toBe("0.00");
    expect(ledgerEntry?.balanceAfter.equals(wallet.balance)).toBe(true);
    expect(ledgerEntry?.transactionId).toBe("opening");
  });

  test("debit and credit return balanced entries and increment version", () => {
    const { wallet } = open("100.00");
    const debit = wallet.debit(movement("30.00"));
    expect(debit.direction).toBe(LedgerDirection.Debit);
    expect(debit.balanceBefore.toString()).toBe("100.00");
    expect(debit.balanceAfter.toString()).toBe("70.00");
    const credit = wallet.credit({ ...movement("50.00"), transactionId: "tx2", ledgerEntryId: "entry2" });
    expect(credit.isBalanced()).toBe(true);
    expect(wallet.balance.toString()).toBe("120.00");
    expect(wallet.version).toBe(3);
  });

  test("rejects insufficient funds without changing wallet", () => {
    const { wallet } = open("100.00");
    wallet.debit(movement("80.00"));
    expect(() => wallet.debit(movement("80.00"))).toThrow(InsufficientFundsError);
    expect(wallet.balance.toString()).toBe("20.00");
    expect(wallet.version).toBe(2);
  });

  test("rejects zero, negative, overflow and incompatible currency", () => {
    const { wallet } = open("999999999999999999.99");
    expect(() => wallet.credit(movement("0.01"))).toThrow(BalanceLimitExceededError);
    expect(() => wallet.debit(movement("0.00"))).toThrow(InvalidWalletAmountError);
    expect(() => wallet.credit({ ...movement("1.00"), money: brl("1.00").negate() })).toThrow(InvalidWalletAmountError);
    expect(() => wallet.credit({ ...movement("1.00"), money: Money.from({ amount: "1.00", currency: "USD" }) })).toThrow(CurrencyMismatchError);
    expect(wallet.version).toBe(1);
    expect(wallet.balance.toString()).toBe("999999999999999999.99");
  });

  test("rehydrates without incrementing version or producing a ledger", () => {
    const { wallet } = open("10.00");
    const restored = Wallet.rehydrate({
      id: wallet.id, playerId: wallet.playerId, currency: wallet.currency,
      balance: wallet.balance, version: 7, createdAt: date, updatedAt: date,
    });
    expect(restored.version).toBe(7);
    restored.updatedAt.setFullYear(2030);
    expect(restored.updatedAt.getFullYear()).toBe(2026);
  });
});

describe("WalletLedgerEntry", () => {
  test("rejects incorrect arithmetic", () => {
    expect(() => WalletLedgerEntry.create({
      id: "entry", walletId: "wallet", transactionId: "tx",
      direction: LedgerDirection.Debit, money: brl("30.00"),
      balanceBefore: brl("100.00"), balanceAfter: brl("90.00"), createdAt: date,
    })).toThrow(InvalidLedgerEntryError);
  });

  test("is immutable and protects timestamps", () => {
    const { ledgerEntry } = open("100.00");
    expect(Object.isFrozen(ledgerEntry)).toBe(true);
    ledgerEntry!.createdAt.setFullYear(2030);
    expect(ledgerEntry?.createdAt.getFullYear()).toBe(2026);
    expect(ledgerEntry?.isBalanced()).toBe(true);
  });
});
