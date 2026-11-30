import type { UnitOfWork } from "../../../shared/application/unit-of-work";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import { walletResponse } from "./create-wallet";

export class GetWallet {
  constructor(private readonly uow: UnitOfWork) {}

  async execute(walletId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(walletId)) {
      throw new ApplicationError(ErrorCode.InvalidPayload, "Identificador da carteira inválido");
    }
    return this.uow.execute(async repos => {
      const wallet = await repos.wallets.findById(walletId.toLowerCase());
      if (!wallet) throw new ApplicationError(ErrorCode.WalletNotFound, "Carteira não encontrada");
      return walletResponse(wallet);
    });
  }
}
