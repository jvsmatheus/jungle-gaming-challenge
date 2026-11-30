import { expect, test } from "bun:test";
import { referenceDelay } from "../../src/modules/wagering/application/retry-references";

test("reference retry uses capped exponential full jitter", () => {
  const retry = { baseMs: 1000, maxMs: 60000 };
  expect(referenceDelay(0, retry, () => 0.5)).toBe(500);
  expect(referenceDelay(1, retry, () => 0.5)).toBe(1000);
  expect(referenceDelay(100, retry, () => 0.5)).toBe(30000);
});
