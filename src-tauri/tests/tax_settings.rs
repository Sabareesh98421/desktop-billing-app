use desktop_billing_app_lib::{
    config::{DatabaseConfig, DbDriver},
    db::DbPool,
    domain::{GstScope, GstSplitMode, TaxPricingMode},
    error::AppError,
    services::settings::{
        calculate_gst_breakdown, default_notification_settings, default_tax_settings,
        get_notification_settings, get_tax_settings, save_notification_settings, save_tax_settings,
    },
};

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
async fn loads_defaults_and_persists_custom_gst_settings() {
    let db = memory_db().await;
    let defaults = get_tax_settings(&db).await.expect("defaults should load");
    assert_eq!(defaults.slabs.len(), 5);
    assert_eq!(defaults.gst_scope, GstScope::WholeBill);
    assert_eq!(defaults.sgst_share_bps, 5_000);
    assert_eq!(defaults.cgst_share_bps, 5_000);

    let mut updated = defaults.clone();
    updated.company_name = "Sri Murugan Traders".to_string();
    updated.phone = "  +91 98765 43210  ".to_string();
    updated.address = "  42 Bazaar Road, Madurai 625001  ".to_string();
    updated.home_state = "Tamil Nadu (33)".to_string();
    updated.gstin = "33aabcu9603r1zm".to_string();
    updated.pricing_mode = TaxPricingMode::Inclusive;

    let saved = save_tax_settings(&db, updated)
        .await
        .expect("settings should persist");
    assert_eq!(saved.gstin, "33AABCU9603R1ZM");
    assert_eq!(saved.phone, "+91 98765 43210");
    assert_eq!(saved.address, "42 Bazaar Road, Madurai 625001");

    let reloaded = get_tax_settings(&db).await.expect("settings should reload");
    assert_eq!(reloaded, saved);
}

#[test]
fn deserializes_legacy_tax_settings_without_phone_or_address() {
    let legacy_json = r#"{
        "companyName": "Legacy Shop",
        "homeState": "Tamil Nadu (33)",
        "gstin": "",
        "pricingMode": "exclusive",
        "splitMode": "equal",
        "sgstShareBps": 5000,
        "cgstShareBps": 5000,
        "sgstFormula": "taxable_amount * (sgst_rate / 100)",
        "cgstFormula": "taxable_amount * (cgst_rate / 100)",
        "igstFormula": "taxable_amount * ((sgst_rate + cgst_rate) / 100)",
        "roundToRupee": false,
        "slabs": []
    }"#;
    let parsed: desktop_billing_app_lib::domain::TaxSettings =
        serde_json::from_str(legacy_json).expect("legacy tax settings JSON must deserialize");
    assert_eq!(parsed.phone, "");
    assert_eq!(parsed.address, "");
}

#[tokio::test]
async fn rejects_overlong_shop_phone_and_address() {
    let db = memory_db().await;
    let mut bad_phone = default_tax_settings();
    bad_phone.phone = "9".repeat(33);
    assert!(matches!(
        save_tax_settings(&db, bad_phone).await,
        Err(AppError::Validation(_))
    ));

    let mut bad_address = default_tax_settings();
    bad_address.address = "A".repeat(241);
    assert!(matches!(
        save_tax_settings(&db, bad_address).await,
        Err(AppError::Validation(_))
    ));
}

#[tokio::test]
async fn fresh_db_defaults_to_whole_bill_and_persists_scope_round_trip() {
    let db = memory_db().await;

    let initial = get_tax_settings(&db).await.expect("initial defaults");
    assert_eq!(initial.gst_scope, GstScope::WholeBill);
    assert_eq!(GstScope::default(), GstScope::WholeBill);

    let mut per_product = initial.clone();
    per_product.gst_scope = GstScope::PerProduct;
    save_tax_settings(&db, per_product)
        .await
        .expect("saving per-product should succeed");
    assert_eq!(
        get_tax_settings(&db).await.expect("reload").gst_scope,
        GstScope::PerProduct
    );

    let mut whole_bill = get_tax_settings(&db).await.expect("reload");
    whole_bill.gst_scope = GstScope::WholeBill;
    save_tax_settings(&db, whole_bill)
        .await
        .expect("saving whole-bill again should succeed");
    assert_eq!(
        get_tax_settings(&db).await.expect("reload").gst_scope,
        GstScope::WholeBill
    );
}

#[tokio::test]
async fn rejects_invalid_gst_split_and_bad_gstin() {
    let db = memory_db().await;
    let mut bad_split = default_tax_settings();
    bad_split.split_mode = GstSplitMode::Custom;
    bad_split.sgst_share_bps = 6_000;
    bad_split.cgst_share_bps = 3_000;

    let err = save_tax_settings(&db, bad_split)
        .await
        .expect_err("split != 100% must fail");
    assert!(matches!(err, AppError::Validation(_)));

    let mut bad_gstin = default_tax_settings();
    bad_gstin.gstin = "SHORT".to_string();
    let gstin_err = save_tax_settings(&db, bad_gstin)
        .await
        .expect_err("non-15 char GSTIN must fail");
    assert!(matches!(gstin_err, AppError::Validation(_)));
}

#[test]
fn calculates_exact_integer_sgst_cgst_and_igst_without_floats() {
    let exclusive = default_tax_settings();
    // ₹1,000.00 (100_000 paise) @ 18% intra-state -> ₹90.00 SGST + ₹90.00 CGST = ₹1,180.00
    let intra = calculate_gst_breakdown(100_000, 1_800, false, &exclusive).unwrap();
    assert_eq!(intra.taxable_minor, 100_000);
    assert_eq!(intra.sgst_minor, 9_000);
    assert_eq!(intra.cgst_minor, 9_000);
    assert_eq!(intra.igst_minor, 0);
    assert_eq!(intra.total_minor, 118_000);

    // Inter-state -> ₹180.00 IGST
    let inter = calculate_gst_breakdown(100_000, 1_800, true, &exclusive).unwrap();
    assert_eq!(inter.sgst_minor, 0);
    assert_eq!(inter.cgst_minor, 0);
    assert_eq!(inter.igst_minor, 18_000);
    assert_eq!(inter.total_minor, 118_000);

    // Tax-inclusive: ₹1,180.00 @ 18% -> taxable ₹1,000.00, tax ₹180.00
    let mut inclusive = default_tax_settings();
    inclusive.pricing_mode = TaxPricingMode::Inclusive;
    let inc = calculate_gst_breakdown(118_000, 1_800, false, &inclusive).unwrap();
    assert_eq!(inc.taxable_minor, 100_000);
    assert_eq!(inc.sgst_minor, 9_000);
    assert_eq!(inc.cgst_minor, 9_000);
    assert_eq!(inc.total_minor, 118_000);
}

#[tokio::test]
async fn persists_and_validates_notification_settings_for_push_email_and_telegram() {
    let db = memory_db().await;
    let defaults = get_notification_settings(&db).await.expect("defaults");
    assert!(defaults.push_enabled);
    assert!(!defaults.email_enabled);
    assert!(!defaults.telegram_enabled);

    let mut bad_email = default_notification_settings();
    bad_email.email_enabled = true;
    bad_email.email_recipient = "not-an-email".to_string();
    assert!(matches!(
        save_notification_settings(&db, bad_email).await,
        Err(AppError::Validation(_))
    ));

    let mut bad_tg = default_notification_settings();
    bad_tg.telegram_enabled = true;
    bad_tg.telegram_chat_id = "invalid chat!".to_string();
    assert!(matches!(
        save_notification_settings(&db, bad_tg).await,
        Err(AppError::Validation(_))
    ));

    let mut valid = default_notification_settings();
    valid.email_enabled = true;
    valid.email_recipient = "owner@shop.in".to_string();
    valid.smtp_host = "smtp.gmail.com".to_string();
    valid.smtp_port = 587;
    valid.telegram_enabled = true;
    valid.telegram_chat_id = "-1001234567890".to_string();

    let saved = save_notification_settings(&db, valid)
        .await
        .expect("valid notification settings");
    assert_eq!(get_notification_settings(&db).await.unwrap(), saved);
}
