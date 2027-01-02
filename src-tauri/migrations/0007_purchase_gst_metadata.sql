ALTER TABLE stock_movements ADD COLUMN unit_cost_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_movements ADD COLUMN purchase_tax_rate_bps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_movements ADD COLUMN purchase_tax_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_movements ADD COLUMN tax_inclusive INTEGER NOT NULL DEFAULT 0;
