import { expect, test } from "bun:test";
import { Money } from "../../src/shared/domain/money";
import { FailureCode } from "../../src/modules/wagering/domain/failure-code";
import { WagerTransaction, WagerTransactionKind as Kind, WagerTransactionStatus as Status, InvalidTransactionStateError, type CreateWagerTransactionProps } from "../../src/modules/wagering/domain/wager-transaction";
import { LedgerDirection } from "../../src/modules/wagering/domain/wallet-ledger-entry";

const at = new Date("2026-01-01T00:00:00Z");
const brl = (amount: string) => Money.from({ amount, currency: "BRL" });
const props = (kind: Kind, extra: Partial<CreateWagerTransactionProps> = {}): CreateWagerTransactionProps => ({
  id: "tx", providerId: "provider", externalTransactionId: "external", idempotencyKey: "key",
  payloadHash: "hash", walletId: "wallet", playerId: "player", roundId: "round", gameId: "game",
  kind, money: brl("20.00"), createdAt: at, ...extra,
});
const reference = (kind = Kind.Bet) => {
  const tx = WagerTransaction.create(props(kind, { id: "ref", externalTransactionId: "ref", ...(kind === Kind.Refund ? { referenceExternalTransactionId: "bet" } : {}) }));
  tx.markProcessed(kind === Kind.Refund ? "bet" : undefined, at, brl("80.00"));
  return tx;
};

test("requires references and validates opening identity", () => {
  expect(() => WagerTransaction.create(props(Kind.Refund))).toThrow(InvalidTransactionStateError);
  expect(() => WagerTransaction.create(props(Kind.Rollback))).toThrow(InvalidTransactionStateError);
  expect(() => WagerTransaction.create(props(Kind.Opening))).toThrow(InvalidTransactionStateError);
  expect(() => WagerTransaction.create(props(Kind.Bet, { providerId: "INTERNAL" }))).toThrow(InvalidTransactionStateError);
  const opening = WagerTransaction.create(props(Kind.Opening, { providerId: "INTERNAL", externalTransactionId: "opening:wallet", idempotencyKey: "opening:wallet", roundId: undefined, gameId: undefined }));
  expect(opening.ledgerDirectionFor()).toBe(LedgerDirection.Credit);
});

test("defines effects and rejects zero financial amounts", () => {
  for (const kind of [Kind.Bet, Kind.Win, Kind.Refund, Kind.Rollback]) {
    const tx = WagerTransaction.create(props(kind, { money: brl("0.00"), referenceExternalTransactionId: "ref" }));
    expect(tx.validateAmount()).toBe(FailureCode.ZeroAmountNotAllowed);
  }
  const loss = WagerTransaction.create(props(Kind.Loss, { money: brl("0.00") }));
  expect(loss.affectsBalance()).toBe(false);
  expect(loss.validateAmount()).toBeUndefined();
  loss.markProcessed(undefined, at, brl("80.00"));
  expect(loss.status).toBe(Status.Processed);
  expect(WagerTransaction.create(props(Kind.Bet)).ledgerDirectionFor()).toBe(LedgerDirection.Debit);
  expect(WagerTransaction.create(props(Kind.Win)).ledgerDirectionFor()).toBe(LedgerDirection.Credit);
});

test("waits for missing or pending reference and validates definitive mismatches", () => {
  const tx = WagerTransaction.create(props(Kind.Refund, { referenceExternalTransactionId: "ref" }));
  expect(tx.validateReference()).toEqual({ outcome: "WAIT" });
  tx.markPendingReference();
  expect(tx.status).toBe(Status.PendingReference);
  const pending = WagerTransaction.create(props(Kind.Bet, { externalTransactionId: "ref" }));
  expect(tx.validateReference(pending)).toEqual({ outcome: "WAIT" });
  expect(tx.validateReference(reference(), true)).toEqual({ outcome: "REJECT", code: FailureCode.ReferenceAlreadyReversed });
  expect(tx.validateReference(reference(Kind.Win))).toEqual({ outcome: "REJECT", code: FailureCode.InvalidReferenceKind });
  const mismatch = WagerTransaction.create(props(Kind.Bet, { externalTransactionId: "ref", roundId: "other" }));
  expect(tx.validateReference(mismatch)).toEqual({ outcome: "REJECT", code: FailureCode.ReferenceContextMismatch });
  const partial = WagerTransaction.create(props(Kind.Refund, { referenceExternalTransactionId: "ref", money: brl("10.00") }));
  expect(partial.validateReference(reference())).toEqual({ outcome: "REJECT", code: FailureCode.ReferenceAmountMismatch });
  expect(tx.validateReference(reference())).toEqual({ outcome: "READY" });
});

test("WIN may omit reference or credit a different amount", () => {
  expect(WagerTransaction.create(props(Kind.Win)).validateReference()).toEqual({ outcome: "READY" });
  const win = WagerTransaction.create(props(Kind.Win, { referenceExternalTransactionId: "ref", money: brl("50.00") }));
  expect(win.validateReference(reference())).toEqual({ outcome: "READY" });
});

test("ROLLBACK reverses ledger direction", () => {
  const rollback = WagerTransaction.create(props(Kind.Rollback, { referenceExternalTransactionId: "ref" }));
  expect(rollback.ledgerDirectionFor(reference(Kind.Bet))).toBe(LedgerDirection.Credit);
  expect(rollback.ledgerDirectionFor(reference(Kind.Win))).toBe(LedgerDirection.Debit);
  expect(rollback.ledgerDirectionFor(reference(Kind.Refund))).toBe(LedgerDirection.Debit);
});

test("terminal states and snapshots remain unchanged", () => {
  const tx = WagerTransaction.create(props(Kind.Bet));
  tx.markProcessed(undefined, at, brl("80.00"));
  expect(tx.resultSnapshot?.balance?.toString()).toBe("80.00");
  expect(Object.isFrozen(tx.resultSnapshot)).toBe(true);
  expect(() => tx.reject(FailureCode.InsufficientFunds)).toThrow(InvalidTransactionStateError);
  const rejected = WagerTransaction.create(props(Kind.Bet));
  rejected.reject(FailureCode.InsufficientFunds);
  expect(() => rejected.markProcessed(undefined, at)).toThrow(InvalidTransactionStateError);
  const failed = WagerTransaction.create(props(Kind.Bet));
  failed.fail(FailureCode.PermanentProcessingFailure);
  expect(() => failed.markPendingReference()).toThrow(InvalidTransactionStateError);
  expect(failed.status).toBe(Status.Failed);
});

test("rehydrates original snapshot and compares hashes", () => {
  const tx = WagerTransaction.rehydrate({
    ...props(Kind.Bet), status: Status.Processed, processedAt: at,
    resultSnapshot: { transactionId: "tx", status: Status.Processed, balance: brl("80.00") },
  });
  expect(tx.matchesPayload("hash")).toBe(true);
  expect(tx.matchesPayload("different")).toBe(false);
  expect(tx.resultSnapshot?.balance?.toString()).toBe("80.00");
  tx.processedAt?.setFullYear(2030);
  expect(tx.processedAt?.getFullYear()).toBe(2026);
});

test("rejects terminal, self, cross-provider, cross-wallet and cross-currency references", () => {
  const refund = WagerTransaction.create(props(Kind.Refund, { referenceExternalTransactionId: "ref" }));
  const self = WagerTransaction.create(props(Kind.Refund, { referenceExternalTransactionId: "external" }));
  expect(self.validateReference()).toMatchObject({ code: FailureCode.SelfReferenceNotAllowed });
  for (const mismatch of [{ providerId: "other" }, { playerId: "other" }, { walletId: "other" }, { money: Money.from({ amount: "20.00", currency: "USD" }) }]) {
    const tx = WagerTransaction.create(props(Kind.Bet, { externalTransactionId: "ref", ...mismatch }));
    expect(refund.validateReference(tx)).toMatchObject({ code: FailureCode.ReferenceContextMismatch });
  }
  const rejected = WagerTransaction.create(props(Kind.Bet, { externalTransactionId: "ref" }));
  rejected.reject(FailureCode.InsufficientFunds);
  expect(refund.validateReference(rejected)).toMatchObject({ code: FailureCode.ReferenceRejected });
  const failed = WagerTransaction.create(props(Kind.Bet, { externalTransactionId: "ref" }));
  failed.fail(FailureCode.PermanentProcessingFailure);
  expect(refund.validateReference(failed)).toMatchObject({ code: FailureCode.ReferenceFailed });
  const rollback = WagerTransaction.create(props(Kind.Rollback, { externalTransactionId: "ref", referenceExternalTransactionId: "bet" }));
  rollback.markProcessed("bet", at);
  expect(refund.validateReference(rollback)).toMatchObject({ code: FailureCode.InvalidReferenceKind });
});