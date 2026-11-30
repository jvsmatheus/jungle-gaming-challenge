import { expect, test } from "bun:test";
import { retrySql, isTransientSqlError, isDatabaseUnavailable } from "../../src/shared/infrastructure/persistence/sql-retry";
import { DriverException } from "@mikro-orm/core";

const policy = { attempts: 3, lockTimeoutMs: 2000, retry: { baseMs: 100, maxMs: 1000 } };

test("retries transient failures with capped full jitter", async () => {
  let attempts = 0;
  const delays: number[] = [];
  const result = await retrySql(async () => {
    if (++attempts < 3) throw { code: "55P03" };
    return "ok";
  }, policy, async ms => { delays.push(ms); }, () => 0.5);
  expect(result).toBe("ok");
  expect(delays).toEqual([50, 100]);
  expect(attempts).toBe(3);
});

test("recognizes database unavailability including wrapped driver and aggregate errors", () => {
  for (const code of ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "08006", "57P01", "57P02", "57P03", "53300"]) {
    const error = Object.assign(new Error("Database unavailable"), { code });
    expect(isDatabaseUnavailable(new DriverException(error))).toBe(true);
    expect(isDatabaseUnavailable(new AggregateError([error]))).toBe(true);
    expect(isDatabaseUnavailable(new Error("wrapped", { cause: error }))).toBe(true);
    expect(isTransientSqlError(error)).toBe(false);
  }
  expect(isDatabaseUnavailable(new Error("Connection terminated unexpectedly"))).toBe(true);
  expect(isDatabaseUnavailable(new Error("timeout exceeded when trying to connect"))).toBe(true);
  expect(isDatabaseUnavailable({ code: "23505" })).toBe(false);
  expect(isDatabaseUnavailable({ code: "28P01" })).toBe(false);
  expect(isDatabaseUnavailable({ code: "55P03" })).toBe(false);
  expect(isDatabaseUnavailable(new Error("Unexpected error"))).toBe(false);
});

test("does not automatically repeat SQL after an ambiguous connection loss", async () => {
  let attempts = 0;
  const error = Object.assign(new Error("Disconnected"), { code: "ECONNRESET" });
  await expect(retrySql(async () => { attempts++; throw error; }, policy)).rejects.toThrow("Disconnected");
  expect(attempts).toBe(1);
});

test("does not retry permanent failures and stops at the configured limit", async () => {
  let attempts = 0;
  const permanent = new Error("Permanent");
  await expect(retrySql(async () => { attempts++; throw permanent; }, policy)).rejects.toThrow("Permanent");
  expect(attempts).toBe(1);
  attempts = 0;
  const deadlock = Object.assign(new Error("Deadlock"), { code: "40P01" });
  await expect(retrySql(async () => { attempts++; throw deadlock; }, policy, async () => {})).rejects.toThrow("Deadlock");
  expect(attempts).toBe(3);
  expect(isTransientSqlError({ sqlState: "40001" })).toBe(true);
  expect(isTransientSqlError({ code: "23505" })).toBe(false);
});
