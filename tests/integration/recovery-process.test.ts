import { expect, test } from "bun:test";
import { SQSClient, CreateQueueCommand, DeleteQueueCommand, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand } from "@aws-sdk/client-sqs";
import { MikroORM } from "@mikro-orm/postgresql";
import { fileURLToPath } from "node:url";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { WAGER_CONSUMER } from "../../src/modules/messaging/application/consume-wager";
import { PublishOutbox } from "../../src/modules/messaging/application/publish-outbox";
import { SqsEventPublisher } from "../../src/modules/messaging/infrastructure/sqs-event-publisher";
import { loadEnvironment } from "../../src/config/environment";

test("kills consumer after commit, restarts on redelivery and publishes persisted events", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "recovery_test_" + crypto.randomUUID().replaceAll("-", "");
  const role = '"' + config.database.user.replaceAll('"', '""') + '"';
  const client = new SQSClient({ endpoint: config.sqs.endpoint, region: config.sqs.region, credentials: { accessKeyId: config.sqs.accessKeyId, secretAccessKey: config.sqs.secretAccessKey }, maxAttempts: 1 });
  const queues: string[] = [];
  let orm: Awaited<ReturnType<typeof createOrm>> | undefined;
  const fixture = fileURLToPath(new URL("../fixtures/recovery-process.ts", import.meta.url));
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
    const createQueue = async (name: string) => {
      const { QueueUrl } = await client.send(new CreateQueueCommand({ QueueName: "recovery-" + name + "-" + crypto.randomUUID() + ".fifo", Attributes: { FifoQueue: "true", VisibilityTimeout: "2" } }));
      if (!QueueUrl) throw new Error("Fila ausente");
      queues.push(QueueUrl);
      return QueueUrl;
    };
    const source = await createQueue("source"), events = await createQueue("events");
    orm = await MikroORM.init({ ...databaseOptions(), schema });
    const uow = new MikroOrmUnitOfWork(orm.em);
    const wallet = await new CreateWallet(uow).execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "100.00", currency: "BRL" } }, "test");
    const envelope = { messageId: "crash", type: "WagerTransactionRequested", occurredAt: new Date().toISOString(), data: { providerId: "test", externalTransactionId: "bet", idempotencyKey: "key", playerId: wallet.playerId, walletId: wallet.id, roundId: "round", gameId: "game", kind: "BET", money: { amount: "25.00", currency: "BRL" } } };
    await client.send(new SendMessageCommand({ QueueUrl: source, MessageBody: JSON.stringify(envelope), MessageGroupId: wallet.id, MessageDeduplicationId: crypto.randomUUID() }));
    const crash = Bun.spawn([process.execPath, fixture, schema, source, events, "crash"], { stdout: "pipe", stderr: "pipe" });
    const crashErrors = new Response(crash.stderr).text();
    const reader = crash.stdout.getReader();
    const timeout = setTimeout(() => { if (crash.exitCode === null) crash.kill(); }, 15000);
    try {
      let line = "";
      while (!line.includes("COMMITTED")) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("Processo não confirmou commit: " + await crashErrors);
        line += new TextDecoder().decode(chunk.value);
      }
      expect(crash.exitCode).toBeNull();
      expect((await uow.execute(repos => repos.inbox.find(WAGER_CONSUMER, "crash")))?.isProcessed()).toBe(true);
      expect((await uow.execute(repos => repos.wallets.findById(wallet.id)))?.balance.toString()).toBe("75.00");
    } finally {
      clearTimeout(timeout);
      if (crash.exitCode === null) crash.kill();
      await crash.exited;
      reader.releaseLock();
    }
    // Indisponibilidade real de uma fila isolada: o evento permanece pendente.
    const missing = new SqsEventPublisher(events.replace(/\.fifo$/, "-missing.fifo"));
    try { expect(await new PublishOutbox(uow, missing, 1, { baseMs: 1, maxMs: 1 }).runBatch()).toBe(1); }
    finally { missing.close(); }
    const before = await admin.em.fork().execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.outbox_messages where published_at is null and attempts > 0`);
    expect(before[0]?.count).toBe("1");
    await Bun.sleep(2200);
    const recovery = Bun.spawn([process.execPath, fixture, schema, source, events, "recover"], { stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => { if (recovery.exitCode === null) recovery.kill(); }, 15000);
    try {
      const [output, errors, exit] = await Promise.all([new Response(recovery.stdout).text(), new Response(recovery.stderr).text(), recovery.exited]);
      if (exit !== 0) throw new Error("Reinício falhou: " + errors);
      expect(output).toContain("RECOVERED");
    } finally { clearTimeout(timer); if (recovery.exitCode === null) recovery.kill(); await recovery.exited; }
    expect((await client.send(new ReceiveMessageCommand({ QueueUrl: source, WaitTimeSeconds: 1 }))).Messages ?? []).toHaveLength(0);
    const result = await uow.execute(repos => repos.wallets.reconcile(wallet.id));
    expect(result).toMatchObject({ storedBalance: "75.00", calculatedBalance: "75.00", consistent: true, checkedEntries: 2 });
    const stored = await admin.em.fork().execute<{ id: string; published: boolean }[]>(`select id, published_at is not null as published from ${schema}.outbox_messages`);
    expect(stored).toHaveLength(4);
    expect(stored.every(event => event.published)).toBe(true);
    const delivered = new Set<string>();
    for (let i = 0; i < 5 && delivered.size < 4; i++) {
      const batch = await client.send(new ReceiveMessageCommand({ QueueUrl: events, MaxNumberOfMessages: 10, WaitTimeSeconds: 1 }));
      for (const event of batch.Messages ?? []) {
        delivered.add(JSON.parse(event.Body!).eventId);
        await client.send(new DeleteMessageCommand({ QueueUrl: events, ReceiptHandle: event.ReceiptHandle! }));
      }
    }
    expect(delivered).toEqual(new Set(stored.map(event => event.id)));
  } finally {
    await orm?.close(true);
    try { for (const queue of queues) await client.send(new DeleteQueueCommand({ QueueUrl: queue })); }
    finally { client.destroy(); try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); } finally { await admin.close(true); } }
  }
}, 60_000);
