use tauri::State;

use crate::db::DbPool;
use crate::domain::{
    HealthStatus, Invoice, NewInvoice, NewParty, NewProduct, NotificationSettings, Party, Product,
    StockMovement, TaxSettings,
};
use crate::error::AppResult;
use crate::services::{ai, billing, inventory, settings};

pub struct AppState {
    pub db: DbPool,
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
) -> AppResult<Product> {
    inventory::create_product(&state.db, input).await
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
pub async fn adjust_stock(
    state: State<'_, AppState>,
    product_id: String,
    quantity_delta: i64,
    reason: String,
) -> AppResult<Product> {
    inventory::adjust_stock(&state.db, &product_id, quantity_delta, &reason).await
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
    settings::save_notification_settings(&state.db, input).await
}

#[tauri::command]
pub async fn create_party(state: State<'_, AppState>, input: NewParty) -> AppResult<Party> {
    billing::create_party(&state.db, input).await
}

#[tauri::command]
pub async fn list_parties(state: State<'_, AppState>) -> AppResult<Vec<Party>> {
    billing::list_parties(&state.db).await
}

#[tauri::command]
pub async fn create_invoice(state: State<'_, AppState>, input: NewInvoice) -> AppResult<Invoice> {
    billing::create_invoice(&state.db, input).await
}

#[tauri::command]
pub async fn list_invoices(state: State<'_, AppState>) -> AppResult<Vec<Invoice>> {
    billing::list_invoices(&state.db).await
}

#[tauri::command]
pub async fn reverse_invoice(
    state: State<'_, AppState>,
    invoice_id: String,
) -> AppResult<Invoice> {
    billing::reverse_invoice(&state.db, &invoice_id).await
}

#[tauri::command]
pub async fn check_local_ai_environment() -> AppResult<ai::LocalAiEnvironment> {
    tauri::async_runtime::spawn_blocking(ai::check_local_ai_environment)
        .await
        .map_err(|_| crate::error::AppError::Config("system check failed".to_string()))
}

#[tauri::command]
pub async fn pull_ollama_model(model: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || ai::pull_ollama_model(&model))
        .await
        .map_err(|_| crate::error::AppError::Config("model download task failed".to_string()))?
}
