use crate::models::{BillingMode, RateTier};

/// VA admin fee (Rp) per transaction.
pub const VA_ADMIN_FEE: i64 = 3_500;
/// QRIS admin fee rate applied to the subtotal (1%).
pub const QRIS_ADMIN_FEE: f64 = 0.01;
/// Fixed service fee (Rp) per transaction across all methods.
pub const SERVICE_FEE: i64 = 1_500;
/// PPN (VAT) rate applied to the subtotal (11%).
pub const TAX_RATE: f64 = 0.11;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PriceBreakdown {
    pub subtotal: i64,
    pub tax: i64,
    pub admin_fee: i64,
    pub service_fee: i64,
    pub total: i64,
}

/// Subtotal + PPN 11% + channel admin fee (QRIS 1% / VA Rp3.500) + service fee Rp1.500.
/// `None` when the subtotal is not billable.
fn with_fees(subtotal: i64, is_qris: bool) -> Option<PriceBreakdown> {
    if subtotal <= 0 {
        return None;
    }
    let tax = (subtotal as f64 * TAX_RATE).round() as i64;
    let admin_fee = if is_qris {
        (subtotal as f64 * QRIS_ADMIN_FEE).round() as i64
    } else {
        VA_ADMIN_FEE
    };
    let service_fee = SERVICE_FEE;
    Some(PriceBreakdown {
        subtotal,
        tax,
        admin_fee,
        service_fee,
        total: subtotal + tax + admin_fee + service_fee,
    })
}

/// Compute a duration invoice server-side.
///
/// Subtotal = exact tier price when `hours` matches a package. When there is no
/// package, the hourly fallback is only used if the workspace enables it;
/// otherwise the duration is not billable. Total = subtotal + PPN 11% + admin + service fee.
pub fn compute_price(
    tiers: &[RateTier],
    hourly_rate: i64,
    hourly_enabled: bool,
    hours: i32,
    is_qris: bool,
) -> Option<PriceBreakdown> {
    if hours <= 0 {
        return None;
    }
    let subtotal = match tiers.iter().find(|t| t.duration_hours == hours) {
        Some(tier) => tier.price,
        None if hourly_enabled => hourly_rate * i64::from(hours),
        None => return None,
    };
    with_fees(subtotal, is_qris)
}

/// Compute a monthly/annual invoice. The price is charged once per period.
pub fn compute_period_price(
    monthly_price: i64,
    annual_price: i64,
    mode: BillingMode,
    is_qris: bool,
) -> Option<PriceBreakdown> {
    let subtotal = match mode {
        BillingMode::Monthly => monthly_price,
        BillingMode::Annual => annual_price,
        BillingMode::Duration => return None,
    };
    with_fees(subtotal, is_qris)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tier(hours: i32, price: i64) -> RateTier {
        RateTier {
            duration_hours: hours,
            label: None,
            price,
        }
    }

    #[test]
    fn tier_price_with_va_fees() {
        let tiers = vec![tier(3, 55_000)];
        let p = compute_price(&tiers, 15_000, false, 3, false).unwrap();
        assert_eq!(p.subtotal, 55_000);
        assert_eq!(p.tax, 6_050); // 55_000 × 0.11
        assert_eq!(p.admin_fee, VA_ADMIN_FEE);
        assert_eq!(p.service_fee, SERVICE_FEE);
        assert_eq!(p.total, 66_050); // 55_000 + 6_050 + 3_500 + 1_500
    }

    #[test]
    fn tier_price_with_qris_fees() {
        let tiers = vec![tier(3, 55_000)];
        let p = compute_price(&tiers, 15_000, false, 3, true).unwrap();
        assert_eq!(p.subtotal, 55_000);
        assert_eq!(p.tax, 6_050); // 55_000 × 0.11
        assert_eq!(p.admin_fee, 550); // 55_000 × 0.01
        assert_eq!(p.service_fee, SERVICE_FEE);
        assert_eq!(p.total, 63_100); // 55_000 + 6_050 + 550 + 1_500
    }

    #[test]
    fn hourly_fallback_when_enabled_and_no_tier_matches() {
        let tiers = vec![tier(3, 55_000)];
        let p = compute_price(&tiers, 15_000, true, 5, false).unwrap();
        assert_eq!(p.subtotal, 75_000);
        assert_eq!(p.tax, 8_250);
        assert_eq!(p.admin_fee, VA_ADMIN_FEE);
        assert_eq!(p.service_fee, SERVICE_FEE);
        assert_eq!(p.total, 88_250);
    }

    #[test]
    fn hourly_fallback_is_rejected_when_disabled() {
        let tiers = vec![tier(3, 55_000)];
        assert!(compute_price(&tiers, 15_000, false, 5, false).is_none());
    }

    #[test]
    fn invalid_hours_or_zero_price_returns_none() {
        let tiers = vec![tier(3, 55_000)];
        assert!(compute_price(&tiers, 15_000, false, 0, false).is_none());
        assert!(compute_price(&tiers, 0, true, 5, true).is_none());
    }

    #[test]
    fn period_prices_use_calendar_pass_price() {
        let monthly = compute_period_price(500_000, 5_000_000, BillingMode::Monthly, true).unwrap();
        assert_eq!(monthly.subtotal, 500_000);
        assert_eq!(monthly.tax, 55_000);
        assert_eq!(monthly.admin_fee, 5_000);
        assert_eq!(monthly.service_fee, SERVICE_FEE);
        assert_eq!(monthly.total, 561_500);

        let annual = compute_period_price(500_000, 5_000_000, BillingMode::Annual, false).unwrap();
        assert_eq!(annual.subtotal, 5_000_000);
        assert_eq!(annual.admin_fee, VA_ADMIN_FEE);
        assert_eq!(annual.service_fee, SERVICE_FEE);

        assert!(compute_period_price(500_000, 5_000_000, BillingMode::Duration, false).is_none());
        assert!(compute_period_price(0, 5_000_000, BillingMode::Monthly, false).is_none());
    }
}
