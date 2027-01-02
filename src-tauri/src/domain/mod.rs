use serde::{Deserialize, Serialize};

/// Integer minor currency units (paise/cents) — never use f32/f64 for money.
pub type MinorUnits = i64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PartyType {
    Customer,
    Supplier,
    Both,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InvoiceStatus {
    Draft,
    Posted,
    Reversed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UserRole {
    Superadmin,
    Admin,
    Accountant,
    Cashier,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUser {
    pub id: String,
    pub name: String,
    pub mobile: String,
    pub role: UserRole,
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewUser {
    pub name: String,
    pub mobile: String,
    pub role: UserRole,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSession {
    pub session_id: String,
    pub user_id: String,
    pub user_name: String,
    pub mobile: String,
    pub role: UserRole,
    pub safe_mode: bool,
    pub expires_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub session: Option<AuthSession>,
    pub superadmin_configured: bool,
    pub safe_mode_otp_configured: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssuedOtp {
    pub mobile: String,
    pub user_name: String,
    pub otp: String,
    pub expires_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewProduct {
    pub sku: String,
    pub name: String,
    pub unit: String,
    pub unit_price_minor: MinorUnits,
    #[serde(default)]
    pub cost_price_minor: MinorUnits,
    pub tax_rate_bps: i64,
    pub reorder_level: i64,
    #[serde(default)]
    pub initial_stock: i64,
    #[serde(default)]
    pub purchase_tax_rate_bps: i64,
    #[serde(default)]
    pub purchase_tax_minor: MinorUnits,
    #[serde(default)]
    pub tax_inclusive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProduct {
    pub id: String,
    pub sku: String,
    pub name: String,
    pub unit: String,
    pub unit_price_minor: MinorUnits,
    #[serde(default)]
    pub cost_price_minor: MinorUnits,
    pub tax_rate_bps: i64,
    pub reorder_level: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    pub id: String,
    pub sku: String,
    pub name: String,
    pub unit: String,
    pub unit_price_minor: MinorUnits,
    #[serde(default)]
    pub cost_price_minor: MinorUnits,
    pub tax_rate_bps: i64,
    pub reorder_level: i64,
    pub stock_on_hand: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockAdjustment {
    pub product_id: String,
    pub quantity_delta: i64,
    pub reason: String,
    #[serde(default)]
    pub unit_cost_minor: MinorUnits,
    #[serde(default)]
    pub purchase_tax_rate_bps: i64,
    #[serde(default)]
    pub purchase_tax_minor: MinorUnits,
    #[serde(default)]
    pub tax_inclusive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: String,
    pub product_id: String,
    pub quantity_delta: i64,
    pub reason: String,
    pub ref_id: Option<String>,
    pub balance_after: i64,
    pub created_at: String,
    #[serde(default)]
    pub unit_cost_minor: MinorUnits,
    #[serde(default)]
    pub purchase_tax_rate_bps: i64,
    #[serde(default)]
    pub purchase_tax_minor: MinorUnits,
    #[serde(default)]
    pub tax_inclusive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TaxPricingMode {
    Exclusive,
    Inclusive,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GstSplitMode {
    Equal,
    Custom,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GstSlab {
    pub id: String,
    pub name: String,
    pub total_rate_bps: i64,
    pub sgst_rate_bps: i64,
    pub cgst_rate_bps: i64,
    pub is_default: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GstScope {
    PerProduct,
    #[default]
    WholeBill,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxSettings {
    pub company_name: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub address: String,
    pub home_state: String,
    pub gstin: String,
    pub pricing_mode: TaxPricingMode,
    #[serde(default)]
    pub gst_scope: GstScope,
    pub split_mode: GstSplitMode,
    pub sgst_share_bps: i64,
    pub cgst_share_bps: i64,
    pub sgst_formula: String,
    pub cgst_formula: String,
    pub igst_formula: String,
    pub round_to_rupee: bool,
    pub slabs: Vec<GstSlab>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GstBreakdown {
    pub taxable_minor: MinorUnits,
    pub sgst_minor: MinorUnits,
    pub cgst_minor: MinorUnits,
    pub igst_minor: MinorUnits,
    pub total_tax_minor: MinorUnits,
    pub total_minor: MinorUnits,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewParty {
    pub name: String,
    pub party_type: PartyType,
    pub contact: String,
    pub opening_balance_minor: MinorUnits,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Party {
    pub id: String,
    pub name: String,
    pub party_type: PartyType,
    pub contact: String,
    pub opening_balance_minor: MinorUnits,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PaymentDirection {
    In,
    Out,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPayment {
    pub party_id: String,
    pub amount_minor: MinorUnits,
    pub direction: PaymentDirection,
    pub method: String,
    pub linked_invoice_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    pub id: String,
    pub party_id: String,
    pub party_name: String,
    pub amount_minor: MinorUnits,
    pub direction: PaymentDirection,
    pub method: String,
    pub linked_invoice_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewSupplierBill {
    pub party_id: String,
    pub amount_minor: MinorUnits,
    pub reference: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerEntry {
    pub id: String,
    pub party_id: String,
    pub debit_minor: MinorUnits,
    pub credit_minor: MinorUnits,
    pub running_balance_minor: MinorUnits,
    pub ref_type: String,
    pub ref_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartyBalance {
    pub party: Party,
    pub current_balance_minor: MinorUnits,
    pub total_debit_minor: MinorUnits,
    pub total_credit_minor: MinorUnits,
    pub last_activity_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewInvoiceLine {
    pub product_id: String,
    pub quantity: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum InvoiceTaxMode {
    #[default]
    IntraState,
    InterState,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewInvoice {
    pub party_id: String,
    #[serde(default)]
    pub tax_mode: InvoiceTaxMode,
    pub lines: Vec<NewInvoiceLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceLineView {
    pub id: String,
    pub product_id: String,
    pub sku: String,
    pub name: String,
    pub unit: String,
    pub quantity: i64,
    pub unit_price_minor: MinorUnits,
    pub tax_rate_bps: i64,
    pub line_total_minor: MinorUnits,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invoice {
    pub id: String,
    pub display_number: Option<String>,
    pub party_id: String,
    pub party_name: String,
    pub lines: Vec<InvoiceLineView>,
    pub subtotal_minor: MinorUnits,
    pub tax_total_minor: MinorUnits,
    pub grand_total_minor: MinorUnits,
    pub status: InvoiceStatus,
    pub reversal_of_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSettings {
    pub push_enabled: bool,
    pub alert_on_low_stock: bool,
    pub alert_on_out_of_stock: bool,
    pub daily_summary: bool,
    pub email_enabled: bool,
    pub email_recipient: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub telegram_enabled: bool,
    pub telegram_chat_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthStatus {
    pub status: String,
    pub db_driver: String,
    pub schema_ready: bool,
}
