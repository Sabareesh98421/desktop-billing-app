use chrono::{Duration, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::{
    auth::{SAFE_MODE_OTP_KEY, SUPERADMIN_BOOTSTRAP_OTP_KEY},
    DbPool,
};
use crate::domain::{AuthSession, AuthStatus, AuthUser, IssuedOtp, NewUser, UserRole};
use crate::error::{AppError, AppResult};

#[derive(Debug, Serialize, Deserialize)]
struct SaltedHash {
    salt: String,
    hash: String,
}

pub fn normalize_mobile(raw: &str) -> AppResult<String> {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    let normalized = if cleaned.len() == 12 && cleaned.starts_with("91") {
        cleaned[2..].to_string()
    } else if cleaned.len() == 11 && cleaned.starts_with('0') {
        cleaned[1..].to_string()
    } else {
        cleaned
    };

    if normalized.len() < 8 || normalized.len() > 15 {
        return Err(AppError::Validation(
            "Enter a valid mobile number (8–15 digits)".to_string(),
        ));
    }
    Ok(normalized)
}

fn hash_otp(salt: &str, otp: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(salt.as_bytes());
    hasher.update(b":");
    hasher.update(otp.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn random_salt() -> String {
    let bytes: [u8; 16] = rand::thread_rng().gen();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn session_ttl_hours() -> i64 {
    std::env::var("AUTH_SESSION_TTL_HOURS")
        .ok()
        .and_then(|v| v.trim().parse::<i64>().ok())
        .filter(|&h| (1..=168).contains(&h))
        .unwrap_or(12)
}

/// Seeds the Superadmin account and hashed default Safe-Mode OTP from environment variables into SQLite.
/// Never logs or exposes secret values.
pub async fn seed_from_env(db: &DbPool) -> AppResult<()> {
    let name = std::env::var("SUPERADMIN_NAME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Super Admin".to_string());
    let mobile = std::env::var("SUPERADMIN_MOBILE").ok();
    let default_otp = std::env::var("DEFAULT_SAFE_MODE_OTP").ok();
    let bootstrap_otp = std::env::var("SUPERADMIN_BOOTSTRAP_OTP").ok();

    seed_auth_defaults(
        db,
        &name,
        mobile.as_deref(),
        default_otp.as_deref(),
        bootstrap_otp.as_deref(),
    )
    .await
}

pub async fn seed_auth_defaults(
    db: &DbPool,
    superadmin_name: &str,
    superadmin_mobile: Option<&str>,
    default_safe_mode_otp: Option<&str>,
    superadmin_bootstrap_otp: Option<&str>,
) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    if let Some(raw_mobile) = superadmin_mobile.map(str::trim).filter(|s| !s.is_empty()) {
        let mobile = normalize_mobile(raw_mobile)?;
        let clean_name = if superadmin_name.trim().is_empty() {
            "Super Admin"
        } else {
            superadmin_name.trim()
        };
        db.upsert_superadmin_user(&Uuid::new_v4().to_string(), clean_name, &mobile, &now)
            .await?;
    }

    if let (Some(safe_otp), Some(admin_otp)) = (
        default_safe_mode_otp.map(str::trim).filter(|s| !s.is_empty()),
        superadmin_bootstrap_otp.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        if safe_otp == admin_otp {
            return Err(AppError::Validation(
                "SUPERADMIN_BOOTSTRAP_OTP must be different from DEFAULT_SAFE_MODE_OTP".to_string(),
            ));
        }
    }

    if let Some(raw_otp) = default_safe_mode_otp.map(str::trim).filter(|s| !s.is_empty()) {
        if raw_otp.len() < 4 || raw_otp.len() > 12 {
            return Err(AppError::Validation(
                "Default Safe-Mode OTP must be 4–12 characters".to_string(),
            ));
        }
        let salt = random_salt();
        let hash = hash_otp(&salt, raw_otp);
        let payload = serde_json::to_string(&SaltedHash { salt, hash })
            .map_err(|_| AppError::Config("failed to serialize safe-mode otp".to_string()))?;
        db.store_auth_secret(SAFE_MODE_OTP_KEY, &payload, &now).await?;
    }

    if let Some(raw_admin_otp) = superadmin_bootstrap_otp.map(str::trim).filter(|s| !s.is_empty()) {
        if raw_admin_otp.len() < 4 || raw_admin_otp.len() > 12 {
            return Err(AppError::Validation(
                "Superadmin bootstrap OTP must be 4–12 characters".to_string(),
            ));
        }
        let salt = random_salt();
        let hash = hash_otp(&salt, raw_admin_otp);
        let payload = serde_json::to_string(&SaltedHash { salt, hash })
            .map_err(|_| AppError::Config("failed to serialize bootstrap otp".to_string()))?;
        db.store_auth_secret(SUPERADMIN_BOOTSTRAP_OTP_KEY, &payload, &now)
            .await?;
    }

    Ok(())
}

pub async fn get_auth_status(db: &DbPool) -> AppResult<AuthStatus> {
    let now = Utc::now().to_rfc3339();
    let session = db.select_active_session(&now).await?;
    let superadmin_configured = db.has_superadmin().await?;
    let safe_mode_otp_configured = db.load_auth_secret(SAFE_MODE_OTP_KEY).await?.is_some();
    Ok(AuthStatus {
        session,
        superadmin_configured,
        safe_mode_otp_configured,
    })
}

/// Enforces an active session when auth is configured (fails closed when logged out).
pub async fn ensure_authenticated(db: &DbPool) -> AppResult<()> {
    if !db.has_superadmin().await? {
        return Ok(());
    }
    let now = Utc::now().to_rfc3339();
    if db.select_active_session(&now).await?.is_none() {
        return Err(AppError::Unauthorized(
            "Sign in with your mobile number and OTP to continue.".to_string(),
        ));
    }
    Ok(())
}

/// Enforces Safe-Mode (data-entry only): fails closed when logged out and blocks deletions/reversals/admin mutations in Safe Mode.
pub async fn ensure_not_safe_mode(db: &DbPool, action: &str) -> AppResult<()> {
    if !db.has_superadmin().await? {
        return Ok(());
    }
    let now = Utc::now().to_rfc3339();
    let Some(session) = db.select_active_session(&now).await? else {
        return Err(AppError::Unauthorized(format!(
            "Sign in with an Admin-issued OTP before performing {action}."
        )));
    };
    if session.safe_mode {
        return Err(AppError::Unauthorized(format!(
            "Safe Mode (data entry only): {action} is blocked. Sign in with an Admin-issued OTP for full access."
        )));
    }
    Ok(())
}

/// Returns whether the active caller can view restricted cost columns in read-only SQL queries.
/// Unconfigured single-user workspaces default to owner access; configured workspaces fail closed.
pub async fn can_view_cost_columns(db: &DbPool) -> AppResult<bool> {
    if !db.has_superadmin().await? {
        return Ok(true);
    }
    let now = Utc::now().to_rfc3339();
    let Some(session) = db.select_active_session(&now).await? else {
        return Err(AppError::Unauthorized(
            "Sign in with your mobile number and OTP to run SQL agent queries.".to_string(),
        ));
    };
    Ok(!session.safe_mode && matches!(session.role, UserRole::Superadmin | UserRole::Admin))
}

/// Strictly requires an active full Superadmin session (blocks Admin, Accountant, Cashier, Safe Mode, and logged-out users).
pub async fn require_superadmin(db: &DbPool, action: &str) -> AppResult<AuthSession> {
    if !db.has_superadmin().await? {
        return Err(AppError::Unauthorized(format!(
            "Superadmin account is not configured. Configure SUPERADMIN_MOBILE and SUPERADMIN_BOOTSTRAP_OTP in .env before performing {action}."
        )));
    }
    let now = Utc::now().to_rfc3339();
    let Some(session) = db.select_active_session(&now).await? else {
        return Err(AppError::Unauthorized(format!(
            "Only Superadmin can perform {action}. Sign in with a Superadmin OTP."
        )));
    };
    if session.safe_mode {
        return Err(AppError::Unauthorized(format!(
            "Safe Mode cannot perform {action}. Sign in with a full Superadmin OTP."
        )));
    }
    if session.role != UserRole::Superadmin {
        return Err(AppError::Unauthorized(format!(
            "Permission denied: only Superadmin can perform {action}."
        )));
    }
    Ok(session)
}

async fn require_full_admin(db: &DbPool) -> AppResult<AuthSession> {
    let now = Utc::now().to_rfc3339();
    let Some(session) = db.select_active_session(&now).await? else {
        return Err(AppError::Unauthorized(
            "Sign in with an Admin or Superadmin account first.".to_string(),
        ));
    };
    if session.safe_mode {
        return Err(AppError::Unauthorized(
            "Safe Mode is data-entry only. Sign in with an Admin-issued OTP to manage users or issue OTPs.".to_string(),
        ));
    }
    if !matches!(session.role, UserRole::Superadmin | UserRole::Admin) {
        return Err(AppError::Unauthorized(
            "Only Superadmin or Admin can perform this action.".to_string(),
        ));
    }
    Ok(session)
}

pub async fn login_with_otp(db: &DbPool, raw_mobile: &str, raw_otp: &str) -> AppResult<AuthSession> {
    let mobile = normalize_mobile(raw_mobile)?;
    let otp = raw_otp.trim();
    if otp.len() < 4 || otp.len() > 12 {
        return Err(AppError::Unauthorized(
            "Invalid mobile number or OTP.".to_string(),
        ));
    }

    let now_dt = Utc::now();
    let now = now_dt.to_rfc3339();
    let expires_at = (now_dt + Duration::hours(session_ttl_hours())).to_rfc3339();

    let Some(user) = db.find_active_user_by_mobile(&mobile).await? else {
        return Err(AppError::Unauthorized(
            "Invalid mobile number or OTP.".to_string(),
        ));
    };

    // 1. Check Admin-issued single-use OTP challenges -> atomic consume + Full access (safe_mode = false)
    let challenges = db.select_active_otp_challenges(&user.id, &now).await?;
    for ch in challenges {
        let expected = hash_otp(&ch.salt, otp);
        if constant_time_eq(&expected, &ch.otp_hash) {
            if let Some(session) = db
                .consume_otp_and_create_session(
                    &ch.id,
                    &Uuid::new_v4().to_string(),
                    &user,
                    &expires_at,
                    &now,
                )
                .await?
            {
                return Ok(session);
            }
        }
    }

    // 2. Check Superadmin bootstrap OTP (full access ONLY for Superadmin)
    if user.role == UserRole::Superadmin {
        if let Some(raw_json) = db.load_auth_secret(SUPERADMIN_BOOTSTRAP_OTP_KEY).await? {
            if let Ok(stored) = serde_json::from_str::<SaltedHash>(&raw_json) {
                let expected = hash_otp(&stored.salt, otp);
                if constant_time_eq(&expected, &stored.hash) {
                    return db
                        .create_auth_session(
                            &Uuid::new_v4().to_string(),
                            &user,
                            false,
                            &expires_at,
                            &now,
                        )
                        .await;
                }
            }
        }
    }

    // 3. Check DB-stored Default Safe-Mode OTP -> Safe Mode (data entry only, no deletes/reversals)
    if let Some(raw_json) = db.load_auth_secret(SAFE_MODE_OTP_KEY).await? {
        if let Ok(stored) = serde_json::from_str::<SaltedHash>(&raw_json) {
            let expected = hash_otp(&stored.salt, otp);
            if constant_time_eq(&expected, &stored.hash) {
                return db
                    .create_auth_session(&Uuid::new_v4().to_string(), &user, true, &expires_at, &now)
                    .await;
            }
        }
    }

    Err(AppError::Unauthorized(
        "Invalid mobile number or OTP.".to_string(),
    ))
}

pub async fn logout(db: &DbPool) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    db.revoke_active_sessions(&now).await
}

pub async fn list_users(db: &DbPool) -> AppResult<Vec<AuthUser>> {
    require_full_admin(db).await?;
    db.select_users().await
}

pub async fn create_user(db: &DbPool, input: NewUser) -> AppResult<AuthUser> {
    let actor = require_full_admin(db).await?;
    if input.role == UserRole::Superadmin && actor.role != UserRole::Superadmin {
        return Err(AppError::Unauthorized(
            "Only Superadmin can create another Superadmin.".to_string(),
        ));
    }
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return Err(AppError::Validation(
            "User name must be 1–120 characters".to_string(),
        ));
    }
    let mobile = normalize_mobile(&input.mobile)?;
    let now = Utc::now().to_rfc3339();
    db.insert_user(&Uuid::new_v4().to_string(), name, &mobile, &input.role, &now)
        .await
}

pub async fn issue_otp_for_user(db: &DbPool, raw_mobile: &str) -> AppResult<IssuedOtp> {
    let actor = require_full_admin(db).await?;
    let mobile = normalize_mobile(raw_mobile)?;
    let Some(target) = db.find_active_user_by_mobile(&mobile).await? else {
        return Err(AppError::Validation(
            "No active user found for this mobile number.".to_string(),
        ));
    };
    if target.role == UserRole::Superadmin && actor.role != UserRole::Superadmin {
        return Err(AppError::Unauthorized(
            "Only Superadmin can issue an OTP for a Superadmin account.".to_string(),
        ));
    }

    let code: u32 = rand::thread_rng().gen_range(100_000..=999_999);
    let otp = format!("{code:06}");
    let salt = random_salt();
    let otp_hash = hash_otp(&salt, &otp);
    let now_dt = Utc::now();
    let now = now_dt.to_rfc3339();
    let expires_at = (now_dt + Duration::minutes(10)).to_rfc3339();

    db.insert_otp_challenge(
        &Uuid::new_v4().to_string(),
        &target.id,
        &otp_hash,
        &salt,
        &actor.user_id,
        &expires_at,
        &now,
    )
    .await?;

    Ok(IssuedOtp {
        mobile: target.mobile,
        user_name: target.name,
        otp,
        expires_at,
    })
}
