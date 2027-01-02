pub mod commands;
pub mod config;
pub mod db;
pub mod domain;
pub mod error;
pub mod services;

pub use commands::AppState;
pub use config::{AppConfig, DatabaseConfig, DbDriver};
pub use db::DbPool;
pub use error::{AppError, AppResult};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(all(windows, not(debug_assertions)))]
    let cfg = AppConfig::load_windows_install().expect("failed to load Windows billing settings");
    #[cfg(not(all(windows, not(debug_assertions))))]
    let cfg = {
        let _ = dotenvy::dotenv();
        AppConfig::load_default().expect("failed to load config/app.config.json")
    };
    let pool = tauri::async_runtime::block_on(DbPool::connect(&cfg.database))
        .expect("failed to initialize database pool");
    let _ = tauri::async_runtime::block_on(services::auth::seed_from_env(&pool));

    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                // Register signed desktop updater when pubkey/endpoints are configured;
                // falls back gracefully in unsigned/dev builds without panicking.
                if let Err(err) = app
                    .handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())
                {
                    eprintln!("desktop updater inactive (configure plugins.updater.pubkey): {err}");
                }
            }
            Ok(())
        })
        .manage(AppState {
            db: pool,
            db_path: cfg.database.sqlite_path.clone(),
            guard: services::request_guard::RequestGuard::new(),
        })
        .invoke_handler(tauri::generate_handler![
            commands::health_check,
            commands::create_product,
            commands::update_product,
            commands::list_products,
            commands::list_stock_movements,
            commands::list_all_stock_movements,
            commands::adjust_stock,
            commands::get_tax_settings,
            commands::save_tax_settings,
            commands::get_notification_settings,
            commands::save_notification_settings,
            commands::create_party,
            commands::list_parties,
            commands::list_party_balances,
            commands::list_party_ledger,
            commands::list_all_ledger_entries,
            commands::record_payment,
            commands::record_supplier_bill,
            commands::create_invoice,
            commands::list_invoices,
            commands::reverse_invoice,
            commands::check_local_ai_environment,
            commands::pull_ollama_model,
            commands::generate_local_ai_insight,
            commands::run_readonly_agent_query,
            commands::extract_image_text,
            commands::auth_status,
            commands::login_with_otp,
            commands::logout,
            commands::list_users,
            commands::create_user,
            commands::issue_otp_for_user,
            commands::soft_delete_product,
            commands::soft_delete_party,
            commands::list_system_printers,
            commands::print_raw_receipt,
            commands::sqlite_health_report,
            commands::create_sqlite_backup,
            commands::optimize_sqlite_db,
            commands::write_excel_fallback_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::Row;

    fn memory_db_config() -> DatabaseConfig {
        DatabaseConfig {
            driver: DbDriver::Sqlite,
            sqlite_path: ":memory:".to_string(),
            postgres_url_env: "DATABASE_URL".to_string(),
            max_connections: 1,
            read_only_query_timeout_ms: 3000,
            read_only_max_rows: 200,
        }
    }

    #[test]
    fn loads_default_app_config() {
        let cfg = AppConfig::load_default().expect("default config should load");
        assert_eq!(cfg.database.driver, DbDriver::Sqlite);
        assert!(cfg.database.read_only_max_rows > 0);
    }

    #[tokio::test]
    async fn sqlite_migrations_enforce_foreign_keys_and_append_only_triggers() {
        let cfg = memory_db_config();
        let db = DbPool::connect(&cfg)
            .await
            .expect("in-memory sqlite should migrate");
        db.ping().await.expect("db ping should succeed");

        let DbPool::Sqlite(pool) = db else {
            panic!("expected sqlite pool");
        };

        let fk: i64 = sqlx::query("PRAGMA foreign_keys")
            .fetch_one(&pool)
            .await
            .expect("pragma query should succeed")
            .get(0);
        assert_eq!(fk, 1, "PRAGMA foreign_keys must be enabled");

        // Verify append-only trigger blocks DELETE on ledger_entries
        sqlx::query(
            "INSERT INTO parties (id, name, party_type, created_at) VALUES ('p1', 'Test', 'customer', '2026-01-01T00:00:00Z')",
        )
        .execute(&pool)
        .await
        .expect("insert party");

        sqlx::query(
            "INSERT INTO ledger_entries (id, party_id, debit_minor, credit_minor, running_balance_minor, ref_type, ref_id, created_at) \
             VALUES ('l1', 'p1', 1000, 0, 1000, 'invoice', 'i1', '2026-01-01T00:00:00Z')",
        )
        .execute(&pool)
        .await
        .expect("insert ledger entry");

        let delete_res = sqlx::query("DELETE FROM ledger_entries WHERE id = 'l1'")
            .execute(&pool)
            .await;
        assert!(delete_res.is_err(), "hard delete on ledger_entries must fail");
    }

    #[test]
    fn database_errors_are_sanitized_on_serialization() {
        let err = AppError::Database("SQLite constraint at /secret/path/billing.db".to_string());
        let json = serde_json::to_string(&err).expect("serialize error");
        assert!(json.contains("DATABASE_ERROR"));
        assert!(!json.contains("/secret/path"));
    }
}
