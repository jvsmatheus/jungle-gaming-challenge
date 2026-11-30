import { expect, test } from "bun:test";
import { MikroORM } from "@mikro-orm/postgresql";
import { createOrm, databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { CreateWallet } from "../../src/modules/wagering/application/create-wallet";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";
import { FailureCode } from "../../src/modules/wagering/domain/failure-code";
import { WagerTransactionStatus } from "../../src/modules/wagering/domain/wager-transaction";
import { fileURLToPath } from "node:url";
import { loadEnvironment } from "../../src/config/environment";

type Submission = { payload: unknown; key: string };
type WagerResult = Awaited<ReturnType<ProcessWager["execute"]>>;

async function acrossProcesses(schema: string, batches: Submission[][]): Promise<WagerResult[]> {
  const children = batches.map(() => Bun.spawn([process.execPath, fileURLToPath(new URL("../fixtures/concurrency-process.ts", import.meta.url)), schema], { stdin: "pipe", stdout: "pipe", stderr: "pipe" }));
  const timeout = setTimeout(() => { for (const child of children) if (child.exitCode === null) child.kill(); }, 15000);
  const errors = children.map(child => new Response(child.stderr).text());
  const readers = children.map(child => child.stdout.getReader());
  const decoders = children.map(() => new TextDecoder());
  const buffers = children.map(() => "");
  try {
    await Promise.all(readers.map(async (reader, i) => {
      while (!buffers[i].includes("\n")) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("Processo encerrou antes da barreira");
        buffers[i] += decoders[i].decode(chunk.value, { stream: true });
      }
      const line = buffers[i].slice(0, buffers[i].indexOf("\n")).trim();
      if (line !== "READY") throw new Error("Barreira inválida");
      buffers[i] = buffers[i].slice(buffers[i].indexOf("\n") + 1);
    }));
    for (let i = 0; i < children.length; i++) {
      children[i].stdin.write(JSON.stringify(batches[i]));
      children[i].stdin.end();
    }
    const outcomes = await Promise.all(readers.map(async (reader, i) => {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffers[i] += decoders[i].decode(chunk.value, { stream: true });
      }
      buffers[i] += decoders[i].decode();
      const code = await children[i].exited;
      if (code !== 0) throw new Error("Processo de teste falhou: " + await errors[i]);
      return JSON.parse(buffers[i].trim()) as { pid: number; results: WagerResult[] };
    }));
    expect(new Set(outcomes.map(outcome => outcome.pid)).size).toBe(3);
    return outcomes.flatMap(outcome => outcome.results);
  } finally {
    clearTimeout(timeout);
    for (const child of children) if (child.exitCode === null) child.kill();
    await Promise.all(children.map(child => child.exited));
    for (const reader of readers) reader.releaseLock();
  }
}
test("concurrent wagers preserve funds, ledger, original snapshots and event uniqueness", async () => {
  const config = loadEnvironment();
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) throw new Error("Banco não local");
  const admin = await createOrm(true);
  const schema = "wager_concurrency_" + crypto.randomUUID().replaceAll("-", "");
  const role = '"' + config.database.user.replaceAll('"', '""') + '"';
  const instances: Awaited<ReturnType<typeof createOrm>>[] = [];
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
    for (let i = 0; i < 3; i++) instances.push(await MikroORM.init({ ...databaseOptions(), schema }));
    const units = instances.map(orm => new MikroOrmUnitOfWork(orm.em));
    const processors = units.map(uow => new ProcessWager(uow));
    const create = new CreateWallet(units[0]);
    const wallet = await create.execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "100.00", currency: "BRL" } }, "test");
    const other = await create.execute({ playerId: crypto.randomUUID(), initialBalance: { amount: "100.00", currency: "BRL" } }, "test");
    const request = (target: typeof wallet, externalTransactionId: string, amount: string, kind = "BET") => ({
      providerId: "provider", externalTransactionId, walletId: target.id, playerId: target.playerId,
      roundId: "round", gameId: "game", kind, money: { amount, currency: "BRL" },
    });
    const a = request(wallet, "bet-a", "80.00");
    const b = request(wallet, "bet-b", "80.00");
    const disputed = await acrossProcesses(schema, [[{ payload: a, key: "a" }], [{ payload: b, key: "b" }], []]);
    expect(disputed.filter(r => r.status === WagerTransactionStatus.Processed)).toHaveLength(1);
    expect(disputed.filter(r => r.status === WagerTransactionStatus.Rejected)).toHaveLength(1);
    expect(disputed.find(r => r.status === WagerTransactionStatus.Rejected)?.failureCode).toBe(FailureCode.InsufficientFunds);
    const duplicate = request(other, "duplicate", "25.00");
    const replays = await acrossProcesses(schema, [17, 17, 16].map(count => Array.from({ length: count }, () => ({ payload: duplicate, key: "duplicate" }))));
    expect(replays).toHaveLength(50);
    expect(replays.filter(r => !r.idempotentReplay)).toHaveLength(1);
    expect(new Set(replays.map(r => r.transactionId)).size).toBe(1);
    expect(replays.every(r => r.status === WagerTransactionStatus.Processed && r.balance?.amount === "75.00")).toBe(true);
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => units[i % units.length].execute(async repos => { expect((await repos.wallets.reconcile(wallet.id))?.consistent).toBe(true); })),
      acrossProcesses(schema, [[{ payload: request(wallet, "credit-a", "10.00", "WIN"), key: "credit-a" }], [{ payload: request(other, "credit-b", "5.00", "WIN"), key: "credit-b" }], []]),
    ]);
    const historical = await processors[1].execute(duplicate, "duplicate");
    expect(historical).toMatchObject({ balance: { amount: "75.00" }, idempotentReplay: true });
    const snapshot = await units[0].execute(async repos => ({
      first: await repos.wallets.findById(wallet.id), second: await repos.wallets.findById(other.id),
    }));
    expect(snapshot.first?.balance.toString()).toBe("30.00");
    expect(snapshot.second?.balance.toString()).toBe("80.00");
    expect(snapshot.first?.version).toBe(3);
    expect(snapshot.second?.version).toBe(3);
    const em = admin.em.fork();
    for (const target of [wallet, other]) {
      const rows = await em.execute<{ balance: string; entries: string; debits: string }[]>(`select coalesce(sum(case when direction = 'CREDIT' then amount else -amount end), 0)::text as balance, count(*)::text as entries, count(*) filter (where direction = 'DEBIT')::text as debits from ${schema}.wallet_ledger_entries where wallet_id = ?`, [target.id]);
      expect(rows[0]).toEqual({ balance: target.id === wallet.id ? "30.00" : "80.00", entries: "3", debits: "1" });
    }
    const events = await em.execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.outbox_messages where aggregate_id = ? and payload->'data'->>'transactionId' = ?`, [other.id, historical.transactionId]);
    expect(events[0]?.count).toBe("2");
    const wagers = await em.execute<{ count: string }[]>(`select count(*)::text as count from ${schema}.wager_transactions where wallet_id = ? and external_transaction_id = ?`, [other.id, "duplicate"]);
    expect(wagers[0]?.count).toBe("1");
  } finally {
    await Promise.all(instances.map(orm => orm.close(true)));
    try { await admin.em.fork().execute(`drop schema if exists ${schema} cascade`); }
    finally { await admin.close(true); }
  }
}, 60_000);
