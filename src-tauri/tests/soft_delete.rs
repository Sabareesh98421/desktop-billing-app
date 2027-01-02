use desktop_billing_app_lib::{
    config::{DatabaseConfig, DbDriver},
    db::DbPool,
    domain::{NewParty, NewProduct, NewUser, PartyType, UserRole},
    services::{
        auth::{create_user, issue_otp_for_user, login_with_otp, logout, seed_auth_defaults},
        billing::{create_party, list_parties, soft_delete_party},
        inventory::{adjust_stock, create_product, list_products, soft_delete_product},
    },
};
use sqlx::Row;

async fn memory_db() -> DbPool {
    DbPool::connect(&DatabaseConfig {
        driver: DbDriver::Sqlite,
        sqlite_path: ":memory:".to_string(),
        postgres_url_env: "DATABASE_URL".to_string(),
        max_connections: 1,
        read_only_query_timeout_ms: 3_000,
        read_only_max_rows: 200,
    })
    .await
    .expect("in-memory sqlite should initialize")
}

#[tokio::test]
async fn hard_delete_is_blocked_on_all_business_tables_and_soft_delete_requires_superadmin() {
    let db = memory_db().await;
    seed_auth_defaults(
        &db,
        "Owner",
        Some("9900000001"),
        Some("000000"),
        Some("112233"),
    )
    .await
    .expect("seed superadmin");

    // 1. Login as Superadmin and create a product, party, and an Admin user
    login_with_otp(&db, "9900000001", "112233")
        .await
        .expect("superadmin login");

    let prod = create_product(
        &db,
        NewProduct {
            sku: "SD-01".to_string(),
            name: "Soft Delete Test Item".to_string(),
            unit: "pcs".to_string(),
            unit_price_minor: 10_000,
            cost_price_minor: 0,
            tax_rate_bps: 1_800,
            reorder_level: 2,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    adjust_stock(&db, &prod.id, 5, "Opening").await.unwrap();

    let party = create_party(
        &db,
        NewParty {
            name: "Soft Delete Buyer".to_string(),
            party_type: PartyType::Customer,
            contact: "9888888888".to_string(),
            opening_balance_minor: 0,
        },
    )
    .await
    .unwrap();

    create_user(
        &db,
        NewUser {
            name: "Store Admin".to_string(),
            mobile: "9900000002".to_string(),
            role: UserRole::Admin,
        },
    )
    .await
    .unwrap();
    let admin_otp = issue_otp_for_user(&db, "9900000002").await.unwrap();

    // 2. Hard DELETE at DB level must fail on products, parties, app_settings, etc.
    let DbPool::Sqlite(pool) = &db else {
        panic!("expected sqlite");
    };
    assert!(
        sqlx::query("DELETE FROM products WHERE id = ?")
            .bind(&prod.id)
            .execute(pool)
            .await
            .is_err(),
        "hard delete on products must be blocked"
    );
    assert!(
        sqlx::query("DELETE FROM parties WHERE id = ?")
            .bind(&party.id)
            .execute(pool)
            .await
            .is_err(),
        "hard delete on parties must be blocked"
    );

    // 3. Switch to Admin (non-superadmin): soft_delete must be rejected
    logout(&db).await.unwrap();
    login_with_otp(&db, "9900000002", &admin_otp.otp)
        .await
        .expect("admin login");
    assert!(
        soft_delete_product(&db, &prod.id).await.is_err(),
        "non-superadmin cannot soft-delete products"
    );
    assert!(
        soft_delete_party(&db, &party.id).await.is_err(),
        "non-superadmin cannot soft-delete parties"
    );

    // 4. Switch to Safe Mode: soft_delete must be rejected
    logout(&db).await.unwrap();
    login_with_otp(&db, "9900000001", "000000")
        .await
        .expect("safe mode login");
    assert!(
        soft_delete_product(&db, &prod.id).await.is_err(),
        "safe mode cannot soft-delete products"
    );

    // 5. Switch back to full Superadmin: soft_delete sets deleted_at timestamp and hides from active lists
    logout(&db).await.unwrap();
    login_with_otp(&db, "9900000001", "112233")
        .await
        .expect("superadmin login");
    soft_delete_product(&db, &prod.id)
        .await
        .expect("superadmin soft-delete product");
    soft_delete_party(&db, &party.id)
        .await
        .expect("superadmin soft-delete party");

    // Verify deleted_at is populated (row still exists in DB, not hard deleted)
    let deleted_at: Option<String> =
        sqlx::query("SELECT deleted_at FROM products WHERE id = ?")
            .bind(&prod.id)
            .fetch_one(pool)
            .await
            .unwrap()
            .get(0);
    assert!(deleted_at.is_some(), "deleted_at timestamp must be set");

    // Verify active listings exclude soft-deleted records
    assert!(list_products(&db).await.unwrap().is_empty());
    assert!(list_parties(&db).await.unwrap().is_empty());
    assert!(
        adjust_stock(&db, &prod.id, 1, "Should fail").await.is_err(),
        "cannot adjust stock of soft-deleted product"
    );
}
