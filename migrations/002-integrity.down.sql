DROP TRIGGER wager_immutable_truncate ON wager_transactions;
-- statement-break
DROP TRIGGER wager_immutable_row ON wager_transactions;
-- statement-break
DROP TRIGGER ledger_immutable_truncate ON wallet_ledger_entries;
-- statement-break
DROP TRIGGER ledger_immutable_row ON wallet_ledger_entries;
-- statement-break
DROP FUNCTION protect_wager_transaction();
-- statement-break
DROP FUNCTION reject_financial_mutation();
-- statement-break
ALTER TABLE outbox_messages DROP CONSTRAINT outbox_attempts_check;
-- statement-break
ALTER TABLE wallet_ledger_entries DROP CONSTRAINT ledger_transaction_wallet_unique, DROP CONSTRAINT ledger_arithmetic_check;
-- statement-break
DROP INDEX wager_one_reversal_idx;
-- statement-break
DROP INDEX wager_one_opening_idx;
-- statement-break
ALTER TABLE wager_transactions DROP CONSTRAINT wager_provider_key_unique, DROP CONSTRAINT wager_provider_external_unique, DROP CONSTRAINT wager_kind_check, DROP CONSTRAINT wager_status_check, DROP CONSTRAINT wager_amount_check, DROP CONSTRAINT wager_failure_check, DROP CONSTRAINT wager_opening_check, DROP CONSTRAINT wager_reference_check, DROP CONSTRAINT wager_attempts_check;
-- statement-break
ALTER TABLE wallets DROP CONSTRAINT wallets_player_currency_unique, DROP CONSTRAINT wallets_balance_check, DROP CONSTRAINT wallets_version_check;
