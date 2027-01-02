use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::error::{AppError, AppResult};

const MAX_KEYS_PER_BUCKET: usize = 256;
const MAX_IDEMPOTENCY_KEYS: usize = 512;
const MAX_KEY_LEN: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RateBucket {
    StandardRead,
    StandardWrite,
    AuthOtp,
    HeavyCompute,
}

impl RateBucket {
    fn policy(self) -> (usize, Duration) {
        match self {
            Self::StandardRead => (120, Duration::from_secs(10)),
            Self::StandardWrite => (500, Duration::from_secs(10)),
            Self::AuthOtp => (10, Duration::from_secs(60)),
            Self::HeavyCompute => (8, Duration::from_secs(30)),
        }
    }
}

pub struct HeavySlotGuard {
    counter: Arc<AtomicUsize>,
}

impl Drop for HeavySlotGuard {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
    }
}

pub struct IdempotencyGuard<'a> {
    guard: &'a RequestGuard,
    entry_key: Option<String>,
    committed: bool,
}

impl IdempotencyGuard<'_> {
    pub fn commit(mut self) {
        self.committed = true;
    }
}

impl Drop for IdempotencyGuard<'_> {
    fn drop(&mut self) {
        if !self.committed {
            if let Some(key) = self.entry_key.take() {
                let mut seen = self
                    .guard
                    .idempotency
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                seen.remove(&key);
            }
        }
    }
}

pub struct RequestGuard {
    rate_windows: Mutex<HashMap<RateBucket, HashMap<String, VecDeque<Instant>>>>,
    idempotency: Mutex<HashMap<String, Instant>>,
    heavy_in_flight: Arc<AtomicUsize>,
}

impl Default for RequestGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl RequestGuard {
    pub fn new() -> Self {
        Self {
            rate_windows: Mutex::new(HashMap::new()),
            idempotency: Mutex::new(HashMap::new()),
            heavy_in_flight: Arc::new(AtomicUsize::new(0)),
        }
    }

    pub fn check_rate_limit(&self, bucket: RateBucket, key: &str) -> AppResult<()> {
        let trimmed = key.trim();
        if trimmed.len() > MAX_KEY_LEN {
            return Err(AppError::Validation("Request key is too long.".to_string()));
        }
        let (max_calls, window) = bucket.policy();
        let now = Instant::now();
        let mut buckets = self
            .rate_windows
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let windows = buckets.entry(bucket).or_default();

        if !windows.contains_key(trimmed) && windows.len() >= MAX_KEYS_PER_BUCKET {
            windows.retain(|_, timestamps| {
                prune_timestamps(timestamps, now, window);
                !timestamps.is_empty()
            });
            if windows.len() >= MAX_KEYS_PER_BUCKET {
                return Err(AppError::RateLimited(
                    "Too many active request keys. Please retry shortly.".to_string(),
                ));
            }
        }

        let timestamps = windows.entry(trimmed.to_string()).or_default();
        prune_timestamps(timestamps, now, window);
        if timestamps.len() >= max_calls {
            return Err(AppError::RateLimited(
                "Too many requests. Please wait a moment and try again.".to_string(),
            ));
        }

        timestamps.push_back(now);
        Ok(())
    }

    pub fn acquire_heavy_slot(&self, max_concurrent: usize) -> AppResult<HeavySlotGuard> {
        let mut current = self.heavy_in_flight.load(Ordering::Acquire);
        loop {
            if current >= max_concurrent {
                return Err(AppError::RateLimited(
                    "Another heavy task is already running. Please wait.".to_string(),
                ));
            }
            match self.heavy_in_flight.compare_exchange_weak(
                current,
                current + 1,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => {
                    return Ok(HeavySlotGuard {
                        counter: Arc::clone(&self.heavy_in_flight),
                    });
                }
                Err(observed) => current = observed,
            }
        }
    }

    pub fn claim_idempotency(
        &self,
        scope: &str,
        key: &str,
        ttl: Duration,
    ) -> AppResult<IdempotencyGuard<'_>> {
        let trimmed_scope = scope.trim();
        let trimmed_key = key.trim();
        if trimmed_key.is_empty() {
            return Ok(IdempotencyGuard {
                guard: self,
                entry_key: None,
                committed: true,
            });
        }
        if trimmed_scope.len() > MAX_KEY_LEN || trimmed_key.len() > MAX_KEY_LEN {
            return Err(AppError::Validation("Request key is too long.".to_string()));
        }
        let now = Instant::now();
        let expires_at = now
            .checked_add(ttl)
            .ok_or_else(|| AppError::Validation("Invalid idempotency TTL.".to_string()))?;
        let entry_key = format!("{trimmed_scope}:{trimmed_key}");
        let mut seen = self
            .idempotency
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        seen.retain(|_, expiry| *expiry > now);
        if seen.contains_key(&entry_key) {
            return Err(AppError::RateLimited(
                "Duplicate request already received. Please wait.".to_string(),
            ));
        }
        if seen.len() >= MAX_IDEMPOTENCY_KEYS {
            return Err(AppError::RateLimited(
                "Too many pending requests. Please retry shortly.".to_string(),
            ));
        }

        seen.insert(entry_key.clone(), expires_at);
        Ok(IdempotencyGuard {
            guard: self,
            entry_key: Some(entry_key),
            committed: false,
        })
    }
}

fn prune_timestamps(timestamps: &mut VecDeque<Instant>, now: Instant, window: Duration) {
    while let Some(front) = timestamps.front() {
        if now.duration_since(*front) >= window {
            timestamps.pop_front();
        } else {
            break;
        }
    }
}
