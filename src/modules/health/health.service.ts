import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { SQSClient, GetQueueUrlCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";
import { loadEnvironment } from "../../config/environment";
import { DatabaseLifecycle } from "../../shared/infrastructure/persistence/persistence.module";

async function available(check: () => Promise<void>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([check().then(() => true, () => false), new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 2500); })]);
  } finally { if (timer) clearTimeout(timer); }
}

@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly config = loadEnvironment().sqs;
  private readonly client = new SQSClient({ endpoint: this.config.endpoint, region: this.config.region, credentials: { accessKeyId: this.config.accessKeyId, secretAccessKey: this.config.secretAccessKey }, maxAttempts: 1 });

  constructor(private readonly database: DatabaseLifecycle) {}

  async ready() {
    const [postgres, sqs] = await Promise.all([
      available(() => this.database.check()),
      available(async () => {
        const signal = AbortSignal.timeout(2000);
        await Promise.all(Object.values(this.config.queues).map(async name => {
          const { QueueUrl } = await this.client.send(new GetQueueUrlCommand({ QueueName: name }), { abortSignal: signal });
          if (!QueueUrl) throw new Error("Fila ausente");
          await this.client.send(new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ["QueueArn"] }), { abortSignal: signal });
        }));
      }),
    ]);
    return { status: postgres && sqs ? "ok" : "unavailable", checks: { postgres: postgres ? "up" : "down", sqs: sqs ? "up" : "down" } };
  }

  onModuleDestroy(): void { this.client.destroy(); }
}
