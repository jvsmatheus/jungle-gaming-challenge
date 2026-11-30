import { Module } from "@nestjs/common";
import { PersistenceModule, UNIT_OF_WORK } from "../../shared/infrastructure/persistence/persistence.module";
import type { UnitOfWork } from "../../shared/application/unit-of-work";
import { ProcessWager } from "./application/process-wager";
import { GetWallet } from "./application/get-wallet";
import { CreateWallet } from "./application/create-wallet";
import { WagerController } from "./presentation/wager.controller";
import { WalletController } from "./presentation/wallet.controller";

@Module({
  imports: [PersistenceModule],
  controllers: [WalletController, WagerController],
  exports: [ProcessWager],
  providers: [{ provide: ProcessWager, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new ProcessWager(uow) }, { provide: CreateWallet, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new CreateWallet(uow) }, { provide: GetWallet, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new GetWallet(uow) }],
})
export class WageringModule {}
