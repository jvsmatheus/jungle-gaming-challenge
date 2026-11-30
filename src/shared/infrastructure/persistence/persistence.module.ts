import { Injectable, Module, type OnApplicationShutdown } from "@nestjs/common";
import { createOrm } from "./database";
import { MikroOrmUnitOfWork } from "./unit-of-work";

export const UNIT_OF_WORK = Symbol("UNIT_OF_WORK");

@Injectable()
export class DatabaseLifecycle implements OnApplicationShutdown {
  private readonly orm = createOrm();
  async metricSnapshot() {
    const em = (await this.orm).em.fork({ signal: AbortSignal.timeout(2000) });
    const rows = await em.execute<{ status: string; count: string }[]>("select status, count(*)::text as count from wager_transactions group by status");
    const lag = await em.execute<{ seconds: string }[]>("select coalesce(extract(epoch from now() - min(occurred_at)), 0)::text as seconds from outbox_messages where published_at is null");
    return { rows, lag: Math.max(0, Number(lag[0]?.seconds ?? 0)) };
  }
  async check(): Promise<void> { await (await this.orm).em.fork({ signal: AbortSignal.timeout(2000) }).execute("select 1"); }
  async unitOfWork() { return new MikroOrmUnitOfWork((await this.orm).em); }
  async onApplicationShutdown() { await (await this.orm).close(true); }
}

@Module({
  providers: [DatabaseLifecycle, { provide: UNIT_OF_WORK, inject: [DatabaseLifecycle], useFactory: (db: DatabaseLifecycle) => db.unitOfWork() }],
  exports: [UNIT_OF_WORK, DatabaseLifecycle],
})
export class PersistenceModule {}
