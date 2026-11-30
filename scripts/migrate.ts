import { createOrm } from "../src/shared/infrastructure/persistence/database";
import { loadEnvironment } from "../src/config/environment";

const direction = process.argv[2];
if (direction !== "up" && direction !== "down") throw new Error("Informe up ou down");
const migrations = ["001-initial", "002-integrity"];
const role = '"' + loadEnvironment().database.user.replaceAll('"', '""') + '"';
const orm = await createOrm(true);
try {
  const result = await orm.em.fork().transactional(async (tx) => {
    // Serializa execuções de migrations sem bloquear carteiras.
    await tx.execute("select pg_advisory_xact_lock(301001)");
    await tx.execute("create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())");
    const rows = await tx.execute<{ version: string }[]>("select version from schema_migrations");
    const applied = new Set(rows.map(row => row.version));
    const candidates = direction === "up" ? migrations.filter(m => !applied.has(m.slice(0, 3)))
      : migrations.filter(m => applied.has(m.slice(0, 3))).slice(-1);
    for (const migration of candidates) {
      const version = migration.slice(0, 3);
      const sql = await Bun.file(new URL(`../migrations/${migration}.${direction}.sql`, import.meta.url)).text();
      // A migration 002 contém funções PL/pgSQL com ponto e vírgula interno.
      const statements = version === "001" ? sql.split(";") : sql.split("-- statement-break");
      if (version === "002" && direction === "down") {
        await tx.execute(`revoke all privileges on wallets, wager_transactions, wallet_ledger_entries, inbox_messages, outbox_messages from ${role}`);
      }
      for (const statement of statements.map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
      if (version === "002" && direction === "up") {
        await tx.execute(`grant select, insert, update on wallets, wager_transactions, inbox_messages, outbox_messages to ${role}`);
        await tx.execute(`grant select, insert on wallet_ledger_entries to ${role}`);
      }
      if (direction === "up") await tx.execute("insert into schema_migrations (version) values (?)", [version]);
      else await tx.execute("delete from schema_migrations where version = ?", [version]);
    }
    return candidates.length ? candidates.join(", ") + ": " + direction : "Nenhuma migration pendente";
  });
  console.log(result);
} finally {
  await orm.close(true);
}
