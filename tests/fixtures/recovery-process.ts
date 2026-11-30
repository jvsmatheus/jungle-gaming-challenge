import { MikroORM } from "@mikro-orm/postgresql";
import { SQSClient, ReceiveMessageCommand } from "@aws-sdk/client-sqs";
import { databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { ConsumeWager } from "../../src/modules/messaging/application/consume-wager";
import { SqsWagerConsumer } from "../../src/modules/messaging/infrastructure/sqs-wager-consumer";
import { SqsEventPublisher } from "../../src/modules/messaging/infrastructure/sqs-event-publisher";
import { PublishOutbox } from "../../src/modules/messaging/application/publish-outbox";
import { loadEnvironment } from "../../src/config/environment";

const [schema, source, events, mode] = process.argv.slice(2);
if (!schema || !/^recovery_test_[0-9a-f]{32}$/.test(schema) || !source || !events || !["crash", "recover"].includes(mode)) throw new Error("Parâmetros de teste inválidos");
const config = loadEnvironment().sqs;
for (const value of [source, events]) {
  const url = new URL(value);
  if (!["localhost", "127.0.0.1", "ministack"].includes(url.hostname) || !url.pathname.includes("recovery-")) throw new Error("Fila de teste inválida");
}
const orm = await MikroORM.init({ ...databaseOptions(), schema });
const client = new SQSClient({ endpoint: config.endpoint, region: config.region, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }, maxAttempts: 1 });
const uow = new MikroOrmUnitOfWork(orm.em);
const consumer = new ConsumeWager(uow, new ProcessWager(uow));
const worker = new SqsWagerConsumer(consumer);
const publisher = new SqsEventPublisher(events);
try {
  const message = (await client.send(new ReceiveMessageCommand({ QueueUrl: source, WaitTimeSeconds: 3, VisibilityTimeout: 2 }))).Messages?.[0];
  if (!message?.Body) throw new Error("Mensagem ausente");
  if (mode === "crash") {
    await consumer.execute(message.Body);
    // O processo pai encerra este processo depois do commit e antes de qualquer ACK.
    console.log("COMMITTED");
    await Bun.sleep(60000);
  } else {
    await worker.handle(source, message);
    const outbox = new PublishOutbox(uow, publisher, 10, config.retry);
    while (await outbox.runBatch() > 0) {}
    console.log("RECOVERED");
  }
} finally {
  publisher.close();
  await worker.onModuleDestroy();
  client.destroy();
  await orm.close(true);
}
