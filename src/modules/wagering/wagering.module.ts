import { Module } from "@nestjs/common";
import { PersistenceModule, UNIT_OF_WORK } from "../../shared/infrastructure/persistence/persistence.module";
import type { UnitOfWork } from "../../shared/application/unit-of-work";
import { GetWallet } from "./application/get-wallet";
import { CreateWallet } from "./application/create-wallet";
import { WalletController } from "./presentation/wallet.controller";

@Module({
  imports: [PersistenceModule],
  controllers: [WalletController],
  providers: [{ provide: CreateWallet, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new CreateWallet(uow) }, { provide: GetWallet, inject: [UNIT_OF_WORK], useFactory: (uow: UnitOfWork) => new GetWallet(uow) }],
})
export class WageringModule {}
