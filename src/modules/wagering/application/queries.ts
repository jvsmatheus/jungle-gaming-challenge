import type { LedgerCursor, UnitOfWork } from "../../../shared/application/unit-of-work";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import type { WagerTransaction } from "../domain/wager-transaction";

const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

function uuid(value: unknown): string {
  if (!isUuid(value)) throw new ApplicationError(ErrorCode.InvalidPayload, "Identificador inválido");
  return value.toLowerCase();
}

function transactionResponse(tx: WagerTransaction) {
  return {
    id: tx.id, providerId: tx.providerId, externalTransactionId: tx.externalTransactionId,
    walletId: tx.walletId, playerId: tx.playerId, gameId: tx.gameId, roundId: tx.roundId,
    kind: tx.kind, money: tx.money.toJSON(), status: tx.status,
    referenceExternalTransactionId: tx.referenceExternalTransactionId, referenceTransactionId: tx.referenceTransactionId,
    failureCode: tx.failureCode, balance: tx.resultSnapshot?.balance?.toJSON(),
    createdAt: tx.createdAt.toISOString(), processedAt: tx.processedAt?.toISOString(),
  };
}

export class GetWager {
  constructor(private readonly uow: UnitOfWork) {}
  async byId(id: string) {
    const normalized = uuid(id);
    return this.uow.execute(async repos => {
      const tx = await repos.wagers.findById(normalized);
      if (!tx) throw new ApplicationError(ErrorCode.TransactionNotFound, "Transação não encontrada");
      return transactionResponse(tx);
    });
  }
  async byExternal(providerId: string, externalId: string) {
    if (!providerId.trim() || !externalId.trim()) throw new ApplicationError(ErrorCode.InvalidPayload, "Identidade externa inválida");
    return this.uow.execute(async repos => {
      const tx = await repos.wagers.findByExternalId(providerId, externalId);
      if (!tx) throw new ApplicationError(ErrorCode.TransactionNotFound, "Transação não encontrada");
      return transactionResponse(tx);
    });
  }
}

export function encodeLedgerCursor(walletId: string, cursor: LedgerCursor): string {
  return Buffer.from(JSON.stringify({ walletId, createdAt: cursor.createdAt.toISOString(), id: cursor.id })).toString("base64url");
}

export function decodeLedgerCursor(walletId: string, value: unknown): LedgerCursor | undefined {
  if (value === undefined) return undefined;
  try {
    if (typeof value !== "string" || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    const data: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (typeof data !== "object" || data === null || !("walletId" in data) || data.walletId !== walletId ||
        !("id" in data) || !isUuid(data.id) || !("createdAt" in data) || typeof data.createdAt !== "string") throw new Error();
    const date = new Date(data.createdAt);
    if (date.toISOString() !== data.createdAt) throw new Error();
    return { createdAt: date, id: data.id.toLowerCase() };
  } catch { throw new ApplicationError(ErrorCode.InvalidCursor, "Cursor inválido"); }
}

export class GetLedger {
  constructor(private readonly uow: UnitOfWork) {}
  async execute(walletId: string, cursor: unknown, rawLimit: unknown) {
    const id = uuid(walletId);
    const after = decodeLedgerCursor(id, cursor);
    const limit = rawLimit === undefined ? 50 : typeof rawLimit === "string" && /^\d+$/.test(rawLimit) ? Number(rawLimit) : NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApplicationError(ErrorCode.InvalidPayload, "Limite deve estar entre 1 e 100");
    return this.uow.execute(async repos => {
      if (!await repos.wallets.findById(id)) throw new ApplicationError(ErrorCode.WalletNotFound, "Carteira não encontrada");
      const rows = await repos.ledger.list(id, limit + 1, after);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map(entry => ({
          id: entry.id, walletId: entry.walletId, transactionId: entry.transactionId, direction: entry.direction,
          money: entry.money.toJSON(), balanceBefore: entry.balanceBefore.toJSON(), balanceAfter: entry.balanceAfter.toJSON(),
          createdAt: entry.createdAt.toISOString(),
        })),
        nextCursor: rows.length > limit && last ? encodeLedgerCursor(id, last) : null,
      };
    });
  }
}
