-- Initial offline-first schema (SQLite)
-- Financial invariants:
--   1. All monetary columns use INTEGER minor units (paise/cents) — never REAL/FLOAT.
--   2. Financial tables (invoices, payments, stock_movements, ledger_entries) are append-only;
--      hard DELETE is blocked via triggers; corrections use reversal_of_id.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS parties (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier', 'both')),
    contact TEXT NOT NULL DEFAULT '',
    opening_balance_minor INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY NOT NULL,
    sku TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'pcs',
    unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
    cost_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (cost_price_minor >= 0),
    tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps >= 0),
    reorder_level INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY NOT NULL,
    display_number TEXT UNIQUE,
    party_id TEXT NOT NULL REFERENCES parties(id),
    subtotal_minor INTEGER NOT NULL,
    tax_total_minor INTEGER NOT NULL,
    grand_total_minor INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft', 'posted', 'reversed')),
    reversal_of_id TEXT REFERENCES invoices(id),
    created_by TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoice_lines (
    id TEXT PRIMARY KEY NOT NULL,
    invoice_id TEXT NOT NULL REFERENCES invoices(id),
    product_id TEXT NOT NULL REFERENCES products(id),
    quantity INTEGER NOT NULL CHECK (quantity != 0),
    unit_price_minor INTEGER NOT NULL,
    tax_rate_bps INTEGER NOT NULL DEFAULT 0,
    line_total_minor INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY NOT NULL,
    product_id TEXT NOT NULL REFERENCES products(id),
    quantity_delta INTEGER NOT NULL CHECK (quantity_delta != 0),
    reason TEXT NOT NULL,
    ref_id TEXT,
    reversal_of_id TEXT REFERENCES stock_movements(id),
    created_by TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY NOT NULL,
    party_id TEXT NOT NULL REFERENCES parties(id),
    amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    method TEXT NOT NULL,
    linked_invoice_id TEXT REFERENCES invoices(id),
    reversal_of_id TEXT REFERENCES payments(id),
    created_by TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_entries (
    id TEXT PRIMARY KEY NOT NULL,
    party_id TEXT NOT NULL REFERENCES parties(id),
    debit_minor INTEGER NOT NULL DEFAULT 0 CHECK (debit_minor >= 0),
    credit_minor INTEGER NOT NULL DEFAULT 0 CHECK (credit_minor >= 0),
    running_balance_minor INTEGER NOT NULL,
    ref_type TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    reversal_of_id TEXT REFERENCES ledger_entries(id),
    created_by TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL,
    CHECK ((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
);

CREATE TABLE IF NOT EXISTS sync_queue (
    id TEXT PRIMARY KEY NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'synced', 'failed')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Enforce append-only financial audit trail (block hard deletes at DB level)
CREATE TRIGGER IF NOT EXISTS prevent_delete_invoices
BEFORE DELETE ON invoices
BEGIN
    SELECT RAISE(ABORT, 'append-only table: hard delete forbidden on invoices');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_payments
BEFORE DELETE ON payments
BEGIN
    SELECT RAISE(ABORT, 'append-only table: hard delete forbidden on payments');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_stock_movements
BEFORE DELETE ON stock_movements
BEGIN
    SELECT RAISE(ABORT, 'append-only table: hard delete forbidden on stock_movements');
END;

CREATE TRIGGER IF NOT EXISTS prevent_delete_ledger_entries
BEFORE DELETE ON ledger_entries
BEGIN
    SELECT RAISE(ABORT, 'append-only table: hard delete forbidden on ledger_entries');
END;

CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_invoices_party ON invoices(party_id);
CREATE INDEX IF NOT EXISTS idx_ledger_party_created ON ledger_entries(party_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status);
