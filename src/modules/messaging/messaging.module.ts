import { Module } from "@nestjs/common";
import { WageringModule } from "../wagering/wagering.module";
import { ProcessWager } from "../wagering/application/process-wager";
import { PersistenceModule, UNIT_OF_WORK } from "../../shared/infrastructure/persistence/persistence.module";
import type { UnitOfWork } from "../../shared/application/unit-of-work";
import { ConsumeWager } from "./application/consume-wager";
import { SqsWagerConsumer } from "./infrastructure/sqs-wager-consumer";

@Module({
  imports: [WageringModule, PersistenceModule],
  providers: [
    { provide: ConsumeWager, inject: [UNIT_OF_WORK, ProcessWager], useFactory: (uow: UnitOfWork, processor: ProcessWager) => new ConsumeWager(uow, processor) },
    { provide: SqsWagerConsumer, inject: [ConsumeWager], useFactory: (consumer: ConsumeWager) => new SqsWagerConsumer(consumer) },
  ],
  exports: [SqsWagerConsumer],
})
export class MessagingModule {}
