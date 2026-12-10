use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Duration, FixedOffset, Months, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    api::{group_workspaces, insert_event, load_tiers, load_workspace_dto, payment_to_dto, WORKSPACE_SELECT},
    error::AppError,
    maja::{InvoiceItem, RegisterRequest},
    models::{
        bank_display_name, BillingMode, InitiatePaymentRequest, Payment, PaymentDto, PaymentMethod,
        Settings, WorkspaceDto, WorkspaceRow,
    },
    pricing::{compute_period_price, compute_price},
    state::AppState,
};

/// GET /api/v1/workspaces — active workspaces for the customer home page.
pub async fn list_workspaces(
    State(state): State<AppState>,
) -> Result<Json<Vec<WorkspaceDto>>, AppError> {
    let rows = sqlx::query_as::<_, WorkspaceRow>(&format!(
        "{WORKSPACE_SELECT} WHERE w.is_active = true ORDER BY w.code"
    ))
    .fetch_all(&state.pool)
    .await?;
    let tiers = load_tiers(&state.pool, None).await?;
    Ok(Json(group_workspaces(rows, tiers)))
}

/// GET /api/v1/workspaces/{code}
pub async fn get_workspace(
    State(state): State<AppState>,
    Path(code): Path<String>,
) -> Result<Json<WorkspaceDto>, AppError> {
    Ok(Json(load_workspace_dto(&state.pool, &code).await?))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPaymentQuery {
    pub billing_mode: Option<BillingMode>,
    pub hours: Option<i32>,
    pub bank_code: Option<String>,
    pub category: Option<String>,
    pub client_session_id: Option<String>,
}

/// GET /api/v1/workspaces/{code}/open-payment — resume support: the open
/// (issued, unexpired) VA/QRIS matching the requested billing mode, duration,
/// and payment method/category. Expired invoices are never returned.
pub async fn open_payment(
    State(state): State<AppState>,
    Path(workspace_code): Path<String>,
    Query(query): Query<OpenPaymentQuery>,
) -> Result<Json<Option<PaymentDto>>, AppError> {
    let payment = sqlx::query_as::<_, Payment>(&format!(
        "SELECT p.* FROM payments p JOIN bookings b ON b.code = p.booking_code \
         WHERE b.workspace_code = {} AND p.status = 'issued' AND p.inactive_date > now() \
           AND ($2::text IS NULL OR p.billing_mode = $2) \
           AND ($3::int IS NULL OR p.hours = $3) \
           AND ($4::text IS NULL OR p.bank_code = $4) \
           AND ($5::text IS NULL \
                OR ($5 = 'qris' AND p.qr_content IS NOT NULL) \
                OR ($5 = 'va' AND p.qr_content IS NULL)) \
           AND (b.client_session_id IS NULL OR b.client_session_id = $6) \
         ORDER BY p.created_at DESC LIMIT 1",
        workspace_code
    ))
    .bind(query.billing_mode.map(BillingMode::as_str))
    .bind(query.hours)
    .bind(&query.bank_code)
    .bind(&query.category)
    .bind(query.client_session_id.as_deref().unwrap_or(""))
    .fetch_optional(&state.pool)
    .await?;
    match payment {
        Some(p) => Ok(Json(Some(payment_to_dto(&state.pool, &p).await?))),
        None => Ok(Json(None)),
    }
}

/// POST /api/v1/payments/initiate — create booking + payment, register a MAJA
/// VA. Reuses an existing open VA instead of creating a double invoice.
pub async fn initiate_payment(
    State(state): State<AppState>,
    Json(body): Json<InitiatePaymentRequest>,
) -> Result<Json<PaymentDto>, AppError> {
    let mode = body.billing_mode;
    if mode == BillingMode::Duration && body.hours <= 0 {
        return Err(AppError::bad_request("durasi tidak valid"));
    }
    let method = sqlx::query_as::<_, PaymentMethod>(
        "SELECT * FROM payment_methods WHERE code = $1",
    )
    .bind(&body.bank_code)
    .fetch_optional(&state.pool)
    .await?;

    if let Some(m) = &method {
        if !m.is_active {
            return Err(AppError::bad_request(format!(
                "metode pembayaran {} sedang tidak aktif",
                m.name
            )));
        }
    } else if bank_display_name(&body.bank_code).is_none() {
        return Err(AppError::bad_request(format!(
            "bank tidak didukung: {}",
            body.bank_code
        )));
    }
    let workspace = load_workspace_dto(&state.pool, &body.workspace_code).await?;
    if !workspace.row.is_active {
        return Err(AppError::bad_request("workspace tidak aktif"));
    }

    let hours = if mode == BillingMode::Duration { body.hours } else { 0 };
    match mode {
        BillingMode::Duration if !workspace.row.duration_enabled => {
            return Err(AppError::bad_request("paket durasi tidak aktif"));
        }
        BillingMode::Monthly | BillingMode::Annual if !workspace.row.periodic_enabled => {
            return Err(AppError::bad_request("paket bulanan/tahunan tidak aktif"));
        }
        _ => {}
    }

    // Determine start_at: use provided start_at or fallback to now (walk-in).
    let client_session_id_val = &body.client_session_id;
    let start_at = if client_session_id_val.is_some() {
        body.start_at.unwrap_or(Utc::now())
    } else {
        Utc::now()
    };

    // Overlap check: reject if existing booking overlaps this time range
    // and belongs to a different client session (or has no session).
    let overlap_conflict = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (
         SELECT 1 FROM bookings b2
         WHERE b2.workspace_code = $1
           AND b2.status IN ('pending', 'confirmed')
           AND daterange(b2.start_at, b2.end_at, '[]') && daterange($2, $3, '[])
           AND (b2.client_session_id IS DISTINCT FROM $4 OR b2.client_session_id IS NULL)
         LIMIT 1)",
    )
    .bind(&body.workspace_code)
    .bind(start_at)
    .bind(start_at + Duration::hours(i64::from(hours)))
    .bind(client_session_id_val.as_deref().unwrap_or(""))
    .fetch_optional(&state.pool)
    .await?;
    if let Some(conflict) = overlap_conflict {
        if conflict {
            return Err(AppError::bad_request(
                "Meja/ruangan pada jam tersebut baru saja dipesan pelanggan lain.\nSilakan pilih waktu lain atau tunggu cancel/expired."
            ));
        }
    }

    // Resume: reuse an issued (unexpired) payment matching the same mode, duration, and channel.
    // Also filter by client_session_id so a different client cannot hijack the invoice.
    let existing = sqlx::query_as::<_, Payment>(
        "SELECT p.* FROM payments p JOIN bookings b ON b.code = p.booking_code \
         WHERE b.workspace_code = $1 AND p.status = 'issued' AND p.inactive_date > now() \
           AND p.billing_mode = $2 AND p.hours = $3 AND p.bank_code = $4 \
           AND (b.client_session_id IS NULL OR b.client_session_id = $5) \
         ORDER BY p.created_at DESC LIMIT 1",
    )
    .bind(&body.workspace_code)
    .bind(mode.as_str())
    .bind(hours)
    .bind(&body.bank_code)
    .bind(&body.client_session_id)
    .fetch_optional(&state.pool)
    .await?;
    if let Some(p) = existing {
        return Ok(Json(payment_to_dto(&state.pool, &p).await?));
    }

    let is_qris = method.as_ref().is_some_and(|m| m.category == "qris")
        || body.bank_code == "bni-qris";

    // Server-side pricing: tier/hourly (per workspace toggle) or period price.
    let price = match mode {
        BillingMode::Duration => compute_price(
            &workspace.tiers,
            workspace.row.hourly_rate,
            workspace.row.hourly_enabled,
            hours,
            is_qris,
        ),
        BillingMode::Monthly | BillingMode::Annual => compute_period_price(
            workspace.row.monthly_price,
            workspace.row.annual_price,
            mode,
            is_qris,
        ),
    }
    .ok_or_else(|| AppError::bad_request("tarif tidak tersedia untuk pilihan ini"))?;

    let end_at = match mode {
        BillingMode::Duration => start_at + Duration::hours(i64::from(hours)),
        BillingMode::Monthly => start_at
            .checked_add_months(Months::new(1))
            .ok_or_else(|| AppError::bad_request("tanggal selesai tidak valid"))?,
        BillingMode::Annual => start_at
            .checked_add_months(Months::new(12))
            .ok_or_else(|| AppError::bad_request("tanggal selesai tidak valid"))?,
    };
    let now = Utc::now();
    let inactive = now + Duration::seconds(state.config.payment_expires_secs as i64);

    let code = booking_code();

    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO bookings (code, workspace_code, start_at, end_at, status, hold_until, total, billing_mode, client_session_id) \
         VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8)",
    )
    .bind(&code)
    .bind(&body.workspace_code)
    .bind(start_at)
    .bind(end_at)
    .bind(inactive)
    .bind(price.total)
    .bind(mode.as_str())
    .bind(&body.client_session_id)
    .execute(&mut *tx)
    .await?;

    let payment_id: Uuid = sqlx::query_scalar(
        "INSERT INTO payments (booking_code, status, hours, subtotal, tax_amount, admin_fee, service_fee, amount, bank_code, billing_mode) \
         VALUES ($1, 'draft', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id",
    )
    .bind(&code)
    .bind(hours)
    .bind(price.subtotal)
    .bind(price.tax)
    .bind(price.admin_fee)
    .bind(price.service_fee)
    .bind(price.total)
    .bind(&body.bank_code)
    .bind(mode.as_str())
    .fetch_one(&mut *tx)
    .await?;

    // MAJA register → VA. On failure the transaction rolls back (booking stays
    // clean) and the error surfaces to the customer for a retry.
    let register = RegisterRequest {
        name: "Walk-in Customer".to_string(),
        email: state.maja.customer_email.clone(),
        phone: None,
        number: code.clone(),
        amount: price.total as f64,
        inactive_date: Some(maja_inactive_date(inactive)),
        items: vec![InvoiceItem {
            description: invoice_description(&workspace.row.name, mode, hours),
            qty: 1,
            unit_price: price.total as f64,
            amount: price.total as f64,
        }],
        payment_method: body.bank_code.clone(),
    };
    let data = state.maja.register(&register).await?;

    let invoice_number = value_to_string(Some(&data.number));
    let qr_content = if is_qris { data.va.clone() } else { None };

    sqlx::query(
        "UPDATE payments SET status = 'issued', maja_invoice_id = $1, invoice_number = $2, va = $3, \
         payment_method = $4, inactive_date = $5, qr_content = $6, updated_at = now() WHERE id = $7",
    )
    .bind(data.id.map(|i| i.to_string()))
    .bind(&invoice_number)
    .bind(&data.va)
    .bind(&body.bank_code)
    .bind(inactive)
    .bind(&qr_content)
    .bind(payment_id)
    .execute(&mut *tx)
    .await?;

    insert_event(
        &mut *tx,
        Some(payment_id),
        &code,
        "issued",
        Some("system"),
        Some("MAJA register sukses"),
        None,
    )
    .await?;
    tx.commit().await?;

    let payment = sqlx::query_as::<_, Payment>("SELECT * FROM payments WHERE id = $1")
        .bind(payment_id)
        .fetch_one(&state.pool)
        .await?;
    Ok(Json(payment_to_dto(&state.pool, &payment).await?))
}

/// GET /api/v1/payments/{id} — polling endpoint used while the VA screen is open.
pub async fn get_payment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<PaymentDto>, AppError> {
    let payment = sqlx::query_as::<_, Payment>("SELECT * FROM payments WHERE id = $1")
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(Json(payment_to_dto(&state.pool, &payment).await?))
}

/// POST /api/v1/payments/{id}/inquiry — "Saya sudah bayar" → MAJA inquiry.
pub async fn inquiry_payment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<PaymentDto>, AppError> {
    let payment = sqlx::query_as::<_, Payment>("SELECT * FROM payments WHERE id = $1")
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::NotFound)?;
    if payment.status != "issued" && payment.status != "draft" {
        return Err(AppError::bad_request(format!(
            "payment berstatus {}",
            payment.status
        )));
    }
    let (va, invoice_number) = match (&payment.va, &payment.invoice_number) {
        (Some(va), Some(inv)) => (va.clone(), inv.clone()),
        _ => return Err(AppError::bad_request("payment belum memiliki VA")),
    };

    let data = state.maja.inquiry(&va, &invoice_number).await?;
    if data.paid == Some(true) {
        sqlx::query(
            "UPDATE payments SET status = 'paid', paid_at = now(), paid_amount = $2,
             remaining_amount = $3, updated_at = now() WHERE id = $1",
        )
        .bind(payment.id)
        .bind(data.amount.map(|a| a.round() as i64))
        .bind(data.remaining_amount.map(|r| r.round() as i64))
        .execute(&state.pool)
        .await?;
        sqlx::query("UPDATE bookings SET status = 'confirmed', updated_at = now() WHERE code = $1")
            .bind(&payment.booking_code)
            .execute(&state.pool)
            .await?;
        insert_event(
            &state.pool,
            Some(payment.id),
            &payment.booking_code,
            "paid",
            Some("inquiry"),
            Some("MAJA inquiry: lunas"),
            None,
        )
        .await?;
    }

    let payment = sqlx::query_as::<_, Payment>("SELECT * FROM payments WHERE id = $1")
        .bind(payment.id)
        .fetch_one(&state.pool)
        .await?;
    Ok(Json(payment_to_dto(&state.pool, &payment).await?))
}

/// POST /api/v1/payments/{id}/cancel — cancel an unpaid invoice (MAJA cancel).
pub async fn cancel_payment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let payment = sqlx::query_as::<_, Payment>("SELECT * FROM payments WHERE id = $1")
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::NotFound)?;

    match payment.status.as_str() {
        "paid" => return Err(AppError::bad_request("payment sudah dibayar")),
        "cancelled" => return Ok(Json(json!({ "cancelledAt": payment.updated_at }))),
        _ => {}
    }

    // MAJA cancel (best-effort; already-cancelled responses count as success).
    if let (Some(va), Some(inv)) = (&payment.va, &payment.invoice_number) {
        state.maja.cancel(va, inv).await?;
    }

    sqlx::query("UPDATE payments SET status = 'cancelled', updated_at = now() WHERE id = $1")
        .bind(payment.id)
        .execute(&state.pool)
        .await?;
    sqlx::query(
        "UPDATE bookings SET status = 'cancelled', updated_at = now \
         WHERE code = $1 AND status IN ('pending', 'confirmed')",
    )
    .bind(&payment.booking_code)
    .execute(&state.pool)
    .await?;
    insert_event(
        &state.pool,
        Some(payment.id),
        &payment.booking_code,
        "cancelled",
        Some("customer"),
        Some("Dibatalkan oleh customer"),
        None,
    )
    .await?;

    Ok(Json(json!({ "cancelledAt": Utc::now() })))
}

/// GET /api/v1/public/payment-methods — active payment methods for customer checkout.
pub async fn list_payment_methods(
    State(state): State<AppState>,
) -> Result<Json<Vec<PaymentMethod>>, AppError> {
    let rows = sqlx::query_as::<_, PaymentMethod>(
        "SELECT * FROM payment_methods WHERE is_active = true ORDER BY sort_order, name",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

/// GET /api/v1/public/settings — venue name + Wi-Fi (hidden when disabled).
pub async fn public_settings(
    State(state): State<AppState>,
) -> Result<Json<Value>, AppError> {
    let s = sqlx::query_as::<_, Settings>("SELECT * FROM settings WHERE id = 1")
        .fetch_one(&state.pool)
        .await?;
    let (wifi_ssid, wifi_password) = if s.show_wifi_to_customer {
        (s.wifi_ssid, s.wifi_password)
    } else {
        (String::new(), String::new())
    };
    Ok(Json(json!({
        "venueName": s.venue_name,
        "wifiSsid": wifi_ssid,
        "wifiPassword": wifi_password,
        "showWifiToCustomer": s.show_wifi_to_customer,
    })))
}

/// Booking code = MAJA invoice number (reconciliation anchor).
fn booking_code() -> String {
    let now = Utc::now();
    let rand = Uuid::new_v4().simple();
    let rand = rand.to_string();
    format!("QR{}{}", now.format("%y%m%d%H%M%S"), &rand[..6])
}

fn invoice_description(workspace_name: &str, mode: BillingMode, hours: i32) -> String {
    match mode {
        BillingMode::Duration => format!("{workspace_name} - {hours} jam"),
        BillingMode::Monthly => format!("{workspace_name} - Bulanan"),
        BillingMode::Annual => format!("{workspace_name} - Tahunan"),
    }
}

fn value_to_string(v: Option<&Value>) -> Option<String> {
    v.and_then(|v| match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    })
}

/// MAJA reads the naive `inactiveDate` as Asia/Jakarta; the database keeps UTC.
fn maja_inactive_date(at: DateTime<Utc>) -> String {
    let wib = FixedOffset::east_opt(7 * 3600).expect("valid WIB offset");
    at.with_timezone(&wib)
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maja_inactive_date_uses_wib() {
        let at = DateTime::parse_from_rfc3339("2026-11-16T10:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(maja_inactive_date(at), "2026-11-16 17:00:00");
    }
}