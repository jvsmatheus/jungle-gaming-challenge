import { SQSClient, GetQueueUrlCommand, SendMessageCommand } from "@aws-sdk/client-sqs";
import { Logger, type OnModuleDestroy } from "@nestjs/common";
import { loadEnvironment } from "../../../config/environment";
import type { UnitOfWork } from "../../../shared/application/unit-of-work";
import { retries } from "../../../shared/infrastructure/observability/metrics";
import { PublishOutbox, type EventPublisher } from "../application/publish-outbox";
import type { OutboxMessage } from "../domain/outbox-message";

export class SqsEventPublisher implements EventPublisher {
  private readonly config = loadEnvironment().sqs;
  private readonly client = new SQSClient({ endpoint: this.config.endpoint, region: this.config.region, credentials: { accessKeyId: this.config.accessKeyId, secretAccessKey: this.config.secretAccessKey }, maxAttempts: 1 });
  private queueUrl?: string;
  constructor(queueUrl?: string) { this.queueUrl = queueUrl; }
  async publish(message: OutboxMessage): Promise<void> {
    if (!this.queueUrl) {
      this.queueUrl = (await this.client.send(new GetQueueUrlCommand({ QueueName: this.config.queues.events }), { abortSignal: AbortSignal.timeout(5000) })).QueueUrl;
    }
    if (!this.queueUrl) throw new Error("Fila de eventos sem URL");
    const result = await this.client.send(new SendMessageCommand({ QueueUrl: this.queueUrl, MessageBody: JSON.stringify(message.payload), MessageGroupId: message.aggregateId, MessageDeduplicationId: message.id }), { abortSignal: AbortSignal.timeout(5000) });
    if (!result.MessageId) throw new Error("Publicação sem confirmação");
  }
  close(): void { this.client.destroy(); }
}

export class OutboxWorker implements OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorker.name);
  private readonly config = loadEnvironment();
  private readonly publisher = new SqsEventPublisher();
  private readonly useCase: PublishOutbox;
  private stopped = false;
  private running?: Promise<void>;
  private wake?: () => void;
  constructor(uow: UnitOfWork) {
    this.useCase = new PublishOutbox(uow, this.publisher, this.config.outbox.batchSize, this.config.outbox.retry, message => { retries.inc({ source: "outbox" }); this.logger.warn({ event: "outbox_retry_scheduled", eventId: message.id, attempt: message.attempts }); });
  }
  start(): void { if (!this.stopped) this.running ??= this.run(); }
  private async run(): Promise<void> {
    while (!this.stopped) {
      try { await this.useCase.runBatch(); }
      catch { this.logger.warn({ event: "outbox_batch_failed" }); }
      if (!this.stopped) await new Promise<void>(resolve => {
        const timer = setTimeout(() => { this.wake = undefined; resolve(); }, this.config.workerIntervalMs);
        this.wake = () => { clearTimeout(timer); this.wake = undefined; resolve(); };
      });
    }
  }
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    await this.running;
    this.publisher.close();
  }
}
