import { expect, test } from "bun:test";
import { MikroORM } from "@mikro-orm/postgresql";
import { loadEnvironment } from "../../src/config/environment";

const config = loadEnvironment();

test("connects to PostgreSQL as application role and preserves NUMERIC precision", async () => {
  const orm = await MikroORM.init({
    host: config.database.host,
    port: config.database.port,
    dbName: config.database.name,
    user: config.database.user,
    password: config.database.password,
    entities: [],
    discovery: { warnWhenNoEntities: false },
  });
  try {
    const em = orm.em.fork();
    const rows = await em.execute<{ role: string; amount: string; can_create: boolean; superuser: boolean }[]>(
      "select current_user as role, 999999999999999999.99::numeric(20,2) as amount, has_schema_privilege(current_user, 'public', 'CREATE') as can_create, (select rolsuper from pg_roles where rolname = current_user) as superuser",
    );
    expect(rows[0]?.role).toBe(config.database.user);
    expect(rows[0]?.amount).toBe("999999999999999999.99");
    expect(rows[0]?.can_create).toBe(false);
    expect(rows[0]?.superuser).toBe(false);
    const result = await em.transactional(async (tx) => tx.execute<{ amount: string }[]>("select 0.10::numeric + 0.20::numeric as amount"));
    expect(result[0]?.amount).toBe("0.30");
  } finally {
    await orm.close(true);
  }
}, 20_000);

test("rolls back inserted data when a transaction fails", async () => {
  const user = process.env.DB_MIGRATION_USER;
  const password = process.env.DB_MIGRATION_PASSWORD;
  if (!user || !password) throw new Error("Credenciais de migrations ausentes");
  if (!["localhost", "127.0.0.1", "postgres"].includes(config.database.host)) {
    throw new Error("Teste permitido somente no PostgreSQL local");
  }
  const orm = await MikroORM.init({
    host: config.database.host, port: config.database.port,
    dbName: config.database.name, user, password,
    entities: [], discovery: { warnWhenNoEntities: false },
  });
  const table = "smoke_rollback_" + crypto.randomUUID().replaceAll("-", "");
  const em = orm.em.fork();
  try {
    // Tabela exclusiva do teste, sem tocar nas tabelas da aplicação.
    await em.execute(`create table ${table} (id integer primary key)`);
    await em.transactional(async (tx) => {
      await tx.execute(`insert into ${table} values (1)`);
    });
    const intentional = new Error("Falha intencional para rollback");
    await expect(em.transactional(async (tx) => {
      await tx.execute(`insert into ${table} values (2)`);
      throw intentional;
    })).rejects.toThrow(intentional.message);
    const rows = await em.execute<{ id: number }[]>(`select id from ${table} order by id`);
    expect(rows).toEqual([{ id: 1 }]);
  } finally {
    try {
      await em.execute(`drop table if exists ${table}`);
    } finally {
      await orm.close(true);
    }
  }
}, 20_000);
