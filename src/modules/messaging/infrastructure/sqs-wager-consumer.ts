import { SQSClient, GetQueueUrlCommand, ReceiveMessageCommand, DeleteMessageCommand, ChangeMessageVisibilityCommand, type Message } from "@aws-sdk/client-sqs";
import { Logger, type OnModuleDestroy } from "@nestjs/common";
import { loadEnvironment } from "../../../config/environment";
import { ApplicationError } from "../../../shared/application/error-code";
import type { ConsumeWager } from "../application/consume-wager";
import { transactions, duplicates, retries, exhaustedRetries, processingDuration } from "../../../shared/infrastructure/observability/metrics";
import { classifyMessageFailure, retryVisibilitySeconds } from "./message-recovery";

export class SqsWagerConsumer implements OnModuleDestroy {
  private readonly logger = new Logger(SqsWagerConsumer.name);
  private readonly config = loadEnvironment().sqs;
  private readonly client = new SQSClient({ endpoint: this.config.endpoint, region: this.config.region, credentials: { accessKeyId: this.config.accessKeyId, secretAccessKey: this.config.secretAccessKey }, maxAttempts: 1 });
  private readonly abort = new AbortController();
  private running?: Promise<void>;

  constructor(private readonly consumer: ConsumeWager) {}

  private async visibility(queueUrl: string, receipt: string, seconds: number): Promise<void> {
    await this.client.send(new ChangeMessageVisibilityCommand({ QueueUrl: queueUrl, ReceiptHandle: receipt, VisibilityTimeout: seconds }), { abortSignal: AbortSignal.timeout(5000) });
  }

  async handle(queueUrl: string, message: Message): Promise<void> {
    if (!message.ReceiptHandle || !message.Body) throw new Error("Mensagem SQS inválida");
    const receipt = message.ReceiptHandle;
    let extending: Promise<void> | undefined;
    const timer = setInterval(() => {
      if (!extending) extending = this.visibility(queueUrl, receipt, this.config.visibilitySeconds)
        .catch(() => { this.logger.warn({ event: "sqs_visibility_extension_failed", messageId: message.MessageId }); })
        .finally(() => { extending = undefined; });
    }, Math.max(100, Math.floor(this.config.visibilitySeconds * 1000 / 2)));
    try {
      const stop = processingDuration.startTimer({ source: "sqs" });
      const outcome = await this.consumer.execute(message.Body).finally(stop);
      if (outcome.duplicate || outcome.idempotentReplay) duplicates.inc({ source: "sqs" });
      else if (outcome.status) transactions.inc({ status: outcome.status });
      this.logger.log({ event: "wager_sqs_committed", ...outcome });
    } finally {
      clearInterval(timer);
      await extending;
    }
    // O consumidor só retorna depois do commit SQL.
    await this.client.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receipt }), { abortSignal: AbortSignal.timeout(5000) });
  }

  async recover(queueUrl: string, message: Message, error: unknown): Promise<void> {
    const classification = classifyMessageFailure(error);
    const count = Number(message.Attributes?.ApproximateReceiveCount ?? "1");
    const attempt = Number.isSafeInteger(count) && count > 0 ? count : 1;
    if (classification === "TRANSIENT" && attempt < this.config.receiveCount) retries.inc({ source: "sqs" });
    if (attempt >= this.config.receiveCount) exhaustedRetries.inc({ source: "sqs" });
    const delay = classification === "TRANSIENT" && attempt < this.config.receiveCount
      ? retryVisibilitySeconds(attempt, this.config.retry) : 0;
    this.logger.warn({ event: "wager_message_unacknowledged", messageId: message.MessageId, classification, attempt, code: error instanceof ApplicationError ? error.code : "PROCESSING_FAILURE" });
    if (classification === "PERMANENT" && !(error instanceof ApplicationError) && message.Body) {
      try { await this.consumer.recordPermanentFailure(message.Body); }
      catch { this.logger.warn({ event: "sqs_failure_persistence_unconfirmed", messageId: message.MessageId }); }
    }
    // A fila aplica o redrive para a DLQ; nenhuma falha é confirmada pelo consumidor.
    if (message.ReceiptHandle) {
      try { await this.visibility(queueUrl, message.ReceiptHandle, delay); }
      catch { this.logger.warn({ event: "sqs_visibility_change_failed", messageId: message.MessageId }); }
    }
  }

  start(): void {
    if (!this.abort.signal.aborted) this.running ??= this.run();
  }

  private async run(): Promise<void> {
    let failures = 0;
    while (!this.abort.signal.aborted) {
      try {
        const { QueueUrl } = await this.client.send(new GetQueueUrlCommand({ QueueName: this.config.queues.transactions }), { abortSignal: this.abort.signal });
        if (!QueueUrl) throw new Error("Fila sem URL");
        const result = await this.client.send(new ReceiveMessageCommand({ QueueUrl, WaitTimeSeconds: this.config.longPollSeconds, VisibilityTimeout: this.config.visibilitySeconds, MaxNumberOfMessages: 1, MessageSystemAttributeNames: ["ApproximateReceiveCount"] }), { abortSignal: this.abort.signal });
        failures = 0;
        for (const message of result.Messages ?? []) {
          if (this.abort.signal.aborted) {
            if (message.ReceiptHandle) await this.visibility(QueueUrl, message.ReceiptHandle, 0);
            break;
          }
          try { await this.handle(QueueUrl, message); }
          catch (error) { await this.recover(QueueUrl, message, error); }
        }
      } catch {
        if (!this.abort.signal.aborted) {
          this.logger.warn({ event: "sqs_receive_failure", attempt: ++failures });
          const ms = retryVisibilitySeconds(failures, this.config.retry) * 1000;
          await this.waitForRetry(ms);
        }
      }
    }
  }

  private waitForRetry(ms: number): Promise<void> {
    if (this.abort.signal.aborted) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); this.abort.signal.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, ms);
      this.abort.signal.addEventListener("abort", done, { once: true });
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.abort.abort();
    await this.running;
    this.client.destroy();
  }
}
