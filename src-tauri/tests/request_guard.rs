use std::time::Duration;

use desktop_billing_app_lib::error::AppError;
use desktop_billing_app_lib::services::request_guard::{RateBucket, RequestGuard};

#[test]
fn rate_limit_allows_threshold_and_rejects_burst_with_rate_limited() {
    let guard = RequestGuard::new();

    for _ in 0..8 {
        assert!(guard.check_rate_limit(RateBucket::HeavyCompute, "ai-1").is_ok());
    }

    let err = guard
        .check_rate_limit(RateBucket::HeavyCompute, "ai-1")
        .expect_err("9th call in 30s must be rate limited");
    assert!(matches!(err, AppError::RateLimited(_)));

    let json = serde_json::to_value(&err).expect("serialize rate-limited error");
    assert_eq!(json["code"], "RATE_LIMITED");
    assert_eq!(json["status"], 429);

    assert!(
        guard.check_rate_limit(RateBucket::HeavyCompute, "ai-2").is_ok(),
        "independent key must have its own bucket"
    );
}

#[test]
fn standard_write_allows_bulk_import_and_blocks_runaway_burst() {
    let guard = RequestGuard::new();

    for _ in 0..100 {
        assert!(guard
            .check_rate_limit(RateBucket::StandardWrite, "create_product")
            .is_ok());
    }
    for _ in 100..300 {
        assert!(guard
            .check_rate_limit(RateBucket::StandardWrite, "create_product")
            .is_ok());
    }
    let burst = guard.check_rate_limit(RateBucket::StandardWrite, "create_product");
    assert!(matches!(burst, Err(AppError::RateLimited(_))));
}

#[test]
fn heavy_slot_guard_caps_concurrency_and_releases_on_drop() {
    let guard = RequestGuard::new();

    let slot1 = guard.acquire_heavy_slot(2).expect("first heavy slot");
    let slot2 = guard.acquire_heavy_slot(2).expect("second heavy slot");

    let err = match guard.acquire_heavy_slot(2) {
        Ok(_) => panic!("third concurrent heavy slot must be rejected"),
        Err(err) => err,
    };
    assert!(matches!(err, AppError::RateLimited(_)));

    drop(slot1);
    let slot3 = guard
        .acquire_heavy_slot(2)
        .expect("slot should free up immediately on drop");

    drop(slot2);
    drop(slot3);
    assert!(guard.acquire_heavy_slot(2).is_ok());
}

#[test]
fn claim_idempotency_releases_failed_writes_and_blocks_committed_duplicates() {
    let guard = RequestGuard::new();

    let uncommitted = guard
        .claim_idempotency("tab-1", "req-retry", Duration::from_millis(200))
        .expect("initial claim");
    drop(uncommitted);

    let committed = guard
        .claim_idempotency("tab-1", "req-retry", Duration::from_millis(80))
        .expect("retry after uncommitted drop must succeed");
    committed.commit();

    let dup = match guard.claim_idempotency("tab-1", "req-retry", Duration::from_millis(80)) {
        Ok(_) => panic!("duplicate key after commit inside TTL must be rejected"),
        Err(err) => err,
    };
    assert!(matches!(dup, AppError::RateLimited(_)));

    assert!(
        guard
            .claim_idempotency("tab-1", "req-2", Duration::from_millis(80))
            .is_ok(),
        "different key must succeed"
    );
    assert!(
        guard
            .claim_idempotency("tab-2", "req-retry", Duration::from_millis(80))
            .is_ok(),
        "same key in another scope must succeed"
    );

    std::thread::sleep(Duration::from_millis(100));
    assert!(
        guard
            .claim_idempotency("tab-1", "req-retry", Duration::from_millis(80))
            .is_ok(),
        "expired key must be allowed again"
    );
}

#[test]
fn buckets_are_isolated_and_reject_oversized_keys() {
    let guard = RequestGuard::new();

    for i in 0..256 {
        assert!(guard
            .check_rate_limit(RateBucket::AuthOtp, &format!("otp-{i}"))
            .is_ok());
    }
    let overflow = guard.check_rate_limit(RateBucket::AuthOtp, "otp-overflow");
    assert!(matches!(overflow, Err(AppError::RateLimited(_))));

    assert!(
        guard
            .check_rate_limit(RateBucket::StandardWrite, "create_invoice")
            .is_ok(),
        "AuthOtp saturation must never exhaust StandardWrite"
    );
    assert!(
        guard
            .check_rate_limit(RateBucket::HeavyCompute, "backup")
            .is_ok(),
        "AuthOtp saturation must never exhaust HeavyCompute"
    );

    let long_key = "x".repeat(129);
    assert!(matches!(
        guard.check_rate_limit(RateBucket::StandardRead, &long_key),
        Err(AppError::Validation(_))
    ));
    assert!(matches!(
        guard.claim_idempotency("tab-1", &long_key, Duration::from_secs(10)),
        Err(AppError::Validation(_))
    ));
}
