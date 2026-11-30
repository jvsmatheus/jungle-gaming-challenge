import type { WagerTransactionRepository } from "../../../shared/application/unit-of-work";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import { WagerTransaction } from "../domain/wager-transaction";
import type { ValidatedWager } from "./wager-payload";

export function wagerResult(wager: WagerTransaction, idempotentReplay: boolean) {
  return {
    transactionId: wager.id, status: wager.status,
    balance: wager.resultSnapshot?.balance?.toJSON(),
    failureCode: wager.failureCode, idempotentReplay,
  };
}

export type Reservation = { wager: WagerTransaction; replay: boolean };

// Deve ser chamada dentro da mesma Unit of Work que aplica a operação financeira.
export async function reserveWager(repository: Pick<WagerTransactionRepository, "reserve" | "findByIdempotencyKey" | "findByExternalId">, payload: ValidatedWager): Promise<Reservation> {
  const candidate = WagerTransaction.create({ ...payload, id: crypto.randomUUID(), createdAt: new Date() });
  if (await repository.reserve(candidate)) return { wager: candidate, replay: false };
  const byKey = await repository.findByIdempotencyKey(payload.providerId, payload.idempotencyKey);
  const byExternal = await repository.findByExternalId(payload.providerId, payload.externalTransactionId);
  if (byKey) {
    if (!byKey.matchesPayload(payload.payloadHash) || byExternal?.id !== byKey.id) {
      throw new ApplicationError(ErrorCode.IdempotencyConflict, "Chave de idempotência em conflito");
    }
    return { wager: byKey, replay: true };
  }
  if (byExternal) throw new ApplicationError(ErrorCode.ExternalTransactionConflict, "Identidade externa em conflito");
  throw new Error("Reserva de identidade sem registro correspondente");
}
