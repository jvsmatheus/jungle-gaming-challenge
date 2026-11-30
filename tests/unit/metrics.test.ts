import { expect, test } from "bun:test";
import { metricsRegistry } from "../../src/shared/infrastructure/observability/reconciliation-metrics";
import { transactions, duplicates, retries, processingDuration, lockConflicts, exhaustedRetries } from "../../src/shared/infrastructure/observability/metrics";
import { retrySql } from "../../src/shared/infrastructure/persistence/sql-retry";

test("records processing, duplicates, retries and contention with bounded labels", async () => {
  transactions.inc({ status: "PROCESSED" });
  duplicates.inc({ source: "http" });
  processingDuration.observe({ source: "http" }, 0.1);
  const before = (await lockConflicts.get()).values[0]?.value ?? 0;
  await expect(retrySql(async () => { throw Object.assign(new Error("lock"), { code: "55P03" }); }, { attempts: 2, lockTimeoutMs: 100, retry: { baseMs: 1, maxMs: 1 } }, async () => {})).rejects.toThrow("lock");
  expect((await lockConflicts.get()).values[0]?.value).toBe(before + 2);
  expect((await retries.get()).values.some(v => v.labels.source === "sql")).toBe(true);
  expect((await exhaustedRetries.get()).values.some(v => v.labels.source === "sql")).toBe(true);
  const body = await metricsRegistry.metrics();
  expect(body).toContain('wager_transactions_total{status="PROCESSED"}');
  expect(body).toContain('wager_duplicates_total{source="http"}');
  expect(body).toContain("wager_processing_duration_seconds_count");
});
