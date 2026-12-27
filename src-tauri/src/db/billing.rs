use std::collections::HashMap;

use chrono::Utc;
use sqlx::Row;
use uuid::Uuid;

use super::DbPool;
use crate::domain::{
    GstScope, Invoice, InvoiceLineView, InvoiceStatus, InvoiceTaxMode, LedgerEntry, MinorUnits,
    NewInvoice, NewPayment, NewSupplierBill, Party, PartyBalance, PartyType, Payment,
    PaymentDirection, TaxSettings,
};
use crate::error::{AppError, AppResult};
use crate::services::settings::{calculate_gst_breakdown, default_slab_rate_bps};

struct ProductSnapshot {
    sku: String,
    name: String,
    unit: String,
    unit_price_minor: MinorUnits,
    tax_rate_bps: i64,
}

impl DbPool {
    pub(crate) async fn insert_party(&self, party: &Party) -> AppResult<()> {
        let pool = self.sqlite_pool()?;
        let party_type = match party.party_type {
            PartyType::Customer => "customer",
            PartyType::Supplier => "supplier",
            PartyType::Both => "both",
        };
        sqlx::query(
            "INSERT INTO parties (id, name, party_type, contact, opening_balance_minor, created_at) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(&party.id)
        .bind(&party.name)
        .bind(party_type)
        .bind(&party.contact)
        .bind(party.opening_balance_minor)
        .bind(&party.created_at)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub(crate) async fn select_parties(&self) -> AppResult<Vec<Party>> {
        let pool = self.sqlite_pool()?;
        let rows = sqlx::query(
            "SELECT id, name, party_type, contact, opening_balance_minor, created_at \
             FROM parties WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE, id",
        )
        .fetch_all(pool)
        .await?;

        rows.iter()
            .map(|row| {
                let pt_raw: String = row.try_get("party_type")?;
                let party_type = match pt_raw.as_str() {
                    "customer" => PartyType::Customer,
                    "supplier" => PartyType::Supplier,
                    _ => PartyType::Both,
                };
                Ok(Party {
                    id: row.try_get("id")?,
                    name: row.try_get("name")?,
                    party_type,
                    contact: row.try_get("contact")?,
                    opening_balance_minor: row.try_get("opening_balance_minor")?,
                    created_at: row.try_get("created_at")?,
                })
            })
            .collect()
    }

    /// Atomically creates a sales invoice, deducts stock via append-only `stock_movements`,
    /// and posts a debtor `ledger_entries` row inside a single `BEGIN IMMEDIATE` transaction.
    pub(crate) async fn create_sales_invoice(
        &self,
        input: &NewInvoice,
        settings: &TaxSettings,
    ) -> AppResult<Invoice> {
        let pool = self.sqlite_pool()?;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;

        let party_row = sqlx::query(
            "SELECT name, opening_balance_minor FROM parties WHERE id = ? AND deleted_at IS NULL",
        )
            .bind(&input.party_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::Validation("Customer / party not found".to_string()))?;
        let party_name: String = party_row.try_get("name")?;
        let opening_balance: i64 = party_row.try_get("opening_balance_minor")?;

        // Merge duplicate product lines to validate aggregate stock deduction cleanly.
        let mut required_qty: HashMap<&str, i64> = HashMap::new();
        for line in &input.lines {
            let entry = required_qty.entry(line.product_id.as_str()).or_insert(0);
            *entry = entry
                .checked_add(line.quantity)
                .ok_or_else(|| AppError::Validation("Quantity exceeds supported range".to_string()))?;
        }

        let mut snapshots: HashMap<String, ProductSnapshot> = HashMap::new();
        for (&product_id, &needed) in &required_qty {
            let prod_row = sqlx::query(
                "SELECT sku, name, unit, unit_price_minor, tax_rate_bps FROM products WHERE id = ? AND deleted_at IS NULL",
            )
            .bind(product_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::Validation("Product not found".to_string()))?;

            let current_stock: i64 = sqlx::query(
                "SELECT COALESCE(SUM(quantity_delta), 0) FROM stock_movements WHERE product_id = ? AND deleted_at IS NULL",
            )
            .bind(product_id)
            .fetch_one(&mut *tx)
            .await?
            .get(0);

            if current_stock < needed {
                let prod_name: String = prod_row.try_get("name")?;
                return Err(AppError::Validation(format!(
                    "Insufficient stock for {prod_name} (available: {current_stock}, requested: {needed})"
                )));
            }

            snapshots.insert(
                product_id.to_string(),
                ProductSnapshot {
                    sku: prod_row.try_get("sku")?,
                    name: prod_row.try_get("name")?,
                    unit: prod_row.try_get("unit")?,
                    unit_price_minor: prod_row.try_get("unit_price_minor")?,
                    tax_rate_bps: prod_row.try_get("tax_rate_bps")?,
                },
            );
        }

        let invoice_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let mut subtotal_minor: i64 = 0;
        let mut tax_total_minor: i64 = 0;
        let mut grand_total_minor: i64 = 0;
        let mut line_views = Vec::with_capacity(input.lines.len());

        if settings.gst_scope == GstScope::WholeBill {
            let bill_rate_bps = if input.tax_mode == InvoiceTaxMode::None {
                0
            } else {
                default_slab_rate_bps(settings)
            };
            let is_interstate = input.tax_mode == InvoiceTaxMode::InterState;
            let mut gross_bill_minor: i64 = 0;

            for line in &input.lines {
                let snap = snapshots
                    .get(&line.product_id)
                    .ok_or_else(|| AppError::Validation("Product not found".to_string()))?;
                let gross_line = snap
                    .unit_price_minor
                    .checked_mul(line.quantity)
                    .ok_or_else(|| {
                        AppError::Validation("Line total exceeds supported range".to_string())
                    })?;
                gross_bill_minor = gross_bill_minor
                    .checked_add(gross_line)
                    .ok_or_else(|| AppError::Validation("Invoice subtotal overflow".to_string()))?;

                line_views.push(InvoiceLineView {
                    id: Uuid::new_v4().to_string(),
                    product_id: line.product_id.clone(),
                    sku: snap.sku.clone(),
                    name: snap.name.clone(),
                    unit: snap.unit.clone(),
                    quantity: line.quantity,
                    unit_price_minor: snap.unit_price_minor,
                    tax_rate_bps: bill_rate_bps,
                    line_total_minor: gross_line,
                });
            }

            let bill_gst =
                calculate_gst_breakdown(gross_bill_minor, bill_rate_bps, is_interstate, settings)?;
            subtotal_minor = bill_gst.taxable_minor;
            tax_total_minor = bill_gst.total_tax_minor;
            grand_total_minor = bill_gst.total_minor;
        } else {
            for line in &input.lines {
                let snap = snapshots
                    .get(&line.product_id)
                    .ok_or_else(|| AppError::Validation("Product not found".to_string()))?;
                let gross_line = snap
                    .unit_price_minor
                    .checked_mul(line.quantity)
                    .ok_or_else(|| {
                        AppError::Validation("Line total exceeds supported range".to_string())
                    })?;
                let (effective_tax_bps, gst) = match input.tax_mode {
                    InvoiceTaxMode::None => (
                        0,
                        calculate_gst_breakdown(gross_line, 0, false, settings)?,
                    ),
                    InvoiceTaxMode::IntraState => (
                        snap.tax_rate_bps,
                        calculate_gst_breakdown(gross_line, snap.tax_rate_bps, false, settings)?,
                    ),
                    InvoiceTaxMode::InterState => (
                        snap.tax_rate_bps,
                        calculate_gst_breakdown(gross_line, snap.tax_rate_bps, true, settings)?,
                    ),
                };

                subtotal_minor = subtotal_minor
                    .checked_add(gst.taxable_minor)
                    .ok_or_else(|| AppError::Validation("Invoice subtotal overflow".to_string()))?;
                tax_total_minor = tax_total_minor
                    .checked_add(gst.total_tax_minor)
                    .ok_or_else(|| AppError::Validation("Invoice tax overflow".to_string()))?;
                grand_total_minor = grand_total_minor
                    .checked_add(gst.total_minor)
                    .ok_or_else(|| AppError::Validation("Invoice total overflow".to_string()))?;

                line_views.push(InvoiceLineView {
                    id: Uuid::new_v4().to_string(),
                    product_id: line.product_id.clone(),
                    sku: snap.sku.clone(),
                    name: snap.name.clone(),
                    unit: snap.unit.clone(),
                    quantity: line.quantity,
                    unit_price_minor: snap.unit_price_minor,
                    tax_rate_bps: effective_tax_bps,
                    line_total_minor: gst.total_minor,
                });
            }
        }

        sqlx::query(
            "INSERT INTO invoices \
             (id, display_number, party_id, subtotal_minor, tax_total_minor, grand_total_minor, status, created_by, created_at) \
             VALUES (?, NULL, ?, ?, ?, ?, 'posted', 'local', ?)",
        )
        .bind(&invoice_id)
        .bind(&input.party_id)
        .bind(subtotal_minor)
        .bind(tax_total_minor)
        .bind(grand_total_minor)
        .bind(&now)
        .execute(&mut *tx)
        .await?;

        for lv in &line_views {
            sqlx::query(
                "INSERT INTO invoice_lines \
                 (id, invoice_id, product_id, quantity, unit_price_minor, tax_rate_bps, line_total_minor) \
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&lv.id)
            .bind(&invoice_id)
            .bind(&lv.product_id)
            .bind(lv.quantity)
            .bind(lv.unit_price_minor)
            .bind(lv.tax_rate_bps)
            .bind(lv.line_total_minor)
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO stock_movements \
                 (id, product_id, quantity_delta, reason, ref_id, created_by, created_at) \
                 VALUES (?, ?, ?, 'Sale invoice', ?, 'local', ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&lv.product_id)
            .bind(-lv.quantity)
            .bind(&invoice_id)
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        }

        if grand_total_minor > 0 {
            let prev_balance: i64 = sqlx::query(
                "SELECT running_balance_minor FROM ledger_entries \
                 WHERE party_id = ? AND deleted_at IS NULL ORDER BY rowid DESC LIMIT 1",
            )
            .bind(&input.party_id)
            .fetch_optional(&mut *tx)
            .await?
            .map(|r| r.get(0))
            .unwrap_or(opening_balance);

            let new_balance = prev_balance
                .checked_add(grand_total_minor)
                .ok_or_else(|| AppError::Validation("Ledger balance overflow".to_string()))?;

            sqlx::query(
                "INSERT INTO ledger_entries \
                 (id, party_id, debit_minor, credit_minor, running_balance_minor, ref_type, ref_id, created_by, created_at) \
                 VALUES (?, ?, ?, 0, ?, 'invoice', ?, 'local', ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&input.party_id)
            .bind(grand_total_minor)
            .bind(new_balance)
            .bind(&invoice_id)
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;

        Ok(Invoice {
            id: invoice_id,
            display_number: None,
            party_id: input.party_id.clone(),
            party_name,
            lines: line_views,
            subtotal_minor,
            tax_total_minor,
            grand_total_minor,
            status: InvoiceStatus::Posted,
            reversal_of_id: None,
            created_at: now,
        })
    }

    pub(crate) async fn soft_delete_party(&self, party_id: &str) -> AppResult<()> {
        let pool = self.sqlite_pool()?;
        let now = Utc::now().to_rfc3339();
        let res = sqlx::query(
            "UPDATE parties SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&now)
        .bind(party_id)
        .execute(pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::Validation("Customer / party not found".to_string()));
        }
        Ok(())
    }

    pub(crate) async fn select_invoices(&self) -> AppResult<Vec<Invoice>> {
        let pool = self.sqlite_pool()?;
        let rows = sqlx::query(
            "SELECT i.id, i.display_number, i.party_id, p.name AS party_name, \
                    i.subtotal_minor, i.tax_total_minor, i.grand_total_minor, \
                    i.status, i.reversal_of_id, i.created_at \
             FROM invoices i \
             JOIN parties p ON p.id = i.party_id \
             WHERE i.deleted_at IS NULL \
             ORDER BY i.rowid DESC",
        )
        .fetch_all(pool)
        .await?;

        let mut invoices = Vec::with_capacity(rows.len());
        for row in rows {
            let id: String = row.try_get("id")?;
            let line_rows = sqlx::query(
                "SELECT il.id, il.product_id, pr.sku, pr.name, pr.unit, \
                        il.quantity, il.unit_price_minor, il.tax_rate_bps, il.line_total_minor \
                 FROM invoice_lines il \
                 JOIN products pr ON pr.id = il.product_id \
                 WHERE il.invoice_id = ? AND il.deleted_at IS NULL",
            )
            .bind(&id)
            .fetch_all(pool)
            .await?;

            let lines: AppResult<Vec<InvoiceLineView>> = line_rows
                .iter()
                .map(|lr| {
                    Ok(InvoiceLineView {
                        id: lr.try_get("id")?,
                        product_id: lr.try_get("product_id")?,
                        sku: lr.try_get("sku")?,
                        name: lr.try_get("name")?,
                        unit: lr.try_get("unit")?,
                        quantity: lr.try_get("quantity")?,
                        unit_price_minor: lr.try_get("unit_price_minor")?,
                        tax_rate_bps: lr.try_get("tax_rate_bps")?,
                        line_total_minor: lr.try_get("line_total_minor")?,
                    })
                })
                .collect();

            let status_raw: String = row.try_get("status")?;
            let status = match status_raw.as_str() {
                "draft" => InvoiceStatus::Draft,
                "reversed" => InvoiceStatus::Reversed,
                _ => InvoiceStatus::Posted,
            };

            invoices.push(Invoice {
                id,
                display_number: row.try_get("display_number")?,
                party_id: row.try_get("party_id")?,
                party_name: row.try_get("party_name")?,
                lines: lines?,
                subtotal_minor: row.try_get("subtotal_minor")?,
                tax_total_minor: row.try_get("tax_total_minor")?,
                grand_total_minor: row.try_get("grand_total_minor")?,
                status,
                reversal_of_id: row.try_get("reversal_of_id")?,
                created_at: row.try_get("created_at")?,
            });
        }

        Ok(invoices)
    }

    /// Append-only invoice reversal: creates a linked reversal invoice, restores stock via
    /// positive `stock_movements`, and posts a credit `ledger_entries` row. Never deletes rows.
    pub(crate) async fn append_invoice_reversal(&self, original_invoice_id: &str) -> AppResult<Invoice> {
        let pool = self.sqlite_pool()?;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;

        let orig = sqlx::query(
            "SELECT i.id, i.party_id, p.name AS party_name, p.opening_balance_minor, \
                    i.subtotal_minor, i.tax_total_minor, i.grand_total_minor, i.status, i.reversal_of_id \
             FROM invoices i \
             JOIN parties p ON p.id = i.party_id \
             WHERE i.id = ? AND i.deleted_at IS NULL",
        )
        .bind(original_invoice_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::Validation("Invoice not found".to_string()))?;

        let orig_status: String = orig.try_get("status")?;
        if orig_status != "posted" {
            return Err(AppError::Validation(
                "Only posted invoices can be reversed".to_string(),
            ));
        }

        let orig_reversal_of: Option<String> = orig.try_get("reversal_of_id")?;
        if orig_reversal_of.is_some() {
            return Err(AppError::Validation(
                "Cannot reverse a reversal entry".to_string(),
            ));
        }

        let already_reversed =
            sqlx::query("SELECT 1 FROM invoices WHERE reversal_of_id = ? AND deleted_at IS NULL")
            .bind(original_invoice_id)
            .fetch_optional(&mut *tx)
            .await?
            .is_some();
        if already_reversed {
            return Err(AppError::Validation(
                "Invoice has already been reversed".to_string(),
            ));
        }

        let party_id: String = orig.try_get("party_id")?;
        let party_name: String = orig.try_get("party_name")?;
        let opening_balance: i64 = orig.try_get("opening_balance_minor")?;
        let subtotal_minor: i64 = orig.try_get("subtotal_minor")?;
        let tax_total_minor: i64 = orig.try_get("tax_total_minor")?;
        let grand_total_minor: i64 = orig.try_get("grand_total_minor")?;

        let orig_lines = sqlx::query(
            "SELECT il.product_id, pr.sku, pr.name, pr.unit, il.quantity, il.unit_price_minor, il.tax_rate_bps, il.line_total_minor \
             FROM invoice_lines il \
             JOIN products pr ON pr.id = il.product_id \
             WHERE il.invoice_id = ? AND il.deleted_at IS NULL",
        )
        .bind(original_invoice_id)
        .fetch_all(&mut *tx)
        .await?;

        let reversal_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();

        let neg_subtotal = subtotal_minor
            .checked_neg()
            .ok_or_else(|| AppError::Validation("Reversal subtotal overflow".to_string()))?;
        let neg_tax = tax_total_minor
            .checked_neg()
            .ok_or_else(|| AppError::Validation("Reversal tax overflow".to_string()))?;
        let neg_grand = grand_total_minor
            .checked_neg()
            .ok_or_else(|| AppError::Validation("Reversal total overflow".to_string()))?;

        sqlx::query(
            "INSERT INTO invoices \
             (id, display_number, party_id, subtotal_minor, tax_total_minor, grand_total_minor, status, reversal_of_id, created_by, created_at) \
             VALUES (?, NULL, ?, ?, ?, ?, 'reversed', ?, 'local', ?)",
        )
        .bind(&reversal_id)
        .bind(&party_id)
        .bind(neg_subtotal)
        .bind(neg_tax)
        .bind(neg_grand)
        .bind(original_invoice_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;

        let mut rev_lines = Vec::with_capacity(orig_lines.len());
        for lr in orig_lines {
            let product_id: String = lr.try_get("product_id")?;
            let quantity: i64 = lr.try_get("quantity")?;
            let unit_price_minor: i64 = lr.try_get("unit_price_minor")?;
            let tax_rate_bps: i64 = lr.try_get("tax_rate_bps")?;
            let line_total_minor: i64 = lr.try_get("line_total_minor")?;
            let rev_line_id = Uuid::new_v4().to_string();

            sqlx::query(
                "INSERT INTO invoice_lines \
                 (id, invoice_id, product_id, quantity, unit_price_minor, tax_rate_bps, line_total_minor) \
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&rev_line_id)
            .bind(&reversal_id)
            .bind(&product_id)
            .bind(-quantity)
            .bind(unit_price_minor)
            .bind(tax_rate_bps)
            .bind(-line_total_minor)
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "INSERT INTO stock_movements \
                 (id, product_id, quantity_delta, reason, ref_id, created_by, created_at) \
                 VALUES (?, ?, ?, 'Invoice reversal', ?, 'local', ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&product_id)
            .bind(quantity)
            .bind(&reversal_id)
            .bind(&now)
            .execute(&mut *tx)
            .await?;

            rev_lines.push(InvoiceLineView {
                id: rev_line_id,
                product_id,
                sku: lr.try_get("sku")?,
                name: lr.try_get("name")?,
                unit: lr.try_get("unit")?,
                quantity: -quantity,
                unit_price_minor,
                tax_rate_bps,
                line_total_minor: -line_total_minor,
            });
        }

        if grand_total_minor > 0 {
            let prev_balance: i64 = sqlx::query(
                "SELECT running_balance_minor FROM ledger_entries \
                 WHERE party_id = ? AND deleted_at IS NULL ORDER BY rowid DESC LIMIT 1",
            )
            .bind(&party_id)
            .fetch_optional(&mut *tx)
            .await?
            .map(|r| r.get(0))
            .unwrap_or(opening_balance);

            let new_balance = prev_balance
                .checked_sub(grand_total_minor)
                .ok_or_else(|| AppError::Validation("Ledger balance underflow".to_string()))?;
            sqlx::query(
                "INSERT INTO ledger_entries \
                 (id, party_id, debit_minor, credit_minor, running_balance_minor, ref_type, ref_id, created_by, created_at) \
                 VALUES (?, ?, 0, ?, ?, 'invoice_reversal', ?, 'local', ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&party_id)
            .bind(grand_total_minor)
            .bind(new_balance)
            .bind(&reversal_id)
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;

        Ok(Invoice {
            id: reversal_id,
            display_number: None,
            party_id,
            party_name,
            lines: rev_lines,
            subtotal_minor: -subtotal_minor,
            tax_total_minor: -tax_total_minor,
            grand_total_minor: -grand_total_minor,
            status: InvoiceStatus::Reversed,
            reversal_of_id: Some(original_invoice_id.to_string()),
            created_at: now,
        })
    }

    pub(crate) async fn select_party_balances(&self) -> AppResult<Vec<PartyBalance>> {
        let pool = self.sqlite_pool()?;
        let rows = sqlx::query(
            "SELECT p.id, p.name, p.party_type, p.contact, p.opening_balance_minor, p.created_at, \
                    COALESCE(SUM(le.debit_minor), 0) AS total_debit_minor, \
                    COALESCE(SUM(le.credit_minor), 0) AS total_credit_minor, \
                    MAX(le.created_at) AS last_activity_at, \
                    (SELECT le2.running_balance_minor FROM ledger_entries le2 \
                     WHERE le2.party_id = p.id AND le2.deleted_at IS NULL \
                     ORDER BY le2.rowid DESC LIMIT 1) AS latest_balance_minor \
             FROM parties p \
             LEFT JOIN ledger_entries le ON le.party_id = p.id AND le.deleted_at IS NULL \
             WHERE p.deleted_at IS NULL \
             GROUP BY p.id \
             ORDER BY p.name COLLATE NOCASE, p.id",
        )
        .fetch_all(pool)
        .await?;

        rows.iter()
            .map(|row| {
                let pt_raw: String = row.try_get("party_type")?;
                let party_type = match pt_raw.as_str() {
                    "customer" => PartyType::Customer,
                    "supplier" => PartyType::Supplier,
                    _ => PartyType::Both,
                };
                let opening_balance_minor: i64 = row.try_get("opening_balance_minor")?;
                let latest: Option<i64> = row.try_get("latest_balance_minor")?;
                Ok(PartyBalance {
                    party: Party {
                        id: row.try_get("id")?,
                        name: row.try_get("name")?,
                        party_type,
                        contact: row.try_get("contact")?,
                        opening_balance_minor,
                        created_at: row.try_get("created_at")?,
                    },
                    current_balance_minor: latest.unwrap_or(opening_balance_minor),
                    total_debit_minor: row.try_get("total_debit_minor")?,
                    total_credit_minor: row.try_get("total_credit_minor")?,
                    last_activity_at: row.try_get("last_activity_at")?,
                })
            })
            .collect()
    }

    pub(crate) async fn select_party_ledger(&self, party_id: &str) -> AppResult<Vec<LedgerEntry>> {
        let pool = self.sqlite_pool()?;
        let rows = sqlx::query(
            "SELECT id, party_id, debit_minor, credit_minor, running_balance_minor, ref_type, ref_id, created_at \
             FROM ledger_entries \
             WHERE party_id = ? AND deleted_at IS NULL \
             ORDER BY rowid DESC",
        )
        .bind(party_id)
        .fetch_all(pool)
        .await?;

        rows.iter()
            .map(|row| {
                Ok(LedgerEntry {
                    id: row.try_get("id")?,
                    party_id: row.try_get("party_id")?,
                    debit_minor: row.try_get("debit_minor")?,
                    credit_minor: row.try_get("credit_minor")?,
                    running_balance_minor: row.try_get("running_balance_minor")?,
                    ref_type: row.try_get("ref_type")?,
                    ref_id: row.try_get("ref_id")?,
                    created_at: row.try_get("created_at")?,
                })
            })
            .collect()
    }

    pub(crate) async fn select_all_ledger_entries(&self) -> AppResult<Vec<LedgerEntry>> {
        let pool = self.sqlite_pool()?;
        let rows = sqlx::query(
            "SELECT le.id, le.party_id, le.debit_minor, le.credit_minor, le.running_balance_minor, \
                    le.ref_type, le.ref_id, le.created_at \
             FROM ledger_entries le \
             JOIN parties p ON p.id = le.party_id \
             WHERE le.deleted_at IS NULL AND p.deleted_at IS NULL \
             ORDER BY le.rowid DESC",
        )
        .fetch_all(pool)
        .await?;

        rows.iter()
            .map(|row| {
                Ok(LedgerEntry {
                    id: row.try_get("id")?,
                    party_id: row.try_get("party_id")?,
                    debit_minor: row.try_get("debit_minor")?,
                    credit_minor: row.try_get("credit_minor")?,
                    running_balance_minor: row.try_get("running_balance_minor")?,
                    ref_type: row.try_get("ref_type")?,
                    ref_id: row.try_get("ref_id")?,
                    created_at: row.try_get("created_at")?,
                })
            })
            .collect()
    }

    /// Atomically records an incoming debtor receipt (`in`) or outgoing creditor payout (`out`)
    /// in both `payments` and `ledger_entries`.
    pub(crate) async fn insert_payment(&self, input: &NewPayment) -> AppResult<Payment> {
        let pool = self.sqlite_pool()?;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;

        let party_row = sqlx::query(
            "SELECT name, opening_balance_minor FROM parties WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&input.party_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::Validation("Party not found".to_string()))?;

        let party_name: String = party_row.try_get("name")?;
        let opening_balance: i64 = party_row.try_get("opening_balance_minor")?;

        let prev_balance: i64 = sqlx::query(
            "SELECT running_balance_minor FROM ledger_entries \
             WHERE party_id = ? AND deleted_at IS NULL ORDER BY rowid DESC LIMIT 1",
        )
        .bind(&input.party_id)
        .fetch_optional(&mut *tx)
        .await?
        .map(|r| r.get(0))
        .unwrap_or(opening_balance);

        let payment_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let (dir_str, debit_minor, credit_minor, new_balance, ref_type) = match input.direction {
            PaymentDirection::In => {
                let nb = prev_balance
                    .checked_sub(input.amount_minor)
                    .ok_or_else(|| AppError::Validation("Ledger balance underflow".to_string()))?;
                ("in", 0, input.amount_minor, nb, "payment_in")
            }
            PaymentDirection::Out => {
                let nb = prev_balance
                    .checked_add(input.amount_minor)
                    .ok_or_else(|| AppError::Validation("Ledger balance overflow".to_string()))?;
                ("out", input.amount_minor, 0, nb, "payment_out")
            }
        };

        sqlx::query(
            "INSERT INTO payments \
             (id, party_id, amount_minor, direction, method, linked_invoice_id, created_by, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, 'local', ?)",
        )
        .bind(&payment_id)
        .bind(&input.party_id)
        .bind(input.amount_minor)
        .bind(dir_str)
        .bind(&input.method)
        .bind(&input.linked_invoice_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO ledger_entries \
             (id, party_id, debit_minor, credit_minor, running_balance_minor, ref_type, ref_id, created_by, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, 'local', ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(&input.party_id)
        .bind(debit_minor)
        .bind(credit_minor)
        .bind(new_balance)
        .bind(ref_type)
        .bind(&payment_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(Payment {
            id: payment_id,
            party_id: input.party_id.clone(),
            party_name,
            amount_minor: input.amount_minor,
            direction: input.direction,
            method: input.method.clone(),
            linked_invoice_id: input.linked_invoice_id.clone(),
            created_at: now,
        })
    }

    /// Atomically records a credit purchase bill owed to a supplier (Creditor),
    /// crediting the party's ledger so payable balance moves negative.
    pub(crate) async fn insert_supplier_bill(&self, input: &NewSupplierBill) -> AppResult<LedgerEntry> {
        let pool = self.sqlite_pool()?;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;

        let party_row = sqlx::query(
            "SELECT opening_balance_minor FROM parties WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&input.party_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::Validation("Supplier / party not found".to_string()))?;
        let opening_balance: i64 = party_row.try_get("opening_balance_minor")?;

        let prev_balance: i64 = sqlx::query(
            "SELECT running_balance_minor FROM ledger_entries \
             WHERE party_id = ? AND deleted_at IS NULL ORDER BY rowid DESC LIMIT 1",
        )
        .bind(&input.party_id)
        .fetch_optional(&mut *tx)
        .await?
        .map(|r| r.get(0))
        .unwrap_or(opening_balance);

        let new_balance = prev_balance
            .checked_sub(input.amount_minor)
            .ok_or_else(|| AppError::Validation("Ledger balance underflow".to_string()))?;

        let entry_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let ref_id = if input.reference.is_empty() {
            format!("PBILL-{}", entry_id[..8].to_ascii_uppercase())
        } else {
            input.reference.clone()
        };

        sqlx::query(
            "INSERT INTO ledger_entries \
             (id, party_id, debit_minor, credit_minor, running_balance_minor, ref_type, ref_id, created_by, created_at) \
             VALUES (?, ?, 0, ?, ?, 'purchase_bill', ?, 'local', ?)",
        )
        .bind(&entry_id)
        .bind(&input.party_id)
        .bind(input.amount_minor)
        .bind(new_balance)
        .bind(&ref_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(LedgerEntry {
            id: entry_id,
            party_id: input.party_id.clone(),
            debit_minor: 0,
            credit_minor: input.amount_minor,
            running_balance_minor: new_balance,
            ref_type: "purchase_bill".to_string(),
            ref_id,
            created_at: now,
        })
    }
}
