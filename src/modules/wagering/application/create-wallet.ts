import { createHash } from "node:crypto";
import type { UnitOfWork } from "../../../shared/application/unit-of-work";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import { parseOperationalMoney } from "../../../shared/application/operational-money";
import { Wallet } from "../domain/wallet";
import { WagerTransaction, WagerTransactionKind } from "../domain/wager-transaction";
import { WalletBalanceChanged, WagerTransactionProcessed } from "../domain/wager-events";
import { OutboxMessage } from "../../messaging/domain/outbox-message";

export function walletResponse(wallet: Wallet) {
  return { id: wallet.id, playerId: wallet.playerId, balance: wallet.balance.toJSON(), version: wallet.version };
}

export class CreateWallet {
  constructor(private readonly uow: UnitOfWork) {}

  async execute(input: unknown, correlationId: string) {
    if (typeof input !== "object" || input === null || !("playerId" in input) || typeof input.playerId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.playerId) || !("initialBalance" in input)) {
      throw new ApplicationError(ErrorCode.InvalidPayload, "Dados da carteira inválidos");
    }
    const playerId = input.playerId.toLowerCase();
    const initialBalance = parseOperationalMoney(input.initialBalance);
    const id = crypto.randomUUID(), transactionId = crypto.randomUUID(), ledgerEntryId = crypto.randomUUID(), createdAt = new Date();
    const openingId = "opening:" + id;
    try {
      return await this.uow.execute(async repos => {
        if (await repos.wallets.findByPlayer(playerId, initialBalance.currency)) throw new ApplicationError(ErrorCode.WalletAlreadyExists, "Carteira já existente");
        const { wallet, ledgerEntry } = Wallet.open({ id, playerId, initialBalance, createdAt, opening: { transactionId, ledgerEntryId } });
        await repos.wallets.insert(wallet);
        if (ledgerEntry) {
          const payloadHash = createHash("sha256").update(JSON.stringify({
            externalTransactionId: openingId, gameId: null, kind: "OPENING", money: initialBalance.toJSON(),
            playerId, providerId: "INTERNAL", referenceExternalTransactionId: null, roundId: null, walletId: id,
          })).digest("hex");
          const wager = WagerTransaction.create({ id: transactionId, providerId: "INTERNAL", externalTransactionId: openingId, idempotencyKey: openingId, payloadHash, walletId: id, playerId, kind: WagerTransactionKind.Opening, money: initialBalance, createdAt });
          wager.markProcessed(undefined, createdAt, wallet.balance);
          await repos.wagers.insert(wager);
          await repos.ledger.insert(ledgerEntry);
          const context = () => ({ eventId: crypto.randomUUID(), correlationId, occurredAt: createdAt });
          await repos.outbox.insert(OutboxMessage.enqueue(WagerTransactionProcessed.from(wager, context())));
          await repos.outbox.insert(OutboxMessage.enqueue(WalletBalanceChanged.from(wallet, ledgerEntry, context())));
        }
        return walletResponse(wallet);
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505" &&
          "constraint" in error && error.constraint === "wallets_player_currency_unique") {
        throw new ApplicationError(ErrorCode.WalletAlreadyExists, "Carteira já existente");
      }
      throw error;
    }
  }
}
