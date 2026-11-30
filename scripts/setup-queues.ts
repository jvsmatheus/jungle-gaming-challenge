import { SQSClient, CreateQueueCommand, GetQueueAttributesCommand, SetQueueAttributesCommand, GetQueueUrlCommand } from "@aws-sdk/client-sqs";
import { loadEnvironment } from "../src/config/environment";

const config = loadEnvironment().sqs;
const client = new SQSClient({
  endpoint: config.endpoint,
  region: config.region,
  credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
});

async function ensureQueue(name: string, attributes: Record<string, string>): Promise<string> {
  let url: string | undefined;
  try {
    url = (await client.send(new GetQueueUrlCommand({ QueueName: name }))).QueueUrl;
  } catch (error) {
    if (!(error instanceof Error) || !["QueueDoesNotExist", "AWS.SimpleQueueService.NonExistentQueue"].includes(error.name)) throw error;
  }
  if (!url) {
    url = (await client.send(new CreateQueueCommand({
      QueueName: name, Attributes: { FifoQueue: "true", ...attributes },
    }))).QueueUrl;
  }
  if (!url) throw new Error("Fila sem URL: " + name);
  await client.send(new SetQueueAttributesCommand({ QueueUrl: url, Attributes: attributes }));
  const result = await client.send(new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["FifoQueue"] }));
  if (result.Attributes?.FifoQueue !== "true") throw new Error("Fila não é FIFO: " + name);
  console.log("Fila configurada:", name);
  return url;
}

try {
  const dlq = await ensureQueue(config.queues.deadLetter, { VisibilityTimeout: String(config.visibilitySeconds) });
  const { Attributes } = await client.send(new GetQueueAttributesCommand({ QueueUrl: dlq, AttributeNames: ["QueueArn"] }));
  if (!Attributes?.QueueArn) throw new Error("DLQ sem ARN");
  await ensureQueue(config.queues.transactions, {
    VisibilityTimeout: String(config.visibilitySeconds),
    ReceiveMessageWaitTimeSeconds: String(config.longPollSeconds),
    RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes.QueueArn, maxReceiveCount: String(config.receiveCount) }),
  });
  await ensureQueue(config.queues.events, { VisibilityTimeout: String(config.visibilitySeconds) });
} finally {
  client.destroy();
}
