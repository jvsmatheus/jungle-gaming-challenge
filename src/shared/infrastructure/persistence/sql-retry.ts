import { retries, lockConflicts, exhaustedRetries } from "../observability/metrics";
export interface SqlRetryPolicy {
  attempts: number;
  lockTimeoutMs: number;
  retry: { baseMs: number; maxMs: number };
}

function matchesSqlError(error: unknown, predicate: (error: Record<string, unknown>) => boolean): boolean {
  const visited = new Set<object>();
  function visit(value: unknown): boolean {
    if (typeof value !== "object" || value === null || visited.has(value)) return false;
    visited.add(value);
    const current = value as Record<string, unknown>;
    return predicate(current) || visit(current.cause) ||
      (Array.isArray(current.errors) && current.errors.some(visit));
  }
  return visit(error);
}

export function isTransientSqlError(error: unknown): boolean {
  return matchesSqlError(error, current => [current.code, current.sqlState].some(
    value => value === "40P01" || value === "55P03" || value === "40001"));
}

export function isDatabaseUnavailable(error: unknown): boolean {
  return matchesSqlError(error, current => {
    const codes = [current.code, current.sqlState];
    return codes.some(code => typeof code === "string" && (
      /^08[0-9A-Z]{3}$/.test(code) ||
      ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "EAI_AGAIN", "57P01", "57P02", "57P03", "53300"].includes(code)
    )) || (codes.every(code => code == null) && (
      current.message === "Connection terminated unexpectedly" ||
      current.message === "Connection terminated" ||
      current.message === "timeout exceeded when trying to connect" ||
      current.message === "Connection terminated due to connection timeout"
    ));
  });
}

export async function retrySql<T>(
  operation: () => Promise<T>,
  policy: SqlRetryPolicy,
  sleep: (ms: number) => Promise<unknown> = ms => Bun.sleep(ms),
  random: () => number = Math.random,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isTransientSqlError(error)) throw error;
      lockConflicts.inc();
      if (attempt >= policy.attempts) { exhaustedRetries.inc({ source: "sql" }); throw error; }
      retries.inc({ source: "sql" });
      const cap = Math.min(policy.retry.maxMs, policy.retry.baseMs * 2 ** (attempt - 1));
      await sleep(Math.floor(random() * cap));
    }
  }
}
