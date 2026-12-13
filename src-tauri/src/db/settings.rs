use chrono::Utc;
use sqlx::{Row, SqlitePool};

use super::DbPool;
use crate::domain::{NotificationSettings, TaxSettings};
use crate::error::{AppError, AppResult};

const TAX_SETTINGS_KEY: &str = "tax_settings";
const NOTIFICATION_SETTINGS_KEY: &str = "notification_settings";

impl DbPool {
    pub(crate) async fn load_tax_settings(&self) -> AppResult<Option<TaxSettings>> {
        let pool = self.sqlite_pool()?;
        let row = sqlx::query("SELECT value_json FROM app_settings WHERE key = ?")
            .bind(TAX_SETTINGS_KEY)
            .fetch_optional(pool)
            .await?;

        let Some(row) = row else {
            return Ok(None);
        };

        let raw: String = row.try_get("value_json")?;
        let parsed: TaxSettings = serde_json::from_str(&raw)
            .map_err(|err| AppError::Config(format!("invalid stored tax settings: {err}")))?;
        Ok(Some(parsed))
    }

    pub(crate) async fn upsert_tax_settings(&self, settings: &TaxSettings) -> AppResult<()> {
        let pool = self.sqlite_pool()?;
        let value_json = serde_json::to_string(settings)
            .map_err(|err| AppError::Config(format!("failed to serialize tax settings: {err}")))?;

        sqlx::query(
            "INSERT INTO app_settings (key, value_json, updated_at) \
             VALUES (?, ?, ?) \
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        )
        .bind(TAX_SETTINGS_KEY)
        .bind(value_json)
        .bind(Utc::now().to_rfc3339())
        .execute(pool)
        .await?;

        Ok(())
    }

    pub(crate) async fn load_notification_settings(&self) -> AppResult<Option<NotificationSettings>> {
        let pool = self.sqlite_pool()?;
        let row = sqlx::query("SELECT value_json FROM app_settings WHERE key = ?")
            .bind(NOTIFICATION_SETTINGS_KEY)
            .fetch_optional(pool)
            .await?;

        let Some(row) = row else {
            return Ok(None);
        };

        let raw: String = row.try_get("value_json")?;
        let parsed: NotificationSettings = serde_json::from_str(&raw).map_err(|err| {
            AppError::Config(format!("invalid stored notification settings: {err}"))
        })?;
        Ok(Some(parsed))
    }

    pub(crate) async fn upsert_notification_settings(
        &self,
        settings: &NotificationSettings,
    ) -> AppResult<()> {
        let pool = self.sqlite_pool()?;
        let value_json = serde_json::to_string(settings).map_err(|err| {
            AppError::Config(format!("failed to serialize notification settings: {err}"))
        })?;

        sqlx::query(
            "INSERT INTO app_settings (key, value_json, updated_at) \
             VALUES (?, ?, ?) \
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        )
        .bind(NOTIFICATION_SETTINGS_KEY)
        .bind(value_json)
        .bind(Utc::now().to_rfc3339())
        .execute(pool)
        .await?;

        Ok(())
    }

    pub(crate) fn sqlite_pool(&self) -> AppResult<&SqlitePool> {
        match self {
            Self::Sqlite(pool) => Ok(pool),
            Self::Postgres(_) => Err(AppError::Config(
                "Phase 1 offline operations require SQLite driver".to_string(),
            )),
        }
    }
}
