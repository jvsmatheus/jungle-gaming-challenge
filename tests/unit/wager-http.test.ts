import { expect, test } from "bun:test";
import { WagerTransactionStatus as Status } from "../../src/modules/wagering/domain/wager-transaction";
import { wagerHttpStatus } from "../../src/modules/wagering/presentation/wager.controller";

test("maps all persisted transaction statuses consistently", () => {
  expect(wagerHttpStatus(Status.Processed)).toBe(200);
  expect(wagerHttpStatus(Status.Pending)).toBe(202);
  expect(wagerHttpStatus(Status.PendingReference)).toBe(202);
  expect(wagerHttpStatus(Status.Rejected)).toBe(422);
  expect(wagerHttpStatus(Status.Failed)).toBe(500);
});
