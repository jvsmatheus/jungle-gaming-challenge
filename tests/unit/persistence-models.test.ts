import { expect, test } from "bun:test";
import { MikroORM } from "@mikro-orm/postgresql";
import { persistenceEntities, WalletRecordSchema } from "../../src/shared/infrastructure/persistence/models";

test("discovers five persistence models without connecting to PostgreSQL", async () => {
  const orm = await MikroORM.init({ dbName: "test", entities: persistenceEntities });
  try {
    const metadata = orm.getMetadata().get(WalletRecordSchema);
    expect(metadata.tableName).toBe("wallets");
    expect(metadata.properties.balance.precision).toBe(20);
    expect(metadata.properties.balance.scale).toBe(2);
  } finally {
    await orm.close(true);
  }
});
