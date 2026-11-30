import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import { isDatabaseUnavailable, isTransientSqlError } from "../../../shared/infrastructure/persistence/sql-retry";

export function classifyMessageFailure(error: unknown): "TRANSIENT" | "PERMANENT" {
  if (error instanceof ApplicationError) return error.code === ErrorCode.ServiceUnavailable ? "TRANSIENT" : "PERMANENT";
  if (isDatabaseUnavailable(error) || isTransientSqlError(error)) return "TRANSIENT";
  if (typeof error === "object" && error !== null) {
    const code = "code" in error ? error.code : undefined;
    const name = "name" in error ? error.name : undefined;
    if (typeof code === "string" && (code.startsWith("08") || ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "EAI_AGAIN", "57P01", "57P03", "53300"].includes(code))) return "TRANSIENT";
    if (name === "TimeoutError" || name === "AbortError" || name === "ConnectionException" || name === "ConnectionError") return "TRANSIENT";
    if ("errors" in error && Array.isArray(error.errors) && error.errors.some(e => classifyMessageFailure(e) === "TRANSIENT")) return "TRANSIENT";
    if ("$retryable" in error && error.$retryable) return "TRANSIENT";
  }
  return "PERMANENT";
}

export function retryVisibilitySeconds(receiveCount: number, retry: { baseMs: number; maxMs: number }, random = Math.random): number {
  const cap = Math.min(retry.maxMs, retry.baseMs * 2 ** Math.min(52, Math.max(0, receiveCount - 1)));
  return Math.min(43200, Math.ceil(random() * cap / 1000));
}
