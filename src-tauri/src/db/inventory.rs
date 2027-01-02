use std::collections::HashMap;
use sqlx::{Row, SqlitePool};

use super::DbPool;
use crate::domain::{Product, StockMovement, UpdateProduct};
use crate::error::{AppError, AppResult};

const PRODUCT_SELECT: &str = "
    SELECT p.id, p.sku, p.name, p.unit, p.unit_price_minor, p.cost_price_minor,
           p.tax_rate_bps, p.reorder_level,
           COALESCE(SUM(sm.quantity_delta), 0) AS stock_on_hand
    FROM products p
    LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.deleted_at IS NULL
";

impl DbPool {
    pub(crate) async fn insert_product(&self, product: &Product) -> AppResult<()> {
        let pool = self.phase_one_sqlite()?;
        let duplicate_sku = sqlx::query("SELECT 1 FROM products WHERE sku = ? COLLATE NOCASE")
            .bind(&product.sku)
            .fetch_optional(pool)
            .await?
            .is_some();
        if duplicate_sku {
            return Err(AppError::Validation("SKU already exists".to_string()));
        }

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
        .bind(chrono::Utc::now().to_rfc3339())
        .execute(pool)
        .await;

        if let Err(sqlx::Error::Database(error)) = &result {
            if error.is_unique_violation() {
                return Err(AppError::Validation("SKU already exists".to_string()));
            }
        }
        result?;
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
        product_id: &str,
        quantity_delta: i64,
        reason: &str,
        created_at: String,
    ) -> AppResult<Product> {
        let pool = self.phase_one_sqlite()?;
        let mut transaction = pool.begin_with("BEGIN IMMEDIATE").await?;

        let product_row = sqlx::query(
            "SELECT id, sku, name, unit, unit_price_minor, cost_price_minor, tax_rate_bps, reorder_level \
             FROM products WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(product_id)
        .fetch_optional(&mut *transaction)
        .await?
        .ok_or_else(|| AppError::Validation("Product not found".to_string()))?;

        let current_stock: i64 = sqlx::query(
            "SELECT COALESCE(SUM(quantity_delta), 0) FROM stock_movements WHERE product_id = ? AND deleted_at IS NULL",
        )
        .bind(product_id)
        .fetch_one(&mut *transaction)
        .await?
        .get(0);
        let new_stock = current_stock.checked_add(quantity_delta).ok_or_else(|| {
            AppError::Validation("Stock quantity is outside the supported range".to_string())
        })?;
        if new_stock < 0 {
            return Err(AppError::Validation("Insufficient stock".to_string()));
        }

        sqlx::query(
            "INSERT INTO stock_movements \
             (id, product_id, quantity_delta, reason, created_by, created_at) \
             VALUES (?, ?, ?, ?, 'local', ?)",
        )
        .bind(movement_id)
        .bind(product_id)
        .bind(quantity_delta)
        .bind(reason)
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
            "SELECT sm.id, sm.product_id, sm.quantity_delta, sm.reason, sm.ref_id, sm.created_at \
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
            movements.push(StockMovement {
                id: row.try_get("id")?,
                product_id: row.try_get("product_id")?,
                quantity_delta: delta,
                reason: row.try_get("reason")?,
                ref_id: row.try_get("ref_id")?,
                balance_after: running,
                created_at: row.try_get("created_at")?,
            });
        }
        movements.reverse();
        Ok(movements)
    }

    pub(crate) async fn select_all_stock_movements(&self) -> AppResult<Vec<StockMovement>> {
        let pool = self.phase_one_sqlite()?;
        let rows = sqlx::query(
            "SELECT sm.id, sm.product_id, sm.quantity_delta, sm.reason, sm.ref_id, sm.created_at \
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
            let entry = running_by_product.entry(product_id.clone()).or_insert(0);
            *entry = entry.saturating_add(delta);
            movements.push(StockMovement {
                id: row.try_get("id")?,
                product_id,
                quantity_delta: delta,
                reason: row.try_get("reason")?,
                ref_id: row.try_get("ref_id")?,
                balance_after: *entry,
                created_at: row.try_get("created_at")?,
            });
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
