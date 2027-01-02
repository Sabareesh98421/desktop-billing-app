use desktop_billing_app_lib::{
    config::{DatabaseConfig, DbDriver},
    db::{sqlite::connect_sqlite_readonly, DbPool},
    domain::{
        GstScope, GstSlab, InvoiceStatus, InvoiceTaxMode, NewInvoice, NewInvoiceLine, NewParty,
        NewProduct, PartyType,
    },
    error::AppError,
    services::{
        billing::{create_invoice, create_party, list_invoices, reverse_invoice},
        inventory::{adjust_stock, create_product, list_products},
        settings::{get_tax_settings, save_tax_settings},
    },
};
use sqlx::Row;

async fn temp_file_db() -> (DbPool, String, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!("billing-blackbox-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let db_path = dir.join("blackbox.db");
    let path_str = db_path.to_string_lossy().into_owned();
    let cfg = DatabaseConfig {
        driver: DbDriver::Sqlite,
        sqlite_path: path_str.clone(),
        postgres_url_env: "DATABASE_URL".to_string(),
        max_connections: 5,
        read_only_query_timeout_ms: 3_000,
        read_only_max_rows: 200,
    };
    let db = DbPool::connect(&cfg).await.expect("connect temp sqlite");
    (db, format!("sqlite://{path_str}"), dir)
}

#[tokio::test]
async fn blackbox_full_shopkeeper_day_settings_inventory_gst_igst_nongst_reversal_and_readonly() {
    let (db, db_url, dir) = temp_file_db().await;

    // 1. Settings: load defaults, switch to PerProduct for mixed-slab test, add 15% slab, reject bad GSTIN / formula injection
    let mut settings = get_tax_settings(&db).await.expect("default settings");
    assert_eq!(settings.gst_scope, GstScope::WholeBill);
    settings.gst_scope = GstScope::PerProduct;
    settings.company_name = "Sri Murugan Medicals".to_string();
    settings.gstin = "33AABCU9603R1ZM".to_string();
    settings.slabs.push(GstSlab {
        id: "special-15".to_string(),
        name: "Special (15%)".to_string(),
        total_rate_bps: 1_500,
        sgst_rate_bps: 750,
        cgst_rate_bps: 750,
        is_default: false,
    });
    let saved_settings = save_tax_settings(&db, settings)
        .await
        .expect("save settings");
    assert_eq!(saved_settings.slabs.len(), 6);

    let mut bad_formula = saved_settings.clone();
    bad_formula.sgst_formula = "alert(1)".to_string();
    assert!(matches!(
        save_tax_settings(&db, bad_formula).await,
        Err(AppError::Validation(_))
    ));

    // 2. Inventory: add 2 products, reject duplicate case-insensitive SKU, receive stock
    let gloves = create_product(
        &db,
        NewProduct {
            sku: "med-001".to_string(),
            name: "Nitrile Gloves".to_string(),
            unit: "box".to_string(),
            unit_price_minor: 50_000, // ₹500.00
            cost_price_minor: 0,
            tax_rate_bps: 1_800,      // 18%
            reorder_level: 3,
            ..Default::default()
        },
    )
    .await
    .expect("create gloves");
    assert_eq!(gloves.sku, "MED-001");

    let mask = create_product(
        &db,
        NewProduct {
            sku: "MED-002".to_string(),
            name: "Surgical Mask".to_string(),
            unit: "pack".to_string(),
            unit_price_minor: 20_000, // ₹200.00
            cost_price_minor: 0,
            tax_rate_bps: 500,        // 5%
            reorder_level: 2,
            ..Default::default()
        },
    )
    .await
    .expect("create mask");

    assert!(matches!(
        create_product(
            &db,
            NewProduct {
                sku: "MED-001".to_string(),
                name: "Dup".to_string(),
                unit: "box".to_string(),
                unit_price_minor: 100,
                cost_price_minor: 0,
                tax_rate_bps: 0,
                reorder_level: 0,
                ..Default::default()
            }
        )
        .await,
        Err(AppError::Validation(_))
    ));

    let customer = create_party(
        &db,
        NewParty {
            name: "City Care Clinic".to_string(),
            party_type: PartyType::Customer,
            contact: "9876543210".to_string(),
            opening_balance_minor: 0,
        },
    )
    .await
    .expect("create customer");

    // Selling with 0 stock must fail
    assert!(matches!(
        create_invoice(
            &db,
            NewInvoice {
                party_id: customer.id.clone(),
                tax_mode: InvoiceTaxMode::IntraState,
                lines: vec![NewInvoiceLine {
                    product_id: gloves.id.clone(),
                    quantity: 1,
                }],
            }
        )
        .await,
        Err(AppError::Validation(_))
    ));

    // Receive stock
    adjust_stock(&db, &gloves.id, 10, "Opening stock")
        .await
        .unwrap();
    adjust_stock(&db, &mask.id, 5, "Opening stock")
        .await
        .unwrap();

    // 3. Invoice 1 — Default Intra-State (SGST + CGST): 2x ₹500 @ 18% = ₹1,000 + ₹180 = ₹1,180
    let inv1 = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id.clone(),
            tax_mode: InvoiceTaxMode::default(),
            lines: vec![NewInvoiceLine {
                product_id: gloves.id.clone(),
                quantity: 2,
            }],
        },
    )
    .await
    .expect("inv1");
    assert_eq!(inv1.grand_total_minor, 118_000);

    // 4. Invoice 2 — Inter-State (IGST): 1x ₹500 @ 18% (₹590) + 2x ₹200 @ 5% (₹420) = ₹1,010
    let inv2 = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id.clone(),
            tax_mode: InvoiceTaxMode::InterState,
            lines: vec![
                NewInvoiceLine {
                    product_id: gloves.id.clone(),
                    quantity: 1,
                },
                NewInvoiceLine {
                    product_id: mask.id.clone(),
                    quantity: 2,
                },
            ],
        },
    )
    .await
    .expect("inv2");
    assert_eq!(inv2.subtotal_minor, 90_000);
    assert_eq!(inv2.tax_total_minor, 11_000);
    assert_eq!(inv2.grand_total_minor, 101_000);

    // 5. Invoice 3 — Opt-in Non-GST: 1x ₹500 @ 0% = ₹500
    let inv3 = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id.clone(),
            tax_mode: InvoiceTaxMode::None,
            lines: vec![NewInvoiceLine {
                product_id: gloves.id.clone(),
                quantity: 1,
            }],
        },
    )
    .await
    .expect("inv3");
    assert_eq!(inv3.tax_total_minor, 0);
    assert_eq!(inv3.grand_total_minor, 50_000);
    assert_eq!(inv3.lines[0].tax_rate_bps, 0);

    // 6. Reverse Invoice 2 -> restores 1 gloves + 2 masks, credits ₹1,010
    let rev2 = reverse_invoice(&db, &inv2.id).await.expect("reverse inv2");
    assert_eq!(rev2.status, InvoiceStatus::Reversed);
    assert_eq!(rev2.grand_total_minor, -101_000);

    // Verify stock: gloves = 10 - 2 - 1 - 1 + 1 = 7; mask = 5 - 2 + 2 = 5
    let catalog = list_products(&db).await.unwrap();
    let g_stock = catalog.iter().find(|p| p.id == gloves.id).unwrap().stock_on_hand;
    let m_stock = catalog.iter().find(|p| p.id == mask.id).unwrap().stock_on_hand;
    assert_eq!(g_stock, 7);
    assert_eq!(m_stock, 5);

    // Verify ledger running balance: 118_000 + 101_000 + 50_000 - 101_000 = 168_000 (₹1,680.00)
    let DbPool::Sqlite(pool) = &db else {
        panic!("expected sqlite");
    };
    let balance: i64 = sqlx::query(
        "SELECT running_balance_minor FROM ledger_entries WHERE party_id = ? ORDER BY rowid DESC LIMIT 1",
    )
    .bind(&customer.id)
    .fetch_one(pool)
    .await
    .unwrap()
    .get(0);
    assert_eq!(balance, 168_000);
    assert_eq!(list_invoices(&db).await.unwrap().len(), 4);

    // 7. Read-only SQLite sandbox check (Tamil & SQL Quick Query Agent boundary)
    let ro_cfg = DatabaseConfig {
        driver: DbDriver::Sqlite,
        sqlite_path: ":memory:".to_string(),
        postgres_url_env: "DATABASE_URL".to_string(),
        max_connections: 2,
        read_only_query_timeout_ms: 2_000,
        read_only_max_rows: 200,
    };
    let ro_pool = connect_sqlite_readonly(&db_url, &ro_cfg)
        .await
        .expect("readonly pool");
    let count: i64 = sqlx::query("SELECT COUNT(*) FROM invoices")
        .fetch_one(&ro_pool)
        .await
        .expect("readonly SELECT must succeed")
        .get(0);
    assert_eq!(count, 4);

    let write_attempt = sqlx::query("DELETE FROM parties")
        .execute(&ro_pool)
        .await;
    assert!(write_attempt.is_err(), "readonly pool must block writes");

    ro_pool.close().await;
    pool.close().await;
    let _ = std::fs::remove_dir_all(dir);
}
