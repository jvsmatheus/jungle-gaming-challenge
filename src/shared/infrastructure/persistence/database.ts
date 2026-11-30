import { MikroORM } from "@mikro-orm/postgresql";
import { loadEnvironment } from "../../../config/environment";
import { persistenceEntities } from "./models";

export function databaseOptions(migration = false) {
  const { database } = loadEnvironment();
  return {
    host: database.host, port: database.port, dbName: database.name,
    user: migration ? process.env.DB_MIGRATION_USER : database.user,
    password: migration ? process.env.DB_MIGRATION_PASSWORD : database.password,
    entities: persistenceEntities,
  };
}

export function createOrm(migration = false) {
  return MikroORM.init(databaseOptions(migration));
}
