ALTER TABLE wallets ADD CONSTRAINT wallets_player_currency_unique UNIQUE (player_id, currency), ADD CONSTRAINT wallets_balance_check CHECK (balance >= 0 AND balance <> 'NaN'::numeric), ADD CONSTRAINT wallets_version_check CHECK (version >= 1);
-- statement-break
ALTER TABLE wager_transactions ADD CONSTRAINT wager_provider_key_unique UNIQUE (provider_id, idempotency_key), ADD CONSTRAINT wager_provider_external_unique UNIQUE (provider_id, external_transaction_id), ADD CONSTRAINT wager_kind_check CHECK (kind IN ('OPENING','BET','WIN','LOSS','REFUND','ROLLBACK')), ADD CONSTRAINT wager_status_check CHECK (status IN ('PENDING','PENDING_REFERENCE','PROCESSED','REJECTED','FAILED')), ADD CONSTRAINT wager_amount_check CHECK (amount >= 0 AND amount <> 'NaN'::numeric AND (status <> 'PROCESSED' OR kind = 'LOSS' OR amount > 0)), ADD CONSTRAINT wager_failure_check CHECK ((status IN ('REJECTED','FAILED')) = (failure_code IS NOT NULL)), ADD CONSTRAINT wager_opening_check CHECK ((kind = 'OPENING' AND provider_id = 'INTERNAL' AND amount > 0 AND external_transaction_id = 'opening:' || wallet_id::text AND idempotency_key = external_transaction_id AND reference_external_transaction_id IS NULL AND reference_transaction_id IS NULL) OR (kind <> 'OPENING' AND provider_id <> 'INTERNAL' AND round_id IS NOT NULL AND game_id IS NOT NULL)), ADD CONSTRAINT wager_reference_check CHECK ((kind NOT IN ('REFUND','ROLLBACK') OR reference_external_transaction_id IS NOT NULL) AND (status <> 'PROCESSED' OR reference_external_transaction_id IS NULL OR reference_transaction_id IS NOT NULL)), ADD CONSTRAINT wager_attempts_check CHECK (reference_attempts >= 0);
-- statement-break
CREATE UNIQUE INDEX wager_one_opening_idx ON wager_transactions (wallet_id) WHERE kind = 'OPENING';
-- statement-break
CREATE UNIQUE INDEX wager_one_reversal_idx ON wager_transactions (reference_transaction_id) WHERE kind IN ('REFUND','ROLLBACK') AND status = 'PROCESSED';
-- statement-break
ALTER TABLE wallet_ledger_entries ADD CONSTRAINT ledger_transaction_wallet_unique UNIQUE (transaction_id, wallet_id), ADD CONSTRAINT ledger_arithmetic_check CHECK (amount > 0 AND amount <> 'NaN'::numeric AND balance_before >= 0 AND balance_before <> 'NaN'::numeric AND balance_after >= 0 AND balance_after <> 'NaN'::numeric AND ((direction = 'CREDIT' AND balance_before + amount = balance_after) OR (direction = 'DEBIT' AND balance_before - amount = balance_after)));
-- statement-break
ALTER TABLE outbox_messages ADD CONSTRAINT outbox_attempts_check CHECK (attempts >= 0);
-- statement-break
CREATE FUNCTION reject_financial_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Registro financeiro imutável' USING ERRCODE = '23514';
END;
$$;
-- statement-break
CREATE TRIGGER ledger_immutable_row BEFORE UPDATE OR DELETE ON wallet_ledger_entries FOR EACH ROW EXECUTE FUNCTION reject_financial_mutation();
-- statement-break
CREATE TRIGGER ledger_immutable_truncate BEFORE TRUNCATE ON wallet_ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION reject_financial_mutation();
-- statement-break
CREATE FUNCTION protect_wager_transaction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('PROCESSED','REJECTED','FAILED') THEN
      RAISE EXCEPTION 'Transação terminal imutável' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('PROCESSED','REJECTED','FAILED') OR
    ROW(OLD.id, OLD.provider_id, OLD.external_transaction_id, OLD.idempotency_key, OLD.payload_hash, OLD.wallet_id, OLD.player_id, OLD.round_id, OLD.game_id, OLD.kind, OLD.amount, OLD.currency, OLD.reference_external_transaction_id, OLD.created_at)
    IS DISTINCT FROM
    ROW(NEW.id, NEW.provider_id, NEW.external_transaction_id, NEW.idempotency_key, NEW.payload_hash, NEW.wallet_id, NEW.player_id, NEW.round_id, NEW.game_id, NEW.kind, NEW.amount, NEW.currency, NEW.reference_external_transaction_id, NEW.created_at)
    OR (OLD.status = 'PENDING_REFERENCE' AND NEW.status = 'PENDING') THEN
    RAISE EXCEPTION 'Alteração de transação proibida' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
-- statement-break
CREATE TRIGGER wager_immutable_row BEFORE UPDATE OR DELETE ON wager_transactions FOR EACH ROW EXECUTE FUNCTION protect_wager_transaction();
-- statement-break
CREATE TRIGGER wager_immutable_truncate BEFORE TRUNCATE ON wager_transactions FOR EACH STATEMENT EXECUTE FUNCTION reject_financial_mutation();
