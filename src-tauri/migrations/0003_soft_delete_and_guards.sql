-- Soft-delete (shallow delete) support & universal hard-delete prohibition.
-- Every business & auth table uses `deleted_at TEXT DEFAULT NULL` (ISO-8601 timestamp or NULL).
-- Hard DELETE is blocked at the SQLite trigger layer across all business tables.

ALTER TABLE parties ADD COLUMN deleted_at TEXT DEFAULT NULL;
ALTER TABLE products ADD COLUMN deleted_at TEXT DEFAULT NULL;
ALTER TABLE invoices ADD COLUMN deleted_at TEXT DEFAULT NULL;
ALTER TABLE invoice_lines ADD COLUMN deleted_at TEXT DEFAULT NULL;
ALTER TABLE stock_movements ADD COLUMN deleted_at TEXT DEFAULT NULL;
ALTER TABLE payments ADD COLUMN deleted_at TEXT DEFAULT NULL;
ALTER TABLE ledger_entries ADD COLUMN deleted_at TEXT DEFAULT NULL;
ALTER TABLE users ADD COLUMN deleted_at TEXT DEFAULT NULL;

-- Block hard DELETE on all remaining business & config tables
-- (invoices, payments, stock_movements, ledger_entries, users already have BEFORE DELETE triggers)
CREATE TRIGGER IF NOT EXISTS prevent_delete_parties
BEFORE DELETE ON parties
BEGIN
    SELECT RAISE(ABORT, 'shallow-delete policy: hard delete forbidden on parties');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_products
BEFORE DELETE ON products
BEGIN
    SELECT RAISE(ABORT, 'shallow-delete policy: hard delete forbidden on products');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_invoice_lines
BEFORE DELETE ON invoice_lines
BEGIN
    SELECT RAISE(ABORT, 'shallow-delete policy: hard delete forbidden on invoice_lines');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_app_settings
BEFORE DELETE ON app_settings
BEGIN
    SELECT RAISE(ABORT, 'shallow-delete policy: hard delete forbidden on app_settings');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_sync_queue
BEFORE DELETE ON sync_queue
BEGIN
    SELECT RAISE(ABORT, 'shallow-delete policy: hard delete forbidden on sync_queue');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_otp_challenges
BEFORE DELETE ON otp_challenges
BEGIN
    SELECT RAISE(ABORT, 'shallow-delete policy: hard delete forbidden on otp_challenges');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_auth_sessions
BEFORE DELETE ON auth_sessions
BEGIN
    SELECT RAISE(ABORT, 'shallow-delete policy: hard delete forbidden on auth_sessions');
END;

CREATE INDEX IF NOT EXISTS idx_products_deleted_at ON products(deleted_at);
CREATE INDEX IF NOT EXISTS idx_parties_deleted_at ON parties(deleted_at);
CREATE INDEX IF NOT EXISTS idx_invoices_deleted_at ON invoices(deleted_at);
