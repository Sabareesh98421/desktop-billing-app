use chrono::Utc;
use uuid::Uuid;

use crate::db::DbPool;
use crate::domain::{NewProduct, Product, StockAdjustment, StockMovement, UpdateProduct};
use crate::error::{AppError, AppResult};

const MAX_SKU_CHARS: usize = 64;
const MAX_NAME_CHARS: usize = 200;
const MAX_UNIT_CHARS: usize = 32;
const MAX_REASON_CHARS: usize = 500;
const MAX_TAX_RATE_BPS: i64 = 10_000;

const ALLOWED_UNITS: &[&str] = &[
    // Count & Packaging
    "pcs", "nos", "box", "pack", "set", "pair", "bundle", "carton", "bag", "doz", "each", "reams",
    // Electrical — Wire, Cable & Conduit
    "m", "ft", "mm", "cm", "coil", "roll", "sqmm", "sqft",
    // Plumbing — Pipes, Fittings & Solvents
    "in", "length", "ltr", "ml", "kg", "gm", "tin", "btl",
];

fn normalize_unit(raw: &str) -> String {
    let lower = raw.trim().to_ascii_lowercase();
    match lower.as_str() {
        "pc" | "piece" | "pieces" | "unit" | "units" => "pcs".to_string(),
        "no" | "number" | "numbers" => "nos".to_string(),
        "boxes" => "box".to_string(),
        "packs" | "pkt" | "pkts" => "pack".to_string(),
        "mtr" | "meter" | "meters" | "metre" | "metres" => "m".to_string(),
        "feet" | "foot" => "ft".to_string(),
        "inch" | "inches" => "in".to_string(),
        "kgs" => "kg".to_string(),
        "gms" | "gram" | "grams" => "gm".to_string(),
        "l" | "liter" | "liters" | "litre" | "litres" | "ltrs" => "ltr".to_string(),
        "ream" => "reams".to_string(),
        "ctn" => "carton".to_string(),
        _ => lower,
    }
}

pub async fn create_product(db: &DbPool, input: NewProduct) -> AppResult<Product> {
    let raw_unit = input.unit.trim().to_string();
    let input = NewProduct {
        sku: input.sku.trim().to_ascii_uppercase(),
        name: input.name.trim().to_string(),
        unit: if raw_unit.chars().count() > MAX_UNIT_CHARS {
            raw_unit
        } else {
            normalize_unit(&raw_unit)
        },
        ..input
    };
    validate_new_product(&input)?;

    let product = Product {
        id: Uuid::new_v4().to_string(),
        sku: input.sku.clone(),
        name: input.name.clone(),
        unit: input.unit.clone(),
        unit_price_minor: input.unit_price_minor,
        cost_price_minor: input.cost_price_minor,
        tax_rate_bps: input.tax_rate_bps,
        reorder_level: input.reorder_level,
        stock_on_hand: input.initial_stock,
    };
    db.insert_product(&product, &input).await?;
    Ok(product)
}

pub async fn update_product(db: &DbPool, input: UpdateProduct) -> AppResult<Product> {
    let id = input.id.trim().to_string();
    if id.is_empty() {
        return Err(AppError::Validation("Product ID is required".to_string()));
    }
    let raw_unit = input.unit.trim().to_string();
    let normalized = NewProduct {
        sku: input.sku.trim().to_ascii_uppercase(),
        name: input.name.trim().to_string(),
        unit: if raw_unit.chars().count() > MAX_UNIT_CHARS {
            raw_unit
        } else {
            normalize_unit(&raw_unit)
        },
        unit_price_minor: input.unit_price_minor,
        cost_price_minor: input.cost_price_minor,
        tax_rate_bps: input.tax_rate_bps,
        reorder_level: input.reorder_level,
        ..Default::default()
    };
    validate_new_product(&normalized)?;

    db.update_product(&UpdateProduct {
        id,
        sku: normalized.sku,
        name: normalized.name,
        unit: normalized.unit,
        unit_price_minor: normalized.unit_price_minor,
        cost_price_minor: normalized.cost_price_minor,
        tax_rate_bps: normalized.tax_rate_bps,
        reorder_level: normalized.reorder_level,
    })
    .await
}

pub async fn list_products(db: &DbPool) -> AppResult<Vec<Product>> {
    db.select_products().await
}

pub async fn list_stock_movements(
    db: &DbPool,
    product_id: &str,
) -> AppResult<Vec<StockMovement>> {
    let trimmed = product_id.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("Product ID is required".to_string()));
    }
    db.select_stock_movements(trimmed).await
}

pub async fn list_all_stock_movements(db: &DbPool) -> AppResult<Vec<StockMovement>> {
    db.select_all_stock_movements().await
}

pub async fn adjust_stock(
    db: &DbPool,
    product_id: &str,
    quantity_delta: i64,
    reason: &str,
) -> AppResult<Product> {
    adjust_stock_with_metadata(
        db,
        StockAdjustment {
            product_id: product_id.to_string(),
            quantity_delta,
            reason: reason.to_string(),
            ..Default::default()
        },
    )
    .await
}

pub async fn adjust_stock_with_metadata(
    db: &DbPool,
    input: StockAdjustment,
) -> AppResult<Product> {
    let product_id = input.product_id.trim();
    if product_id.is_empty() {
        return Err(AppError::Validation("Product ID is required".to_string()));
    }
    if input.quantity_delta == 0 {
        return Err(AppError::Validation(
            "Stock adjustment cannot be zero".to_string(),
        ));
    }
    if input.quantity_delta < 0 {
        crate::services::auth::ensure_not_safe_mode(db, "Removing stock").await?;
    }

    let reason = input.reason.trim();
    if reason.is_empty() {
        return Err(AppError::Validation(
            "Adjustment reason is required".to_string(),
        ));
    }
    if reason.chars().count() > MAX_REASON_CHARS {
        return Err(AppError::Validation(
            "Adjustment reason cannot exceed 500 characters".to_string(),
        ));
    }
    validate_purchase_gst(
        input.unit_cost_minor,
        input.purchase_tax_rate_bps,
        input.purchase_tax_minor,
    )?;

    let normalized = StockAdjustment {
        product_id: product_id.to_string(),
        reason: reason.to_string(),
        ..input
    };
    db.insert_stock_movement(Uuid::new_v4().to_string(), &normalized, Utc::now().to_rfc3339())
        .await
}

pub async fn soft_delete_product(db: &DbPool, product_id: &str) -> AppResult<()> {
    crate::services::auth::require_superadmin(db, "Deleting products").await?;
    let id = product_id.trim();
    if id.is_empty() {
        return Err(AppError::Validation("Product ID is required".to_string()));
    }
    db.soft_delete_product(id).await
}

fn validate_new_product(input: &NewProduct) -> AppResult<()> {
    if input.sku.is_empty() {
        return Err(AppError::Validation("SKU is required".to_string()));
    }
    if input.sku.chars().count() > MAX_SKU_CHARS {
        return Err(AppError::Validation(
            "SKU cannot exceed 64 characters".to_string(),
        ));
    }
    if input.name.is_empty() {
        return Err(AppError::Validation("Product name is required".to_string()));
    }
    if input.name.chars().count() > MAX_NAME_CHARS {
        return Err(AppError::Validation(
            "Product name cannot exceed 200 characters".to_string(),
        ));
    }
    if input.unit.is_empty() {
        return Err(AppError::Validation("Unit is required".to_string()));
    }
    if input.unit.chars().count() > MAX_UNIT_CHARS {
        return Err(AppError::Validation(
            "Unit cannot exceed 32 characters".to_string(),
        ));
    }
    if input.unit.chars().any(|c| c.is_ascii_digit()) || !ALLOWED_UNITS.contains(&input.unit.as_str())
    {
        return Err(AppError::Validation(
            "Select a valid Electrical or Plumbing unit (e.g., pcs, box, mm, cm, m, ft, roll, coil, ltr, kg)"
                .to_string(),
        ));
    }
    if input.unit_price_minor < 0 {
        return Err(AppError::Validation(
            "Unit price cannot be negative".to_string(),
        ));
    }
    validate_purchase_gst(
        input.cost_price_minor,
        input.purchase_tax_rate_bps,
        input.purchase_tax_minor,
    )?;
    if input.initial_stock < 0 {
        return Err(AppError::Validation(
            "Initial stock cannot be negative".to_string(),
        ));
    }
    if input.tax_rate_bps < 0 {
        return Err(AppError::Validation(
            "Tax rate cannot be negative".to_string(),
        ));
    }
    if input.tax_rate_bps > MAX_TAX_RATE_BPS {
        return Err(AppError::Validation(
            "Tax rate cannot exceed 100%".to_string(),
        ));
    }
    if input.reorder_level < 0 {
        return Err(AppError::Validation(
            "Reorder level cannot be negative".to_string(),
        ));
    }
    Ok(())
}

fn validate_purchase_gst(
    unit_cost_minor: i64,
    purchase_tax_rate_bps: i64,
    purchase_tax_minor: i64,
) -> AppResult<()> {
    if unit_cost_minor < 0 {
        return Err(AppError::Validation(
            "Purchase price cannot be negative".to_string(),
        ));
    }
    if purchase_tax_rate_bps < 0 {
        return Err(AppError::Validation(
            "Purchase tax rate cannot be negative".to_string(),
        ));
    }
    if purchase_tax_rate_bps > MAX_TAX_RATE_BPS {
        return Err(AppError::Validation(
            "Purchase tax rate cannot exceed 100%".to_string(),
        ));
    }
    if purchase_tax_minor < 0 {
        return Err(AppError::Validation(
            "Purchase tax amount cannot be negative".to_string(),
        ));
    }
    Ok(())
}
