use axum::{
    body::Bytes,
    extract::{Query, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use url::Url;
use uuid::Uuid;

use crate::ws_hub::AppState;

const ALLOWED_PROXY_HOSTS: &[&str] = &[
    "www.youtube.com",
    "youtube.com",
    "m.youtube.com",
    "kick.com",
    "www.kick.com",
    "tiktok.com",
    "www.tiktok.com",
];

const YOUTUBE_COOKIES: &str = "CONSENT=PENDING+999; SOCS=CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMwODI5LjA3X3AxGgJlbiACGgYIgJnSmgY";

const ALLOWED_UPLOAD_EXTS: &[&str] = &[
    ".mp3", ".wav", ".ogg", ".m4a", ".aac",
    ".mp4", ".webm", ".mov",
    ".gif", ".png", ".jpg", ".jpeg", ".webp",
];

fn current_time_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::from_secs(0))
        .as_millis() as u64
}

pub fn get_config_path() -> PathBuf {
    if Path::new("config.json").exists() {
        return PathBuf::from("config.json");
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let p = parent.join("config.json");
            if p.exists() {
                return p;
            }
        }
    }
    PathBuf::from("config.json")
}

pub async fn get_config() -> impl IntoResponse {
    let cfg_path = get_config_path();
    if let Ok(content) = fs::read_to_string(&cfg_path) {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .body(content)
            .unwrap();
    }

    // Fallback to config.example.json if present
    let fallback = Path::new("config.example.json");
    if let Ok(content) = fs::read_to_string(fallback) {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .body(content)
            .unwrap();
    }

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .body("{}".to_string())
        .unwrap()
}

pub async fn post_config(Json(payload): Json<Value>) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    if !payload.is_object() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Config must be a JSON object"})),
        ));
    }

    let cfg_path = get_config_path();
    let serialized = serde_json::to_string_pretty(&payload).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error": e.to_string()})),
        )
    })?;

    fs::write(&cfg_path, serialized).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error": e.to_string()})),
        )
    })?;

    Ok(Json(json!({"status": "ok"})))
}

#[derive(Deserialize)]
pub struct EventQuery {
    pub since: Option<u64>,
}

#[derive(Deserialize)]
pub struct ClaimQuery {
    pub key: Option<String>,
    pub id: Option<String>,
    pub ttl: Option<u64>,
}

pub async fn claim_audio(
    Query(query): Query<ClaimQuery>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let key = query.key.unwrap_or_default();
    let id_key = query.id.unwrap_or_default();
    if key.is_empty() && id_key.is_empty() {
        return Json(json!({ "claimed": true }));
    }

    let ttl = query.ttl.unwrap_or(60000).clamp(1000, 300000);
    let now = current_time_millis();
    let mut claims = state.audio_claims.lock().unwrap();
    claims.retain(|_, &mut ts| now.saturating_sub(ts) < ttl);

    let already_claimed = (!key.is_empty() && claims.contains_key(&key))
        || (!id_key.is_empty() && claims.contains_key(&id_key));
    if already_claimed {
        return Json(json!({ "claimed": false }));
    }

    if !key.is_empty() {
        claims.insert(key, now);
    }
    if !id_key.is_empty() {
        claims.insert(id_key, now);
    }

    Json(json!({ "claimed": true }))
}

pub async fn get_events(
    Query(query): Query<EventQuery>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let since = query.since.unwrap_or(0);
    let now = current_time_millis();

    let queue = state.event_queue.lock().unwrap();
    let matching: Vec<Value> = queue
        .iter()
        .filter(|item| {
            let ts = item.get("timestamp").and_then(|t| t.as_u64()).unwrap_or(0);
            ts >= since && (now.saturating_sub(ts)) <= 5000
        })
        .cloned()
        .collect();

    Json(matching)
}

pub async fn post_events(
    State(state): State<Arc<AppState>>,
    Json(mut payload): Json<Value>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    if !payload.is_object() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Payload must be a JSON object"})),
        ));
    }

    let obj = payload.as_object_mut().unwrap();
    if !obj.contains_key("id") {
        obj.insert("id".to_string(), Value::String(Uuid::new_v4().to_string()));
    }
    if !obj.contains_key("timestamp") {
        obj.insert("timestamp".to_string(), Value::from(current_time_millis()));
    }

    let stamped = payload.clone();
    let stamped_str = stamped.to_string();

    record_event_marker(&state, &stamped);

    {
        let mut queue = state.event_queue.lock().unwrap();
        queue.push(stamped);
        while queue.len() > 100 {
            queue.remove(0);
        }
        let now = current_time_millis();
        queue.retain(|item| {
            let ts = item.get("timestamp").and_then(|t| t.as_u64()).unwrap_or(0);
            now.saturating_sub(ts) <= 5000
        });
    }

    let _ = state.tx.send(stamped_str);
    Ok(Json(json!({"status": "ok"})))
}

fn record_event_marker(state: &Arc<AppState>, evt: &Value) {
    let evt_type = evt.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let now_ms = evt
        .get("timestamp")
        .and_then(|v| v.as_u64())
        .unwrap_or_else(current_time_millis);

    let (marker_type, platform, dedup_key) = match evt_type {
        "ALERT_TRIGGER" => {
            let Some(data) = evt.get("data") else { return; };
            let a_type = data.get("type").and_then(|v| v.as_str()).unwrap_or("");
            let plat = data
                .get("platform")
                .and_then(|v| v.as_str())
                .unwrap_or("tiktok")
                .to_lowercase();
            let user = data
                .get("user")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            match a_type {
                "tiktok_gift" | "yt_superchat" => {
                    let gift = data
                        .get("gift")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_lowercase();
                    ("gift", plat.clone(), format!("gift:{}:{}:{}", plat, user, gift))
                }
                "tiktok_follow" | "yt_sub" | "kick_sub" => {
                    ("follow", plat.clone(), format!("follow:{}:{}", plat, user))
                }
                _ => return,
            }
        }
        "SHARE_EVENT" => {
            let data = evt.get("data");
            let plat = evt
                .get("platform")
                .or_else(|| data.and_then(|d| d.get("platform")))
                .and_then(|v| v.as_str())
                .unwrap_or("tiktok")
                .to_lowercase();
            let user = data
                .and_then(|d| d.get("uniqueId").or_else(|| d.get("user")))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            ("share", plat.clone(), format!("share:{}:{}:{}", plat, user, now_ms / 3000))
        }
        _ => return,
    };

    if let Ok(mut recorder) = state.session_recorder.lock() {
        recorder.record_marker(marker_type, &platform, now_ms, Some(&dedup_key));
    }
}

#[derive(Deserialize)]
pub struct ProxyQuery {
    pub url: Option<String>,
}

fn build_proxy_curl_args(
    method: &Method,
    target: &Url,
    host: &str,
    content_type: Option<&str>,
    has_body: bool,
) -> Vec<String> {
    let mut args = vec![
        "-s".to_string(),
        "-L".to_string(),
        "--max-time".to_string(),
        "12".to_string(),
        "-A".to_string(),
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36".to_string(),
        "-H".to_string(),
        "Accept-Language: en-US,en;q=0.9".to_string(),
    ];

    if host.ends_with("youtube.com") {
        args.push("-H".to_string());
        args.push(format!("Cookie: {}", YOUTUBE_COOKIES));
    }

    if *method == Method::POST {
        args.push("-X".to_string());
        args.push("POST".to_string());
        if let Some(ct) = content_type {
            args.push("-H".to_string());
            args.push(format!("Content-Type: {}", ct));
        } else if has_body {
            args.push("-H".to_string());
            args.push("Content-Type: application/json".to_string());
        }
        if has_body {
            args.push("--data-binary".to_string());
            args.push("@-".to_string());
        }
    }

    args.push(target.as_str().to_string());
    args
}

pub async fn proxy_handler(
    method: Method,
    Query(query): Query<ProxyQuery>,
    headers: HeaderMap,
    State(_state): State<Arc<AppState>>,
    body_bytes: Bytes,
) -> Result<Response, (StatusCode, Json<Value>)> {
    let target_url = query.url.ok_or_else(|| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Missing url parameter"})),
        )
    })?;

    let parsed = Url::parse(&target_url).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Invalid target url"})),
        )
    })?;

    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Invalid protocol"})),
        ));
    }

    let host = parsed.host_str().unwrap_or("").to_lowercase();
    if !ALLOWED_PROXY_HOSTS.contains(&host.as_str()) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({"error": "Host not allowed"})),
        ));
    }

    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok());
    let has_body = method == Method::POST && !body_bytes.is_empty();
    let args = build_proxy_curl_args(&method, &parsed, &host, content_type, has_body);

    let mut cmd = tokio::process::Command::new("curl.exe");
    cmd.args(&args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    if has_body {
        cmd.stdin(std::process::Stdio::piped());
    }

    let mut child = cmd.spawn().map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({"error": format!("Failed to execute proxy command: {}", e)})),
        )
    })?;

    if has_body {
        if let Some(mut stdin) = child.stdin.take() {
            use tokio::io::AsyncWriteExt;
            let _ = stdin.write_all(&body_bytes).await;
        }
    }

    let output = child.wait_with_output().await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({"error": format!("Failed to await proxy command: {}", e)})),
        )
    })?;

    if !output.status.success() && output.stdout.is_empty() {
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(json!({"error": "Failed to fetch upstream proxy resource"})),
        ));
    }

    let mime = mime_guess::from_path(parsed.path()).first_or_octet_stream();

    Ok(Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime.as_ref())
        .header(header::CACHE_CONTROL, "no-store")
        .body(axum::body::Body::from(output.stdout))
        .unwrap())
}

fn sanitize_upload_filename(raw_name: &str) -> String {
    let clean = Path::new(raw_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '_' })
        .collect::<String>()
        .to_lowercase();

    if clean.trim_matches(|c| c == '_' || c == '.').is_empty() {
        return format!("media_{}.bin", current_time_millis());
    }
    clean
}

#[derive(Deserialize)]
pub struct UploadQuery {
    pub filename: Option<String>,
}

#[derive(Deserialize)]
pub struct UploadJsonPayload {
    pub filename: Option<String>,
    pub base64: Option<String>,
}

pub async fn upload_handler(
    Query(query): Query<UploadQuery>,
    headers: HeaderMap,
    body_bytes: Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let upload_dir = Path::new("media").join("alerts");
    fs::create_dir_all(&upload_dir).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error": e.to_string()})),
        )
    })?;

    // Check size limit: max 100 MB
    if body_bytes.len() > 100 * 1024 * 1024 {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(json!({"error": "Payload too large"})),
        ));
    }

    let raw_name = query
        .filename
        .or_else(|| {
            headers
                .get("x-filename")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string())
        });

    if let Some(name) = raw_name {
        let safe_name = sanitize_upload_filename(&name);
        let ext = Path::new(&safe_name)
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| format!(".{}", s.to_lowercase()))
            .unwrap_or_default();

        if !ALLOWED_UPLOAD_EXTS.contains(&ext.as_str()) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({"error": "Format file tidak diizinkan"})),
            ));
        }

        let target_path = upload_dir.join(&safe_name);
        fs::write(&target_path, &body_bytes).map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({"error": e.to_string()})),
            )
        })?;

        return Ok(Json(json!({
            "status": "ok",
            "url": format!("media/alerts/{}", safe_name)
        })));
    }

    // Try parse JSON base64
    let json_payload: UploadJsonPayload = serde_json::from_slice(&body_bytes).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Invalid upload format or missing filename"})),
        )
    })?;

    let name = json_payload.filename.unwrap_or_else(|| format!("upload_{}.bin", current_time_millis()));
    let safe_name = sanitize_upload_filename(&name);
    let ext = Path::new(&safe_name)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{}", s.to_lowercase()))
        .unwrap_or_default();

    if !ALLOWED_UPLOAD_EXTS.contains(&ext.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Format file tidak diizinkan"})),
        ));
    }

    let mut b64_str = json_payload.base64.unwrap_or_default();
    if let Some(pos) = b64_str.find(";base64,") {
        b64_str = b64_str[(pos + 8)..].to_string();
    }

    let decoded = base64_decode(&b64_str).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": format!("Invalid base64 payload: {}", e)})),
        )
    })?;

    let target_path = upload_dir.join(&safe_name);
    fs::write(&target_path, decoded).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error": e.to_string()})),
        )
    })?;

    Ok(Json(json!({
        "status": "ok",
        "url": format!("media/alerts/{}", safe_name)
    })))
}

fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(input.trim())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_curl_args_for_post_forwards_method_content_type_and_stdin_body() {
        let url = Url::parse("https://www.youtube.com/youtubei/v1/live_chat/get_live_chat").unwrap();
        let args = build_proxy_curl_args(&Method::POST, &url, "www.youtube.com", Some("application/json"), true);
        assert!(args.windows(2).any(|w| w == ["-X", "POST"]));
        assert!(args.windows(2).any(|w| w == ["-H", "Content-Type: application/json"]));
        assert!(args.windows(2).any(|w| w == ["--data-binary", "@-"]));
        assert_eq!(args.last().map(String::as_str), Some(url.as_str()));
    }

    #[test]
    fn proxy_curl_args_for_get_does_not_include_post_flags() {
        let url = Url::parse("https://kick.com/api/v2/channels/test").unwrap();
        let args = build_proxy_curl_args(&Method::GET, &url, "kick.com", None, false);
        assert!(!args.iter().any(|a| a == "-X" || a == "--data-binary"));
        assert_eq!(args.last().map(String::as_str), Some(url.as_str()));
    }

    #[test]
    fn proxy_curl_args_uses_modern_chrome_user_agent_for_youtube_live_chat() {
        let url = Url::parse("https://www.youtube.com/live_chat?v=B0ymAhdZgaA").unwrap();
        let args = build_proxy_curl_args(&Method::GET, &url, "www.youtube.com", None, false);
        let ua = args.windows(2).find(|w| w[0] == "-A").map(|w| w[1].as_str()).unwrap_or("");
        assert!(ua.contains("Chrome/"), "User-Agent must include Chrome/ so YouTube live_chat does not reject it: {}", ua);
    }
}
