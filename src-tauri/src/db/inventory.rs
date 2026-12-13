use sqlx::{Row, SqlitePool};

use super::DbPool;
use crate::domain::Product;
use crate::error::{AppError, AppResult};

const PRODUCT_SELECT: &str = "
    SELECT p.id, p.sku, p.name, p.unit, p.unit_price_minor,
           p.tax_rate_bps, p.reorder_level,
           COALESCE(SUM(sm.quantity_delta), 0) AS stock_on_hand
    FROM products p
    LEFT JOIN stock_movements sm ON sm.product_id = p.id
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
             (id, sku, name, unit, unit_price_minor, tax_rate_bps, reorder_level, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&product.id)
        .bind(&product.sku)
        .bind(&product.name)
        .bind(&product.unit)
        .bind(product.unit_price_minor)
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

    pub(crate) async fn select_products(&self) -> AppResult<Vec<Product>> {
        let pool = self.phase_one_sqlite()?;
        let query = format!("{PRODUCT_SELECT} GROUP BY p.id ORDER BY p.name COLLATE NOCASE, p.id");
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

        let product_exists = sqlx::query("SELECT 1 FROM products WHERE id = ?")
            .bind(product_id)
            .fetch_optional(&mut *transaction)
            .await?
            .is_some();
        if !product_exists {
            return Err(AppError::Validation("Product not found".to_string()));
        }

        let current_stock: i64 = sqlx::query(
            "SELECT COALESCE(SUM(quantity_delta), 0) FROM stock_movements WHERE product_id = ?",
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
        transaction.commit().await?;

        self.select_product(product_id)
            .await?
            .ok_or_else(|| AppError::Validation("Product not found".to_string()))
    }

    async fn select_product(&self, product_id: &str) -> AppResult<Option<Product>> {
        let pool = self.phase_one_sqlite()?;
        let query = format!("{PRODUCT_SELECT} WHERE p.id = ? GROUP BY p.id");
        let row = sqlx::query(&query)
            .bind(product_id)
            .fetch_optional(pool)
            .await?;
        row.as_ref().map(product_from_row).transpose()
    }

    fn phase_one_sqlite(&self) -> AppResult<&SqlitePool> {
        match self {
            Self::Sqlite(pool) => Ok(pool),
            Self::Postgres(_) => Err(AppError::Validation(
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
        tax_rate_bps: row.try_get("tax_rate_bps")?,
        reorder_level: row.try_get("reorder_level")?,
        stock_on_hand: row.try_get("stock_on_hand")?,
    })
}
