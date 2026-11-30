import { retries, lockConflicts, exhaustedRetries } from "../observability/metrics";
export interface SqlRetryPolicy {
  attempts: number;
  lockTimeoutMs: number;
  retry: { baseMs: number; maxMs: number };
}

export function isTransientSqlError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = "code" in error ? error.code : undefined;
  const state = "sqlState" in error ? error.sqlState : undefined;
  return [code, state].some(value => value === "40P01" || value === "55P03" || value === "40001");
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
