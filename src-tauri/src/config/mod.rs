use std::path::Path;

use serde::Deserialize;

use crate::error::{AppError, AppResult};

#[cfg(any(test, all(windows, not(debug_assertions))))]
mod windows;

const EMBEDDED_DEFAULT_CONFIG: &str = include_str!("../../../config/app.config.json");

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DbDriver {
    Sqlite,
    Postgres,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSection {
    pub name: String,
    pub mode: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseConfig {
    pub driver: DbDriver,
    pub sqlite_path: String,
    pub postgres_url_env: String,
    pub max_connections: u32,
    pub read_only_query_timeout_ms: u64,
    pub read_only_max_rows: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub app: AppSection,
    pub database: DatabaseConfig,
}

impl AppConfig {
    pub fn from_json_str(raw: &str) -> AppResult<Self> {
        let mut cfg: Self = serde_json::from_str(raw)
            .map_err(|err| AppError::Config(format!("invalid config JSON: {err}")))?;

        if let Ok(driver_override) = std::env::var("APP_DB_DRIVER") {
            cfg.database.driver = match driver_override.trim().to_ascii_lowercase().as_str() {
                "sqlite" => DbDriver::Sqlite,
                "postgres" => DbDriver::Postgres,
                other => {
                    return Err(AppError::Config(format!(
                        "unsupported APP_DB_DRIVER: {other}"
                    )))
                }
            };
        }

        Ok(cfg)
    }

    pub fn load_from_path(path: &Path) -> AppResult<Self> {
        let raw = std::fs::read_to_string(path)
            .map_err(|err| AppError::Config(format!("failed to read {}: {err}", path.display())))?;
        Self::from_json_str(&raw)
    }

    /// Loads external `config/app.config.json` if present, otherwise falls back
    /// to the compiled-in default config so packaged MSI/NSIS installs never panic.
    pub fn load_default() -> AppResult<Self> {
        let candidates = [
            Path::new("config/app.config.json"),
            Path::new("../config/app.config.json"),
        ];

        for candidate in candidates {
            if candidate.exists() {
                return Self::load_from_path(candidate);
            }
        }

        Self::from_json_str(EMBEDDED_DEFAULT_CONFIG)
    }
}
