use std::collections::HashMap;
use sqlx::{Row, SqlitePool};

use super::DbPool;
use crate::domain::{NewProduct, Product, StockAdjustment, StockMovement, UpdateProduct};
use crate::error::{AppError, AppResult};

const PRODUCT_SELECT: &str = "
    SELECT p.id, p.sku, p.name, p.unit, p.unit_price_minor, p.cost_price_minor,
           p.tax_rate_bps, p.reorder_level,
           COALESCE(SUM(sm.quantity_delta), 0) AS stock_on_hand
    FROM products p
    LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.deleted_at IS NULL
";

impl DbPool {
    pub(crate) async fn insert_product(
        &self,
        product: &Product,
        input: &NewProduct,
    ) -> AppResult<()> {
        let pool = self.phase_one_sqlite()?;
        let mut transaction = pool.begin_with("BEGIN IMMEDIATE").await?;
        let duplicate_sku = sqlx::query("SELECT 1 FROM products WHERE sku = ? COLLATE NOCASE")
            .bind(&product.sku)
            .fetch_optional(&mut *transaction)
            .await?
            .is_some();
        if duplicate_sku {
            return Err(AppError::Validation("SKU already exists".to_string()));
        }

        let created_at = chrono::Utc::now().to_rfc3339();
        let result = sqlx::query(
            "INSERT INTO products \
             (id, sku, name, unit, unit_price_minor, cost_price_minor, tax_rate_bps, reorder_level, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&product.id)
        .bind(&product.sku)
        .bind(&product.name)
        .bind(&product.unit)
        .bind(product.unit_price_minor)
        .bind(product.cost_price_minor)
        .bind(product.tax_rate_bps)
        .bind(product.reorder_level)
        .bind(&created_at)
        .execute(&mut *transaction)
        .await;

        if let Err(sqlx::Error::Database(error)) = &result {
            if error.is_unique_violation() {
                return Err(AppError::Validation("SKU already exists".to_string()));
            }
        }
        result?;

        if input.initial_stock > 0 {
            sqlx::query(
                "INSERT INTO stock_movements \
                 (id, product_id, quantity_delta, reason, unit_cost_minor, purchase_tax_rate_bps, purchase_tax_minor, tax_inclusive, created_by, created_at) \
                 VALUES (?, ?, ?, 'Opening stock', ?, ?, ?, ?, 'local', ?)",
            )
            .bind(uuid::Uuid::new_v4().to_string())
            .bind(&product.id)
            .bind(input.initial_stock)
            .bind(product.cost_price_minor)
            .bind(input.purchase_tax_rate_bps)
            .bind(input.purchase_tax_minor)
            .bind(i64::from(input.tax_inclusive))
            .bind(&created_at)
            .execute(&mut *transaction)
            .await?;
        }

        transaction.commit().await?;
        Ok(())
    }

    pub(crate) async fn update_product(&self, input: &UpdateProduct) -> AppResult<Product> {
        let pool = self.phase_one_sqlite()?;
        let duplicate_sku = sqlx::query(
            "SELECT 1 FROM products WHERE sku = ? COLLATE NOCASE AND id != ?",
        )
        .bind(&input.sku)
        .bind(&input.id)
        .fetch_optional(pool)
        .await?
        .is_some();
        if duplicate_sku {
            return Err(AppError::Validation("SKU already exists".to_string()));
        }

        let res = sqlx::query(
            "UPDATE products \
             SET sku = ?, name = ?, unit = ?, unit_price_minor = ?, cost_price_minor = ?, tax_rate_bps = ?, reorder_level = ? \
             WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&input.sku)
        .bind(&input.name)
        .bind(&input.unit)
        .bind(input.unit_price_minor)
        .bind(input.cost_price_minor)
        .bind(input.tax_rate_bps)
        .bind(input.reorder_level)
        .bind(&input.id)
        .execute(pool)
        .await?;

        if res.rows_affected() == 0 {
            return Err(AppError::Validation("Product not found".to_string()));
        }

        let query = format!("{PRODUCT_SELECT} WHERE p.id = ? AND p.deleted_at IS NULL GROUP BY p.id");
        let row = sqlx::query(&query)
            .bind(&input.id)
            .fetch_optional(pool)
            .await?
            .ok_or_else(|| AppError::Validation("Product not found".to_string()))?;
        product_from_row(&row)
    }

    pub(crate) async fn select_products(&self) -> AppResult<Vec<Product>> {
        let pool = self.phase_one_sqlite()?;
        let query = format!(
            "{PRODUCT_SELECT} WHERE p.deleted_at IS NULL GROUP BY p.id ORDER BY p.name COLLATE NOCASE, p.id"
        );
        let rows = sqlx::query(&query).fetch_all(pool).await?;
        rows.iter().map(product_from_row).collect()
    }

    pub(crate) async fn insert_stock_movement(
        &self,
        movement_id: String,
        input: &StockAdjustment,
        created_at: String,
    ) -> AppResult<Product> {
        let pool = self.phase_one_sqlite()?;
        let mut transaction = pool.begin_with("BEGIN IMMEDIATE").await?;

        let product_row = sqlx::query(
            "SELECT id, sku, name, unit, unit_price_minor, cost_price_minor, tax_rate_bps, reorder_level \
             FROM products WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&input.product_id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or_else(|| AppError::Validation("Product not found".to_string()))?;

        let current_stock: i64 = sqlx::query(
            "SELECT COALESCE(SUM(quantity_delta), 0) FROM stock_movements WHERE product_id = ? AND deleted_at IS NULL",
        )
        .bind(&input.product_id)
        .fetch_one(&mut *transaction)
        .await?
        .get(0);
        let new_stock = current_stock.checked_add(input.quantity_delta).ok_or_else(|| {
            AppError::Validation("Stock quantity is outside the supported range".to_string())
        })?;
        if new_stock < 0 {
            return Err(AppError::Validation("Insufficient stock".to_string()));
        }

        sqlx::query(
            "INSERT INTO stock_movements \
             (id, product_id, quantity_delta, reason, unit_cost_minor, purchase_tax_rate_bps, purchase_tax_minor, tax_inclusive, created_by, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'local', ?)",
        )
        .bind(movement_id)
        .bind(&input.product_id)
        .bind(input.quantity_delta)
        .bind(&input.reason)
        .bind(input.unit_cost_minor)
        .bind(input.purchase_tax_rate_bps)
        .bind(input.purchase_tax_minor)
        .bind(i64::from(input.tax_inclusive))
        .bind(created_at)
        .execute(&mut *transaction)
        .await?;

        let updated = Product {
            id: product_row.try_get("id")?,
            sku: product_row.try_get("sku")?,
            name: product_row.try_get("name")?,
            unit: product_row.try_get("unit")?,
            unit_price_minor: product_row.try_get("unit_price_minor")?,
            cost_price_minor: product_row.try_get("cost_price_minor")?,
            tax_rate_bps: product_row.try_get("tax_rate_bps")?,
            reorder_level: product_row.try_get("reorder_level")?,
            stock_on_hand: new_stock,
        };
        transaction.commit().await?;
        Ok(updated)
    }

    pub(crate) async fn select_stock_movements(
        &self,
        product_id: &str,
    ) -> AppResult<Vec<StockMovement>> {
        let pool = self.phase_one_sqlite()?;
        let rows = sqlx::query(
            "SELECT sm.id, sm.product_id, sm.quantity_delta, sm.reason, sm.ref_id, sm.created_at, \
                    sm.unit_cost_minor, sm.purchase_tax_rate_bps, sm.purchase_tax_minor, sm.tax_inclusive \
             FROM stock_movements sm \
             JOIN products p ON p.id = sm.product_id \
             WHERE sm.product_id = ? AND sm.deleted_at IS NULL AND p.deleted_at IS NULL \
             ORDER BY sm.rowid ASC",
        )
        .bind(product_id)
        .fetch_all(pool)
        .await?;

        let mut running: i64 = 0;
        let mut movements = Vec::with_capacity(rows.len());
        for row in rows {
            let delta: i64 = row.try_get("quantity_delta")?;
            running = running.saturating_add(delta);
            movements.push(movement_from_row(&row, delta, running)?);
        }
        movements.reverse();
        Ok(movements)
    }

    pub(crate) async fn select_all_stock_movements(&self) -> AppResult<Vec<StockMovement>> {
        let pool = self.phase_one_sqlite()?;
        let rows = sqlx::query(
            "SELECT sm.id, sm.product_id, sm.quantity_delta, sm.reason, sm.ref_id, sm.created_at, \
                    sm.unit_cost_minor, sm.purchase_tax_rate_bps, sm.purchase_tax_minor, sm.tax_inclusive \
             FROM stock_movements sm \
             JOIN products p ON p.id = sm.product_id \
             WHERE sm.deleted_at IS NULL AND p.deleted_at IS NULL \
             ORDER BY sm.rowid ASC",
        )
        .fetch_all(pool)
        .await?;

        let mut running_by_product: HashMap<String, i64> = HashMap::new();
        let mut movements = Vec::with_capacity(rows.len());
        for row in rows {
            let product_id: String = row.try_get("product_id")?;
            let delta: i64 = row.try_get("quantity_delta")?;
            let entry = running_by_product.entry(product_id).or_insert(0);
            *entry = entry.saturating_add(delta);
            movements.push(movement_from_row(&row, delta, *entry)?);
        }
        movements.reverse();
        Ok(movements)
    }

    pub(crate) async fn soft_delete_product(&self, product_id: &str) -> AppResult<()> {
        let pool = self.phase_one_sqlite()?;
        let now = chrono::Utc::now().to_rfc3339();
        let res = sqlx::query(
            "UPDATE products SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&now)
        .bind(product_id)
        .execute(pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::Validation("Product not found".to_string()));
        }
        Ok(())
    }

    fn phase_one_sqlite(&self) -> AppResult<&SqlitePool> {
        match self {
            Self::Sqlite(pool) => Ok(pool),
            Self::Postgres(_) => Err(AppError::Config(
                "Inventory requires SQLite during Phase 1".to_string(),
            )),
        }
    }
}

fn movement_from_row(
    row: &sqlx::sqlite::SqliteRow,
    quantity_delta: i64,
    balance_after: i64,
) -> AppResult<StockMovement> {
    Ok(StockMovement {
        id: row.try_get("id")?,
        product_id: row.try_get("product_id")?,
        quantity_delta,
        reason: row.try_get("reason")?,
        ref_id: row.try_get("ref_id")?,
        balance_after,
        created_at: row.try_get("created_at")?,
        unit_cost_minor: row.try_get("unit_cost_minor")?,
        purchase_tax_rate_bps: row.try_get("purchase_tax_rate_bps")?,
        purchase_tax_minor: row.try_get("purchase_tax_minor")?,
        tax_inclusive: row.try_get::<i64, _>("tax_inclusive")? != 0,
    })
}

fn product_from_row(row: &sqlx::sqlite::SqliteRow) -> AppResult<Product> {
    Ok(Product {
        id: row.try_get("id")?,
        sku: row.try_get("sku")?,
        name: row.try_get("name")?,
        unit: row.try_get("unit")?,
        unit_price_minor: row.try_get("unit_price_minor")?,
        cost_price_minor: row.try_get("cost_price_minor")?,
        tax_rate_bps: row.try_get("tax_rate_bps")?,
        reorder_level: row.try_get("reorder_level")?,
        stock_on_hand: row.try_get("stock_on_hand")?,
    })
}
