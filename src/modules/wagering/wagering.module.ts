import { Module } from "@nestjs/common";
import { PersistenceModule, UNIT_OF_WORK } from "../../shared/infrastructure/persistence/persistence.module";
import type { UnitOfWork } from "../../shared/application/unit-of-work";
import { ReconcileWallet } from "./application/reconcile-wallet";
import { ReconciliationMetrics } from "../../shared/infrastructure/observability/reconciliation-metrics";
import { ReferenceWorker } from "./infrastructure/reference-worker";
import { ProcessWager } from "./application/process-wager";
import { GetWallet } from "./application/get-wallet";
import { CreateWallet } from "./application/create-wallet";
import { GetWager, GetLedger } from "./application/queries";
import { WagerController, ProviderWagerController } from "./presentation/wager.controller";
import { WalletController } from "./presentation/wallet.controller";

@Module({
  imports: [PersistenceModule],
  controllers: [WalletController, WagerController, ProviderWagerController],
  exports: [ProcessWager, ReferenceWorker],
  providers: [{ provide: ReferenceWorker, inject: [UNIT_OF_WORK, ProcessWager], useFactory: (uow: UnitOfWork, processor: ProcessWager) => new ReferenceWorker(uow, processor) }, ReconciliationMetrics, { provide: ReconcileWallet, inject: [UNIT_OF_WORK, ReconciliationMetrics], useFactory: (uow: UnitOfWork, observer: ReconciliationMetrics) => new ReconcileWallet(uow, observer) }, { provide: GetWager, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new GetWager(uow) }, { provide: GetLedger, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new GetLedger(uow) }, { provide: ProcessWager, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new ProcessWager(uow) }, { provide: CreateWallet, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new CreateWallet(uow) }, { provide: GetWallet, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new GetWallet(uow) }],
})
export class WageringModule {}
