import { expect, test } from "bun:test";
import { createOrm } from "../../src/shared/infrastructure/persistence/database";
import { loadEnvironment } from "../../src/config/environment";

test("enforces financial constraints and immutable records in an isolated schema", async () => {
  if (!["localhost", "127.0.0.1", "postgres"].includes(loadEnvironment().database.host)) throw new Error("Banco não local");
  const orm = await createOrm(true);
  const schema = "integrity_test_" + crypto.randomUUID().replaceAll("-", "");
  try {
    await orm.em.fork().transactional(async tx => {
      await tx.execute(`create schema ${schema}`);
      await tx.execute(`set local search_path to ${schema}`);
      for (const migration of ["001-initial", "002-integrity"]) {
        const sql = await Bun.file(new URL(`../../migrations/${migration}.up.sql`, import.meta.url)).text();
        for (const statement of sql.split(migration.startsWith("001") ? ";" : "-- statement-break").map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
      }
      const wallet = crypto.randomUUID(), player = crypto.randomUUID(), bet = crypto.randomUUID();
      const insertWallet = "insert into wallets values (?, ?, 'BRL', ?, 1, now(), now())";
      const denied = async (sql: string, params: string[] = []) => {
        await expect(tx.transactional(async nested => { await nested.execute(sql, params); })).rejects.toThrow();
      };
      await tx.execute(insertWallet, [wallet, player, "100.00"]);
      await denied(insertWallet, [crypto.randomUUID(), player, "100.00"]);
      await denied(insertWallet, [crypto.randomUUID(), crypto.randomUUID(), "-1.00"]);
      const insertWager = "insert into wager_transactions (id, provider_id, external_transaction_id, idempotency_key, payload_hash, wallet_id, player_id, round_id, game_id, kind, amount, currency, status, created_at, reference_external_transaction_id, reference_transaction_id) values (?, ?, ?, ?, 'hash', ?, ?, 'round', 'game', ?, 10.00, 'BRL', ?, now(), ?, ?)";
      await tx.execute(insertWager, [bet, "provider", "bet", "key", wallet, player, "BET", "PROCESSED", null, null]);
      await denied(insertWager, [crypto.randomUUID(), "provider", "bet", "other", wallet, player, "BET", "PENDING", "", bet]);
      await denied(insertWager, [crypto.randomUUID(), "provider", "other", "key", wallet, player, "BET", "PENDING", "", bet]);
      await tx.execute(insertWager, [crypto.randomUUID(), "provider", "refund", "refund-key", wallet, player, "REFUND", "PROCESSED", "bet", bet]);
      await denied(insertWager, [crypto.randomUUID(), "provider", "rollback", "rollback-key", wallet, player, "ROLLBACK", "PROCESSED", "bet", bet]);
      const opening = "opening:" + wallet;
      await tx.execute(insertWager, [crypto.randomUUID(), "INTERNAL", opening, opening, wallet, player, "OPENING", "PROCESSED", null, null]);
      await denied(insertWager, [crypto.randomUUID(), "INTERNAL", opening, opening, wallet, player, "OPENING", "PROCESSED", "", bet]);
      const ledger = crypto.randomUUID();
      const insertLedger = "insert into wallet_ledger_entries values (?, ?, ?, 'DEBIT', 10.00, 'BRL', 100.00, ?, now())";
      await denied(insertLedger, [crypto.randomUUID(), wallet, bet, "99.00"]);
      await tx.execute(insertLedger, [ledger, wallet, bet, "90.00"]);
      await denied(insertLedger, [crypto.randomUUID(), wallet, bet, "90.00"]);
      await denied("update wallet_ledger_entries set balance_after = 0 where id = ?", [ledger]);
      await denied("delete from wallet_ledger_entries where id = ?", [ledger]);
      await denied("truncate wallet_ledger_entries");
      await denied("update wager_transactions set status = 'PENDING' where id = ?", [bet]);
      await denied("delete from wager_transactions where id = ?", [bet]);
      const pending = crypto.randomUUID();
      await tx.execute(insertWager, [pending, "provider", "pending", "pending-key", wallet, player, "BET", "PENDING", null, null]);
      await denied("update wager_transactions set payload_hash = 'different' where id = ?", [pending]);
      await tx.execute("update wager_transactions set status = 'PROCESSED' where id = ?", [pending]);
      for (const migration of ["002-integrity", "001-initial"]) {
        const sql = await Bun.file(new URL(`../../migrations/${migration}.down.sql`, import.meta.url)).text();
        for (const statement of sql.split(migration.startsWith("001") ? ";" : "-- statement-break").map(s => s.trim()).filter(Boolean)) await tx.execute(statement);
      }
      await tx.execute(`drop schema ${schema}`);
    });
  } finally { await orm.close(true); }
}, 20_000);

test("application role has only required table privileges after migration 002", async () => {
  const orm = await createOrm();
  try {
    const [row] = await orm.em.fork().execute<{ ledger_insert: boolean; ledger_update: boolean; ledger_delete: boolean; ledger_truncate: boolean; wallet_update: boolean; wager_delete: boolean; migration_update: boolean }[]>(
      "select has_table_privilege(current_user, 'wallet_ledger_entries', 'INSERT') as ledger_insert, has_table_privilege(current_user, 'wallet_ledger_entries', 'UPDATE') as ledger_update, has_table_privilege(current_user, 'wallet_ledger_entries', 'DELETE') as ledger_delete, has_table_privilege(current_user, 'wallet_ledger_entries', 'TRUNCATE') as ledger_truncate, has_table_privilege(current_user, 'wallets', 'UPDATE') as wallet_update, has_table_privilege(current_user, 'wager_transactions', 'DELETE') as wager_delete, has_table_privilege(current_user, 'schema_migrations', 'UPDATE') as migration_update"
    );
    expect(row).toEqual({ ledger_insert: true, ledger_update: false, ledger_delete: false, ledger_truncate: false, wallet_update: true, wager_delete: false, migration_update: false });
  } finally { await orm.close(true); }
}, 20_000);
