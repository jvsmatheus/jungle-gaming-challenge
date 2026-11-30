import { expect, test } from "bun:test";
import { WagerTransactionStatus as Status } from "../../src/modules/wagering/domain/wager-transaction";
import { wagerHttpStatus } from "../../src/modules/wagering/presentation/wager.controller";
import { ApplicationExceptionFilter } from "../../src/shared/presentation/application-exception-filter";
import type { ArgumentsHost } from "@nestjs/common";

test("maps all persisted transaction statuses consistently", () => {
  expect(wagerHttpStatus(Status.Processed)).toBe(200);
  expect(wagerHttpStatus(Status.Pending)).toBe(202);
  expect(wagerHttpStatus(Status.PendingReference)).toBe(202);
  expect(wagerHttpStatus(Status.Rejected)).toBe(422);
  expect(wagerHttpStatus(Status.Failed)).toBe(500);
});

test("maps database unavailability to 503 without exposing driver details", () => {
  let status = 0;
  let body: unknown;
  const response = { status(code: number) { status = code; return this; }, json(value: unknown) { body = value; } };
  const host = { switchToHttp: () => ({ getRequest: () => ({ headers: { "x-correlation-id": "test-db-failure" } }), getResponse: () => response }) } as unknown as ArgumentsHost;
  const filter = new ApplicationExceptionFilter();
  filter.catch(new AggregateError([{ code: "ECONNREFUSED" }]), host);
  expect(status).toBe(503);
  expect(body).toEqual({ code: "SERVICE_UNAVAILABLE", message: "Serviço temporariamente indisponível", correlationId: "test-db-failure" });
  filter.catch(new Error("Unexpected failure"), host);
  expect(status).toBe(500);
  expect(body).toEqual({ code: "INTERNAL_ERROR", message: "Erro interno", correlationId: "test-db-failure" });
});
