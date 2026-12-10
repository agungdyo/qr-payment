use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

// ---------------------------------------------------------------------------
// Database rows / DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: Uuid,
    pub keycloak_sub: String,
    pub username: String,
    pub name: Option<String>,
    pub email: Option<String>,
    #[sqlx(json)]
    pub keycloak_roles: Vec<String>,
    pub is_admin: bool,
    pub last_login: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Workspace row joined with the single-row venue settings for `venue_name`.
#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRow {
    pub code: String,
    pub name: String,
    pub venue_name: String,
    #[serde(rename = "type")]
    #[sqlx(rename = "type")]
    pub workspace_type: String,
    pub location: Option<String>,
    pub capacity: i32,
    pub description: Option<String>,
    pub is_active: bool,
    pub duration_enabled: bool,
    pub hourly_enabled: bool,
    pub periodic_enabled: bool,
    pub hourly_rate: i64,
    pub monthly_price: i64,
    pub annual_price: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Tier row as stored (includes the workspace key for grouping).
#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct RateTierRow {
    pub workspace_code: String,
    pub duration_hours: i32,
    pub label: Option<String>,
    pub price: i64,
}

/// Price mode for a booking/payment. Monthly and annual passes are paid once
/// per calendar period (MAJA has no recurring charge).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BillingMode {
    #[default]
    Duration,
    Monthly,
    Annual,
}

impl BillingMode {
    pub fn as_str(self) -> &'static str {
        match self {
            BillingMode::Duration => "duration",
            BillingMode::Monthly => "monthly",
            BillingMode::Annual => "annual",
        }
    }
}

/// Tier DTO exposed over the API (frontend `RateTier` shape).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RateTier {
    pub duration_hours: i32,
    pub label: Option<String>,
    pub price: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDto {
    #[serde(flatten)]
    pub row: WorkspaceRow,
    pub tiers: Vec<RateTier>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Locker {
    pub id: Uuid,
    pub code: String,
    pub location: Option<String>,
    pub status: String,
    pub note: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub id: i32,
    pub venue_name: String,
    pub wifi_ssid: String,
    pub wifi_password: String,
    pub show_wifi_to_customer: bool,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsInput {
    pub venue_name: String,
    pub wifi_ssid: String,
    pub wifi_password: String,
    pub show_wifi_to_customer: bool,
}

#[derive(Debug, Clone, FromRow)]
pub struct Booking {
    #[allow(dead_code)]
    pub id: Uuid,
    pub code: String,
    pub workspace_code: String,
    pub start_at: DateTime<Utc>,
    pub end_at: DateTime<Utc>,
    pub status: String,
    pub hold_until: Option<DateTime<Utc>>,
    pub total: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub struct Payment {
    #[allow(dead_code)]
    pub id: Uuid,
    pub booking_code: String,
    pub status: String,
    #[allow(dead_code)]
    pub maja_invoice_id: Option<String>,
    pub invoice_number: Option<String>,
    pub va: Option<String>,
    #[allow(dead_code)]
    pub payment_method: Option<String>,
    pub hours: i32,
    pub billing_mode: String,
    pub subtotal: i64,
    pub tax_amount: i64,
    pub admin_fee: i64,
    pub service_fee: i64,
    pub amount: i64,
    #[allow(dead_code)]
    pub paid_amount: Option<i64>,
    #[allow(dead_code)]
    pub remaining_amount: Option<i64>,
    pub bank_code: Option<String>,
    #[allow(dead_code)]
    pub channel: Option<String>,
    pub r#ref: Option<String>,
    pub inactive_date: Option<DateTime<Utc>>,
    pub paid_at: Option<DateTime<Utc>>,
    pub qr_content: Option<String>,
    #[allow(dead_code)]
    pub raw_callback: Option<serde_json::Value>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Payment DTO exposed over the API (frontend `Payment` shape).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentDto {
    pub id: Uuid,
    pub booking_code: String,
    pub workspace_code: String,
    pub workspace_name: String,
    pub hours: i32,
    pub billing_mode: String,
    pub subtotal: i64,
    pub tax: i64,
    pub admin_fee: i64,
    pub service_fee: i64,
    pub total: i64,
    pub bank_code: Option<String>,
    pub bank_name: Option<String>,
    pub va: Option<String>,
    pub qr_content: Option<String>,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub inactive_date: Option<DateTime<Utc>>,
    pub paid_at: Option<DateTime<Utc>>,
    pub r#ref: Option<String>,
}

/// Booking + latest payment summary for the admin bookings list and detail modal.
#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AdminBookingDto {
    pub id: Uuid,
    pub booking_code: String,
    pub workspace_code: String,
    pub workspace_name: String,
    pub booking_status: String,
    pub payment_status: Option<String>,
    pub start_at: DateTime<Utc>,
    pub end_at: DateTime<Utc>,
    pub hours: Option<i32>,
    pub billing_mode: String,
    pub total: i64,
    pub bank_code: Option<String>,
    #[sqlx(default)]
    pub bank_name: Option<String>,
    pub va: Option<String>,
    pub client_session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PaymentEvent {
    #[allow(dead_code)]
    pub id: Uuid,
    pub payment_id: Option<Uuid>,
    pub booking_code: String,
    pub status: String,
    pub actor: Option<String>,
    #[allow(dead_code)]
    pub note: Option<String>,
    pub raw_payload: Option<serde_json::Value>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminStats {
    pub workspace_total: i64,
    pub workspace_active: i64,
    pub locker_total: i64,
    pub locker_available: i64,
    pub payment_paid_total: i64,
    pub payment_pending_total: i64,
}

// ---------------------------------------------------------------------------
// Request payloads
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInput {
    pub name: String,
    #[serde(rename = "type")]
    pub workspace_type: String,
    pub location: Option<String>,
    pub capacity: i32,
    pub description: Option<String>,
    pub is_active: bool,
    #[serde(default = "default_true")]
    pub duration_enabled: bool,
    #[serde(default)]
    pub hourly_enabled: bool,
    #[serde(default)]
    pub periodic_enabled: bool,
    #[serde(default)]
    pub hourly_rate: i64,
    #[serde(default)]
    pub monthly_price: i64,
    #[serde(default)]
    pub annual_price: i64,
    pub tiers: Vec<RateTier>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCreateInput {
    #[serde(flatten)]
    pub input: WorkspaceInput,
    pub code: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockerInput {
    pub code: String,
    pub location: Option<String>,
    pub status: String,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitiatePaymentRequest {
    pub workspace_code: String,
    pub hours: i32,
    pub bank_code: String,
    #[serde(default)]
    pub billing_mode: BillingMode,
    #[serde(default)]
    pub client_session_id: Option<String>,
    #[serde(default)]
    pub start_at: Option<DateTime<Utc>>,
}

// ---------------------------------------------------------------------------
// Payment method (admin-configurable toggle)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PaymentMethod {
    pub code: String,
    pub name: String,
    pub category: String,
    pub is_active: bool,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePaymentMethodInput {
    pub is_active: bool,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// MAJA payment method code → display name.
pub fn bank_display_name(code: &str) -> Option<&'static str> {
    let name = match code {
        "mandiri" => "Mandiri",
        "bni" => "BNI",
        "bri" => "BRI",
        "hana" => "Kb Hana Bank",
        "cimb" => "CIMB Niaga",
        "bii" => "BII / Maybank",
        "danamon" => "Danamon",
        "permata" => "Permata",
        "permatasyariah" => "Permata Syariah",
        "bca" => "BCA",
        "bsi" => "BSI",
        "bni-qris" => "QRIS",
        _ => return None,
    };
    Some(name)
}
