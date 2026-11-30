import { Injectable, Module, type OnApplicationShutdown } from "@nestjs/common";
import { createOrm } from "./database";
import { MikroOrmUnitOfWork } from "./unit-of-work";

export const UNIT_OF_WORK = Symbol("UNIT_OF_WORK");

@Injectable()
class DatabaseLifecycle implements OnApplicationShutdown {
  private readonly orm = createOrm();
  async unitOfWork() { return new MikroOrmUnitOfWork((await this.orm).em); }
  async onApplicationShutdown() { await (await this.orm).close(true); }
}

@Module({
  providers: [DatabaseLifecycle, { provide: UNIT_OF_WORK, inject: [DatabaseLifecycle], useFactory: (db: DatabaseLifecycle) => db.unitOfWork() }],
  exports: [UNIT_OF_WORK],
})
export class PersistenceModule {}
