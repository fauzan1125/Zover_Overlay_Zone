use axum::{
    body::Body,
    extract::Request,
    http::{header, HeaderValue, Method, Response, StatusCode, Uri},
    middleware::{self, Next},
    response::IntoResponse,
    routing::get,
    Router,
};
use rust_embed::RustEmbed;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::broadcast;
use tower_http::cors::{AllowOrigin, CorsLayer};

mod ws_hub;
mod sidecar_manager;
mod api;
mod updater;
mod stats;
mod session_recorder;
mod dock_control;

use ws_hub::{ws_handler, tiktok_worker_ws_handler, tiktok_client_ws_handler, AppState};
use sidecar_manager::SidecarManager;

#[derive(RustEmbed)]
#[folder = "../web/"]
struct StaticAssets;

#[tokio::main]
async fn main() {
    println!("=======================================================");
    println!("  ZoVer Engine v3.0 (Rust Core + Tokio Loopback Hub)   ");
    println!("=======================================================");

    // Inisialisasi Tokio Broadcast Hub & State
    let (tx, _rx) = broadcast::channel::<String>(256);
    let (worker_cmd_tx, _worker_cmd_rx) = broadcast::channel::<String>(32);
    let worker_auth_token = uuid::Uuid::new_v4().to_string();
    let app_state = Arc::new(AppState {
        tx,
        worker_cmd_tx,
        event_queue: Arc::new(std::sync::Mutex::new(Vec::new())),
        audio_claims: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
        worker_auth_token: worker_auth_token.clone(),
        stats: Arc::new(std::sync::Mutex::new(None)),
        session_recorder: Arc::new(std::sync::Mutex::new(
            session_recorder::SessionRecorder::new(std::path::PathBuf::from("data").join("sessions")),
        )),
        dock_state: Arc::new(std::sync::Mutex::new(None)),
    });

    // Sweeper periodik untuk menutup sesi riwayat bila kedua platform terputus >120 detik
    let sweeper_state = app_state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(10));
        loop {
            interval.tick().await;
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or(std::time::Duration::from_secs(0))
                .as_millis() as u64;
            if let Ok(mut recorder) = sweeper_state.session_recorder.lock() {
                recorder.check_timeout(now_ms);
            }
        }
    });

    // Luncurkan Ingestion Sidecar untuk TikTok jika worker tersedia
    let sidecar = SidecarManager::new(&worker_auth_token);
    sidecar.run_watchdog().await;

    // Cek pembaruan ZoVer di GitHub Releases saat startup dan tiap 6 jam
    updater::start_background_checker();

    // CORS ketat localhost-only + middleware guard Origin/Host (anti-DNS rebinding & cross-site fetch)
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin: &HeaderValue, _| {
            origin.to_str().map(is_local_origin).unwrap_or(false)
        }))
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([
            header::CONTENT_TYPE,
            header::HeaderName::from_static("x-filename"),
        ]);

    // Routing
    let app = Router::new()
        .route("/ws", get(ws_handler))
        .route("/ws/tiktok", get(tiktok_client_ws_handler))
        .route("/api/tiktok-ws", get(tiktok_client_ws_handler))
        .route("/api/worker/tiktok", get(tiktok_worker_ws_handler))
        .route("/api/config", get(api::get_config).post(api::post_config))
        .route("/api/events", get(api::get_events).post(api::post_events))
        .route("/api/stats", get(stats::get_stats).post(stats::post_stats))
        .route("/api/sessions", get(session_recorder::get_sessions))
        .route("/api/sessions/close", axum::routing::post(session_recorder::close_session_handler))
        .route("/api/sessions/:id", get(session_recorder::get_session_by_id))
        .route("/api/dock/control", axum::routing::post(dock_control::post_dock_control))
        .route("/api/dock/state", get(dock_control::get_dock_state).post(dock_control::post_dock_state))
        .route("/api/claim", get(api::claim_audio).post(api::claim_audio))
        .route("/proxy", get(api::proxy_handler).post(api::proxy_handler))
        .route("/api/upload", axum::routing::post(api::upload_handler))
        .route("/api/update/check", get(updater::check_update_handler))
        .route("/api/update/install", axum::routing::post(updater::install_update_handler))
        .fallback(static_asset_handler)
        .layer(middleware::from_fn(local_origin_guard))
        .layer(cors)
        .with_state(app_state);

    // Kunci ketat binding pada IPv4 127.0.0.1:8765
    let addr: SocketAddr = "127.0.0.1:8765"
        .parse()
        .expect("Format alamat loopback tidak valid");
    println!("ZoVer Core aktif dan mendengarkan di http://{}", addr);

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(err) => {
            eprintln!("[ZoVer] Port 8765 sudah digunakan: {}. Membuka browser dashboard...", err);
            open_browser("http://127.0.0.1:8765/");
            return;
        }
    };

    // Buka browser secara otomatis jika tidak dijalankan dalam mode headless
    let args: Vec<String> = std::env::args().collect();
    let no_browser = args.iter().any(|a| a == "--headless" || a == "--no-browser");
    if !no_browser {
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            open_browser("http://127.0.0.1:8765/");
        });
    }

    if let Err(e) = axum::serve(listener, app).await {
        eprintln!("[ZoVer] Server terhenti dengan galat: {}", e);
    }
}

fn is_local_origin(origin: &str) -> bool {
    let o = origin.trim();
    o == "http://localhost:8765" || o == "http://127.0.0.1:8765" || o == "null"
}

fn is_local_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    h == "localhost:8765" || h == "127.0.0.1:8765" || h == "localhost" || h == "127.0.0.1"
}

async fn local_origin_guard(req: Request, next: Next) -> Response<Body> {
    if let Some(origin) = req.headers().get(header::ORIGIN) {
        let valid = origin.to_str().map(is_local_origin).unwrap_or(false);
        if !valid {
            return Response::builder()
                .status(StatusCode::FORBIDDEN)
                .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
                .body(Body::from("403 Forbidden: Non-local Origin"))
                .unwrap();
        }
    }

    if let Some(host) = req.headers().get(header::HOST) {
        let valid = host.to_str().map(is_local_host).unwrap_or(false);
        if !valid {
            return Response::builder()
                .status(StatusCode::FORBIDDEN)
                .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
                .body(Body::from("403 Forbidden: Invalid Host"))
                .unwrap();
        }
    }

    next.run(req).await
}

fn open_browser(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/c", "start", url])
            .spawn();
    }
}

async fn static_asset_handler(uri: Uri) -> impl IntoResponse {
    let mut path = uri.path().trim_start_matches('/').to_string();

    if path.is_empty() {
        path = "index.html".to_string();
    }

    let decoded = path.replace("%20", " ").replace("%2e", ".").replace("%2E", ".").replace("%2f", "/").replace("%2F", "/").replace("%5c", "\\").replace("%5C", "\\");
    let lower = decoded.to_lowercase();
    let has_unsafe_segment = decoded.split('/').any(|seg| seg.ends_with('.') || seg.ends_with(' ') || seg.contains('~'));

    // Amankan dari path traversal, Windows 8.3 SFN, dan akses file sensitif sebelum membaca disk
    if has_unsafe_segment || lower.contains("..") || lower.contains(':') || lower.contains('\\') || lower.starts_with('.') || lower.starts_with("node_modules") || lower.starts_with("data/") || lower == "data" || lower.contains("config.json") || lower == "server.ps1" || lower == "server.js" {
        return Response::builder()
            .status(StatusCode::FORBIDDEN)
            .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(Body::from("403 Forbidden"))
            .unwrap();
    }

    // Prioritaskan file kerja lokal (js/, css/, media/) agar pembaruan langsung aktif tanpa cache basi
    let file_path = std::path::Path::new(&path);
    if file_path.exists() && file_path.is_file() {
        if let Ok(data) = std::fs::read(file_path) {
            let mime = mime_guess::from_path(&path).first_or_octet_stream();
            let cache_ctrl = if path.starts_with("media/") { "public, max-age=3600" } else { "no-cache" };
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime.as_ref())
                .header(header::CACHE_CONTROL, cache_ctrl)
                .body(Body::from(data))
                .unwrap();
        }
    }

    // Fallback ke embedded static assets
    if let Some(content) = StaticAssets::get(&path) {
        let mime = mime_guess::from_path(&path).first_or_octet_stream();
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime.as_ref())
            .header(header::CACHE_CONTROL, "no-cache")
            .body(Body::from(content.data))
            .unwrap();
    }

    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from(format!("404 Not Found: {}", path)))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_origin_allows_loopback_and_rejects_remote_sites() {
        assert!(is_local_origin("http://localhost:8765"));
        assert!(is_local_origin("http://127.0.0.1:8765"));
        assert!(is_local_origin("null"));
        assert!(!is_local_origin("https://evil.com"));
        assert!(!is_local_origin("http://localhost:3000"));
        assert!(!is_local_origin("http://192.168.1.10:8765"));
    }

    #[test]
    fn local_host_allows_loopback_and_rejects_dns_rebinding() {
        assert!(is_local_host("127.0.0.1:8765"));
        assert!(is_local_host("localhost:8765"));
        assert!(is_local_host("LOCALHOST:8765"));
        assert!(!is_local_host("evil.localhost:8765"));
        assert!(!is_local_host("attacker.com:8765"));
    }
}
