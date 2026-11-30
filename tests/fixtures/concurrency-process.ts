import { MikroORM } from "@mikro-orm/postgresql";
import { databaseOptions } from "../../src/shared/infrastructure/persistence/database";
import { MikroOrmUnitOfWork } from "../../src/shared/infrastructure/persistence/unit-of-work";
import { ProcessWager } from "../../src/modules/wagering/application/process-wager";

const schema = process.argv[2];
if (!schema || !/^wager_concurrency_[0-9a-f]{32}$/.test(schema)) throw new Error("Schema de teste inválido");
const orm = await MikroORM.init({ ...databaseOptions(), schema });
try {
  const processor = new ProcessWager(new MikroOrmUnitOfWork(orm.em));
  // A barreira permite que os três processos iniciem a carga depois de estarem prontos.
  console.log("READY");
  const submissions: { payload: unknown; key: string }[] = JSON.parse(await Bun.stdin.text());
  const results = await Promise.all(submissions.map(item => processor.execute(item.payload, item.key)));
  console.log(JSON.stringify({ pid: process.pid, results }));
} finally { await orm.close(true); }
