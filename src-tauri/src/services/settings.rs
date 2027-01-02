use crate::db::DbPool;
use crate::domain::{
    GstBreakdown, GstScope, GstSlab, GstSplitMode, MinorUnits, NotificationSettings,
    TaxPricingMode, TaxSettings,
};
use crate::error::{AppError, AppResult};

const MAX_RATE_BPS: i64 = 10_000;
const FULL_SHARE_BPS: i64 = 10_000;
const MAX_SLABS: usize = 20;
const MAX_PHONE_CHARS: usize = 32;
const MAX_ADDRESS_CHARS: usize = 240;
const ALLOWED_FORMULA_VARS: &[&str] = &[
    "taxable_amount",
    "unit_price",
    "qty",
    "discount",
    "sgst_rate",
    "cgst_rate",
];

pub fn default_tax_settings() -> TaxSettings {
    TaxSettings {
        company_name: "My Business".to_string(),
        phone: String::new(),
        address: String::new(),
        home_state: "Tamil Nadu (33)".to_string(),
        gstin: String::new(),
        pricing_mode: TaxPricingMode::Exclusive,
        gst_scope: GstScope::WholeBill,
        split_mode: GstSplitMode::Equal,
        sgst_share_bps: 5_000,
        cgst_share_bps: 5_000,
        sgst_formula: "taxable_amount * (sgst_rate / 100)".to_string(),
        cgst_formula: "taxable_amount * (cgst_rate / 100)".to_string(),
        igst_formula: "taxable_amount * ((sgst_rate + cgst_rate) / 100)".to_string(),
        round_to_rupee: false,
        slabs: vec![
            GstSlab {
                id: "exempt-0".to_string(),
                name: "Exempt (0%)".to_string(),
                total_rate_bps: 0,
                sgst_rate_bps: 0,
                cgst_rate_bps: 0,
                is_default: false,
            },
            GstSlab {
                id: "essential-5".to_string(),
                name: "Essential (5%)".to_string(),
                total_rate_bps: 500,
                sgst_rate_bps: 250,
                cgst_rate_bps: 250,
                is_default: false,
            },
            GstSlab {
                id: "standard-12".to_string(),
                name: "Standard (12%)".to_string(),
                total_rate_bps: 1_200,
                sgst_rate_bps: 600,
                cgst_rate_bps: 600,
                is_default: false,
            },
            GstSlab {
                id: "general-18".to_string(),
                name: "General (18%)".to_string(),
                total_rate_bps: 1_800,
                sgst_rate_bps: 900,
                cgst_rate_bps: 900,
                is_default: true,
            },
            GstSlab {
                id: "luxury-28".to_string(),
                name: "Luxury (28%)".to_string(),
                total_rate_bps: 2_800,
                sgst_rate_bps: 1_400,
                cgst_rate_bps: 1_400,
                is_default: false,
            },
        ],
    }
}

pub fn default_slab_rate_bps(settings: &TaxSettings) -> i64 {
    settings
        .slabs
        .iter()
        .find(|s| s.is_default)
        .or_else(|| settings.slabs.first())
        .map(|s| s.total_rate_bps)
        .unwrap_or(1_800)
}

pub async fn get_tax_settings(db: &DbPool) -> AppResult<TaxSettings> {
    Ok(db
        .load_tax_settings()
        .await?
        .unwrap_or_else(default_tax_settings))
}

pub async fn save_tax_settings(db: &DbPool, mut input: TaxSettings) -> AppResult<TaxSettings> {
    input.company_name = input.company_name.trim().to_string();
    input.phone = input.phone.trim().to_string();
    input.address = input.address.trim().to_string();
    input.home_state = input.home_state.trim().to_string();
    input.gstin = input.gstin.trim().to_ascii_uppercase();
    input.sgst_formula = input.sgst_formula.trim().to_string();
    input.cgst_formula = input.cgst_formula.trim().to_string();
    input.igst_formula = input.igst_formula.trim().to_string();

    for slab in &mut input.slabs {
        slab.id = slab.id.trim().to_string();
        slab.name = slab.name.trim().to_string();
    }

    if input.split_mode == GstSplitMode::Equal {
        input.sgst_share_bps = 5_000;
        input.cgst_share_bps = 5_000;
        for slab in &mut input.slabs {
            slab.sgst_rate_bps = slab.total_rate_bps / 2;
            slab.cgst_rate_bps = slab.total_rate_bps - slab.sgst_rate_bps;
        }
    }

    validate_tax_settings(&input)?;
    db.upsert_tax_settings(&input).await?;
    Ok(input)
}

/// Deterministic integer GST calculation (i128 intermediates, half-up rounding, zero floats).
/// Guarantees: `taxable_minor + sgst_minor + cgst_minor + igst_minor == total_minor` (before optional ₹1 rounding).
pub fn calculate_gst_breakdown(
    amount_minor: MinorUnits,
    total_rate_bps: i64,
    is_interstate: bool,
    settings: &TaxSettings,
) -> AppResult<GstBreakdown> {
    if amount_minor < 0 {
        return Err(AppError::Validation(
            "Amount cannot be negative".to_string(),
        ));
    }
    if !(0..=MAX_RATE_BPS).contains(&total_rate_bps) {
        return Err(AppError::Validation(
            "Tax rate must be between 0% and 100%".to_string(),
        ));
    }

    let amount = i128::from(amount_minor);
    let rate = i128::from(total_rate_bps);
    let denom = i128::from(FULL_SHARE_BPS);

    let (taxable, total_tax) = match settings.pricing_mode {
        TaxPricingMode::Exclusive => {
            let tax = div_round_half_up(amount * rate, denom);
            (amount, tax)
        }
        TaxPricingMode::Inclusive => {
            let tax = div_round_half_up(amount * rate, denom + rate);
            (amount - tax, tax)
        }
    };

    let (sgst, cgst, igst) = if is_interstate {
        (0, 0, total_tax)
    } else {
        let sgst_share = if settings.split_mode == GstSplitMode::Equal {
            5_000_i128
        } else {
            i128::from(settings.sgst_share_bps)
        };
        let sgst_val = div_round_half_up(total_tax * sgst_share, denom);
        let cgst_val = total_tax - sgst_val;
        (sgst_val, cgst_val, 0)
    };

    let raw_total = taxable + sgst + cgst + igst;
    let final_total = if settings.round_to_rupee {
        div_round_half_up(raw_total, 100) * 100
    } else {
        raw_total
    };

    Ok(GstBreakdown {
        taxable_minor: to_i64(taxable)?,
        sgst_minor: to_i64(sgst)?,
        cgst_minor: to_i64(cgst)?,
        igst_minor: to_i64(igst)?,
        total_tax_minor: to_i64(total_tax)?,
        total_minor: to_i64(final_total)?,
    })
}

pub fn is_valid_formula_expression(formula: &str) -> bool {
    let trimmed = formula.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 200 {
        return false;
    }

    let mut depth: i32 = 0;
    let chars: Vec<char> = trimmed.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch.is_ascii_whitespace() || matches!(ch, '+' | '-' | '*' | '/' | '.') || ch.is_ascii_digit() {
            i += 1;
            continue;
        }
        if ch == '(' {
            depth += 1;
            i += 1;
            continue;
        }
        if ch == ')' {
            depth -= 1;
            if depth < 0 {
                return false;
            }
            i += 1;
            continue;
        }
        if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') {
                i += 1;
            }
            let ident: String = chars[start..i].iter().collect();
            if !ALLOWED_FORMULA_VARS.contains(&ident.as_str()) {
                return false;
            }
            // Reject function-call syntax like `taxable_amount(...)`
            let mut next = i;
            while next < chars.len() && chars[next].is_ascii_whitespace() {
                next += 1;
            }
            if next < chars.len() && chars[next] == '(' {
                return false;
            }
            continue;
        }
        return false;
    }

    depth == 0
}

fn is_valid_gstin(gstin: &str) -> bool {
    let bytes = gstin.as_bytes();
    if bytes.len() != 15 || !gstin.is_ascii() {
        return false;
    }
    bytes[0..2].iter().all(|b| b.is_ascii_digit())
        && bytes[2..7].iter().all(|b| b.is_ascii_uppercase())
        && bytes[7..11].iter().all(|b| b.is_ascii_digit())
        && bytes[11].is_ascii_uppercase()
        && bytes[12].is_ascii_alphanumeric()
        && bytes[13] == b'Z'
        && bytes[14].is_ascii_alphanumeric()
}

fn validate_tax_settings(settings: &TaxSettings) -> AppResult<()> {
    if settings.company_name.is_empty() || settings.company_name.chars().count() > 160 {
        return Err(AppError::Validation(
            "Company name must be between 1 and 160 characters".to_string(),
        ));
    }
    if settings.phone.chars().count() > MAX_PHONE_CHARS {
        return Err(AppError::Validation(
            "Shop phone number cannot exceed 32 characters".to_string(),
        ));
    }
    if settings.address.chars().count() > MAX_ADDRESS_CHARS {
        return Err(AppError::Validation(
            "Shop address cannot exceed 240 characters".to_string(),
        ));
    }
    if settings.home_state.is_empty() || settings.home_state.chars().count() > 80 {
        return Err(AppError::Validation("Home state is required".to_string()));
    }
    if !settings.gstin.is_empty() && !is_valid_gstin(&settings.gstin) {
        return Err(AppError::Validation(
            "GSTIN must match the 15-character Indian GSTIN format".to_string(),
        ));
    }
    if settings.sgst_share_bps < 0
        || settings.cgst_share_bps < 0
        || settings.sgst_share_bps + settings.cgst_share_bps != FULL_SHARE_BPS
    {
        return Err(AppError::Validation(
            "SGST and CGST split shares must be non-negative and total 100%".to_string(),
        ));
    }
    if !is_valid_formula_expression(&settings.sgst_formula)
        || !is_valid_formula_expression(&settings.cgst_formula)
        || !is_valid_formula_expression(&settings.igst_formula)
    {
        return Err(AppError::Validation(
            "Tax formulas may only use allowed GST variables, numbers, arithmetic operators, and balanced parentheses".to_string(),
        ));
    }
    if settings.slabs.is_empty() || settings.slabs.len() > MAX_SLABS {
        return Err(AppError::Validation(
            "Between 1 and 20 GST tax slabs are required".to_string(),
        ));
    }

    let mut seen_ids = std::collections::HashSet::new();
    for slab in &settings.slabs {
        if slab.id.is_empty() || slab.id.chars().count() > 64 || !seen_ids.insert(&slab.id) {
            return Err(AppError::Validation(
                "Each GST slab must have a unique non-empty ID".to_string(),
            ));
        }
        if slab.name.is_empty() || slab.name.chars().count() > 64 {
            return Err(AppError::Validation(
                "Each GST slab requires a name (max 64 characters)".to_string(),
            ));
        }
        if !(0..=MAX_RATE_BPS).contains(&slab.total_rate_bps) {
            return Err(AppError::Validation(
                "Slab tax rate must be between 0% and 100%".to_string(),
            ));
        }
        if settings.split_mode == GstSplitMode::Custom
            && (slab.sgst_rate_bps < 0
                || slab.cgst_rate_bps < 0
                || slab.sgst_rate_bps + slab.cgst_rate_bps != slab.total_rate_bps)
        {
            return Err(AppError::Validation(
                "Custom slab SGST + CGST must equal Total GST".to_string(),
            ));
        }
    }
    Ok(())
}

fn div_round_half_up(numerator: i128, denominator: i128) -> i128 {
    (numerator + (denominator / 2)) / denominator
}

fn to_i64(value: i128) -> AppResult<i64> {
    i64::try_from(value)
        .map_err(|_| AppError::Validation("Calculated tax amount exceeds supported range".to_string()))
}

pub fn default_notification_settings() -> NotificationSettings {
    NotificationSettings {
        push_enabled: true,
        alert_on_low_stock: true,
        alert_on_out_of_stock: true,
        daily_summary: false,
        email_enabled: false,
        email_recipient: String::new(),
        smtp_host: String::new(),
        smtp_port: 587,
        telegram_enabled: false,
        telegram_chat_id: String::new(),
    }
}

pub async fn get_notification_settings(db: &DbPool) -> AppResult<NotificationSettings> {
    Ok(db
        .load_notification_settings()
        .await?
        .unwrap_or_else(default_notification_settings))
}

pub async fn save_notification_settings(
    db: &DbPool,
    mut input: NotificationSettings,
) -> AppResult<NotificationSettings> {
    input.email_recipient = input.email_recipient.trim().to_string();
    input.smtp_host = input.smtp_host.trim().to_string();
    input.telegram_chat_id = input.telegram_chat_id.trim().to_string();

    if input.email_enabled {
        if !is_valid_email(&input.email_recipient) {
            return Err(AppError::Validation(
                "Enter a valid alert email address".to_string(),
            ));
        }
        if !input.smtp_host.is_empty()
            && (input.smtp_host.chars().count() > 160
                || !input
                    .smtp_host
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-')))
        {
            return Err(AppError::Validation(
                "SMTP host must be a valid hostname".to_string(),
            ));
        }
        if input.smtp_port == 0 {
            return Err(AppError::Validation(
                "SMTP port must be between 1 and 65535".to_string(),
            ));
        }
    }

    if input.telegram_enabled && !is_valid_telegram_chat_id(&input.telegram_chat_id) {
        return Err(AppError::Validation(
            "Enter a valid Telegram Chat ID (numeric ID or @channel)".to_string(),
        ));
    }

    db.upsert_notification_settings(&input).await?;
    Ok(input)
}

fn is_valid_email(value: &str) -> bool {
    if value.is_empty()
        || value.len() > 254
        || !value.is_ascii()
        || value.contains("..")
        || value
            .chars()
            .any(|c| c.is_ascii_control() || c.is_ascii_whitespace() || matches!(c, '<' | '>' | ',' | ';' | '"'))
    {
        return false;
    }
    let Some((local, domain)) = value.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && !local.starts_with('.')
        && !local.ends_with('.')
        && !domain.is_empty()
        && !domain.contains('@')
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
}

fn is_valid_telegram_chat_id(value: &str) -> bool {
    if value.is_empty() || value.len() > 64 {
        return false;
    }
    if let Some(rest) = value.strip_prefix('@') {
        return rest.len() >= 5
            && rest
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_');
    }
    let digits = value.strip_prefix('-').unwrap_or(value);
    !digits.is_empty()
        && digits.chars().all(|c| c.is_ascii_digit())
        && digits.chars().any(|c| c != '0')
}
