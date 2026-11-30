import { Logger, type OnModuleDestroy } from "@nestjs/common";
import { loadEnvironment } from "../../../config/environment";
import type { UnitOfWork } from "../../../shared/application/unit-of-work";
import type { ProcessWager } from "../application/process-wager";
import { retries } from "../../../shared/infrastructure/observability/metrics";
import { RetryReferences } from "../application/retry-references";

export class ReferenceWorker implements OnModuleDestroy {
  private readonly logger = new Logger(ReferenceWorker.name);
  private readonly config = loadEnvironment();
  private readonly useCase: RetryReferences;
  private stopped = false;
  private running?: Promise<void>;
  private wake?: () => void;
  constructor(uow: UnitOfWork, processor: ProcessWager) { this.useCase = new RetryReferences(uow, processor, this.config.references, undefined, undefined, id => { retries.inc({ source: "reference" }); this.logger.warn({ event: "reference_retry_failed", transactionId: id }); }, () => retries.inc({ source: "reference" })); }
  start(): void { if (!this.stopped) this.running ??= this.run(); }
  private async run(): Promise<void> {
    while (!this.stopped) {
      try { await this.useCase.runBatch(); }
      catch { this.logger.warn({ event: "reference_batch_failed" }); }
      if (!this.stopped) await new Promise<void>(resolve => {
        const timer = setTimeout(() => { this.wake = undefined; resolve(); }, this.config.workerIntervalMs);
        this.wake = () => { clearTimeout(timer); this.wake = undefined; resolve(); };
      });
    }
  }
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    await this.running;
  }
}
