use tauri::State;

use crate::db::DbPool;
use crate::domain::{HealthStatus, NewProduct, Product};
use crate::error::AppResult;
use crate::services::inventory;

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
pub async fn adjust_stock(
    state: State<'_, AppState>,
    product_id: String,
    quantity_delta: i64,
    reason: String,
) -> AppResult<Product> {
    inventory::adjust_stock(&state.db, &product_id, quantity_delta, &reason).await
}
