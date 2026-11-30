CREATE TABLE wallets (
  id uuid NOT NULL,
  player_id uuid NOT NULL,
  currency text NOT NULL,
  balance numeric(20,2) NOT NULL,
  version integer NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE wager_transactions (
  id uuid NOT NULL,
  provider_id text NOT NULL,
  external_transaction_id text NOT NULL,
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  wallet_id uuid REFERENCES wallets(id) ON DELETE RESTRICT NOT NULL,
  player_id uuid NOT NULL,
  round_id text,
  game_id text,
  kind text NOT NULL,
  amount numeric(20,2) NOT NULL,
  currency text NOT NULL,
  reference_external_transaction_id text,
  reference_transaction_id uuid REFERENCES wager_transactions(id) ON DELETE RESTRICT,
  status text NOT NULL,
  failure_code text,
  created_at timestamptz NOT NULL,
  processed_at timestamptz,
  result_snapshot jsonb,
  reference_attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  PRIMARY KEY (id)
);

CREATE TABLE wallet_ledger_entries (
  id uuid NOT NULL,
  wallet_id uuid REFERENCES wallets(id) ON DELETE RESTRICT NOT NULL,
  transaction_id uuid REFERENCES wager_transactions(id) ON DELETE RESTRICT NOT NULL,
  direction text NOT NULL,
  amount numeric(20,2) NOT NULL,
  currency text NOT NULL,
  balance_before numeric(20,2) NOT NULL,
  balance_after numeric(20,2) NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE inbox_messages (
  consumer_name text NOT NULL,
  message_id text NOT NULL,
  payload_hash text NOT NULL,
  received_at timestamptz NOT NULL,
  processed_at timestamptz,
  PRIMARY KEY (consumer_name, message_id)
);

CREATE TABLE outbox_messages (
  id uuid NOT NULL,
  aggregate_id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  attempts integer NOT NULL,
  next_attempt_at timestamptz,
  published_at timestamptz,
  PRIMARY KEY (id)
);

CREATE INDEX ledger_wallet_cursor_idx ON wallet_ledger_entries (wallet_id, created_at, id);
CREATE INDEX wager_pending_reference_idx ON wager_transactions (next_attempt_at, created_at, id) WHERE status = 'PENDING_REFERENCE';
CREATE INDEX outbox_pending_idx ON outbox_messages (next_attempt_at, occurred_at, id) WHERE published_at IS NULL;
CREATE INDEX wager_reference_idx ON wager_transactions (reference_transaction_id);

