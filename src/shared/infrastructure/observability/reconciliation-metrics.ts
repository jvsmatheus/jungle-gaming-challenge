import { Injectable, Logger } from "@nestjs/common";
import { Counter, Registry } from "@prometheus-io/client";

export const metricsRegistry = new Registry();
export const reconciliationDivergences = new Counter({
  name: "wallet_reconciliation_divergences_total",
  help: "Divergências verificadas na reconciliação de carteiras",
  registers: [metricsRegistry],
});

@Injectable()
export class ReconciliationMetrics {
  private readonly logger = new Logger(ReconciliationMetrics.name);
  divergence(walletId: string, correlationId: string): void {
    reconciliationDivergences.inc();
    this.logger.warn({ event: "wallet_reconciliation_divergence", walletId, correlationId });
  }
}
