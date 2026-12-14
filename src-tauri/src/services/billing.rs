use chrono::Utc;
use uuid::Uuid;

use crate::db::DbPool;
use crate::domain::{Invoice, NewInvoice, NewParty, Party};
use crate::error::{AppError, AppResult};
use crate::services::settings::get_tax_settings;

const MAX_PARTY_NAME_CHARS: usize = 160;
const MAX_CONTACT_CHARS: usize = 160;

pub async fn create_party(db: &DbPool, input: NewParty) -> AppResult<Party> {
    let name = input.name.trim().to_string();
    let contact = input.contact.trim().to_string();
    if name.is_empty() || name.chars().count() > MAX_PARTY_NAME_CHARS {
        return Err(AppError::Validation(
            "Party name must be between 1 and 160 characters".to_string(),
        ));
    }
    if contact.chars().count() > MAX_CONTACT_CHARS {
        return Err(AppError::Validation(
            "Contact cannot exceed 160 characters".to_string(),
        ));
    }

    let party = Party {
        id: Uuid::new_v4().to_string(),
        name,
        party_type: input.party_type,
        contact,
        opening_balance_minor: input.opening_balance_minor,
        created_at: Utc::now().to_rfc3339(),
    };
    db.insert_party(&party).await?;
    Ok(party)
}

pub async fn list_parties(db: &DbPool) -> AppResult<Vec<Party>> {
    db.select_parties().await
}

pub async fn create_invoice(db: &DbPool, input: NewInvoice) -> AppResult<Invoice> {
    if input.party_id.trim().is_empty() {
        return Err(AppError::Validation("Customer is required".to_string()));
    }
    if input.lines.is_empty() {
        return Err(AppError::Validation(
            "Add at least one item to create an invoice".to_string(),
        ));
    }
    for line in &input.lines {
        if line.product_id.trim().is_empty() {
            return Err(AppError::Validation("Product is required".to_string()));
        }
        if line.quantity <= 0 {
            return Err(AppError::Validation(
                "Line quantity must be greater than zero".to_string(),
            ));
        }
    }

    let settings = get_tax_settings(db).await?;
    db.create_sales_invoice(&input, &settings).await
}

pub async fn list_invoices(db: &DbPool) -> AppResult<Vec<Invoice>> {
    db.select_invoices().await
}

pub async fn reverse_invoice(db: &DbPool, invoice_id: &str) -> AppResult<Invoice> {
    crate::services::auth::ensure_not_safe_mode(db, "Invoice reversal").await?;
    let id = invoice_id.trim();
    if id.is_empty() {
        return Err(AppError::Validation("Invoice ID is required".to_string()));
    }
    db.append_invoice_reversal(id).await
}

pub async fn soft_delete_party(db: &DbPool, party_id: &str) -> AppResult<()> {
    crate::services::auth::require_superadmin(db, "Deleting parties").await?;
    let id = party_id.trim();
    if id.is_empty() {
        return Err(AppError::Validation("Party ID is required".to_string()));
    }
    db.soft_delete_party(id).await
}
