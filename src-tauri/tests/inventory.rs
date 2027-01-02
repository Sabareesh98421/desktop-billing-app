use desktop_billing_app_lib::{
    config::{DatabaseConfig, DbDriver},
    db::DbPool,
    domain::{NewProduct, StockAdjustment, UpdateProduct},
    error::AppError,
    services::inventory::{
        adjust_stock, adjust_stock_with_metadata, create_product, list_all_stock_movements,
        list_products, list_stock_movements, update_product,
    },
};
use sqlx::Row;

async fn database() -> DbPool {
    DbPool::connect(&DatabaseConfig {
        driver: DbDriver::Sqlite,
        sqlite_path: ":memory:".to_string(),
        postgres_url_env: "DATABASE_URL".to_string(),
        max_connections: 1,
        read_only_query_timeout_ms: 3_000,
        read_only_max_rows: 200,
    })
    .await
    .expect("in-memory database should initialize")
}

async fn file_database() -> (DbPool, std::path::PathBuf) {
    let directory = std::env::temp_dir()
        .join("opencode")
        .join(format!("billing-inventory-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&directory).expect("test database directory should be created");
    let db = DbPool::connect(&DatabaseConfig {
        driver: DbDriver::Sqlite,
        sqlite_path: directory.join("inventory.db").to_string_lossy().into_owned(),
        postgres_url_env: "BILLING_TEST_UNUSED_POSTGRES_URL".to_string(),
        max_connections: 5,
        read_only_query_timeout_ms: 3_000,
        read_only_max_rows: 200,
    })
    .await
    .expect("file database should initialize");
    (db, directory)
}

fn product_input() -> NewProduct {
    NewProduct {
        sku: " SKU-001 ".to_string(),
        name: " Surgical gloves ".to_string(),
        unit: " box ".to_string(),
        unit_price_minor: 12_500,
        cost_price_minor: 9_000,
        tax_rate_bps: 1_800,
        reorder_level: 5,
        ..Default::default()
    }
}

#[tokio::test]
async fn create_product_normalizes_fields_and_lists_zero_stock() {
    let db = database().await;

    let created = create_product(&db, product_input())
        .await
        .expect("valid product should be created");
    assert!(!created.id.is_empty());
    assert_eq!(created.sku, "SKU-001");
    assert_eq!(created.name, "Surgical gloves");
    assert_eq!(created.unit, "box");
    assert_eq!(created.unit_price_minor, 12_500);
    assert_eq!(created.cost_price_minor, 9_000);
    assert_eq!(created.tax_rate_bps, 1_800);
    assert_eq!(created.reorder_level, 5);
    assert_eq!(created.stock_on_hand, 0);

    let products = list_products(&db).await.expect("catalog should load");
    assert_eq!(products, vec![created]);
}

#[tokio::test]
async fn create_and_update_product_reject_negative_cost_price() {
    let db = database().await;
    let mut bad = product_input();
    bad.cost_price_minor = -1;
    let err = create_product(&db, bad)
        .await
        .expect_err("negative purchase price must fail");
    assert!(matches!(err, AppError::Validation(msg) if msg == "Purchase price cannot be negative"));

    let created = create_product(&db, product_input()).await.unwrap();
    let upd_err = update_product(
        &db,
        UpdateProduct {
            id: created.id,
            sku: created.sku,
            name: created.name,
            unit: created.unit,
            unit_price_minor: 12_500,
            cost_price_minor: -50,
            tax_rate_bps: 1_800,
            reorder_level: 5,
        },
    )
    .await
    .expect_err("negative purchase price on update must fail");
    assert!(matches!(upd_err, AppError::Validation(msg) if msg == "Purchase price cannot be negative"));
}

#[test]
fn deserializes_legacy_product_json_without_cost_price_minor() {
    let legacy = r#"{"sku":"OLD-1","name":"Old Wire","unit":"pcs","unitPriceMinor":1000,"taxRateBps":1800,"reorderLevel":2}"#;
    let parsed: NewProduct = serde_json::from_str(legacy).expect("legacy NewProduct must deserialize");
    assert_eq!(parsed.cost_price_minor, 0);
}

#[tokio::test]
async fn create_product_rejects_blank_fields_and_negative_numbers() {
    let db = database().await;
    let cases = [
        ("sku", "SKU is required"),
        ("name", "Product name is required"),
        ("unit", "Unit is required"),
        ("unit_price_minor", "Unit price cannot be negative"),
        ("tax_rate_bps", "Tax rate cannot be negative"),
        ("tax_rate_bps_high", "Tax rate cannot exceed 100%"),
        ("reorder_level", "Reorder level cannot be negative"),
    ];

    for (field, expected_message) in cases {
        let mut input = product_input();
        match field {
            "sku" => input.sku = "  ".to_string(),
            "name" => input.name = "  ".to_string(),
            "unit" => input.unit = "  ".to_string(),
            "unit_price_minor" => input.unit_price_minor = -1,
            "tax_rate_bps" => input.tax_rate_bps = -1,
            "tax_rate_bps_high" => input.tax_rate_bps = 10_001,
            "reorder_level" => input.reorder_level = -1,
            _ => unreachable!(),
        }

        let error = create_product(&db, input)
            .await
            .expect_err("invalid product should be rejected");
        assert!(matches!(error, AppError::Validation(message) if message == expected_message));
    }
}

#[tokio::test]
async fn create_product_enforces_input_length_limits() {
    let db = database().await;
    let cases = [
        ("sku", 65, "SKU cannot exceed 64 characters"),
        ("name", 201, "Product name cannot exceed 200 characters"),
        ("unit", 33, "Unit cannot exceed 32 characters"),
    ];

    for (field, length, expected_message) in cases {
        let mut input = product_input();
        let value = "x".repeat(length);
        match field {
            "sku" => input.sku = value,
            "name" => input.name = value,
            "unit" => input.unit = value,
            _ => unreachable!(),
        }

        let error = create_product(&db, input)
            .await
            .expect_err("overlong product input should be rejected");
        assert!(matches!(error, AppError::Validation(message) if message == expected_message));
    }
}

#[tokio::test]
async fn create_product_rejects_numeric_and_non_discipline_units() {
    let db = database().await;
    for bad_unit in ["20", "30", "10mm", "abc123", "banana"] {
        let mut input = product_input();
        input.unit = bad_unit.to_string();
        let err = create_product(&db, input)
            .await
            .expect_err("numeric or invalid unit must be rejected");
        assert!(matches!(err, AppError::Validation(msg) if msg.contains("Electrical or Plumbing unit")));
    }

    let mut valid_mm = product_input();
    valid_mm.sku = "ELC-MM-1".to_string();
    valid_mm.unit = "MM".to_string();
    let created = create_product(&db, valid_mm)
        .await
        .expect("mm unit should be accepted");
    assert_eq!(created.unit, "mm");
}

#[tokio::test]
async fn create_product_rejects_duplicate_sku() {
    let db = database().await;
    create_product(&db, product_input())
        .await
        .expect("first SKU should be accepted");

    let mut lowercase_input = product_input();
    lowercase_input.sku = " sku-001 ".to_string();
    let error = create_product(&db, lowercase_input)
        .await
        .expect_err("case-insensitive duplicate SKU should be rejected");
    assert!(matches!(error, AppError::Validation(message) if message == "SKU already exists"));
}

#[tokio::test]
async fn stock_adjustments_update_balance_and_never_allow_negative_stock() {
    let db = database().await;
    let product = create_product(&db, product_input())
        .await
        .expect("product should be created");

    let received = adjust_stock(&db, &product.id, 12, "Opening stock")
        .await
        .expect("stock receipt should succeed");
    assert_eq!(received.stock_on_hand, 12);

    let issued = adjust_stock(&db, &product.id, -4, "Manual issue")
        .await
        .expect("stock issue should succeed");
    assert_eq!(issued.stock_on_hand, 8);

    let error = adjust_stock(&db, &product.id, -9, "Invalid issue")
        .await
        .expect_err("stock cannot become negative");
    assert!(matches!(error, AppError::Validation(message) if message == "Insufficient stock"));

    let products = list_products(&db).await.expect("catalog should load");
    assert_eq!(products[0].stock_on_hand, 8);

    let DbPool::Sqlite(pool) = &db else {
        panic!("expected sqlite pool");
    };
    let movement_count: i64 = sqlx::query("SELECT COUNT(*) FROM stock_movements")
        .fetch_one(pool)
        .await
        .expect("movement count should load")
        .get(0);
    assert_eq!(movement_count, 2, "failed adjustment must not be recorded");
}

#[tokio::test]
async fn stock_adjustment_validates_product_delta_and_reason() {
    let db = database().await;
    let product = create_product(&db, product_input())
        .await
        .expect("product should be created");

    let zero_error = adjust_stock(&db, &product.id, 0, "No change")
        .await
        .expect_err("zero adjustment should be rejected");
    assert!(matches!(zero_error, AppError::Validation(message) if message == "Stock adjustment cannot be zero"));

    let reason_error = adjust_stock(&db, &product.id, 1, "  ")
        .await
        .expect_err("blank reason should be rejected");
    assert!(matches!(reason_error, AppError::Validation(message) if message == "Adjustment reason is required"));

    let long_reason_error = adjust_stock(&db, &product.id, 1, &"x".repeat(501))
        .await
        .expect_err("overlong reason should be rejected");
    assert!(matches!(long_reason_error, AppError::Validation(message) if message == "Adjustment reason cannot exceed 500 characters"));

    let blank_product_error = adjust_stock(&db, "   ", 1, "Receipt")
        .await
        .expect_err("blank product id should be rejected early");
    assert!(matches!(blank_product_error, AppError::Validation(message) if message == "Product ID is required"));

    let product_error = adjust_stock(&db, "missing-product", 1, "Receipt")
        .await
        .expect_err("unknown product should be rejected");
    assert!(matches!(product_error, AppError::Validation(message) if message == "Product not found"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_stock_deductions_are_serialized_without_lock_errors() {
    let (db, directory) = file_database().await;
    let product = create_product(&db, product_input())
        .await
        .expect("product should be created");
    adjust_stock(&db, &product.id, 1, "Opening stock")
        .await
        .expect("opening stock should succeed");

    let mut tasks = tokio::task::JoinSet::new();
    for _ in 0..8 {
        let db = db.clone();
        let product_id = product.id.clone();
        tasks.spawn(async move { adjust_stock(&db, &product_id, -1, "Concurrent sale").await });
    }

    let mut successes = 0;
    let mut errors = Vec::new();
    while let Some(result) = tasks.join_next().await {
        match result.expect("stock adjustment task should not panic") {
            Ok(_) => successes += 1,
            Err(error) => errors.push(error),
        }
    }

    let final_stock = list_products(&db).await.expect("catalog should load")[0].stock_on_hand;
    let only_insufficient_stock_errors = errors.iter().all(|error| {
        matches!(error, AppError::Validation(message) if message == "Insufficient stock")
    });

    if let DbPool::Sqlite(pool) = &db {
        pool.close().await;
    }
    drop(db);
    let _ = std::fs::remove_dir_all(directory);

    assert_eq!(successes, 1, "only the available unit can be deducted");
    assert_eq!(errors.len(), 7);
    assert!(
        only_insufficient_stock_errors,
        "serialized contenders should report insufficient stock, not SQLite lock errors: {errors:?}"
    );
    assert_eq!(final_stock, 0);
}

#[tokio::test]
async fn list_all_stock_movements_returns_per_product_balances_newest_first() {
    let db = database().await;
    let p1 = create_product(&db, product_input())
        .await
        .expect("product 1 created");
    let mut second = product_input();
    second.sku = "SKU-002".to_string();
    second.name = "PVC Elbow 25mm".to_string();
    let p2 = create_product(&db, second).await.expect("product 2 created");

    adjust_stock(&db, &p1.id, 10, "Purchase receipt")
        .await
        .expect("p1 receipt");
    adjust_stock(&db, &p2.id, 25, "Bill import (supplier.pdf)")
        .await
        .expect("p2 receipt");
    adjust_stock(&db, &p1.id, -3, "Manual issue")
        .await
        .expect("p1 issue");

    let all = list_all_stock_movements(&db)
        .await
        .expect("all movements should load");
    assert_eq!(all.len(), 3);
    assert_eq!(all[0].product_id, p1.id);
    assert_eq!(all[0].quantity_delta, -3);
    assert_eq!(all[0].balance_after, 7);
    assert_eq!(all[1].product_id, p2.id);
    assert_eq!(all[1].balance_after, 25);
    assert_eq!(all[2].product_id, p1.id);
    assert_eq!(all[2].balance_after, 10);
}

#[tokio::test]
async fn update_product_enforces_discipline_units_and_preserves_stock() {
    let db = database().await;
    let created = create_product(&db, product_input())
        .await
        .expect("product should be created");
    adjust_stock(&db, &created.id, 12, "Opening stock")
        .await
        .expect("stock should be added");

    let numeric_err = update_product(
        &db,
        UpdateProduct {
            id: created.id.clone(),
            sku: created.sku.clone(),
            name: created.name.clone(),
            unit: "20".to_string(),
            unit_price_minor: 2000,
            cost_price_minor: 0,
            tax_rate_bps: 1800,
            reorder_level: 5,
        },
    )
    .await
    .expect_err("numeric unit should be rejected on update");
    assert!(matches!(numeric_err, AppError::Validation(_)));

    let updated = update_product(
        &db,
        UpdateProduct {
            id: created.id.clone(),
            sku: "sku-001-upd".to_string(),
            name: "1.5 Sqmm Wire Coil".to_string(),
            unit: "COIL".to_string(),
            unit_price_minor: 145000,
            cost_price_minor: 120000,
            tax_rate_bps: 1800,
            reorder_level: 8,
        },
    )
    .await
    .expect("valid electrical unit update should succeed");

    assert_eq!(updated.sku, "SKU-001-UPD");
    assert_eq!(updated.unit, "coil");
    assert_eq!(updated.unit_price_minor, 145000);
    assert_eq!(updated.cost_price_minor, 120000);
    assert_eq!(updated.stock_on_hand, 12);
}

#[tokio::test]
async fn migration_0007_and_purchase_gst_metadata_persist_on_create_and_adjust() {
    let db = database().await;

    let mut input = product_input();
    input.sku = "GST-PUR-1".to_string();
    input.cost_price_minor = 50_000;
    input.initial_stock = 10;
    input.purchase_tax_rate_bps = 1_800;
    input.purchase_tax_minor = 90_000;
    input.tax_inclusive = false;

    let created = create_product(&db, input)
        .await
        .expect("product with opening stock and purchase GST should be created");
    assert_eq!(created.stock_on_hand, 10);

    let after_create = list_stock_movements(&db, &created.id)
        .await
        .expect("movements should load");
    assert_eq!(after_create.len(), 1);
    assert_eq!(after_create[0].quantity_delta, 10);
    assert_eq!(after_create[0].unit_cost_minor, 50_000);
    assert_eq!(after_create[0].purchase_tax_rate_bps, 1_800);
    assert_eq!(after_create[0].purchase_tax_minor, 90_000);
    assert!(!after_create[0].tax_inclusive);

    let restocked = adjust_stock_with_metadata(
        &db,
        StockAdjustment {
            product_id: created.id.clone(),
            quantity_delta: 5,
            reason: "Bill import (INV-63)".to_string(),
            unit_cost_minor: 11_800,
            purchase_tax_rate_bps: 1_800,
            purchase_tax_minor: 9_000,
            tax_inclusive: true,
        },
    )
    .await
    .expect("purchase GST stock adjustment should succeed");
    assert_eq!(restocked.stock_on_hand, 15);

    let all = list_all_stock_movements(&db)
        .await
        .expect("all movements should load");
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].balance_after, 15);
    assert_eq!(all[0].unit_cost_minor, 11_800);
    assert_eq!(all[0].purchase_tax_rate_bps, 1_800);
    assert_eq!(all[0].purchase_tax_minor, 9_000);
    assert!(all[0].tax_inclusive);

    // Reject negative / out-of-range purchase GST fields
    let mut bad_product = product_input();
    bad_product.sku = "BAD-INIT".to_string();
    bad_product.initial_stock = -1;
    assert!(matches!(
        create_product(&db, bad_product).await,
        Err(AppError::Validation(_))
    ));

    for (cost, bps, tax) in [(-1, 1800, 0), (100, -1, 0), (100, 10_001, 0), (100, 1800, -1)] {
        let err = adjust_stock_with_metadata(
            &db,
            StockAdjustment {
                product_id: created.id.clone(),
                quantity_delta: 1,
                reason: "Bad GST".to_string(),
                unit_cost_minor: cost,
                purchase_tax_rate_bps: bps,
                purchase_tax_minor: tax,
                tax_inclusive: false,
            },
        )
        .await;
        assert!(matches!(err, Err(AppError::Validation(_))));
    }

    // Legacy JSON without purchase GST fields deserializes with defaults
    let legacy_adj = r#"{"productId":"p1","quantityDelta":3,"reason":"Opening"}"#;
    let parsed_adj: StockAdjustment =
        serde_json::from_str(legacy_adj).expect("legacy StockAdjustment must deserialize");
    assert_eq!(parsed_adj.unit_cost_minor, 0);
    assert_eq!(parsed_adj.purchase_tax_rate_bps, 0);
    assert_eq!(parsed_adj.purchase_tax_minor, 0);
    assert!(!parsed_adj.tax_inclusive);
}
