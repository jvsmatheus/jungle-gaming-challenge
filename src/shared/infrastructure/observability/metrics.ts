import { Counter, Gauge, Histogram } from "@prometheus-io/client";
import { metricsRegistry } from "./reconciliation-metrics";

export const transactions = new Counter({ name: "wager_transactions_total", help: "Resultados de submissões confirmadas por status", labelNames: ["status"], registers: [metricsRegistry] });
export const duplicates = new Counter({ name: "wager_duplicates_total", help: "Duplicatas detectadas", labelNames: ["source"], registers: [metricsRegistry] });
export const retries = new Counter({ name: "wager_retries_total", help: "Tentativas adicionais por mecanismo", labelNames: ["source"], registers: [metricsRegistry] });
export const lockConflicts = new Counter({ name: "wager_lock_conflicts_total", help: "Conflitos de lock ou serialização", registers: [metricsRegistry] });
export const exhaustedRetries = new Counter({ name: "wager_retry_exhausted_total", help: "Retries esgotados", labelNames: ["source"], registers: [metricsRegistry] });
export const processingDuration = new Histogram({ name: "wager_processing_duration_seconds", help: "Duração do processamento", labelNames: ["source"], buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10], registers: [metricsRegistry] });
export const outboxLag = new Gauge({ name: "wager_outbox_lag_seconds", help: "Idade do evento pendente mais antigo", registers: [metricsRegistry] });
export const dlqMessages = new Gauge({ name: "wager_dlq_messages", help: "Mensagens aproximadas na DLQ", registers: [metricsRegistry] });
export const metricSources = new Gauge({ name: "wager_metric_source_up", help: "Disponibilidade da fonte de métricas", labelNames: ["source"], registers: [metricsRegistry] });
export const persistedTransactions = new Gauge({ name: "wager_persisted_transactions", help: "Transações persistidas por estado", labelNames: ["status"], registers: [metricsRegistry] });
