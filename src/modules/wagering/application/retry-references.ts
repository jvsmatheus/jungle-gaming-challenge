import type { UnitOfWork, ReferenceCandidate } from "../../../shared/application/unit-of-work";
import { WagerTransactionStatus } from "../domain/wager-transaction";
import type { ProcessWager } from "./process-wager";

export interface ReferencePolicy { ttlMs: number; retry: { baseMs: number; maxMs: number } }

export function referenceDelay(attempts: number, retry: ReferencePolicy["retry"], random = Math.random): number {
  return Math.floor(random() * Math.min(retry.maxMs, retry.baseMs * 2 ** Math.min(attempts, 52)));
}

export class RetryReferences {
  constructor(private readonly uow: UnitOfWork, private readonly processor: ProcessWager,
    private readonly policy: ReferencePolicy, private readonly clock = () => new Date(), private readonly random = Math.random, private readonly onFailure: (id: string) => void = () => {}, private readonly onRetry: () => void = () => {}) {}

  async runBatch(limit = 10): Promise<number> {
    const now = this.clock();
    const candidates = await this.uow.execute(repos => repos.wagers.findPendingReferences(now, new Date(now.getTime() - this.policy.ttlMs), limit));
    let processed = 0;
    for (const candidate of candidates) {
      try { if (await this.process(candidate)) processed++; }
      catch {
        this.onFailure(candidate.id);
        try { await this.reschedule(candidate); } catch { this.onFailure(candidate.id); }
      }
    }
    return processed;
  }

  async process(candidate: ReferenceCandidate): Promise<boolean> {
    return this.uow.execute(async repos => {
      const wallet = await repos.wallets.findByIdForUpdate(candidate.walletId);
      if (!wallet) return false;
      const wager = await repos.wagers.findByIdForUpdate(candidate.id);
      if (!wager || wager.status !== WagerTransactionStatus.PendingReference || wager.walletId !== wallet.id) return false;
      const schedule = await repos.wagers.referenceSchedule(wager.id);
      if (!schedule) return false;
      const now = this.clock();
      const expired = now.getTime() - wager.createdAt.getTime() >= this.policy.ttlMs;
      if (!expired && schedule.nextAttemptAt && schedule.nextAttemptAt > now) return false;
      await this.processor.apply(repos, wallet, wager, crypto.randomUUID(), expired);
      if (wager.status === WagerTransactionStatus.PendingReference) {
        const next = new Date(Math.min(now.getTime() + referenceDelay(schedule.attempts, this.policy.retry, this.random), wager.createdAt.getTime() + this.policy.ttlMs));
        await repos.wagers.scheduleReference(wager.id, schedule.attempts + 1, next);
        this.onRetry();
      }
      return true;
    });
  }
  private async reschedule(candidate: ReferenceCandidate): Promise<void> {
    await this.uow.execute(async repos => {
      if (!await repos.wallets.findByIdForUpdate(candidate.walletId)) return;
      const wager = await repos.wagers.findByIdForUpdate(candidate.id);
      if (!wager || wager.status !== WagerTransactionStatus.PendingReference) return;
      const schedule = await repos.wagers.referenceSchedule(candidate.id);
      const now = this.clock();
      if (!schedule || (schedule.nextAttemptAt && schedule.nextAttemptAt > now)) return;
      await repos.wagers.scheduleReference(candidate.id, schedule.attempts + 1, new Date(now.getTime() + referenceDelay(schedule.attempts, this.policy.retry, this.random)));
    });
  }
}