use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;

use crate::config::DatabaseConfig;
use crate::error::{AppError, AppResult};

pub async fn connect_postgres(cfg: &DatabaseConfig) -> AppResult<PgPool> {
    let url = std::env::var(&cfg.postgres_url_env).map_err(|_| {
        AppError::Config(format!(
            "missing Postgres connection env var: {}",
            cfg.postgres_url_env
        ))
    })?;

    if url.trim().is_empty() {
        return Err(AppError::Config(format!(
            "empty Postgres connection env var: {}",
            cfg.postgres_url_env
        )));
    }

    let pool = PgPoolOptions::new()
        .max_connections(cfg.max_connections.max(1))
        .connect(&url)
        .await?;

    Ok(pool)
}
