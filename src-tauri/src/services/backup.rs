use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::Serialize;
use sqlx::Row;

use crate::db::DbPool;
use crate::error::{AppError, AppResult};
use crate::services::ocr::decode_base64;

const MAX_ROLLING_BACKUPS: usize = 7;
const MAX_EXCEL_FALLBACK_BYTES: usize = 25 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqliteHealthReport {
    pub status: String,
    pub integrity_ok: bool,
    pub integrity_detail: String,
    pub journal_mode: String,
    pub app_version: String,
    pub db_app_version: String,
    pub schema_migration_count: i64,
    pub last_upgraded_at: Option<String>,
    pub db_path: String,
    pub db_size_bytes: u64,
    pub product_count: i64,
    pub invoice_count: i64,
    pub party_count: i64,
    pub stock_movement_count: i64,
    pub ledger_entry_count: i64,
    pub backup_dir: String,
    pub backup_count: usize,
    pub last_backup_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub backup_path: String,
    pub size_bytes: u64,
    pub created_at: String,
    pub kept_backups: usize,
}

fn resolve_data_dir(db_path: &str) -> PathBuf {
    let stripped = db_path
        .strip_prefix("sqlite://")
        .or_else(|| db_path.strip_prefix("sqlite:"))
        .unwrap_or(db_path);
    let clean = stripped.split('?').next().unwrap_or(stripped);
    if clean.is_empty() || clean == ":memory:" {
        return std::env::temp_dir().join("desktop-billing-offline");
    }
    Path::new(clean)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn list_sorted_backups(backup_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(backup_dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("billing-") && n.ends_with(".db"))
        })
        .collect();
    files.sort();
    files
}

pub async fn get_sqlite_health_report(db: &DbPool, db_path: &str) -> AppResult<SqliteHealthReport> {
    let DbPool::Sqlite(pool) = db else {
        return Err(AppError::Config(
            "SQLite health diagnostics apply only to offline SQLite mode".to_string(),
        ));
    };

    let quick_check: String = sqlx::query("PRAGMA quick_check")
        .fetch_one(pool)
        .await?
        .get(0);
    let integrity_ok = quick_check.eq_ignore_ascii_case("ok");

    let journal_mode: String = sqlx::query("PRAGMA journal_mode")
        .fetch_one(pool)
        .await?
        .get(0);

    let product_count: i64 =
        sqlx::query("SELECT COUNT(*) FROM products WHERE deleted_at IS NULL")
            .fetch_one(pool)
            .await?
            .get(0);
    let invoice_count: i64 =
        sqlx::query("SELECT COUNT(*) FROM invoices WHERE deleted_at IS NULL")
            .fetch_one(pool)
            .await?
            .get(0);
    let party_count: i64 = sqlx::query("SELECT COUNT(*) FROM parties WHERE deleted_at IS NULL")
        .fetch_one(pool)
        .await?
        .get(0);
    let stock_movement_count: i64 =
        sqlx::query("SELECT COUNT(*) FROM stock_movements WHERE deleted_at IS NULL")
            .fetch_one(pool)
            .await?
            .get(0);
    let ledger_entry_count: i64 =
        sqlx::query("SELECT COUNT(*) FROM ledger_entries WHERE deleted_at IS NULL")
            .fetch_one(pool)
            .await?
            .get(0);

    let db_size_bytes = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);
    let backup_dir = resolve_data_dir(db_path).join("backups");
    let backups = list_sorted_backups(&backup_dir);
    let last_backup_path = backups.last().map(|p| p.to_string_lossy().into_owned());
    let version_meta = crate::db::sqlite::read_db_version_meta(pool).await;
    let schema_migration_count: i64 = sqlx::query("SELECT COUNT(*) FROM _sqlx_migrations")
        .fetch_one(pool)
        .await
        .map(|r| r.get(0))
        .unwrap_or(0);

    Ok(SqliteHealthReport {
        status: if integrity_ok {
            "healthy".to_string()
        } else {
            "degraded".to_string()
        },
        integrity_ok,
        integrity_detail: quick_check,
        journal_mode,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        db_app_version: version_meta
            .as_ref()
            .map(|m| m.app_version.clone())
            .unwrap_or_else(|| "legacy".to_string()),
        schema_migration_count,
        last_upgraded_at: version_meta.map(|m| m.last_upgraded_at),
        db_path: db_path.to_string(),
        db_size_bytes,
        product_count,
        invoice_count,
        party_count,
        stock_movement_count,
        ledger_entry_count,
        backup_dir: backup_dir.to_string_lossy().into_owned(),
        backup_count: backups.len(),
        last_backup_path,
    })
}

/// Creates a consistent, live online SQLite snapshot via `VACUUM INTO` and keeps
/// the most recent 7 rolling backups so local disk space stays bounded.
pub async fn create_sqlite_backup(db: &DbPool, db_path: &str) -> AppResult<BackupResult> {
    let DbPool::Sqlite(pool) = db else {
        return Err(AppError::Config(
            "Online SQLite backup requires SQLite mode".to_string(),
        ));
    };

    let backup_dir = resolve_data_dir(db_path).join("backups");
    std::fs::create_dir_all(&backup_dir).map_err(|err| {
        AppError::Database(format!("failed to create backup directory: {err}"))
    })?;

    let now = Utc::now();
    let filename = format!(
        "billing-{}-{}.db",
        now.format("%Y%m%d-%H%M%S"),
        &uuid::Uuid::new_v4().to_string()[..6]
    );
    let target = backup_dir.join(filename);
    let target_str = target.to_string_lossy().into_owned();

    sqlx::query("VACUUM INTO ?")
        .bind(&target_str)
        .execute(pool)
        .await?;

    let mut backups = list_sorted_backups(&backup_dir);
    while backups.len() > MAX_ROLLING_BACKUPS {
        let oldest = backups.remove(0);
        let _ = std::fs::remove_file(oldest);
    }

    let size_bytes = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
    Ok(BackupResult {
        backup_path: target_str,
        size_bytes,
        created_at: now.to_rfc3339(),
        kept_backups: backups.len(),
    })
}

/// Truncates WAL and refreshes SQLite query planner statistics for long-term offline scaling.
pub async fn optimize_sqlite_db(db: &DbPool) -> AppResult<String> {
    let DbPool::Sqlite(pool) = db else {
        return Err(AppError::Config(
            "SQLite optimization requires SQLite mode".to_string(),
        ));
    };
    sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
        .execute(pool)
        .await?;
    sqlx::query("PRAGMA optimize").execute(pool).await?;
    Ok("SQLite WAL checkpointed and query indexes optimized.".to_string())
}

/// Writes a neat Excel (`.xlsx`) fallback workbook into `<data_dir>/excel-fallback/`
/// so a human-readable spreadsheet mirror always exists on local disk alongside SQLite.
pub fn write_excel_fallback_file(
    db_path: &str,
    filename: &str,
    xlsx_base64: &str,
) -> AppResult<String> {
    let clean_name = filename.trim();
    if clean_name.is_empty()
        || clean_name.len() > 120
        || !clean_name.ends_with(".xlsx")
        || clean_name.contains('/')
        || clean_name.contains('\\')
        || clean_name.contains("..")
    {
        return Err(AppError::Validation(
            "Invalid Excel fallback filename".to_string(),
        ));
    }

    let bytes = decode_base64(xlsx_base64)
        .map_err(|_| AppError::Validation("Invalid base64 Excel payload".to_string()))?;
    if bytes.len() < 4 || &bytes[0..4] != b"PK\x03\x04" {
        return Err(AppError::Validation(
            "Excel fallback payload is not a valid .xlsx workbook".to_string(),
        ));
    }
    if bytes.len() > MAX_EXCEL_FALLBACK_BYTES {
        return Err(AppError::Validation(
            "Excel fallback file exceeds 25 MB limit".to_string(),
        ));
    }

    let fallback_dir = resolve_data_dir(db_path).join("excel-fallback");
    std::fs::create_dir_all(&fallback_dir).map_err(|err| {
        AppError::Config(format!("failed to create excel-fallback directory: {err}"))
    })?;
    let target = fallback_dir.join(clean_name);
    std::fs::write(&target, &bytes).map_err(|err| {
        AppError::Config(format!("failed to write Excel fallback workbook: {err}"))
    })?;

    Ok(target.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{DatabaseConfig, DbDriver};

    #[tokio::test]
    async fn sqlite_health_backup_optimize_and_excel_fallback_work_offline() {
        let root = std::env::temp_dir().join(format!(
            "billing-resilience-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let db_file = root.join("billing.db");
        let db_path = db_file.to_string_lossy().into_owned();

        let db = DbPool::connect(&DatabaseConfig {
            driver: DbDriver::Sqlite,
            sqlite_path: db_path.clone(),
            postgres_url_env: "DATABASE_URL".to_string(),
            max_connections: 2,
            read_only_query_timeout_ms: 3000,
            read_only_max_rows: 200,
        })
        .await
        .expect("sqlite should open with scaling pragmas");

        let report = get_sqlite_health_report(&db, &db_path).await.unwrap();
        assert!(report.integrity_ok);
        assert_eq!(report.status, "healthy");
        assert_eq!(report.journal_mode.to_ascii_lowercase(), "wal");

        let backup = create_sqlite_backup(&db, &db_path).await.unwrap();
        assert!(Path::new(&backup.backup_path).is_file());
        assert!(backup.size_bytes > 0);
        assert_eq!(backup.kept_backups, 1);

        let opt = optimize_sqlite_db(&db).await.unwrap();
        assert!(opt.contains("optimized"));

        // Reject path traversal & non-xlsx payload
        assert!(write_excel_fallback_file(&db_path, "../evil.xlsx", "UEsDBA==").is_err());
        assert!(write_excel_fallback_file(&db_path, "bad.txt", "UEsDBA==").is_err());
        // Valid PK\x03\x04 base64 ("UEsDBA==")
        let xlsx_path =
            write_excel_fallback_file(&db_path, "svp-fallback.xlsx", "UEsDBA==").unwrap();
        assert!(Path::new(&xlsx_path).is_file());

        if let DbPool::Sqlite(pool) = db {
            pool.close().await;
            drop(pool);
        }
        let _ = std::fs::remove_dir_all(root);
    }
}
