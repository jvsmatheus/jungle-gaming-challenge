import { expect, test } from "bun:test";
import { reconciliationDivergences, metricsRegistry, ReconciliationMetrics } from "../../src/shared/infrastructure/observability/reconciliation-metrics";

test("counts reconciliation divergences without high-cardinality labels", async () => {
  const before = (await reconciliationDivergences.get()).values[0]?.value ?? 0;
  new ReconciliationMetrics().divergence("wallet-test", "correlation-test");
  expect((await reconciliationDivergences.get()).values[0]?.value).toBe(before + 1);
  expect(await metricsRegistry.metrics()).toContain("wallet_reconciliation_divergences_total");
});
