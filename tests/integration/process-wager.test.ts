import { expect, test } from "bun:test";
import { createOrm } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { validateWager } from "../../src/modules/wagering/application/wager-payload";
import { Wallet } from "../../src/modules/wagering/domain/wallet";
import { Money } from "../../src/shared/domain/money";

test("applies financial operations, preserves terminal replays and waits for references", async () => {
  const orm = await createOrm();
  const uow = new MikroOrmUnitOfWork(orm.em);
  const useCase = new ProcessWager(uow);
  const walletId = crypto.randomUUID(), playerId = crypto.randomUUID(), providerId = crypto.randomUUID();
  const rollback = new Error("Rollback intencional");
  try {
    await uow.execute(async repos => {
      await repos.wallets.insert(Wallet.open({ id: walletId, playerId, initialBalance: Money.zero("BRL"), createdAt: new Date() }).wallet);
      const submit = (kind: string, externalTransactionId: string, amount: string, referenceExternalTransactionId?: string) =>
        useCase.executeInTransaction(repos, validateWager({ providerId, walletId, playerId, roundId: "round", gameId: "game", kind, externalTransactionId, money: { amount, currency: "BRL" }, referenceExternalTransactionId }, externalTransactionId));
      const win = await submit("WIN", "win", "100.00");
      expect(win).toMatchObject({ status: "PROCESSED", balance: { amount: "100.00" } });
      const bet = await submit("BET", "bet", "80.00");
      expect(bet).toMatchObject({ status: "PROCESSED", balance: { amount: "20.00" } });
      expect(await submit("BET", "no-funds", "80.00")).toMatchObject({ status: "REJECTED", failureCode: "INSUFFICIENT_FUNDS" });
      const loss = await submit("LOSS", "loss", "0.00");
      expect(loss).toMatchObject({ status: "PROCESSED", balance: { amount: "20.00" } });
      expect(await repos.ledger.findByTransaction(walletId, loss.transactionId)).toBeUndefined();
      expect(await submit("REFUND", "partial", "10.00", "bet")).toMatchObject({ status: "REJECTED", failureCode: "REFERENCE_AMOUNT_MISMATCH" });
      expect(await submit("REFUND", "refund", "80.00", "bet")).toMatchObject({ status: "PROCESSED", balance: { amount: "100.00" } });
      expect(await submit("ROLLBACK", "duplicate-reversal", "80.00", "bet")).toMatchObject({ status: "REJECTED", failureCode: "REFERENCE_ALREADY_REVERSED" });
      expect(await submit("ROLLBACK", "undo-refund", "80.00", "refund")).toMatchObject({ status: "PROCESSED", balance: { amount: "20.00" } });
      expect(await submit("ROLLBACK", "undo-win", "100.00", "win")).toMatchObject({ status: "REJECTED", failureCode: "REVERSAL_INSUFFICIENT_FUNDS" });
      expect(await submit("REFUND", "waiting", "10.00", "missing")).toMatchObject({ status: "PENDING_REFERENCE" });
      expect(await submit("WIN", "zero", "0.00")).toMatchObject({ status: "REJECTED", failureCode: "ZERO_AMOUNT_NOT_ALLOWED" });
      expect(await submit("BET", "no-funds", "80.00")).toMatchObject({ status: "REJECTED", idempotentReplay: true });
      expect(await submit("WIN", "win", "100.00")).toMatchObject({ status: "PROCESSED", balance: { amount: "100.00" }, idempotentReplay: true });
      const wallet = await repos.wallets.findById(walletId);
      expect(wallet?.balance.toString()).toBe("20.00");
      expect(wallet?.version).toBe(5);
      expect((await repos.ledger.findByTransaction(walletId, bet.transactionId))?.balanceAfter.toString()).toBe("20.00");
      expect((await repos.wallets.reconcile(walletId))?.consistent).toBe(true);
      throw rollback;
    }).then(() => { throw new Error("Rollback ausente"); }, error => { if (error !== rollback) throw error; });
    expect(await uow.execute(repos => repos.wallets.findById(walletId))).toBeUndefined();
  } finally { await orm.close(true); }
}, 20000);

test("rejects wallet context and balance overflow without financial side effects", async () => {
  const orm = await createOrm();
  const uow = new MikroOrmUnitOfWork(orm.em);
  const useCase = new ProcessWager(uow);
  const rollback = new Error("Rollback intencional");
  try {
    await uow.execute(async repos => {
      const playerId = crypto.randomUUID(), walletId = crypto.randomUUID(), usdId = crypto.randomUUID(), providerId = crypto.randomUUID();
      await repos.wallets.insert(Wallet.open({ id: walletId, playerId, initialBalance: Money.zero("BRL"), createdAt: new Date() }).wallet);
      await repos.wallets.insert(Wallet.open({ id: usdId, playerId, initialBalance: Money.zero("USD"), createdAt: new Date() }).wallet);
      const data = { providerId, walletId, playerId, roundId: "round", gameId: "game", kind: "WIN", money: { amount: "999999999999999999.99", currency: "BRL" } };
      const run = (externalTransactionId: string, extra: object = {}) => useCase.executeInTransaction(repos, validateWager({ ...data, externalTransactionId, ...extra }, externalTransactionId));
      expect(await run("max")).toMatchObject({ status: "PROCESSED", balance: { amount: "999999999999999999.99" } });
      const overflow = await run("overflow", { money: { amount: "0.01", currency: "BRL" } });
      expect(overflow).toMatchObject({ status: "REJECTED", failureCode: "BALANCE_LIMIT_EXCEEDED" });
      expect(await repos.ledger.findByTransaction(walletId, overflow.transactionId)).toBeUndefined();
      expect(await run("other-player", { playerId: crypto.randomUUID() })).toMatchObject({ status: "REJECTED", failureCode: "WALLET_PLAYER_MISMATCH" });
      expect(await run("currency", { walletId: usdId })).toMatchObject({ status: "REJECTED", failureCode: "CURRENCY_MISMATCH" });
      expect((await repos.wallets.findById(walletId))?.version).toBe(2);
      expect((await repos.wallets.reconcile(walletId))?.consistent).toBe(true);
      expect((await repos.wallets.reconcile(usdId))?.consistent).toBe(true);
      throw rollback;
    }).then(() => { throw new Error("Rollback ausente"); }, error => { if (error !== rollback) throw error; });
  } finally { await orm.close(true); }
}, 20000);