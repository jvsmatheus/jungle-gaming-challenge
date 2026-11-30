import "reflect-metadata";
import { expect, test } from "bun:test";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../../src/app.module";

test("health endpoints distinguish process liveness and real dependencies", async () => {
  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl();
    const live = await fetch(url + "/health/live");
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: "ok" });
    const ready = await fetch(url + "/health/ready");
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ status: "ok", checks: { postgres: "up", sqs: "up" } });
    const metrics = await fetch(url + "/metrics");
    expect(metrics.status).toBe(200);
    expect(metrics.headers.get("content-type")).toContain("text/plain");
    const output = await metrics.text();
    expect(output).toContain("wager_outbox_lag_seconds");
    expect(output).toContain("wager_dlq_messages");
    expect(output).toContain('wager_metric_source_up{source="postgres"} 1');
    expect(output).toContain('wager_metric_source_up{source="sqs"} 1');
    expect(output).toContain('wager_persisted_transactions{status="PROCESSED"}');
  } finally { await app.close(); }
}, 20000);
