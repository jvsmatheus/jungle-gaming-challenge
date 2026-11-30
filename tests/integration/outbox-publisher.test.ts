import { expect, test } from "bun:test";
import { SQSClient, CreateQueueCommand, DeleteQueueCommand, ReceiveMessageCommand, DeleteMessageCommand } from "@aws-sdk/client-sqs";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { OutboxMessage } from "../../src/modules/messaging/domain/outbox-message";
import { PublishOutbox } from "../../src/modules/messaging/application/publish-outbox";
import { SqsEventPublisher } from "../../src/modules/messaging/infrastructure/sqs-event-publisher";
import { loadEnvironment } from "../../src/config/environment";

test("concurrent outbox publishers recover unconfirmed sends with stable event identity", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "outbox_test_" + crypto.randomUUID().replaceAll("-", "");
  const role = '"' + config.database.user.replaceAll('"', '""') + '"';
  const client = new SQSClient({ endpoint: config.sqs.endpoint, region: config.sqs.region, credentials: { accessKeyId: config.sqs.accessKeyId, secretAccessKey: config.sqs.secretAccessKey }, maxAttempts: 1 });
  const instances: Awaited<ReturnType<typeof createOrm>>[] = [];
  let queue: string | undefined;
  let publisher: SqsEventPublisher | undefined;
  try {
    await admin.em.fork().transactional(async tx => {
      await tx.execute(`create schema ${schema}`);
      await tx.execute(`set local search_path to ${schema}`);
      for (const migration of ["001-initial", "002-integrity"]) {
        const sql = await Bun.file(new URL(`../../migrations/${migration}.up.sql`, import.meta.url)).text();
        for (const statement of sql.split(migration.startsWith("001") ? ";" : "-- statement-break").map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
      }
      await tx.execute(`grant usage on schema ${schema} to ${role}`);
      await tx.execute(`grant select, insert, update on outbox_messages to ${role}`);
    });
    for (let i = 0; i < 2; i++) instances.push(await MikroORM.init({ ...databaseOptions(), schema }));
    const units = instances.map(orm => new MikroOrmUnitOfWork(orm.em));
    queue = (await client.send(new CreateQueueCommand({ QueueName: "outbox-" + crypto.randomUUID() + ".fifo", Attributes: { FifoQueue: "true" } }))).QueueUrl;
    if (!queue) throw new Error("Fila ausente");
    const transport = new SqsEventPublisher(queue);
    publisher = transport;
    const messages = Array.from({ length: 4 }, () => {
      const id = crypto.randomUUID(), aggregateId = crypto.randomUUID();
      return OutboxMessage.rehydrate({ id, aggregateId, eventType: "Test", payload: { eventId: id, aggregateId }, occurredAt: new Date(), attempts: 0 });
    });
    await units[0].execute(async repos => { for (const message of messages) await repos.outbox.insert(message); });
    const policy = { baseMs: 1, maxMs: 1 };
    const first = new PublishOutbox(units[0], { async publish(message) { await transport.publish(message); throw new Error("Confirmação perdida"); } }, 1, policy);
    expect(await first.runBatch()).toBe(1);
    const pending = await units[0].execute(async repos => { const rows = []; for (const m of messages) rows.push(await repos.outbox.findById(m.id)); return rows; });
    expect(pending.filter(m => m?.attempts === 1)).toHaveLength(1);
    expect(pending.every(m => m?.isPending())).toBe(true);
    const workers = units.map(unit => new PublishOutbox(unit, transport, 2, policy));
    await Promise.all(workers.map(worker => worker.runBatch()));
    await workers[0].runBatch();
    const final = await units[0].execute(async repos => { const rows = []; for (const m of messages) rows.push(await repos.outbox.findById(m.id)); return rows; });
    expect(final.every(m => m?.publishedAt !== undefined)).toBe(true);
    expect(await workers[0].runBatch()).toBe(0);
    const received = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const result = await client.send(new ReceiveMessageCommand({ QueueUrl: queue, MaxNumberOfMessages: 10, WaitTimeSeconds: 1 }));
      for (const message of result.Messages ?? []) {
        received.add(JSON.parse(message.Body!).eventId);
        await client.send(new DeleteMessageCommand({ QueueUrl: queue, ReceiptHandle: message.ReceiptHandle! }));
      }
      if (received.size === 4) break;
    }
    expect(received).toEqual(new Set(messages.map(m => m.id)));
  } finally {
    publisher?.close();
    await Promise.all(instances.map(orm => orm.close(true)));
    try { if (queue) await client.send(new DeleteQueueCommand({ QueueUrl: queue })); }
    finally { client.destroy(); try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); } finally { await admin.close(true); } }
  }
}, 30_000);
