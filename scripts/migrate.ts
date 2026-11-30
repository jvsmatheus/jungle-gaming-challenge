import { createOrm } from "../src/shared/infrastructure/persistence/database";

const direction = process.argv[2];
if (direction !== "up" && direction !== "down") throw new Error("Informe up ou down");
const orm = await createOrm(true);
try {
  const sql = await Bun.file(new URL(`../migrations/001-initial.${direction}.sql`, import.meta.url)).text();
  await orm.em.fork().transactional(async (tx) => {
    // Serializa execucoes de migrations sem bloquear carteiras.
    await tx.execute("select pg_advisory_xact_lock(301001)");
    await tx.execute("create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())");
    const rows = await tx.execute<{ version: string }[]>("select version from schema_migrations where version = ?", ["001"]);
    if ((direction === "up") === (rows.length > 0)) return;
    for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) {
      await tx.execute(statement);
    }
    if (direction === "up") await tx.execute("insert into schema_migrations (version) values (?)", ["001"]);
    else await tx.execute("delete from schema_migrations where version = ?", ["001"]);
  });
  console.log("Migration 001:", direction);
} finally {
  await orm.close(true);
}
