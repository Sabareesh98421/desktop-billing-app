pub(crate) mod auth;
mod billing;
mod inventory;
pub mod postgres;
mod settings;
pub mod sqlite;

use sqlx::{PgPool, Row, SqlitePool};

use crate::config::{DatabaseConfig, DbDriver};
use crate::error::{AppError, AppResult};

/// Config-swappable database pool boundary (SQLite offline cache vs Postgres server).
#[derive(Clone)]
pub enum DbPool {
    Sqlite(SqlitePool),
    Postgres(PgPool),
}

impl DbPool {
    pub async fn connect(cfg: &DatabaseConfig) -> AppResult<Self> {
        match cfg.driver {
            DbDriver::Sqlite => Ok(Self::Sqlite(sqlite::connect_sqlite(cfg).await?)),
            DbDriver::Postgres => Ok(Self::Postgres(postgres::connect_postgres(cfg).await?)),
        }
    }

    pub fn driver_name(&self) -> &'static str {
        match self {
            Self::Sqlite(_) => "sqlite",
            Self::Postgres(_) => "postgres",
        }
    }

    pub async fn connect_sqlite_readonly(&self) -> AppResult<SqlitePool> {
        let Self::Sqlite(pool) = self else {
            return Err(AppError::Validation(
                "Read-only SQL agent requires a local SQLite workspace.".to_string(),
            ));
        };
        let rows = sqlx::query("PRAGMA database_list").fetch_all(pool).await?;
        let file = rows
            .into_iter()
            .find(|r| r.try_get::<String, _>("name").ok().as_deref() == Some("main"))
            .and_then(|r| r.try_get::<String, _>("file").ok())
            .unwrap_or_default();
        if file.is_empty() {
            return Err(AppError::Validation(
                "Read-only SQL agent requires a file-backed SQLite database.".to_string(),
            ));
        }
        let cfg = DatabaseConfig {
            driver: DbDriver::Sqlite,
            sqlite_path: file.clone(),
            postgres_url_env: String::new(),
            max_connections: 2,
            read_only_query_timeout_ms: 3000,
            read_only_max_rows: 100,
        };
        sqlite::connect_sqlite_readonly(&file, &cfg).await
    }

    pub async fn ping(&self) -> AppResult<()> {
        match self {
            Self::Sqlite(pool) => {
                sqlx::query("SELECT 1").execute(pool).await?;
            }
            Self::Postgres(pool) => {
                sqlx::query("SELECT 1").execute(pool).await?;
            }
        }
        Ok(())
    }
}
