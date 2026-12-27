use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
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
    Ok(pool)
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
        pool.close().await;

        std::fs::remove_dir_all(root).unwrap();
    }
}
