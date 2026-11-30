import { Controller, Get, Inject, Res, type OnModuleDestroy } from "@nestjs/common";
import { SQSClient, GetQueueUrlCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";
import { loadEnvironment } from "../../config/environment";
import { DatabaseLifecycle } from "../../shared/infrastructure/persistence/persistence.module";
import { metricsRegistry } from "../../shared/infrastructure/observability/reconciliation-metrics";
import { dlqMessages, outboxLag, metricSources, persistedTransactions } from "../../shared/infrastructure/observability/metrics";
import { WagerTransactionStatus } from "../wagering/domain/wager-transaction";

@Controller("metrics")
export class MetricsController implements OnModuleDestroy {
  private readonly config = loadEnvironment().sqs;
  private readonly client = new SQSClient({ endpoint: this.config.endpoint, region: this.config.region, credentials: { accessKeyId: this.config.accessKeyId, secretAccessKey: this.config.secretAccessKey }, maxAttempts: 1 });
  constructor(@Inject(DatabaseLifecycle) private readonly database: DatabaseLifecycle) {}

  @Get()
  async get(@Res({ passthrough: true }) response: { type(value: string): unknown }) {
    await Promise.all([this.collectDatabase(), this.collectDlq()]);
    response.type(metricsRegistry.contentType);
    return metricsRegistry.metrics();
  }

  private async collectDatabase() {
    try {
      const snapshot = await this.database.metricSnapshot();
      for (const status of Object.values(WagerTransactionStatus)) {
        persistedTransactions.set({ status }, Number(snapshot.rows.find(row => row.status === status)?.count ?? 0));
      }
      outboxLag.set(snapshot.lag);
      metricSources.set({ source: "postgres" }, 1);
    } catch { metricSources.set({ source: "postgres" }, 0); }
  }

  private async collectDlq() {
    try {
      const abortSignal = AbortSignal.timeout(2000);
      const { QueueUrl } = await this.client.send(new GetQueueUrlCommand({ QueueName: this.config.queues.deadLetter }), { abortSignal });
      if (!QueueUrl) throw new Error("DLQ ausente");
      const { Attributes } = await this.client.send(new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible", "ApproximateNumberOfMessagesDelayed"] }), { abortSignal });
      dlqMessages.set(Number(Attributes?.ApproximateNumberOfMessages ?? 0) + Number(Attributes?.ApproximateNumberOfMessagesNotVisible ?? 0) + Number(Attributes?.ApproximateNumberOfMessagesDelayed ?? 0));
      metricSources.set({ source: "sqs" }, 1);
    } catch { metricSources.set({ source: "sqs" }, 0); }
  }

  onModuleDestroy() { this.client.destroy(); }
}
