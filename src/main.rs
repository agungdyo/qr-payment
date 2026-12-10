mod api;
mod auth;
mod config;
mod error;
mod jobs;
mod maja;
mod models;
mod pricing;
mod state;
mod webhook;

use std::net::SocketAddr;
use std::path::Path;

use anyhow::Result;
use axum::{
    http::{header, HeaderValue, Method, StatusCode},
    routing::{get, post},
    Json, Router,
};
use tower_http::{
    cors::CorsLayer,
    services::{ServeDir, ServeFile},
    trace::TraceLayer,
};

use crate::{config::Config, state::AppState};

#[tokio::main]
async fn main() -> Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "qr_payment_api=debug,tower_http=debug,sqlx=warn".into()),
        )
        .init();

    let config = Config::from_env()?;
    let addr: SocketAddr = format!("0.0.0.0:{}", config.port).parse()?;

    // Database pool + migrations.
    let pool = sqlx::PgPool::connect(&config.database_url).await?;
    if config.auto_migrate {
        sqlx::migrate!().run(&pool).await?;
        tracing::info!("database migrations applied");
    } else {
        tracing::info!("AUTO_MIGRATE is disabled, skipping database migrations");
    }

    let cors = CorsLayer::new()
        .allow_origin(config.app_frontend_url.parse::<HeaderValue>()?)
        .allow_credentials(true)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION, header::COOKIE]);

    let state = AppState {
        pool,
        oidc: auth::OidcClient::new(
            config.keycloak_issuer_url.clone(),
            config.keycloak_client_id.clone(),
            config.keycloak_client_secret.clone(),
            config.keycloak_redirect_uri.clone(),
        )?,
        maja: maja::MajaClient::from_config(&config),
        config,
    };

    if state.maja.configured() {
        tracing::info!(
            base_url = %state.maja.base_url,
            "MAJA H2H dikonfigurasi"
        );
    } else {
        tracing::warn!(
            "MAJA H2H BELUM dikonfigurasi (isi MAJA_* env) — endpoint payment akan mengembalikan 503"
        );
    }

    jobs::spawn(state.clone());

    let mut app = Router::new()
        .route("/api/health", get(health))
        // Auth (Keycloak OIDC + app JWT)
        .route("/api/auth/login", get(auth::login))
        .route("/api/auth/callback", get(auth::callback))
        .route("/api/auth/logout", get(auth::logout).post(auth::logout))
        .route("/api/auth/me", get(auth::me))
        .route("/api/auth/check", get(auth::check))
        .route("/api/auth/refresh", post(auth::refresh))
        // Public (customer) API
        .route("/api/v1/workspaces", get(api::public::list_workspaces))
        .route("/api/v1/workspaces/{code}", get(api::public::get_workspace))
        .route(
            "/api/v1/workspaces/{code}/open-payment",
            get(api::public::open_payment),
        )
        .route(
            "/api/v1/payments/initiate",
            post(api::public::initiate_payment),
        )
        .route("/api/v1/payments/{id}", get(api::public::get_payment))
        .route(
            "/api/v1/payments/{id}/inquiry",
            post(api::public::inquiry_payment),
        )
        .route(
            "/api/v1/payments/{id}/cancel",
            post(api::public::cancel_payment),
        )
        .route("/api/v1/public/settings", get(api::public::public_settings))
        .route(
            "/api/v1/public/payment-methods",
            get(api::public::list_payment_methods),
        )
        .route("/api/v1/payments/callback", post(webhook::payment_callback))
        // Admin API (AuthAdmin guard: login + role admin|operator)
        .route("/api/v1/admin/stats", get(api::admin::stats))
        .route(
            "/api/v1/admin/payment-methods",
            get(api::admin::list_payment_methods),
        )
        .route(
            "/api/v1/admin/payment-methods/{code}",
            axum::routing::put(api::admin::update_payment_method),
        )
        .route(
            "/api/v1/admin/workspaces",
            get(api::admin::list_workspaces).post(api::admin::create_workspace),
        )
        .route(
            "/api/v1/admin/workspaces/{code}",
            axum::routing::put(api::admin::update_workspace),
        )
        .route(
            "/api/v1/admin/lockers",
            get(api::admin::list_lockers).post(api::admin::create_locker),
        )
        .route(
            "/api/v1/admin/lockers/{id}",
            axum::routing::put(api::admin::update_locker).delete(api::admin::delete_locker),
        )
        .route(
            "/api/v1/admin/settings",
            get(api::admin::get_settings).put(api::admin::update_settings),
        )
        .route("/api/v1/admin/payments", get(api::admin::list_payments))
        .route("/api/v1/admin/bookings", get(api::admin::list_bookings))
        .route(
            "/api/{*path}",
            get(api_not_found).post(api_not_found).put(api_not_found).delete(api_not_found),
        )
        .with_state(state);

    // Serve the built frontend (SPA) when it exists.
    let frontend_dir = Path::new("frontend/dist");
    if frontend_dir.join("index.html").exists() {
        // `fallback` keeps the fallback response status (200), unlike
        // `not_found_service` which serves index.html with a 404. Deep links
        // such as /admin must return the SPA shell so React Router can render.
        app = app.fallback_service(
            ServeDir::new(frontend_dir).fallback(ServeFile::new(frontend_dir.join("index.html"))),
        );
        tracing::info!("serving frontend from {}", frontend_dir.display());
    }

    app = app
        .layer(TraceLayer::new_for_http())
        .layer(cors);

    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!("qr-payment-api listening on http://{addr}");
    axum::serve(listener, app).await?;
    Ok(())
}

async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "status": "ok", "service": "qr-payment-api" }))
}

/// JSON 404 for unknown API paths (instead of falling through to the SPA shell).
async fn api_not_found() -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::NOT_FOUND,
        Json(serde_json::json!({ "message": "not found" })),
    )
}