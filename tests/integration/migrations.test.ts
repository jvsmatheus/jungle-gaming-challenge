import { expect, test } from "bun:test";
import { createOrm } from "../../src/shared/infrastructure/persistence/database";
import { loadEnvironment } from "../../src/config/environment";

test("applies and reverts the migration in an isolated schema, preserving monetary precision", async () => {
  if (!["localhost", "127.0.0.1", "postgres"].includes(loadEnvironment().database.host)) {
    throw new Error("Teste permitido somente no PostgreSQL local");
  }
  const orm = await createOrm(true);
  const schema = "migration_test_" + crypto.randomUUID().replaceAll("-", "");
  try {
    await orm.em.fork().transactional(async (tx) => {
      await tx.execute(`create schema ${schema}`);
      await tx.execute(`set local search_path to ${schema}`);
      for (const direction of ["up", "down"]) {
        const sql = await Bun.file(new URL(`../../migrations/001-initial.${direction}.sql`, import.meta.url)).text();
        for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
        if (direction === "up") {
          const id = crypto.randomUUID();
          await tx.execute("insert into wallets (id, player_id, currency, balance, version, created_at, updated_at) values (?, ?, ?, ?, 1, now(), now())", [id, crypto.randomUUID(), "BRL", "999999999999999999.99"]);
          const rows = await tx.execute<{ balance: string }[]>("select balance from wallets where id = ?", [id]);
          expect(rows).toEqual([{ balance: "999999999999999999.99" }]);
        }
      }
      const remaining = await tx.execute<{ count: string }[]>("select count(*)::text as count from information_schema.tables where table_schema = ?", [schema]);
      expect(remaining[0]?.count).toBe("0");
      await tx.execute(`drop schema ${schema}`);
    });
  } finally {
    await orm.close(true);
  }
}, 20_000);
