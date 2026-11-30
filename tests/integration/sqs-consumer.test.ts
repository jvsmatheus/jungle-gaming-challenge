import { expect, test } from "bun:test";
import { SQSClient, CreateQueueCommand, DeleteQueueCommand, SendMessageCommand, ReceiveMessageCommand, GetQueueAttributesCommand } from "@aws-sdk/client-sqs";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { ConsumeWager, WAGER_CONSUMER } from "../../src/modules/messaging/application/consume-wager";
import { SqsWagerConsumer } from "../../src/modules/messaging/infrastructure/sqs-wager-consumer";
import { ApplicationError, ErrorCode } from "../../src/shared/application/error-code";
import type { UnitOfWork } from "../../src/shared/application/unit-of-work";
import { loadEnvironment } from "../../src/config/environment";

test("SQS inbox deduplicates committed messages and preserves conflicts without ACK", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "inbox_test_" + crypto.randomUUID().replaceAll("-", "");
  const role = '"' + config.database.user.replaceAll('"', '""') + '"';
  const client = new SQSClient({ endpoint: config.sqs.endpoint, region: config.sqs.region, credentials: { accessKeyId: config.sqs.accessKeyId, secretAccessKey: config.sqs.secretAccessKey }, maxAttempts: 1 });
  let orm: Awaited<ReturnType<typeof createOrm>> | undefined;
  let worker: SqsWagerConsumer | undefined;
  let queue: string | undefined;
  let dlq: string | undefined;
  try {
    await admin.em.fork().transactional(async tx => {
      await tx.execute(`create schema ${schema}`);
      await tx.execute(`set local search_path to ${schema}`);
      for (const migration of ["001-initial", "002-integrity"]) {
        const sql = await Bun.file(new URL(`../../migrations/${migration}.up.sql`, import.meta.url)).text();
        for (const statement of sql.split(migration.startsWith("001") ? ";" : "-- statement-break").map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
      }
      await tx.execute(`grant usage on schema ${schema} to ${role}`);
      await tx.execute(`grant select, insert, update on wallets, wager_transactions, inbox_messages, outbox_messages to ${role}`);
      await tx.execute(`grant select, insert on wallet_ledger_entries to ${role}`);
    });
    orm = await MikroORM.init({ ...databaseOptions(), schema });
    const uow = new MikroOrmUnitOfWork(orm.em);
    const consumer = new ConsumeWager(uow, new ProcessWager(uow));
    worker = new SqsWagerConsumer(consumer);
    const wallet = await new CreateWallet(uow).execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "100.00", currency: "BRL" } }, "test");
    dlq = (await client.send(new CreateQueueCommand({ QueueName: "inbox-dlq-" + crypto.randomUUID() + ".fifo", Attributes: { FifoQueue: "true" } }))).QueueUrl;
    if (!dlq) throw new Error("DLQ ausente");
    const { Attributes } = await client.send(new GetQueueAttributesCommand({ QueueUrl: dlq, AttributeNames: ["QueueArn"] }));
    if (!Attributes?.QueueArn) throw new Error("ARN ausente");
    queue = (await client.send(new CreateQueueCommand({ QueueName: "inbox-" + crypto.randomUUID() + ".fifo", Attributes: { FifoQueue: "true", VisibilityTimeout: "30", RedrivePolicy: JSON.stringify({ deadLetterTargetArn: Attributes.QueueArn, maxReceiveCount: "2" }) } }))).QueueUrl;
    if (!queue) throw new Error("Fila ausente");
    const queueUrl = queue;
    const envelope = { messageId: "msg", type: "WagerTransactionRequested", occurredAt: new Date().toISOString(), data: { providerId: "test", externalTransactionId: "bet", idempotencyKey: "key", playerId: wallet.playerId, walletId: wallet.id, roundId: "round", gameId: "game", kind: "BET", money: { amount: "25.00", currency: "BRL" } } };
    const send = async (body: object) => {
      await client.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(body), MessageGroupId: wallet.id, MessageDeduplicationId: crypto.randomUUID() }));
      const message = (await client.send(new ReceiveMessageCommand({ QueueUrl: queueUrl, WaitTimeSeconds: 2 }))).Messages?.[0];
      if (!message) throw new Error("Mensagem ausente");
      return message;
    };
    await worker.handle(queueUrl, await send(envelope));
    // Simula commit sem ACK; a entrega seguinte deve ser idempotente.
    const redelivery = await send(envelope);
    await consumer.execute(redelivery.Body!);
    await worker.handle(queueUrl, redelivery);
    const original = await uow.execute(repos => repos.inbox.find(WAGER_CONSUMER, "msg"));
    expect(original?.isProcessed()).toBe(true);
    await worker.handle(queueUrl, await send(envelope));
    expect((await client.send(new ReceiveMessageCommand({ QueueUrl: queueUrl, WaitTimeSeconds: 1 }))).Messages ?? []).toHaveLength(0);
    const conflict = await send({ ...envelope, data: { ...envelope.data, idempotencyKey: "different" } });
    await expect(worker.handle(queueUrl, conflict)).rejects.toMatchObject({ code: "INBOX_MESSAGE_CONFLICT" });
    if (!conflict.ReceiptHandle) throw new Error("Receipt ausente");
    await worker.recover(queueUrl, conflict, new ApplicationError(ErrorCode.InboxMessageConflict, "conflict"));
    const again = (await client.send(new ReceiveMessageCommand({ QueueUrl: queueUrl, WaitTimeSeconds: 2 }))).Messages?.[0];
    expect(again?.MessageId).toBe(conflict.MessageId);
    if (!again) throw new Error("Reentrega ausente");
    await worker.recover(queueUrl, again, new ApplicationError(ErrorCode.InboxMessageConflict, "conflict"));
    expect((await client.send(new ReceiveMessageCommand({ QueueUrl: queueUrl, WaitTimeSeconds: 2 }))).Messages ?? []).toHaveLength(0);
    expect((await client.send(new ReceiveMessageCommand({ QueueUrl: dlq, WaitTimeSeconds: 5 }))).Messages?.[0]?.Body).toBe(conflict.Body);
    await uow.execute(async repos => {
      expect((await repos.wallets.findById(wallet.id))?.balance.toString()).toBe("75.00");
      expect((await repos.inbox.find(WAGER_CONSUMER, "msg"))?.payloadHash).toBe(original?.payloadHash);
    });
    const failure = new Error("Falha intencional após inserir evento");
    const failingUow: UnitOfWork = { execute: work => uow.execute(repos => work({
      ...repos, outbox: { ...repos.outbox, async insert(event) { await repos.outbox.insert(event); throw failure; } },
    })) };
    const failingConsumer = new ConsumeWager(failingUow, new ProcessWager(failingUow));
    const failureEnvelope = { ...envelope, messageId: "failed-atomicity", data: { ...envelope.data, externalTransactionId: "failed-atomicity", idempotencyKey: "failed-atomicity" } };
    await expect(failingConsumer.execute(JSON.stringify(failureEnvelope))).rejects.toThrow(failure.message);
    await uow.execute(async repos => {
      expect(await repos.inbox.find(WAGER_CONSUMER, "failed-atomicity")).toBeUndefined();
      expect(await repos.wagers.findByExternalId("test", "failed-atomicity")).toBeUndefined();
      expect((await repos.wallets.findById(wallet.id))?.balance.toString()).toBe("75.00");
      expect((await repos.wallets.reconcile(wallet.id))?.consistent).toBe(true);
    });
    const failedEvents = await admin.em.fork().execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.outbox_messages where payload->'data'->>'externalTransactionId' = ?`, ["failed-atomicity"]);
    expect(failedEvents[0]?.count).toBe("0");
    const rows = await admin.em.fork().execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.wallet_ledger_entries where wallet_id = ?`, [wallet.id]);
    expect(rows[0]?.count).toBe("2");
  } finally {
    await worker?.onModuleDestroy();
    await orm?.close(true);
    try { if (queue) await client.send(new DeleteQueueCommand({ QueueUrl: queue })); if (dlq) await client.send(new DeleteQueueCommand({ QueueUrl: dlq })); }
    finally { client.destroy(); try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); } finally { await admin.close(true); } }
  }
}, 30000);
