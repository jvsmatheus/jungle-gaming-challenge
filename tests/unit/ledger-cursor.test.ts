import { expect, test } from "bun:test";
import { encodeLedgerCursor, decodeLedgerCursor } from "../../src/modules/wagering/application/queries";

test("ledger cursor preserves stable timestamp and id and is bound to wallet", () => {
  const wallet = crypto.randomUUID();
  const boundary = { createdAt: new Date("2026-01-01T12:00:00.123Z"), id: crypto.randomUUID() };
  const cursor = encodeLedgerCursor(wallet, boundary);
  expect(decodeLedgerCursor(wallet, cursor)).toEqual(boundary);
  expect(decodeLedgerCursor(wallet, undefined)).toBeUndefined();
  expect(() => decodeLedgerCursor(crypto.randomUUID(), cursor)).toThrow();
  expect(() => decodeLedgerCursor(wallet, "invalid")).toThrow();
});
