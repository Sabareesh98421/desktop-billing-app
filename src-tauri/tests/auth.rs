use desktop_billing_app_lib::domain::{
    InvoiceTaxMode, NewInvoice, NewInvoiceLine, NewParty, NewProduct, NewUser, PartyType, UserRole,
};
use desktop_billing_app_lib::services::{auth, billing, inventory};
use desktop_billing_app_lib::{DatabaseConfig, DbDriver, DbPool};
use sqlx::Row;

async fn test_db() -> DbPool {
    DbPool::connect(&DatabaseConfig {
        driver: DbDriver::Sqlite,
        sqlite_path: ":memory:".to_string(),
        postgres_url_env: "DATABASE_URL".to_string(),
        max_connections: 1,
        read_only_query_timeout_ms: 3000,
        read_only_max_rows: 200,
    })
    .await
    .expect("in-memory sqlite should migrate")
}

#[tokio::test]
async fn superadmin_and_safe_mode_otp_seed_hashed_and_enforce_data_entry_only() {
    let db = test_db().await;
    auth::seed_auth_defaults(
        &db,
        "Store Superadmin",
        Some("+91 98765 43210"),
        Some("112233"),
        Some("998877"),
    )
    .await
    .expect("seed superadmin & safe-mode otp");

    // Verify OTP is stored hashed in SQLite, never plaintext
    let DbPool::Sqlite(pool) = &db else {
        panic!("expected sqlite");
    };
    let stored_json: String = sqlx::query(
        "SELECT value_json FROM app_settings WHERE key = 'auth.default_safe_mode_otp'",
    )
    .fetch_one(pool)
    .await
    .expect("safe-mode otp stored")
    .get("value_json");
    assert!(!stored_json.contains("112233"), "OTP must never be stored in plaintext");

    // Verify users table blocks hard DELETE
    let del_err = sqlx::query("DELETE FROM users").execute(pool).await;
    assert!(del_err.is_err(), "hard delete on users must be blocked");

    // Login with Default Safe-Mode OTP -> safe_mode = true
    let safe_session = auth::login_with_otp(&db, "9876543210", "112233")
        .await
        .expect("safe-mode login should succeed");
    assert!(safe_session.safe_mode);
    assert_eq!(safe_session.role, UserRole::Superadmin);

    // Data entry ALLOWED in Safe Mode: create product, add stock (+10), add customer, create invoice
    let product = inventory::create_product(
        &db,
        NewProduct {
            sku: "SAFE-1".to_string(),
            name: "Safe Mode Item".to_string(),
            unit: "pcs".to_string(),
            unit_price_minor: 10_000,
            cost_price_minor: 0,
            tax_rate_bps: 1800,
            reorder_level: 2,
            ..Default::default()
        },
    )
    .await
    .expect("create product allowed in safe mode");

    inventory::adjust_stock(&db, &product.id, 10, "Opening stock")
        .await
        .expect("positive stock receipt allowed in safe mode");

    let party = billing::create_party(
        &db,
        NewParty {
            name: "Walk-in customer".to_string(),
            party_type: PartyType::Customer,
            contact: "".to_string(),
            opening_balance_minor: 0,
        },
    )
    .await
    .expect("create customer allowed in safe mode");

    let inv = billing::create_invoice(
        &db,
        NewInvoice {
            party_id: party.id,
            tax_mode: InvoiceTaxMode::IntraState,
            lines: vec![NewInvoiceLine {
                product_id: product.id.clone(),
                quantity: 2,
            }],
        },
    )
    .await
    .expect("create invoice allowed in safe mode");

    // Destructive/reversal/admin actions BLOCKED in Safe Mode
    assert!(
        billing::reverse_invoice(&db, &inv.id).await.is_err(),
        "invoice reversal must be blocked in safe mode"
    );
    assert!(
        inventory::adjust_stock(&db, &product.id, -1, "Write-off")
            .await
            .is_err(),
        "negative stock removal must be blocked in safe mode"
    );
    assert!(
        auth::create_user(
            &db,
            NewUser {
                name: "Cashier 1".to_string(),
                mobile: "9000012345".to_string(),
                role: UserRole::Cashier,
            }
        )
        .await
        .is_err(),
        "creating users must be blocked in safe mode"
    );
    assert!(
        auth::list_users(&db).await.is_err(),
        "listing users must be blocked in safe mode"
    );

    // Logging out must fail closed (cannot bypass safe mode by logging out!)
    auth::logout(&db).await.expect("logout");
    assert!(
        billing::reverse_invoice(&db, &inv.id).await.is_err(),
        "invoice reversal must remain blocked when logged out"
    );
}

#[tokio::test]
async fn admin_issued_otp_grants_full_session_and_is_single_use() {
    let db = test_db().await;
    auth::seed_auth_defaults(
        &db,
        "Store Superadmin",
        Some("9876543210"),
        Some("112233"),
        Some("998877"),
    )
    .await
    .expect("seed auth");

    // Wrong OTP fails
    assert!(auth::login_with_otp(&db, "9876543210", "000000").await.is_err());

    // Superadmin full login via bootstrap OTP
    let admin_session = auth::login_with_otp(&db, "9876543210", "998877")
        .await
        .expect("superadmin full login");
    assert!(!admin_session.safe_mode);

    // Create cashier user & issue a one-time OTP
    let cashier = auth::create_user(
        &db,
        NewUser {
            name: "Counter Clerk".to_string(),
            mobile: "+91 91234 56789".to_string(),
            role: UserRole::Cashier,
        },
    )
    .await
    .expect("create cashier");
    assert_eq!(cashier.mobile, "9123456789");

    let issued = auth::issue_otp_for_user(&db, "9123456789")
        .await
        .expect("issue otp");
    assert_eq!(issued.otp.len(), 6);

    // Cashier logs in with admin-issued OTP -> full session (safe_mode = false)
    let clerk_session = auth::login_with_otp(&db, "9123456789", &issued.otp)
        .await
        .expect("clerk login with admin-issued otp");
    assert!(!clerk_session.safe_mode);
    assert_eq!(clerk_session.role, UserRole::Cashier);

    // Replaying the same admin-issued OTP must fail (single-use)
    assert!(
        auth::login_with_otp(&db, "9123456789", &issued.otp)
            .await
            .is_err(),
        "consumed OTP must not be reusable"
    );
}
