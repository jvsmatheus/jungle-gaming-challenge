type Environment = Record<string, string | undefined>;

function required(env: Environment, key: string): string {
  const value = env[key];
  if (!value || !value.trim()) {
    throw new Error(`Variável obrigatória ausente: ${key}`);
  }
  return value;
}

function integer(env: Environment, key: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const raw = required(env, key);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Configuração inteira inválida: ${key}`);
  }
  return value;
}

export function loadEnvironment(env: Environment = process.env) {
  const endpoint = new URL(required(env, "SQS_ENDPOINT"));
  if (!["http:", "https:"].includes(endpoint.protocol) ||
      !["localhost", "127.0.0.1", "ministack"].includes(endpoint.hostname) ||
      endpoint.username || endpoint.password) {
    throw new Error("SQS_ENDPOINT deve apontar para o emulador local");
  }
  const appUser = required(env, "DB_APP_USER");
  const migrationUser = required(env, "DB_MIGRATION_USER");
  if (appUser === migrationUser) {
    throw new Error("Usuários de aplicação e migrations devem ser distintos");
  }
  const queue = (key: string) => {
    const value = required(env, key);
    if (!/^[A-Za-z0-9_-]+\.fifo$/.test(value)) {
      throw new Error(`Nome de fila FIFO inválido: ${key}`);
    }
    return value;
  };
  const queues = {
    transactions: queue("SQS_TRANSACTION_QUEUE"),
    deadLetter: queue("SQS_DLQ"),
    events: queue("SQS_EVENT_QUEUE"),
  };
  if (new Set(Object.values(queues)).size !== 3) {
    throw new Error("As filas devem possuir nomes distintos");
  }
  const retry = (prefix: string) => {
    const baseMs = integer(env, `${prefix}_RETRY_BASE_MS`, 1);
    const maxMs = integer(env, `${prefix}_RETRY_MAX_MS`, baseMs);
    return { baseMs, maxMs };
  };
  const config = {
    app: { host: required(env, "APP_HOST"), port: integer(env, "APP_PORT", 1, 65535) },
    database: {
      host: required(env, "DB_HOST"), port: integer(env, "DB_PORT", 1, 65535),
      name: required(env, "DB_NAME"), user: appUser,
      password: required(env, "DB_APP_PASSWORD"),
    },
    sqs: {
      endpoint: endpoint.toString(), region: required(env, "AWS_REGION"),
      accessKeyId: required(env, "AWS_ACCESS_KEY_ID"),
      secretAccessKey: required(env, "AWS_SECRET_ACCESS_KEY"),
      queues, receiveCount: integer(env, "SQS_MAX_RECEIVE_COUNT", 1, 1000),
      visibilitySeconds: integer(env, "SQS_VISIBILITY_TIMEOUT_SECONDS", 1, 43200),
      longPollSeconds: integer(env, "SQS_LONG_POLL_SECONDS", 1, 20),
      retry: retry("SQS"),
    },
    sql: {
      attempts: integer(env, "SQL_RETRY_ATTEMPTS", 1),
      lockTimeoutMs: integer(env, "SQL_LOCK_TIMEOUT_MS", 1),
      retry: retry("SQL"),
    },
    references: { ttlMs: integer(env, "REFERENCE_TTL_MS", 1), retry: retry("REFERENCE") },
    outbox: { batchSize: integer(env, "OUTBOX_BATCH_SIZE", 1, 10), retry: retry("OUTBOX") },
    workerIntervalMs: integer(env, "WORKER_INTERVAL_MS", 1),
  };
  required(env, "DB_MIGRATION_PASSWORD");
  return config;
}
