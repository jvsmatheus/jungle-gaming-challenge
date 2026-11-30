import { createHash } from "node:crypto";
import type { Money } from "../../../shared/domain/money";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import { parseOperationalMoney } from "../../../shared/application/operational-money";
import { WagerTransactionKind } from "../domain/wager-transaction";

export interface WagerPayload {
  providerId: string;
  externalTransactionId: string;
  playerId: string;
  walletId: string;
  roundId?: string;
  gameId?: string;
  kind: WagerTransactionKind;
  money: Money;
  referenceExternalTransactionId?: string;
}

export interface ValidatedWager extends WagerPayload {
  idempotencyKey: string;
  payloadHash: string;
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new ApplicationError(ErrorCode.InvalidPayload, "Identificador inválido");
  return value;
}

function uuid(value: unknown): string {
  const id = requiredString(value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new ApplicationError(ErrorCode.InvalidPayload, "UUID inválido");
  return id.toLowerCase();
}

export function wagerPayloadHash(payload: WagerPayload): string {
  // As propriedades são explicitamente selecionadas e ordenadas, inclusive Money.
  return createHash("sha256").update(JSON.stringify({
    externalTransactionId: payload.externalTransactionId,
    gameId: payload.gameId ?? null,
    kind: payload.kind,
    money: { amount: payload.money.toString(), currency: payload.money.currency },
    playerId: payload.playerId.toLowerCase(),
    providerId: payload.providerId,
    referenceExternalTransactionId: payload.referenceExternalTransactionId ?? null,
    roundId: payload.roundId ?? null,
    walletId: payload.walletId.toLowerCase(),
  })).digest("hex");
}

export function validateWager(input: unknown, idempotencyKey: unknown): ValidatedWager {
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim()) throw new ApplicationError(ErrorCode.MissingIdempotencyKey, "Chave de idempotência obrigatória");
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new ApplicationError(ErrorCode.InvalidPayload, "Payload inválido");
  const data = input as Record<string, unknown>;
  if (typeof data.providerId !== "string" || !data.providerId.trim() || data.providerId === "INTERNAL") throw new ApplicationError(ErrorCode.InvalidProviderId, "Provedor inválido");
  const kind = Object.values(WagerTransactionKind).find(value => value === data.kind && value !== WagerTransactionKind.Opening);
  if (!kind) throw new ApplicationError(ErrorCode.InvalidTransactionKind, "Tipo de transação inválido");
  const reference = data.referenceExternalTransactionId == null ? undefined : requiredString(data.referenceExternalTransactionId);
  if ((kind === WagerTransactionKind.Refund || kind === WagerTransactionKind.Rollback) && !reference) throw new ApplicationError(ErrorCode.ReferenceRequired, "Referência obrigatória");
  const payload: WagerPayload = {
    providerId: data.providerId, externalTransactionId: requiredString(data.externalTransactionId),
    playerId: uuid(data.playerId), walletId: uuid(data.walletId), roundId: requiredString(data.roundId),
    gameId: requiredString(data.gameId), kind, money: parseOperationalMoney(data.money), referenceExternalTransactionId: reference,
  };
  return { ...payload, idempotencyKey, payloadHash: wagerPayloadHash(payload) };
}
