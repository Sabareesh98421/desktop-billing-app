use desktop_billing_app_lib::{
    config::{DatabaseConfig, DbDriver},
    db::DbPool,
    domain::{InvoiceStatus, NewInvoice, NewInvoiceLine, NewParty, NewProduct, PartyType},
    error::AppError,
    services::{
        billing::{create_invoice, create_party, list_invoices, reverse_invoice},
        inventory::{adjust_stock, create_product, list_products},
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
async fn create_invoice_atomically_deducts_stock_and_posts_ledger_and_reverses_cleanly() {
    let db = memory_db().await;

    let customer = create_party(
        &db,
        NewParty {
            name: "Walk-in Customer".to_string(),
            party_type: PartyType::Customer,
            contact: "9876543210".to_string(),
            opening_balance_minor: 0,
        },
    )
    .await
    .expect("party should be created");

    let product = create_product(
        &db,
        NewProduct {
            sku: "MED-101".to_string(),
            name: "Nitrile Gloves".to_string(),
            unit: "box".to_string(),
            unit_price_minor: 50_000, // ₹500.00
            tax_rate_bps: 1_800,      // 18%
            reorder_level: 2,
        },
    )
    .await
    .expect("product should be created");

    adjust_stock(&db, &product.id, 10, "Opening stock")
        .await
        .expect("stock receipt");

    // Invoice 2 boxes @ ₹500.00 = ₹1,000.00 + 18% GST (₹180.00) = ₹1,180.00
    let invoice = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id.clone(),
            is_interstate: false,
            lines: vec![NewInvoiceLine {
                product_id: product.id.clone(),
                quantity: 2,
            }],
        },
    )
    .await
    .expect("invoice should be created");

    assert_eq!(invoice.subtotal_minor, 100_000);
    assert_eq!(invoice.tax_total_minor, 18_000);
    assert_eq!(invoice.grand_total_minor, 118_000);
    assert_eq!(invoice.status, InvoiceStatus::Posted);

    // Stock deducted to 8
    let catalog = list_products(&db).await.expect("list products");
    assert_eq!(catalog[0].stock_on_hand, 8);

    // Reverse invoice -> stock restored to 10, ledger running balance back to 0
    let reversal = reverse_invoice(&db, &invoice.id)
        .await
        .expect("reversal should succeed");
    assert_eq!(reversal.status, InvoiceStatus::Reversed);
    assert_eq!(reversal.reversal_of_id.as_deref(), Some(invoice.id.as_str()));
    assert_eq!(reversal.grand_total_minor, -118_000);

    let catalog_after = list_products(&db).await.expect("list products after reversal");
    assert_eq!(catalog_after[0].stock_on_hand, 10);

    let DbPool::Sqlite(pool) = &db else {
        panic!("expected sqlite");
    };
    let latest_balance: i64 = sqlx::query(
        "SELECT running_balance_minor FROM ledger_entries WHERE party_id = ? ORDER BY rowid DESC LIMIT 1",
    )
    .bind(&customer.id)
    .fetch_one(pool)
    .await
    .expect("ledger entry")
    .get(0);
    assert_eq!(latest_balance, 0);

    // Double reversal must be rejected
    let dup = reverse_invoice(&db, &invoice.id)
        .await
        .expect_err("duplicate reversal must fail");
    assert!(matches!(dup, AppError::Validation(_)));

    let all_invoices = list_invoices(&db).await.expect("list invoices");
    assert_eq!(all_invoices.len(), 2);
}

#[tokio::test]
async fn create_invoice_rejects_insufficient_stock_atomically() {
    let db = memory_db().await;
    let customer = create_party(
        &db,
        NewParty {
            name: "Clinic A".to_string(),
            party_type: PartyType::Customer,
            contact: String::new(),
            opening_balance_minor: 0,
        },
    )
    .await
    .unwrap();
    let product = create_product(
        &db,
        NewProduct {
            sku: "SKU-LOW".to_string(),
            name: "Syringe".to_string(),
            unit: "pack".to_string(),
            unit_price_minor: 10_000,
            tax_rate_bps: 1_200,
            reorder_level: 5,
        },
    )
    .await
    .unwrap();
    adjust_stock(&db, &product.id, 1, "Opening stock")
        .await
        .unwrap();

    let err = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id,
            is_interstate: false,
            lines: vec![NewInvoiceLine {
                product_id: product.id,
                quantity: 3,
            }],
        },
    )
    .await
    .expect_err("insufficient stock must reject invoice");
    assert!(matches!(err, AppError::Validation(msg) if msg.contains("Insufficient stock")));

    assert!(list_invoices(&db).await.unwrap().is_empty());
}
