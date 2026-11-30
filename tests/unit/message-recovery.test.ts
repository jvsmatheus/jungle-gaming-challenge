import { expect, test } from "bun:test";
import { ApplicationError, ErrorCode } from "../../src/shared/application/error-code";
import { classifyMessageFailure, retryVisibilitySeconds } from "../../src/modules/messaging/infrastructure/message-recovery";

test("classifies retryable infrastructure failures separately from permanent contract failures", () => {
  expect(classifyMessageFailure({ code: "55P03" })).toBe("TRANSIENT");
  expect(classifyMessageFailure({ code: "ECONNREFUSED" })).toBe("TRANSIENT");
  expect(classifyMessageFailure(new Error("wrapped", { cause: { code: "57P02" } }))).toBe("TRANSIENT");
  expect(classifyMessageFailure(new Error("Connection terminated unexpectedly"))).toBe("TRANSIENT");
  expect(classifyMessageFailure(new ApplicationError(ErrorCode.ServiceUnavailable, "unavailable"))).toBe("TRANSIENT");
  expect(classifyMessageFailure(new ApplicationError(ErrorCode.InboxMessageConflict, "conflict"))).toBe("PERMANENT");
  expect(classifyMessageFailure(new ApplicationError(ErrorCode.InvalidPayload, "invalid"))).toBe("PERMANENT");
});

test("computes capped full jitter using the message receive count", () => {
  const policy = { baseMs: 2000, maxMs: 60000 };
  expect(retryVisibilitySeconds(1, policy, () => 0.5)).toBe(1);
  expect(retryVisibilitySeconds(2, policy, () => 0.5)).toBe(2);
  expect(retryVisibilitySeconds(100, policy, () => 0.5)).toBe(30);
});
