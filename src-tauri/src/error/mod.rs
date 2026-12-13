use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("configuration error: {0}")]
    Config(String),

    #[error("database error: {0}")]
    Database(String),

    #[error("validation error: {0}")]
    Validation(String),

    #[error("unauthorized: {0}")]
    Unauthorized(String),
}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        Self::Database(err.to_string())
    }
}

impl From<sqlx::migrate::MigrateError> for AppError {
    fn from(err: sqlx::migrate::MigrateError) -> Self {
        Self::Database(err.to_string())
    }
}

#[derive(Debug, Serialize)]
pub struct ErrorPayload {
    pub code: String,
    pub message: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        // Sanitize internal DB/config details before crossing the IPC boundary.
        let (code, message) = match self {
            Self::Config(_) => ("CONFIG_ERROR", "Application configuration error".to_string()),
            Self::Database(_) => ("DATABASE_ERROR", "Database operation failed".to_string()),
            Self::Validation(msg) => ("VALIDATION_ERROR", msg.clone()),
            Self::Unauthorized(msg) => ("UNAUTHORIZED", msg.clone()),
        };

        ErrorPayload {
            code: code.to_string(),
            message,
        }
        .serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
