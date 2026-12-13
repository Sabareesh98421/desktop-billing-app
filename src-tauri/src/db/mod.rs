pub(crate) mod auth;
mod billing;
mod inventory;
pub mod postgres;
mod settings;
pub mod sqlite;

use sqlx::{PgPool, SqlitePool};

use crate::config::{DatabaseConfig, DbDriver};
use crate::error::AppResult;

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
