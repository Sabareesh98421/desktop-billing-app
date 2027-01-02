use std::time::Duration;

use tauri::State;

use crate::db::DbPool;
use crate::domain::{
    AuthSession, AuthStatus, AuthUser, HealthStatus, Invoice, IssuedOtp, LedgerEntry, NewInvoice,
    NewParty, NewPayment, NewProduct, NewSupplierBill, NewUser, NotificationSettings, Party,
    PartyBalance, Payment, Product, StockAdjustment, StockMovement, TaxSettings, UpdateProduct,
};
use crate::error::AppResult;
use crate::services::request_guard::{IdempotencyGuard, RateBucket, RequestGuard};
use crate::services::{agent_sql, ai, auth, backup, billing, inventory, ocr, printer, settings};

const IDEMPOTENCY_TTL: Duration = Duration::from_secs(30);
const MAX_HEAVY_CONCURRENCY: usize = 2;

pub struct AppState {
    pub db: DbPool,
    pub db_path: String,
    pub guard: RequestGuard,
}

fn claim_write_idempotency<'a>(
    guard: &'a RequestGuard,
    command: &str,
    idempotency_key: Option<&str>,
) -> AppResult<Option<IdempotencyGuard<'a>>> {
    match idempotency_key {
        Some(key) => Ok(Some(guard.claim_idempotency(command, key, IDEMPOTENCY_TTL)?)),
        None => Ok(None),
    }
}

fn commit_if_ok<T>(result: &AppResult<T>, guard: Option<IdempotencyGuard<'_>>) {
    if result.is_ok() {
        if let Some(tok) = guard {
            tok.commit();
        }
    }
}

fn normalized_mobile_key(mobile: &str) -> String {
    auth::normalize_mobile(mobile).unwrap_or_else(|_| "invalid".to_string())
}

#[tauri::command]
pub async fn health_check(state: State<'_, AppState>) -> AppResult<HealthStatus> {
    state.db.ping().await?;

    Ok(HealthStatus {
        status: "ok".to_string(),
        db_driver: state.db.driver_name().to_string(),
        schema_ready: matches!(state.db, DbPool::Sqlite(_)),
    })
}

#[tauri::command]
pub async fn create_product(
    state: State<'_, AppState>,
    input: NewProduct,
    idempotency_key: Option<String>,
) -> AppResult<Product> {
    state.guard.check_rate_limit(RateBucket::StandardWrite, "create_product")?;
    auth::ensure_authenticated(&state.db).await?;
    let idem = claim_write_idempotency(&state.guard, "create_product", idempotency_key.as_deref())?;
    let res = inventory::create_product(&state.db, input).await;
    commit_if_ok(&res, idem);
    res
}

#[tauri::command]
pub async fn update_product(
    state: State<'_, AppState>,
    input: UpdateProduct,
    idempotency_key: Option<String>,
) -> AppResult<Product> {
    state.guard.check_rate_limit(RateBucket::StandardWrite, "update_product")?;
    auth::ensure_authenticated(&state.db).await?;
    let idem = claim_write_idempotency(&state.guard, "update_product", idempotency_key.as_deref())?;
    let res = inventory::update_product(&state.db, input).await;
    commit_if_ok(&res, idem);
    res
}

#[tauri::command]
pub async fn list_products(state: State<'_, AppState>) -> AppResult<Vec<Product>> {
    inventory::list_products(&state.db).await
}

#[tauri::command]
pub async fn list_stock_movements(
    state: State<'_, AppState>,
    product_id: String,
) -> AppResult<Vec<StockMovement>> {
    inventory::list_stock_movements(&state.db, &product_id).await
}

#[tauri::command]
pub async fn list_all_stock_movements(state: State<'_, AppState>) -> AppResult<Vec<StockMovement>> {
    inventory::list_all_stock_movements(&state.db).await
}

#[tauri::command]
pub async fn adjust_stock(
    state: State<'_, AppState>,
    input: StockAdjustment,
    idempotency_key: Option<String>,
) -> AppResult<Product> {
    state.guard.check_rate_limit(RateBucket::StandardWrite, "adjust_stock")?;
    auth::ensure_authenticated(&state.db).await?;
    let idem = claim_write_idempotency(&state.guard, "adjust_stock", idempotency_key.as_deref())?;
    let res = inventory::adjust_stock_with_metadata(&state.db, input).await;
    commit_if_ok(&res, idem);
    res
}

#[tauri::command]
pub async fn get_tax_settings(state: State<'_, AppState>) -> AppResult<TaxSettings> {
    settings::get_tax_settings(&state.db).await
}

#[tauri::command]
pub async fn save_tax_settings(
    state: State<'_, AppState>,
    input: TaxSettings,
) -> AppResult<TaxSettings> {
    auth::ensure_not_safe_mode(&state.db, "Updating tax settings").await?;
    settings::save_tax_settings(&state.db, input).await
}

#[tauri::command]
pub async fn get_notification_settings(
    state: State<'_, AppState>,
) -> AppResult<NotificationSettings> {
    settings::get_notification_settings(&state.db).await
}

#[tauri::command]
pub async fn save_notification_settings(
    state: State<'_, AppState>,
    input: NotificationSettings,
) -> AppResult<NotificationSettings> {
    auth::ensure_not_safe_mode(&state.db, "Updating alert settings").await?;
    settings::save_notification_settings(&state.db, input).await
}

#[tauri::command]
pub async fn create_party(state: State<'_, AppState>, input: NewParty) -> AppResult<Party> {
    auth::ensure_authenticated(&state.db).await?;
    billing::create_party(&state.db, input).await
}

#[tauri::command]
pub async fn list_parties(state: State<'_, AppState>) -> AppResult<Vec<Party>> {
    billing::list_parties(&state.db).await
}

#[tauri::command]
pub async fn list_party_balances(state: State<'_, AppState>) -> AppResult<Vec<PartyBalance>> {
    billing::list_party_balances(&state.db).await
}

#[tauri::command]
pub async fn list_party_ledger(
    state: State<'_, AppState>,
    party_id: String,
) -> AppResult<Vec<LedgerEntry>> {
    billing::list_party_ledger(&state.db, &party_id).await
}

#[tauri::command]
pub async fn list_all_ledger_entries(state: State<'_, AppState>) -> AppResult<Vec<LedgerEntry>> {
    billing::list_all_ledger_entries(&state.db).await
}

#[tauri::command]
pub async fn record_payment(
    state: State<'_, AppState>,
    input: NewPayment,
    idempotency_key: Option<String>,
) -> AppResult<Payment> {
    state.guard.check_rate_limit(RateBucket::StandardWrite, "record_payment")?;
    auth::ensure_authenticated(&state.db).await?;
    let idem = claim_write_idempotency(&state.guard, "record_payment", idempotency_key.as_deref())?;
    let res = billing::record_payment(&state.db, input).await;
    commit_if_ok(&res, idem);
    res
}

#[tauri::command]
pub async fn record_supplier_bill(
    state: State<'_, AppState>,
    input: NewSupplierBill,
    idempotency_key: Option<String>,
) -> AppResult<LedgerEntry> {
    state.guard.check_rate_limit(RateBucket::StandardWrite, "record_supplier_bill")?;
    auth::ensure_authenticated(&state.db).await?;
    let idem = claim_write_idempotency(&state.guard, "record_supplier_bill", idempotency_key.as_deref())?;
    let res = billing::record_supplier_bill(&state.db, input).await;
    commit_if_ok(&res, idem);
    res
}

#[tauri::command]
pub async fn create_invoice(
    state: State<'_, AppState>,
    input: NewInvoice,
    idempotency_key: Option<String>,
) -> AppResult<Invoice> {
    state.guard.check_rate_limit(RateBucket::StandardWrite, "create_invoice")?;
    auth::ensure_authenticated(&state.db).await?;
    let idem = claim_write_idempotency(&state.guard, "create_invoice", idempotency_key.as_deref())?;
    let res = billing::create_invoice(&state.db, input).await;
    commit_if_ok(&res, idem);
    res
}

#[tauri::command]
pub async fn list_invoices(state: State<'_, AppState>) -> AppResult<Vec<Invoice>> {
    billing::list_invoices(&state.db).await
}

#[tauri::command]
pub async fn reverse_invoice(
    state: State<'_, AppState>,
    invoice_id: String,
    idempotency_key: Option<String>,
) -> AppResult<Invoice> {
    state.guard.check_rate_limit(RateBucket::StandardWrite, "reverse_invoice")?;
    let idem = claim_write_idempotency(&state.guard, "reverse_invoice", idempotency_key.as_deref())?;
    let res = billing::reverse_invoice(&state.db, &invoice_id).await;
    commit_if_ok(&res, idem);
    res
}

#[tauri::command]
pub async fn check_local_ai_environment() -> AppResult<ai::LocalAiEnvironment> {
    tauri::async_runtime::spawn_blocking(ai::check_local_ai_environment)
        .await
        .map_err(|_| crate::error::AppError::Config("system check failed".to_string()))
}

#[tauri::command]
pub async fn pull_ollama_model(state: State<'_, AppState>, model: String) -> AppResult<String> {
    state.guard.check_rate_limit(RateBucket::HeavyCompute, "pull_ollama_model")?;
    let _slot = state.guard.acquire_heavy_slot(MAX_HEAVY_CONCURRENCY)?;
    auth::ensure_not_safe_mode(&state.db, "Downloading local AI models").await?;
    tauri::async_runtime::spawn_blocking(move || ai::pull_ollama_model(&model))
        .await
        .map_err(|_| crate::error::AppError::Config("model download task failed".to_string()))?
}

#[tauri::command]
pub async fn generate_local_ai_insight(
    state: State<'_, AppState>,
    model: String,
    prompt: String,
) -> AppResult<ai::LocalAiInsightResponse> {
    state.guard.check_rate_limit(RateBucket::HeavyCompute, "generate_local_ai_insight")?;
    let _slot = state.guard.acquire_heavy_slot(MAX_HEAVY_CONCURRENCY)?;
    tauri::async_runtime::spawn_blocking(move || ai::generate_local_ai_insight(&model, &prompt))
        .await
        .map_err(|_| crate::error::AppError::Config("local AI inference task failed".to_string()))?
}

#[tauri::command]
pub async fn run_readonly_agent_query(
    state: State<'_, AppState>,
    sql: String,
) -> AppResult<agent_sql::AgentSqlResult> {
    state.guard.check_rate_limit(RateBucket::HeavyCompute, "run_readonly_agent_query")?;
    let _slot = state.guard.acquire_heavy_slot(MAX_HEAVY_CONCURRENCY)?;
    let allow_cost_columns = auth::can_view_cost_columns(&state.db).await?;
    agent_sql::execute_readonly_agent_sql(&state.db, &sql, allow_cost_columns).await
}

#[tauri::command]
pub async fn auth_status(state: State<'_, AppState>) -> AppResult<AuthStatus> {
    auth::get_auth_status(&state.db).await
}

#[tauri::command]
pub async fn login_with_otp(
    state: State<'_, AppState>,
    mobile: String,
    otp: String,
) -> AppResult<AuthSession> {
    state.guard.check_rate_limit(
        RateBucket::AuthOtp,
        &format!("login_with_otp:{}", normalized_mobile_key(&mobile)),
    )?;
    auth::login_with_otp(&state.db, &mobile, &otp).await
}

#[tauri::command]
pub async fn logout(state: State<'_, AppState>) -> AppResult<()> {
    auth::logout(&state.db).await
}

#[tauri::command]
pub async fn list_users(state: State<'_, AppState>) -> AppResult<Vec<AuthUser>> {
    auth::list_users(&state.db).await
}

#[tauri::command]
pub async fn create_user(state: State<'_, AppState>, input: NewUser) -> AppResult<AuthUser> {
    auth::create_user(&state.db, input).await
}

#[tauri::command]
pub async fn issue_otp_for_user(
    state: State<'_, AppState>,
    mobile: String,
) -> AppResult<IssuedOtp> {
    state.guard.check_rate_limit(
        RateBucket::AuthOtp,
        &format!("issue_otp:{}", normalized_mobile_key(&mobile)),
    )?;
    auth::issue_otp_for_user(&state.db, &mobile).await
}

#[tauri::command]
pub async fn extract_image_text(
    state: State<'_, AppState>,
    image_base64: String,
    #[allow(unused_variables)] file_name: Option<String>,
) -> AppResult<ocr::OcrExtractResult> {
    state.guard.check_rate_limit(RateBucket::HeavyCompute, "extract_image_text")?;
    let _slot = state.guard.acquire_heavy_slot(MAX_HEAVY_CONCURRENCY)?;
    tauri::async_runtime::spawn_blocking(move || ocr::extract_image_text(&image_base64))
        .await
        .map_err(|_| crate::error::AppError::Config("image OCR task failed".to_string()))?
}

#[tauri::command]
pub async fn soft_delete_product(state: State<'_, AppState>, product_id: String) -> AppResult<()> {
    inventory::soft_delete_product(&state.db, &product_id).await
}

#[tauri::command]
pub async fn soft_delete_party(state: State<'_, AppState>, party_id: String) -> AppResult<()> {
    billing::soft_delete_party(&state.db, &party_id).await
}

#[tauri::command]
pub async fn list_system_printers() -> AppResult<Vec<printer::SystemPrinter>> {
    tauri::async_runtime::spawn_blocking(printer::list_system_printers)
        .await
        .map_err(|_| crate::error::AppError::Config("printer detection task failed".to_string()))
}

#[tauri::command]
pub async fn print_raw_receipt(
    printer_name: String,
    payload_base64: String,
    copies: u8,
) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        printer::print_raw_receipt(&printer_name, &payload_base64, copies)
    })
    .await
    .map_err(|_| crate::error::AppError::Config("printer job task failed".to_string()))?
}

#[tauri::command]
pub async fn sqlite_health_report(
    state: State<'_, AppState>,
) -> AppResult<backup::SqliteHealthReport> {
    backup::get_sqlite_health_report(&state.db, &state.db_path).await
}

#[tauri::command]
pub async fn create_sqlite_backup(
    state: State<'_, AppState>,
) -> AppResult<backup::BackupResult> {
    state.guard.check_rate_limit(RateBucket::HeavyCompute, "create_sqlite_backup")?;
    let _slot = state.guard.acquire_heavy_slot(MAX_HEAVY_CONCURRENCY)?;
    backup::create_sqlite_backup(&state.db, &state.db_path).await
}

#[tauri::command]
pub async fn optimize_sqlite_db(state: State<'_, AppState>) -> AppResult<String> {
    state.guard.check_rate_limit(RateBucket::HeavyCompute, "optimize_sqlite_db")?;
    let _slot = state.guard.acquire_heavy_slot(MAX_HEAVY_CONCURRENCY)?;
    backup::optimize_sqlite_db(&state.db).await
}

#[tauri::command]
pub async fn write_excel_fallback_file(
    state: State<'_, AppState>,
    filename: String,
    xlsx_base64: String,
) -> AppResult<String> {
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        backup::write_excel_fallback_file(&db_path, &filename, &xlsx_base64)
    })
    .await
    .map_err(|_| crate::error::AppError::Config("excel fallback write task failed".to_string()))?
}
