import { expect, test } from "bun:test";
import { validateWager } from "../../src/modules/wagering/application/wager-payload";
import { reserveWager, wagerResult } from "../../src/modules/wagering/application/wager-idempotency";
import { WagerTransaction } from "../../src/modules/wagering/domain/wager-transaction";
import { Money } from "../../src/shared/domain/money";

const data = { providerId: "provider", externalTransactionId: "external", playerId: crypto.randomUUID(), walletId: crypto.randomUUID(), roundId: "round", gameId: "game", kind: "BET", money: { currency: "BRL", amount: "25.00" } };

test("canonicalizes business fields identically across transports", () => {
  const original = validateWager(data, "key");
  const reordered = validateWager({ ...data, walletId: data.walletId.toUpperCase(), playerId: data.playerId.toUpperCase(), money: { amount: "25.00", currency: "BRL" }, referenceExternalTransactionId: null, occurredAt: "ignored", idempotencyKey: "ignored" }, "another-key");
  expect(original.payloadHash).toBe(reordered.payloadHash);
  expect(validateWager({ ...data, externalTransactionId: "EXTERNAL" }, "key").payloadHash).not.toBe(original.payloadHash);
});

test("rejects invalid contracts before hashing", () => {
  for (const input of [{ ...data, kind: "OPENING" }, { ...data, providerId: "INTERNAL" }, { ...data, kind: "REFUND" }, { ...data, money: { amount: "1.0", currency: "BRL" } }, { ...data, walletId: "bad" }]) {
    expect(() => validateWager(input, "key")).toThrow();
  }
  expect(() => validateWager(data, undefined)).toThrow();
});

test("replay uses original snapshot and pending response has no invented balance", () => {
  const tx = WagerTransaction.create({ ...validateWager(data, "key"), id: crypto.randomUUID(), createdAt: new Date() });
  expect(wagerResult(tx, false).balance).toBeUndefined();
  tx.markProcessed(undefined, new Date(), Money.from({ amount: "75.00", currency: "BRL" }));
  expect(wagerResult(tx, true)).toMatchObject({ balance: { amount: "75.00", currency: "BRL" }, idempotentReplay: true });
});

test("rejects divergent payloads and distinguishes conflicting identities", async () => {
  const original = WagerTransaction.create({ ...validateWager(data, "key"), id: crypto.randomUUID(), createdAt: new Date() });
  const repo = { reserve: async () => false, findByIdempotencyKey: async () => original, findByExternalId: async () => original };
  await expect(reserveWager(repo, validateWager({ ...data, money: { amount: "26.00", currency: "BRL" } }, "key"))).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  expect((await reserveWager(repo, validateWager(data, "key"))).replay).toBe(true);
  await expect(reserveWager({ ...repo, findByIdempotencyKey: async () => undefined }, validateWager(data, "another-key"))).rejects.toMatchObject({ code: "EXTERNAL_TRANSACTION_CONFLICT" });
  const other = WagerTransaction.create({ ...validateWager({ ...data, externalTransactionId: "another" }, "other"), id: crypto.randomUUID(), createdAt: new Date() });
  await expect(reserveWager({ ...repo, findByExternalId: async () => other }, validateWager(data, "key"))).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
});