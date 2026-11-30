import { SQSClient, GetQueueUrlCommand, ReceiveMessageCommand, DeleteMessageCommand, type Message } from "@aws-sdk/client-sqs";
import { Logger, type OnModuleDestroy } from "@nestjs/common";
import { loadEnvironment } from "../../../config/environment";
import { ApplicationError } from "../../../shared/application/error-code";
import type { ConsumeWager } from "../application/consume-wager";

export class SqsWagerConsumer implements OnModuleDestroy {
  private readonly logger = new Logger(SqsWagerConsumer.name);
  private readonly config = loadEnvironment().sqs;
  private readonly client = new SQSClient({ endpoint: this.config.endpoint, region: this.config.region, credentials: { accessKeyId: this.config.accessKeyId, secretAccessKey: this.config.secretAccessKey }, maxAttempts: 1 });
  private readonly abort = new AbortController();
  private running?: Promise<void>;

  constructor(private readonly consumer: ConsumeWager) {}

  async handle(queueUrl: string, message: Message): Promise<void> {
    if (!message.ReceiptHandle || !message.Body) throw new Error("Mensagem SQS inválida");
    await this.consumer.execute(message.Body);
    // O consumidor só retorna depois do commit SQL.
    await this.client.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: message.ReceiptHandle }));
  }

  start(): void {
    this.running ??= this.run();
  }

  private async run(): Promise<void> {
    while (!this.abort.signal.aborted) {
      try {
        const { QueueUrl } = await this.client.send(new GetQueueUrlCommand({ QueueName: this.config.queues.transactions }), { abortSignal: this.abort.signal });
        if (!QueueUrl) throw new Error("Fila sem URL");
        const result = await this.client.send(new ReceiveMessageCommand({ QueueUrl, WaitTimeSeconds: this.config.longPollSeconds, VisibilityTimeout: this.config.visibilitySeconds, MaxNumberOfMessages: 1 }), { abortSignal: this.abort.signal });
        for (const message of result.Messages ?? []) {
          try { await this.handle(QueueUrl, message); }
          catch (error) { this.logger.warn({ event: "wager_message_unacknowledged", messageId: message.MessageId, code: error instanceof ApplicationError ? error.code : "PROCESSING_FAILURE" }); }
        }
      } catch {
        if (!this.abort.signal.aborted) { this.logger.warn({ event: "sqs_receive_failure" }); await Bun.sleep(1000); }
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.abort.abort();
    await this.running;
    this.client.destroy();
  }
}
