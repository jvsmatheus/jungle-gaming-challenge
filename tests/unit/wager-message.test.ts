import { expect, test } from "bun:test";
import { parseWagerMessage } from "../../src/modules/messaging/application/wager-message";

test("inbox hash includes idempotency key without transport metadata", () => {
  const data = { providerId: "provider", externalTransactionId: "external", idempotencyKey: "key", playerId: crypto.randomUUID(), walletId: crypto.randomUUID(), roundId: "round", gameId: "game", kind: "BET", money: { amount: "1.00", currency: "BRL" } };
  const envelope = { messageId: "message", occurredAt: "2026-01-01T00:00:00.000Z", type: "WagerTransactionRequested", data };
  const original = parseWagerMessage(JSON.stringify(envelope));
  expect(parseWagerMessage(JSON.stringify({ ...envelope, correlationId: "other" })).hash).toBe(original.hash);
  expect(parseWagerMessage(JSON.stringify({ ...envelope, data: { ...data, idempotencyKey: "other" } })).hash).not.toBe(original.hash);
  expect(() => parseWagerMessage("invalid")).toThrow();
  expect(() => parseWagerMessage(JSON.stringify({ ...envelope, type: "other" }))).toThrow();
});
