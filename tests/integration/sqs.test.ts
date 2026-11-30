import { expect, test } from "bun:test";
import {
  SQSClient, CreateQueueCommand, GetQueueAttributesCommand,
  SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand,
  ChangeMessageVisibilityCommand, DeleteQueueCommand,
} from "@aws-sdk/client-sqs";
import { loadEnvironment } from "../../src/config/environment";

test("local SQS supports FIFO, deduplication, visibility and DLQ policy", async () => {
  const config = loadEnvironment().sqs;
  const client = new SQSClient({
    endpoint: config.endpoint, region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    maxAttempts: 1,
  });
  const suffix = crypto.randomUUID();
  const urls: string[] = [];
  async function create(name: string, attributes: Record<string, string>) {
    const { QueueUrl } = await client.send(new CreateQueueCommand({
      QueueName: name, Attributes: { FifoQueue: "true", ...attributes },
    }));
    if (!QueueUrl) throw new Error("Fila sem URL");
    urls.push(QueueUrl);
    return QueueUrl;
  }
  try {
    const dlq = await create(`smoke-dlq-${suffix}.fifo`, {});
    const { Attributes } = await client.send(new GetQueueAttributesCommand({ QueueUrl: dlq, AttributeNames: ["QueueArn"] }));
    expect(Attributes?.QueueArn).toBeDefined();
    const queue = await create(`smoke-${suffix}.fifo`, {
      VisibilityTimeout: "30",
      RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes!.QueueArn, maxReceiveCount: "5" }),
    });
    const request = { QueueUrl: queue, MessageBody: "smoke", MessageGroupId: "test", MessageDeduplicationId: suffix };
    await client.send(new SendMessageCommand(request));
    await client.send(new SendMessageCommand(request));
    const first = await client.send(new ReceiveMessageCommand({ QueueUrl: queue, MaxNumberOfMessages: 10, WaitTimeSeconds: 1 }));
    expect(first.Messages?.length).toBe(1);
    const receipt = first.Messages?.[0]?.ReceiptHandle;
    if (!receipt) throw new Error("Mensagem sem receipt handle");
    const hidden = await client.send(new ReceiveMessageCommand({ QueueUrl: queue, WaitTimeSeconds: 1 }));
    expect(hidden.Messages ?? []).toHaveLength(0);
    await client.send(new ChangeMessageVisibilityCommand({ QueueUrl: queue, ReceiptHandle: receipt, VisibilityTimeout: 0 }));
    const again = await client.send(new ReceiveMessageCommand({ QueueUrl: queue, WaitTimeSeconds: 1 }));
    expect(again.Messages?.[0]?.Body).toBe("smoke");
    const nextReceipt = again.Messages?.[0]?.ReceiptHandle;
    if (!nextReceipt) throw new Error("Reentrega sem receipt handle");
    await client.send(new DeleteMessageCommand({ QueueUrl: queue, ReceiptHandle: nextReceipt }));
    const empty = await client.send(new ReceiveMessageCommand({ QueueUrl: queue, WaitTimeSeconds: 1 }));
    expect(empty.Messages ?? []).toHaveLength(0);
  } finally {
    try {
      for (const url of urls.reverse()) await client.send(new DeleteQueueCommand({ QueueUrl: url }));
    } finally {
      client.destroy();
    }
  }
}, 40_000);

test("moves unacknowledged messages to the configured dead-letter queue", async () => {
  const config = loadEnvironment().sqs;
  const client = new SQSClient({
    endpoint: config.endpoint, region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    maxAttempts: 1,
  });
  const suffix = crypto.randomUUID();
  const urls: string[] = [];
  async function create(name: string, attributes: Record<string, string>) {
    const { QueueUrl } = await client.send(new CreateQueueCommand({
      QueueName: name, Attributes: { FifoQueue: "true", ...attributes },
    }));
    if (!QueueUrl) throw new Error("Fila sem URL");
    urls.push(QueueUrl);
    return QueueUrl;
  }
  try {
    const dlq = await create(`smoke-redrive-dlq-${suffix}.fifo`, {});
    const { Attributes } = await client.send(new GetQueueAttributesCommand({ QueueUrl: dlq, AttributeNames: ["QueueArn"] }));
    if (!Attributes?.QueueArn) throw new Error("DLQ sem ARN");
    const source = await create(`smoke-redrive-${suffix}.fifo`, {
      VisibilityTimeout: "1",
      RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes.QueueArn, maxReceiveCount: "2" }),
    });
    await client.send(new SendMessageCommand({
      QueueUrl: source, MessageBody: suffix, MessageGroupId: "test", MessageDeduplicationId: suffix,
    }));
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await client.send(new ReceiveMessageCommand({ QueueUrl: source, WaitTimeSeconds: 2, VisibilityTimeout: 1 }));
      expect(result.Messages?.[0]?.Body).toBe(suffix);
      // Simula falha do consumidor: não confirma a mensagem.
      await Bun.sleep(1200);
    }
    const exhausted = await client.send(new ReceiveMessageCommand({ QueueUrl: source, WaitTimeSeconds: 2 }));
    expect(exhausted.Messages ?? []).toHaveLength(0);
    const dead = await client.send(new ReceiveMessageCommand({ QueueUrl: dlq, WaitTimeSeconds: 5 }));
    expect(dead.Messages?.[0]?.Body).toBe(suffix);
  } finally {
    try {
      for (const url of urls.reverse()) await client.send(new DeleteQueueCommand({ QueueUrl: url }));
    } finally {
      client.destroy();
    }
  }
}, 40_000);
