use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Row, SqlitePool};

use crate::config::DatabaseConfig;
use crate::error::{AppError, AppResult};

pub const DB_VERSION_META_KEY: &str = "db_version_meta";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbVersionMeta {
    pub app_version: String,
    pub previous_app_version: Option<String>,
    pub schema_migrations: i64,
    pub last_upgraded_at: String,
    pub legacy_units_sanitized: u64,
}

fn extract_sqlite_file_path(url: &str) -> Option<&str> {
    let stripped = url
        .strip_prefix("sqlite://")
        .or_else(|| url.strip_prefix("sqlite:"))?;
    let path_only = stripped.split('?').next().unwrap_or(stripped);
    if path_only.is_empty() || path_only == ":memory:" {
        return None;
    }
    Some(path_only)
}

pub async fn connect_sqlite(cfg: &DatabaseConfig) -> AppResult<SqlitePool> {
    let is_memory = cfg.sqlite_path == ":memory:";
    let env_url = if is_memory {
        None
    } else {
        std::env::var("DATABASE_URL")
            .ok()
            .filter(|v| v.starts_with("sqlite:"))
    };

    let (base_options, is_in_memory) = if is_memory {
        (SqliteConnectOptions::from_str("sqlite::memory:")?, true)
    } else if let Some(url) = env_url.or_else(|| {
        cfg.sqlite_path
            .starts_with("sqlite:")
            .then(|| cfg.sqlite_path.clone())
    }) {
        if let Some(file_path) = extract_sqlite_file_path(&url) {
            ensure_parent_dir(Path::new(file_path))?;
        }
        let in_mem = url.contains(":memory:");
        (SqliteConnectOptions::from_str(&url)?, in_mem)
    } else {
        let file_path = Path::new(&cfg.sqlite_path);
        ensure_parent_dir(file_path)?;
        // Pass filesystem paths directly so Windows spaces, `%`, `#`, or `?` are never URL-mangled.
        (SqliteConnectOptions::new().filename(file_path), false)
    };

    let options = base_options
        .create_if_missing(true)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5))
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .pragma("recursive_triggers", "ON")
        .pragma("cache_size", "-16000")
        .pragma("temp_store", "MEMORY")
        .pragma("wal_autocheckpoint", "1000");

    let max_conns = if is_in_memory {
        1
    } else {
        cfg.max_connections.max(1)
    };

    let pool = SqlitePoolOptions::new()
        .max_connections(max_conns)
        .connect_with(options)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    sync_db_app_version_and_hygiene(&pool).await?;
    Ok(pool)
}

pub async fn read_db_version_meta(pool: &SqlitePool) -> Option<DbVersionMeta> {
    let row = sqlx::query("SELECT value_json FROM app_settings WHERE key = ?")
        .bind(DB_VERSION_META_KEY)
        .fetch_optional(pool)
        .await
        .ok()??;
    let raw: String = row.try_get("value_json").ok()?;
    serde_json::from_str::<DbVersionMeta>(&raw).ok()
}

/// Ensures the SQLite database tracks the application version that last migrated it
/// and runs idempotent legacy data hygiene whenever an older database is opened by
/// a newer application version.
async fn sync_db_app_version_and_hygiene(pool: &SqlitePool) -> AppResult<()> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let schema_migrations: i64 = sqlx::query("SELECT COUNT(*) FROM _sqlx_migrations")
        .fetch_one(pool)
        .await?
        .get(0);

    let existing = read_db_version_meta(pool).await;
    let needs_upgrade = match &existing {
        None => true,
        Some(meta) => {
            meta.app_version != current_version || meta.schema_migrations != schema_migrations
        }
    };
    if !needs_upgrade {
        return Ok(());
    }

    // Re-sanitize any non-allowlisted or legacy numeric product units on version upgrade.
    let res = sqlx::query(
        "UPDATE products \
         SET unit = 'pcs' \
         WHERE LOWER(TRIM(unit)) NOT IN ( \
             'pcs', 'nos', 'box', 'pack', 'set', 'pair', 'bundle', 'carton', 'bag', 'doz', 'each', 'reams', \
             'm', 'ft', 'mm', 'cm', 'coil', 'roll', 'sqmm', 'sqft', \
             'in', 'length', 'ltr', 'ml', 'kg', 'gm', 'tin', 'btl' \
         )",
    )
    .execute(pool)
    .await?;

    let now = Utc::now().to_rfc3339();
    let meta = DbVersionMeta {
        app_version: current_version,
        previous_app_version: existing.map(|m| m.app_version),
        schema_migrations,
        last_upgraded_at: now.clone(),
        legacy_units_sanitized: res.rows_affected(),
    };
    let meta_json = serde_json::to_string(&meta)
        .map_err(|err| AppError::Config(format!("failed to serialize db version metadata: {err}")))?;

    sqlx::query(
        "INSERT INTO app_settings (key, value_json, updated_at) \
         VALUES (?, ?, ?) \
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(DB_VERSION_META_KEY)
    .bind(meta_json)
    .bind(now)
    .execute(pool)
    .await?;

    Ok(())
}

fn ensure_parent_dir(file_path: &Path) -> AppResult<()> {
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|err| {
                AppError::Database(format!("failed to create sqlite directory: {err}"))
            })?;
        }
    }
    Ok(())
}

/// Opens a strictly read-only SQLite pool (`PRAGMA query_only = ON`, `trusted_schema = OFF`,
/// bounded `busy_timeout`) for the Quick Query / Numbers Agent (Tamil & SQL) sandbox.
pub async fn connect_sqlite_readonly(url: &str, cfg: &DatabaseConfig) -> AppResult<SqlitePool> {
    let base_options = if url.starts_with("sqlite:") {
        SqliteConnectOptions::from_str(url)?
    } else {
        SqliteConnectOptions::new().filename(Path::new(url))
    };
    let options = base_options
        .read_only(true)
        .busy_timeout(Duration::from_millis(cfg.read_only_query_timeout_ms.max(250)))
        .pragma("query_only", "ON")
        .pragma("trusted_schema", "OFF");

    let pool = SqlitePoolOptions::new()
        .max_connections(2)
        .connect_with(options)
        .await?;

    Ok(pool)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::DbDriver;

    fn sqlite_cfg(sqlite_path: String) -> DatabaseConfig {
        DatabaseConfig {
            driver: DbDriver::Sqlite,
            sqlite_path,
            postgres_url_env: "DATABASE_URL".to_string(),
            max_connections: 1,
            read_only_query_timeout_ms: 3000,
            read_only_max_rows: 200,
        }
    }

    #[tokio::test]
    async fn connects_paths_with_spaces_percent_and_sqlite_urls() {
        let root = std::env::temp_dir().join(format!("billing-sqlite-{}", std::process::id()));
        let spaced = root.join("Desktop Billing Data 100%").join("data").join("billing.db");
        let pool = connect_sqlite(&sqlite_cfg(spaced.to_string_lossy().into_owned()))
            .await
            .expect("filesystem path with spaces and percent should open");
        assert!(spaced.is_file());
        pool.close().await;

        let url_db = root.join("explicit").join("billing.db");
        let url = format!("sqlite://{}?mode=rwc", url_db.display());
        let pool = connect_sqlite(&sqlite_cfg(url))
            .await
            .expect("explicit sqlite URL with query params should open");
        assert!(url_db.is_file());
        let meta = read_db_version_meta(&pool)
            .await
            .expect("db version metadata should be recorded on connect");
        assert_eq!(meta.app_version, env!("CARGO_PKG_VERSION"));
        assert!(meta.schema_migrations >= 6);
        pool.close().await;

        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn version_upgrade_hygiene_sanitizes_legacy_numeric_units() {
        let pool = connect_sqlite(&sqlite_cfg(":memory:".to_string()))
            .await
            .expect("in-memory sqlite should open");

        // Simulate a legacy pre-0.3.1 product row with numeric unit '20' and stale db version
        sqlx::query(
            "INSERT INTO products (id, sku, name, unit, unit_price_minor, tax_rate_bps, reorder_level, created_at) \
             VALUES ('p-legacy', 'LEG-20', 'Legacy Wire', '20', 15000, 1800, 5, '2025-01-01T00:00:00Z')",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("UPDATE app_settings SET value_json = '{\"appVersion\":\"0.1.0\",\"previousAppVersion\":null,\"schemaMigrations\":1,\"lastUpgradedAt\":\"2025-01-01T00:00:00Z\",\"legacyUnitsSanitized\":0}' WHERE key = ?")
            .bind(DB_VERSION_META_KEY)
            .execute(&pool)
            .await
            .unwrap();

        sync_db_app_version_and_hygiene(&pool).await.unwrap();

        let unit: String = sqlx::query("SELECT unit FROM products WHERE id = 'p-legacy'")
            .fetch_one(&pool)
            .await
            .unwrap()
            .get(0);
        assert_eq!(unit, "pcs");

        let meta = read_db_version_meta(&pool).await.unwrap();
        assert_eq!(meta.previous_app_version.as_deref(), Some("0.1.0"));
        assert_eq!(meta.app_version, env!("CARGO_PKG_VERSION"));
        assert_eq!(meta.legacy_units_sanitized, 1);
    }
}
