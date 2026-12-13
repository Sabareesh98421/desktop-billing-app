use tauri::State;

use crate::db::DbPool;
use crate::domain::HealthStatus;
use crate::error::AppResult;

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
