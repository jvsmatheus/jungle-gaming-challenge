import { SQSClient, ListQueuesCommand } from "@aws-sdk/client-sqs";
import { loadEnvironment } from "../src/config/environment";

const config = loadEnvironment().sqs;
const client = new SQSClient({
  endpoint: config.endpoint,
  region: config.region,
  credentials: {
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
  },
});

try {
  const result = await client.send(new ListQueuesCommand({}));
  console.log("Filas disponíveis:", result.QueueUrls ?? []);
} finally {
  client.destroy();
}
