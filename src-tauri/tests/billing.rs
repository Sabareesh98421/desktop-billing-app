use desktop_billing_app_lib::{
    config::{DatabaseConfig, DbDriver},
    db::DbPool,
    domain::{
        GstScope, InvoiceStatus, InvoiceTaxMode, NewInvoice, NewInvoiceLine, NewParty, NewPayment,
        NewProduct, NewSupplierBill, PartyType, PaymentDirection,
    },
    error::AppError,
    services::{
        billing::{
            create_invoice, create_party, list_invoices, list_party_balances, list_party_ledger,
            record_payment, record_supplier_bill, reverse_invoice,
        },
        inventory::{adjust_stock, create_product, list_products},
        settings::{default_tax_settings, save_tax_settings},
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
async fn invoice_history_looks_up_lines_without_scanning_the_whole_table() {
    let DbPool::Sqlite(pool) = memory_db().await else {
        panic!("expected SQLite");
    };
    let rows = sqlx::query(
        "EXPLAIN QUERY PLAN SELECT product_id, quantity FROM invoice_lines \
         WHERE invoice_id = ? AND deleted_at IS NULL",
    )
    .bind("invoice")
    .fetch_all(&pool)
    .await
    .unwrap();
    let plan: Vec<String> = rows.iter().map(|row| row.get("detail")).collect();
    assert!(plan.iter().any(|step| step.contains("SEARCH invoice_lines")), "{plan:?}");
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
            cost_price_minor: 0,
            tax_rate_bps: 1_800,      // 18%
            reorder_level: 2,
            ..Default::default()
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
            tax_mode: InvoiceTaxMode::IntraState,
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
            cost_price_minor: 0,
            tax_rate_bps: 1_200,
            reorder_level: 5,
            ..Default::default()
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
            tax_mode: InvoiceTaxMode::IntraState,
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

#[tokio::test]
async fn create_invoice_supports_igst_and_non_gst_modes() {
    let db = memory_db().await;
    let customer = create_party(
        &db,
        NewParty {
            name: "Interstate Buyer".to_string(),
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
            sku: "GST-ITEM".to_string(),
            name: "Pulse Oximeter".to_string(),
            unit: "pcs".to_string(),
            unit_price_minor: 50_000, // ₹500.00
            cost_price_minor: 0,
            tax_rate_bps: 1_800,      // 18%
            reorder_level: 1,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    adjust_stock(&db, &product.id, 10, "Opening stock")
        .await
        .unwrap();

    // 1. Inter-State (IGST): 2 * ₹500 = ₹1,000 + ₹180 IGST = ₹1,180
    let igst_inv = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id.clone(),
            tax_mode: InvoiceTaxMode::InterState,
            lines: vec![NewInvoiceLine {
                product_id: product.id.clone(),
                quantity: 2,
            }],
        },
    )
    .await
    .expect("IGST invoice should succeed");
    assert_eq!(igst_inv.subtotal_minor, 100_000);
    assert_eq!(igst_inv.tax_total_minor, 18_000);
    assert_eq!(igst_inv.grand_total_minor, 118_000);
    assert_eq!(igst_inv.lines[0].tax_rate_bps, 1_800);

    // 2. Non-GST Bill (opt-in, not default): 2 * ₹500 = ₹1,000 + ₹0 tax = ₹1,000
    let non_gst_inv = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id,
            tax_mode: InvoiceTaxMode::None,
            lines: vec![NewInvoiceLine {
                product_id: product.id,
                quantity: 2,
            }],
        },
    )
    .await
    .expect("Non-GST invoice should succeed");
    assert_eq!(non_gst_inv.subtotal_minor, 100_000);
    assert_eq!(non_gst_inv.tax_total_minor, 0);
    assert_eq!(non_gst_inv.grand_total_minor, 100_000);
    assert_eq!(non_gst_inv.lines[0].tax_rate_bps, 0);
}

#[tokio::test]
async fn create_and_reverse_whole_bill_gst_and_rounded_non_gst_invoices() {
    let db = memory_db().await;

    let mut whole_bill_settings = default_tax_settings();
    whole_bill_settings.gst_scope = GstScope::WholeBill;
    whole_bill_settings.round_to_rupee = true;
    save_tax_settings(&db, whole_bill_settings.clone())
        .await
        .expect("whole-bill settings should save");

    let customer = create_party(
        &db,
        NewParty {
            name: "Whole Bill Buyer".to_string(),
            party_type: PartyType::Customer,
            contact: "9999999999".to_string(),
            opening_balance_minor: 0,
        },
    )
    .await
    .unwrap();

    // Two products with different per-item GST slabs (5% and 12%)
    let p1 = create_product(
        &db,
        NewProduct {
            sku: "WB-01".to_string(),
            name: "Item A".to_string(),
            unit: "pcs".to_string(),
            unit_price_minor: 1_040, // ₹10.40
            cost_price_minor: 0,
            tax_rate_bps: 500,       // 5% (ignored in WholeBill mode)
            reorder_level: 1,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let p2 = create_product(
        &db,
        NewProduct {
            sku: "WB-02".to_string(),
            name: "Item B".to_string(),
            unit: "pcs".to_string(),
            unit_price_minor: 1_040, // ₹10.40
            cost_price_minor: 0,
            tax_rate_bps: 1_200,     // 12% (ignored in WholeBill mode)
            reorder_level: 1,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    adjust_stock(&db, &p1.id, 10, "Opening").await.unwrap();
    adjust_stock(&db, &p2.id, 10, "Opening").await.unwrap();

    // 1. Whole-Bill GST: base ₹20.80 (2080) @ default 18% = tax 374 paise -> raw 2454 -> rounds to ₹25.00 (2500)
    let wb_inv = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id.clone(),
            tax_mode: InvoiceTaxMode::IntraState,
            lines: vec![
                NewInvoiceLine { product_id: p1.id.clone(), quantity: 1 },
                NewInvoiceLine { product_id: p2.id.clone(), quantity: 1 },
            ],
        },
    )
    .await
    .expect("whole-bill invoice should succeed");
    assert_eq!(wb_inv.subtotal_minor, 2_080);
    assert_eq!(wb_inv.tax_total_minor, 374);
    assert_eq!(wb_inv.grand_total_minor, 2_500);
    assert_eq!(wb_inv.lines[0].tax_rate_bps, 1_800);
    assert_eq!(wb_inv.lines[0].line_total_minor, 1_040);

    // 2. Whole-Bill Non-GST + round_to_rupee: ₹10.40 + ₹10.40 = ₹20.80 -> rounds ONCE to ₹21.00 (2100), not ₹20.00
    let non_gst = create_invoice(
        &db,
        NewInvoice {
            party_id: customer.id.clone(),
            tax_mode: InvoiceTaxMode::None,
            lines: vec![
                NewInvoiceLine { product_id: p1.id.clone(), quantity: 1 },
                NewInvoiceLine { product_id: p2.id.clone(), quantity: 1 },
            ],
        },
    )
    .await
    .expect("whole-bill non-gst should succeed");
    assert_eq!(non_gst.subtotal_minor, 2_080);
    assert_eq!(non_gst.tax_total_minor, 0);
    assert_eq!(non_gst.grand_total_minor, 2_100);

    // 3. Switch settings back to PerProduct, then reverse the Whole-Bill invoice — must negate stored totals cleanly
    whole_bill_settings.gst_scope = GstScope::PerProduct;
    save_tax_settings(&db, whole_bill_settings).await.unwrap();
    let rev = reverse_invoice(&db, &wb_inv.id)
        .await
        .expect("whole-bill reversal should succeed");
    assert_eq!(rev.subtotal_minor, -2_080);
    assert_eq!(rev.tax_total_minor, -374);
    assert_eq!(rev.grand_total_minor, -2_500);
}

#[tokio::test]
async fn creditors_and_debtors_track_balances_supplier_bills_and_payments_atomically() {
    let db = memory_db().await;

    // 1. Debtor (Customer) with ₹1,000 opening receivable, pays ₹400 via UPI -> ₹600 remaining
    let debtor = create_party(
        &db,
        NewParty {
            name: "Karthik Contractors".to_string(),
            party_type: PartyType::Customer,
            contact: "9876543210".to_string(),
            opening_balance_minor: 100_000,
        },
    )
    .await
    .unwrap();

    record_payment(
        &db,
        NewPayment {
            party_id: debtor.id.clone(),
            amount_minor: 40_000,
            direction: PaymentDirection::In,
            method: "UPI".to_string(),
            linked_invoice_id: None,
        },
    )
    .await
    .expect("debtor receipt should post");

    // 2. Creditor (Supplier) with ₹0 opening, receives ₹5,000 purchase bill, shop pays ₹2,000 -> -₹3,000 payable
    let creditor = create_party(
        &db,
        NewParty {
            name: "Finolex Cables Depot".to_string(),
            party_type: PartyType::Supplier,
            contact: "9000011111".to_string(),
            opening_balance_minor: 0,
        },
    )
    .await
    .unwrap();

    record_supplier_bill(
        &db,
        NewSupplierBill {
            party_id: creditor.id.clone(),
            amount_minor: 500_000,
            reference: "FIN-2026-088".to_string(),
        },
    )
    .await
    .expect("supplier bill should post");

    record_payment(
        &db,
        NewPayment {
            party_id: creditor.id.clone(),
            amount_minor: 200_000,
            direction: PaymentDirection::Out,
            method: "Bank Transfer".to_string(),
            linked_invoice_id: None,
        },
    )
    .await
    .expect("supplier payment should post");

    let balances = list_party_balances(&db).await.unwrap();
    let debtor_bal = balances.iter().find(|b| b.party.id == debtor.id).unwrap();
    let creditor_bal = balances.iter().find(|b| b.party.id == creditor.id).unwrap();

    assert_eq!(debtor_bal.current_balance_minor, 60_000);
    assert_eq!(creditor_bal.current_balance_minor, -300_000);
    assert_eq!(creditor_bal.total_credit_minor, 500_000);
    assert_eq!(creditor_bal.total_debit_minor, 200_000);

    let creditor_ledger = list_party_ledger(&db, &creditor.id).await.unwrap();
    assert_eq!(creditor_ledger.len(), 2);
    assert_eq!(creditor_ledger[0].ref_type, "payment_out");
    assert_eq!(creditor_ledger[0].running_balance_minor, -300_000);
    assert_eq!(creditor_ledger[1].ref_type, "purchase_bill");
    assert_eq!(creditor_ledger[1].ref_id, "FIN-2026-088");
}
