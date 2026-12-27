use sqlx::{Row, SqlitePool};

use super::DbPool;
use crate::domain::{AuthSession, AuthUser, UserRole};
use crate::error::{AppError, AppResult};

pub(crate) const SAFE_MODE_OTP_KEY: &str = "auth.default_safe_mode_otp";
pub(crate) const SUPERADMIN_BOOTSTRAP_OTP_KEY: &str = "auth.superadmin_bootstrap_otp";

pub(crate) struct StoredOtpChallenge {
    pub id: String,
    pub otp_hash: String,
    pub salt: String,
}

impl DbPool {
    fn auth_sqlite(&self) -> AppResult<&SqlitePool> {
        match self {
            Self::Sqlite(pool) => Ok(pool),
            Self::Postgres(_) => Err(AppError::Validation(
                "Auth requires SQLite in offline mode".to_string(),
            )),
        }
    }

    pub(crate) async fn upsert_superadmin_user(
        &self,
        id: &str,
        name: &str,
        mobile: &str,
        now: &str,
    ) -> AppResult<()> {
        let pool = self.auth_sqlite()?;
        sqlx::query(
            "INSERT INTO users (id, name, mobile, role, is_active, created_at, updated_at) \
             VALUES (?, ?, ?, 'superadmin', 1, ?, ?) \
             ON CONFLICT(mobile) DO UPDATE SET name = excluded.name, role = 'superadmin', is_active = 1, deleted_at = NULL, updated_at = excluded.updated_at",
        )
        .bind(id)
        .bind(name)
        .bind(mobile)
        .bind(now)
        .bind(now)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub(crate) async fn store_auth_secret(
        &self,
        key: &str,
        payload_json: &str,
        now: &str,
    ) -> AppResult<()> {
        let pool = self.auth_sqlite()?;
        sqlx::query(
            "INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?) \
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        )
        .bind(key)
        .bind(payload_json)
        .bind(now)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub(crate) async fn load_auth_secret(&self, key: &str) -> AppResult<Option<String>> {
        let pool = self.auth_sqlite()?;
        let row = sqlx::query("SELECT value_json FROM app_settings WHERE key = ?")
            .bind(key)
            .fetch_optional(pool)
            .await?;
        Ok(row.and_then(|r| r.try_get("value_json").ok()))
    }

    pub(crate) async fn has_superadmin(&self) -> AppResult<bool> {
        let pool = self.auth_sqlite()?;
        let row = sqlx::query(
            "SELECT 1 FROM users WHERE role = 'superadmin' AND is_active = 1 AND deleted_at IS NULL LIMIT 1",
        )
        .fetch_optional(pool)
        .await?;
        Ok(row.is_some())
    }

    pub(crate) async fn insert_user(
        &self,
        id: &str,
        name: &str,
        mobile: &str,
        role: &UserRole,
        now: &str,
    ) -> AppResult<AuthUser> {
        let pool = self.auth_sqlite()?;
        let role_str = role_to_str(role);
        let result = sqlx::query(
            "INSERT INTO users (id, name, mobile, role, is_active, created_at, updated_at) \
             VALUES (?, ?, ?, ?, 1, ?, ?)",
        )
        .bind(id)
        .bind(name)
        .bind(mobile)
        .bind(role_str)
        .bind(now)
        .bind(now)
        .execute(pool)
        .await;

        if let Err(sqlx::Error::Database(db_err)) = &result {
            if db_err.is_unique_violation() {
                return Err(AppError::Validation(
                    "A user with this mobile number already exists".to_string(),
                ));
            }
        }
        result?;

        Ok(AuthUser {
            id: id.to_string(),
            name: name.to_string(),
            mobile: mobile.to_string(),
            role: role.clone(),
            is_active: true,
            created_at: now.to_string(),
        })
    }

    pub(crate) async fn select_users(&self) -> AppResult<Vec<AuthUser>> {
        let pool = self.auth_sqlite()?;
        let rows = sqlx::query(
            "SELECT id, name, mobile, role, is_active, created_at \
             FROM users WHERE deleted_at IS NULL ORDER BY CASE role WHEN 'superadmin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, name COLLATE NOCASE",
        )
        .fetch_all(pool)
        .await?;
        rows.iter().map(user_from_row).collect()
    }

    pub(crate) async fn find_active_user_by_mobile(&self, mobile: &str) -> AppResult<Option<AuthUser>> {
        let pool = self.auth_sqlite()?;
        let row = sqlx::query(
            "SELECT id, name, mobile, role, is_active, created_at \
             FROM users WHERE mobile = ? AND is_active = 1 AND deleted_at IS NULL LIMIT 1",
        )
        .bind(mobile)
        .fetch_optional(pool)
        .await?;
        row.as_ref().map(user_from_row).transpose()
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn insert_otp_challenge(
        &self,
        id: &str,
        user_id: &str,
        otp_hash: &str,
        salt: &str,
        issued_by: &str,
        expires_at: &str,
        now: &str,
    ) -> AppResult<()> {
        let pool = self.auth_sqlite()?;
        sqlx::query(
            "INSERT INTO otp_challenges (id, user_id, otp_hash, salt, issued_by, expires_at, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(user_id)
        .bind(otp_hash)
        .bind(salt)
        .bind(issued_by)
        .bind(expires_at)
        .bind(now)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub(crate) async fn select_active_otp_challenges(
        &self,
        user_id: &str,
        now: &str,
    ) -> AppResult<Vec<StoredOtpChallenge>> {
        let pool = self.auth_sqlite()?;
        let rows = sqlx::query(
            "SELECT id, otp_hash, salt FROM otp_challenges \
             WHERE user_id = ? AND consumed_at IS NULL AND expires_at > ? \
             ORDER BY created_at DESC LIMIT 10",
        )
        .bind(user_id)
        .bind(now)
        .fetch_all(pool)
        .await?;

        let mut list = Vec::with_capacity(rows.len());
        for row in rows {
            list.push(StoredOtpChallenge {
                id: row.try_get("id")?,
                otp_hash: row.try_get("otp_hash")?,
                salt: row.try_get("salt")?,
            });
        }
        Ok(list)
    }

    pub(crate) async fn consume_otp_and_create_session(
        &self,
        challenge_id: &str,
        session_id: &str,
        user: &AuthUser,
        expires_at: &str,
        now: &str,
    ) -> AppResult<Option<AuthSession>> {
        let pool = self.auth_sqlite()?;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
        let res = sqlx::query(
            "UPDATE otp_challenges SET consumed_at = ? \
             WHERE id = ? AND consumed_at IS NULL AND expires_at > ?",
        )
        .bind(now)
        .bind(challenge_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        if res.rows_affected() != 1 {
            tx.rollback().await?;
            return Ok(None);
        }

        sqlx::query("UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL")
            .bind(now)
            .execute(&mut *tx)
            .await?;

        sqlx::query(
            "INSERT INTO auth_sessions (id, user_id, role, safe_mode, expires_at, created_at) \
             VALUES (?, ?, ?, 0, ?, ?)",
        )
        .bind(session_id)
        .bind(&user.id)
        .bind(role_to_str(&user.role))
        .bind(expires_at)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        Ok(Some(AuthSession {
            session_id: session_id.to_string(),
            user_id: user.id.clone(),
            user_name: user.name.clone(),
            mobile: user.mobile.clone(),
            role: user.role.clone(),
            safe_mode: false,
            expires_at: expires_at.to_string(),
        }))
    }

    pub(crate) async fn create_auth_session(
        &self,
        session_id: &str,
        user: &AuthUser,
        safe_mode: bool,
        expires_at: &str,
        now: &str,
    ) -> AppResult<AuthSession> {
        let pool = self.auth_sqlite()?;
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query("UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL")
            .bind(now)
            .execute(&mut *tx)
            .await?;

        sqlx::query(
            "INSERT INTO auth_sessions (id, user_id, role, safe_mode, expires_at, created_at) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(session_id)
        .bind(&user.id)
        .bind(role_to_str(&user.role))
        .bind(if safe_mode { 1_i64 } else { 0_i64 })
        .bind(expires_at)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;
        Ok(AuthSession {
            session_id: session_id.to_string(),
            user_id: user.id.clone(),
            user_name: user.name.clone(),
            mobile: user.mobile.clone(),
            role: user.role.clone(),
            safe_mode,
            expires_at: expires_at.to_string(),
        })
    }

    pub(crate) async fn select_active_session(&self, now: &str) -> AppResult<Option<AuthSession>> {
        let pool = self.auth_sqlite()?;
        let row = sqlx::query(
            "SELECT s.id AS session_id, s.user_id, u.name AS user_name, u.mobile, u.role, s.safe_mode, s.expires_at \
             FROM auth_sessions s \
             JOIN users u ON u.id = s.user_id \
             WHERE s.revoked_at IS NULL AND s.expires_at > ? AND u.is_active = 1 AND u.deleted_at IS NULL \
             ORDER BY s.created_at DESC LIMIT 1",
        )
        .bind(now)
        .fetch_optional(pool)
        .await?;

        let Some(r) = row else {
            return Ok(None);
        };
        let role_str: String = r.try_get("role")?;
        let safe_mode_int: i64 = r.try_get("safe_mode")?;
        Ok(Some(AuthSession {
            session_id: r.try_get("session_id")?,
            user_id: r.try_get("user_id")?,
            user_name: r.try_get("user_name")?,
            mobile: r.try_get("mobile")?,
            role: role_from_str(&role_str)?,
            safe_mode: safe_mode_int != 0,
            expires_at: r.try_get("expires_at")?,
        }))
    }

    pub(crate) async fn revoke_active_sessions(&self, now: &str) -> AppResult<()> {
        let pool = self.auth_sqlite()?;
        sqlx::query("UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL")
            .bind(now)
            .execute(pool)
            .await?;
        Ok(())
    }
}

fn role_to_str(role: &UserRole) -> &'static str {
    match role {
        UserRole::Superadmin => "superadmin",
        UserRole::Admin => "admin",
        UserRole::Accountant => "accountant",
        UserRole::Cashier => "cashier",
    }
}

fn role_from_str(raw: &str) -> AppResult<UserRole> {
    match raw {
        "superadmin" => Ok(UserRole::Superadmin),
        "admin" => Ok(UserRole::Admin),
        "accountant" => Ok(UserRole::Accountant),
        "cashier" => Ok(UserRole::Cashier),
        _ => Err(AppError::Validation("Unknown user role".to_string())),
    }
}

fn user_from_row(row: &sqlx::sqlite::SqliteRow) -> AppResult<AuthUser> {
    let role_str: String = row.try_get("role")?;
    let active_int: i64 = row.try_get("is_active")?;
    Ok(AuthUser {
        id: row.try_get("id")?,
        name: row.try_get("name")?,
        mobile: row.try_get("mobile")?,
        role: role_from_str(&role_str)?,
        is_active: active_int != 0,
        created_at: row.try_get("created_at")?,
    })
}
