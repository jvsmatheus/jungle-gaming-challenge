import { expect, test } from "bun:test";
import { HealthController } from "../../src/modules/health/health.controller";
import type { HealthService } from "../../src/modules/health/health.service";

test("liveness does not consult dependencies and readiness maps failures to 503", async () => {
  let calls = 0;
  const service = { ready: async () => { calls++; return { status: "unavailable", checks: { postgres: "down", sqs: "up" } }; } };
  const controller = new HealthController(service as HealthService);
  expect(controller.live()).toEqual({ status: "ok" });
  expect(calls).toBe(0);
  let code = 0;
  expect(await controller.ready({ status(value) { code = value; } })).toMatchObject({ status: "unavailable" });
  expect(code).toBe(503);
  expect(calls).toBe(1);
});
