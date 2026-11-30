import type { UnitOfWork } from "../../../shared/application/unit-of-work";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";

export interface ReconciliationObserver {
  divergence(walletId: string, correlationId: string): void;
}

export class ReconcileWallet {
  constructor(private readonly uow: UnitOfWork, private readonly observer: ReconciliationObserver) {}

  async execute(walletId: string, correlationId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(walletId)) {
      throw new ApplicationError(ErrorCode.InvalidPayload, "Identificador inválido");
    }
    const result = await this.uow.execute(repos => repos.wallets.reconcile(walletId.toLowerCase()));
    if (!result) throw new ApplicationError(ErrorCode.WalletNotFound, "Carteira não encontrada");
    if (!result.consistent) this.observer.divergence(result.walletId, correlationId);
    const money = (amount: string) => ({ amount, currency: result.currency });
    return { walletId: result.walletId, storedBalance: money(result.storedBalance), calculatedBalance: money(result.calculatedBalance),
      difference: money(result.difference), consistent: result.consistent, checkedEntries: result.checkedEntries };
  }
}
