import { expect, test } from "bun:test";
import { retrySql, isTransientSqlError } from "../../src/shared/infrastructure/persistence/sql-retry";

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
