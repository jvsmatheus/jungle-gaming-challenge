import { expect, test } from "bun:test";
import Decimal from "decimal.js";
import { Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";

test("decimal arithmetic preserves precision", () => {
  const ExactDecimal = Decimal.clone({ precision: 40 });
  expect(new ExactDecimal("0.10").plus("0.20").toFixed(2)).toBe("0.30");
  expect(new ExactDecimal("999999999999999999.99").plus("0.01").toFixed(2))
    .toBe("1000000000000000000.00");
});

test("serializes explicit Prometheus metrics", async () => {
  const registry = new Registry();
  const counter = new Counter({ name: "smoke_operations_total", help: "Smoke operations", registers: [registry] });
  const gauge = new Gauge({ name: "smoke_pending", help: "Smoke pending", registers: [registry] });
  const histogram = new Histogram({ name: "smoke_duration_seconds", help: "Smoke duration", registers: [registry] });
  counter.inc();
  gauge.set(2);
  histogram.observe(0.5);
  const output = await registry.metrics();
  expect(output).toContain("smoke_operations_total 1");
  expect(output).toContain("smoke_pending 2");
  expect(output).toContain("smoke_duration_seconds_count 1");
});
