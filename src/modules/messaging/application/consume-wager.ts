import type { UnitOfWork } from "../../../shared/application/unit-of-work";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import type { ProcessWager } from "../../wagering/application/process-wager";
import { FailureCode } from "../../wagering/domain/failure-code";
import { WagerTransactionStatus } from "../../wagering/domain/wager-transaction";
import { InboxMessage } from "../domain/inbox-message";
import { parseWagerMessage } from "./wager-message";

export const WAGER_CONSUMER = "wager-transactions";

export class ConsumeWager {
  constructor(private readonly uow: UnitOfWork, private readonly processor: ProcessWager) {}

  async execute(body: string) {
    const message = parseWagerMessage(body);
    const outcome = await this.uow.execute(async repos => {
      const inbox = InboxMessage.receive({ consumerName: WAGER_CONSUMER, messageId: message.messageId, payloadHash: message.hash, receivedAt: new Date() });
      if (!await repos.inbox.reserve(inbox)) {
        const original = await repos.inbox.find(WAGER_CONSUMER, message.messageId);
        if (!original || !original.matchesPayload(message.hash)) throw new ApplicationError(ErrorCode.InboxMessageConflict, "Identidade da mensagem em conflito");
        if (!original.isProcessed()) throw new Error("Inbox sem confirmação de processamento");
        return { duplicate: true };
      }
      const result = await this.processor.executeInTransaction(repos, message.payload, message.correlationId);
      if (result.status === WagerTransactionStatus.Failed) throw new Error("Transação com falha permanente");
      if (result.status === WagerTransactionStatus.Pending) throw new ApplicationError(ErrorCode.ServiceUnavailable, "Transação ainda pendente");
      inbox.markProcessed(new Date());
      await repos.inbox.update(inbox);
      return { duplicate: false, transactionId: result.transactionId, status: result.status, idempotentReplay: result.idempotentReplay };
    });
    return { ...outcome, messageId: message.messageId, correlationId: message.correlationId, walletId: message.payload.walletId, providerId: message.payload.providerId };
  }
  async recordPermanentFailure(body: string): Promise<void> {
    let message: ReturnType<typeof parseWagerMessage>;
    try { message = parseWagerMessage(body); } catch { return; }
    await this.uow.execute(async repos => {
      const wallet = await repos.wallets.findByIdForUpdate(message.payload.walletId);
      if (!wallet) return;
      const existing = await repos.wagers.findByIdempotencyKey(message.payload.providerId, message.payload.idempotencyKey);
      if (!existing || !existing.matchesPayload(message.payload.payloadHash) || existing.isTerminal()) return;
      const locked = await repos.wagers.findByIdForUpdate(existing.id);
      if (!locked || locked.isTerminal()) return;
      locked.fail(FailureCode.PermanentProcessingFailure);
      await repos.wagers.update(locked);
    });
  }
}