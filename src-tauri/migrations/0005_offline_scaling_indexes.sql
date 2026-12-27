-- Strategic offline SQLite scaling indexes for multi-year high-volume shop ledgers
CREATE INDEX IF NOT EXISTS idx_invoices_created_status
    ON invoices(created_at, status)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_stock_movements_created_product
    ON stock_movements(created_at, product_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice_active
    ON invoice_lines(invoice_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_payments_party_created_active
    ON payments(party_id, created_at)
    WHERE deleted_at IS NULL;
