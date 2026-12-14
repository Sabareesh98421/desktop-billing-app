use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::SqlitePool;

use crate::config::DatabaseConfig;
use crate::error::{AppError, AppResult};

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
    let url = if is_memory {
        "sqlite::memory:".to_string()
    } else {
        std::env::var("DATABASE_URL")
            .ok()
            .filter(|v| v.starts_with("sqlite:"))
            .unwrap_or_else(|| format!("sqlite://{}?mode=rwc", cfg.sqlite_path))
    };

    if let Some(file_path) = extract_sqlite_file_path(&url) {
        if let Some(parent) = Path::new(file_path).parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|err| {
                    AppError::Database(format!("failed to create sqlite directory: {err}"))
                })?;
            }
        }
    }

    let options = SqliteConnectOptions::from_str(&url)?
        .create_if_missing(true)
        .foreign_keys(true)
        .pragma("recursive_triggers", "ON")
        .journal_mode(SqliteJournalMode::Wal);

    let max_conns = if is_memory || url.contains(":memory:") {
        1
    } else {
        cfg.max_connections.max(1)
    };

    let pool = SqlitePoolOptions::new()
        .max_connections(max_conns)
        .connect_with(options)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

/// Opens a strictly read-only SQLite pool (`PRAGMA query_only = ON`, `trusted_schema = OFF`,
/// bounded `busy_timeout`) for the Quick Query / Numbers Agent (Tamil & SQL) sandbox.
pub async fn connect_sqlite_readonly(url: &str, cfg: &DatabaseConfig) -> AppResult<SqlitePool> {
    let options = SqliteConnectOptions::from_str(url)?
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
