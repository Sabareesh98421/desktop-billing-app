use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use desktop_billing_app_lib::config::{DatabaseConfig, DbDriver};
use desktop_billing_app_lib::db::DbPool;
use desktop_billing_app_lib::services::agent_sql::{
    execute_readonly_agent_sql, validate_readonly_agent_sql,
};

static COUNTER: AtomicU64 = AtomicU64::new(0);

struct TempDb {
    path: PathBuf,
    pool: DbPool,
}

impl TempDb {
    async fn new() -> Self {
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "billing-agent-sql-{}-{}",
            std::process::id(),
            id
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let path = dir.join("billing.db");
        let cfg = DatabaseConfig {
            driver: DbDriver::Sqlite,
            sqlite_path: path.to_string_lossy().into_owned(),
            postgres_url_env: "DATABASE_URL".to_string(),
            max_connections: 2,
            read_only_query_timeout_ms: 3000,
            read_only_max_rows: 100,
        };
        let pool = DbPool::connect(&cfg).await.expect("connect sqlite");
        Self { path, pool }
    }
}

impl Drop for TempDb {
    fn drop(&mut self) {
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

async fn seed_sample_rows(db: &DbPool) {
    let DbPool::Sqlite(pool) = db else {
        panic!("expected sqlite pool");
    };
    sqlx::query(
        "INSERT INTO parties (id, name, party_type, contact, opening_balance_minor, created_at) \
         VALUES ('party-1', 'Sabareesh Traders', 'customer', '9876543210', 0, '2026-12-01T10:00:00Z')",
    )
    .execute(pool)
    .await
    .expect("insert party");

    sqlx::query(
        "INSERT INTO products (id, sku, name, unit, unit_price_minor, cost_price_minor, tax_rate_bps, reorder_level, created_at) \
         VALUES ('p1', 'PVC-1IN', 'Water 1-inch Pipe', 'pcs', 15000, 9000, 1800, 10, '2026-12-01T10:00:00Z'), \
                ('p2', 'WIRE-2MM', 'Copper Wire 2mm', 'coil', 45000, 31000, 1800, 5, '2026-12-01T10:05:00Z')",
    )
    .execute(pool)
    .await
    .expect("insert products");

    sqlx::query(
        "INSERT INTO stock_movements (id, product_id, quantity_delta, reason, unit_cost_minor, created_at) \
         VALUES ('sm1', 'p1', 45, 'opening', 9000, '2026-12-01T10:00:00Z'), \
                ('sm2', 'p2', 3, 'opening', 31000, '2026-12-01T10:05:00Z')",
    )
    .execute(pool)
    .await
    .expect("insert stock movements");

    sqlx::query(
        "INSERT INTO invoices (id, display_number, party_id, subtotal_minor, tax_total_minor, grand_total_minor, status, created_at) \
         VALUES ('inv-1', 'INV-001', 'party-1', 100000, 18000, 118000, 'posted', '2026-12-13T10:00:00Z')",
    )
    .execute(pool)
    .await
    .expect("insert invoice");
}

#[tokio::test]
async fn valid_select_on_products_and_invoices_returns_real_rows() {
    let temp = TempDb::new().await;
    seed_sample_rows(&temp.pool).await;

    let res = execute_readonly_agent_sql(
        &temp.pool,
        "SELECT sku, name, unit_price_minor FROM products ORDER BY sku ASC;",
        false,
    )
    .await
    .expect("valid product select should succeed");

    assert_eq!(res.columns, vec!["sku", "name", "unit_price_minor"]);
    assert_eq!(res.row_count, 2);
    assert!(!res.truncated);
    assert_eq!(res.rows[0][0], serde_json::json!("PVC-1IN"));
    assert_eq!(res.rows[0][2], serde_json::json!(15000));

    let inv_res = execute_readonly_agent_sql(
        &temp.pool,
        "SELECT display_number, grand_total_minor FROM invoices",
        false,
    )
    .await
    .expect("valid invoice select should succeed");

    assert_eq!(inv_res.row_count, 1);
    assert_eq!(inv_res.rows[0][0], serde_json::json!("INV-001"));
    assert_eq!(inv_res.rows[0][1], serde_json::json!(118000));
}

#[test]
fn rejects_ddl_dml_pragma_comments_and_multistatement() {
    let blocked = [
        "",
        "DROP TABLE products",
        "DELETE FROM products WHERE id = 'p1'",
        "UPDATE products SET unit_price_minor = 1",
        "INSERT INTO products (id, sku, name, unit_price_minor, created_at) VALUES ('x','X','X',1,'2026-01-01')",
        "PRAGMA table_info(products)",
        "ATTACH DATABASE '/tmp/x.db' AS x",
        "SELECT 1; DROP TABLE products",
        "SELECT name FROM products -- trailing comment",
        "SELECT /* hidden */ name FROM products",
        "SELECT name FROM products WHERE sku = 'A'; SELECT sku FROM products",
        "SELECT load_extension('evil')",
        "REPLACE INTO parties (id, name, party_type, created_at) VALUES ('x','X','customer','2026-01-01')",
        "WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt) SELECT x FROM cnt",
        "SELECT randomblob(10000000) FROM products",
        "SELECT zeroblob(10000000) FROM products",
    ];

    for sql in blocked {
        assert!(
            validate_readonly_agent_sql(sql, true).is_err(),
            "expected SQL to be rejected: {sql}"
        );
    }
}

#[test]
fn rejects_forbidden_and_non_allowlisted_tables() {
    let blocked = [
        "SELECT id FROM users",
        "SELECT id FROM auth_sessions",
        "SELECT key FROM app_settings",
        "SELECT id FROM sync_queue",
        "SELECT name FROM sqlite_master",
        "SELECT name FROM sqlite_schema",
        "SELECT id FROM \"users\"",
        "SELECT id FROM main.users",
        "SELECT id FROM unknown_table",
        "SELECT p.sku FROM products p JOIN users u ON u.id = p.id",
    ];

    for sql in blocked {
        assert!(
            validate_readonly_agent_sql(sql, true).is_err(),
            "expected table access to be rejected: {sql}"
        );
    }
}

#[tokio::test]
async fn rbac_blocks_cost_columns_for_non_admin_and_allows_for_admin() {
    let temp = TempDb::new().await;
    seed_sample_rows(&temp.pool).await;

    for blocked in [
        "SELECT sku, cost_price_minor FROM products",
        "SELECT unit_cost_minor FROM stock_movements",
        "SELECT * FROM products",
        "SELECT ALL * FROM products",
        "SELECT DISTINCT * FROM products",
        "SELECT p.* FROM products p",
        "SELECT 1,2,3,4,5,6,7,8,9,10 WHERE 0 UNION SELECT ALL * FROM products",
    ] {
        assert!(
            execute_readonly_agent_sql(&temp.pool, blocked, false)
                .await
                .is_err(),
            "expected non-admin query to be rejected: {blocked}"
        );
    }

    let count_res = execute_readonly_agent_sql(&temp.pool, "SELECT COUNT(*) AS n FROM products", false)
        .await
        .expect("COUNT(*) should remain allowed for non-admin");
    assert_eq!(count_res.rows[0][0], serde_json::json!(2));

    let math_res = execute_readonly_agent_sql(
        &temp.pool,
        "SELECT SUM(quantity * unit_price_minor) AS line_sum FROM invoice_lines",
        false,
    )
    .await
    .expect("arithmetic multiplication should be allowed for non-admin");
    assert_eq!(math_res.row_count, 1);

    let admin_res = execute_readonly_agent_sql(
        &temp.pool,
        "SELECT sku, cost_price_minor FROM products ORDER BY sku ASC",
        true,
    )
    .await
    .expect("admin should be allowed to query cost_price_minor");
    assert_eq!(admin_res.row_count, 2);
    assert_eq!(admin_res.rows[0][1], serde_json::json!(9000));
}

#[tokio::test]
async fn caps_result_rows_at_100_and_sets_truncated() {
    let temp = TempDb::new().await;
    let DbPool::Sqlite(pool) = &temp.pool else {
        panic!("expected sqlite pool");
    };

    for i in 0..125 {
        sqlx::query(
            "INSERT INTO products (id, sku, name, unit, unit_price_minor, cost_price_minor, tax_rate_bps, reorder_level, created_at) \
             VALUES (?, ?, ?, 'pcs', 1000, 500, 0, 1, '2026-12-01T00:00:00Z')",
        )
        .bind(format!("p-{i:03}"))
        .bind(format!("SKU-{i:03}"))
        .bind(format!("Item {i}"))
        .execute(pool)
        .await
        .expect("insert product");
    }

    let res = execute_readonly_agent_sql(
        &temp.pool,
        "SELECT sku FROM products ORDER BY sku ASC",
        false,
    )
    .await
    .expect("select should succeed and truncate");
    assert_eq!(res.row_count, 100);
    assert_eq!(res.rows.len(), 100);
    assert!(res.truncated);

    let high_limit = execute_readonly_agent_sql(
        &temp.pool,
        "SELECT sku FROM products ORDER BY sku ASC LIMIT 500",
        false,
    )
    .await
    .expect("high explicit limit should be capped");
    assert_eq!(high_limit.row_count, 100);
    assert!(high_limit.truncated);
}

#[tokio::test]
async fn allows_with_cte_over_allowlisted_table() {
    let temp = TempDb::new().await;
    seed_sample_rows(&temp.pool).await;

    let res = execute_readonly_agent_sql(
        &temp.pool,
        "WITH active_p AS (SELECT sku, unit_price_minor FROM products WHERE deleted_at IS NULL) SELECT sku, unit_price_minor FROM active_p ORDER BY sku ASC",
        false,
    )
    .await
    .expect("CTE over allowlisted table should succeed");

    assert_eq!(res.row_count, 2);
    assert_eq!(res.rows[0][0], serde_json::json!("PVC-1IN"));
}
