-- History and reversals look up the active lines of one invoice at a time.
CREATE INDEX IF NOT EXISTS idx_invoice_lines_active_invoice
    ON invoice_lines(invoice_id) WHERE deleted_at IS NULL;
