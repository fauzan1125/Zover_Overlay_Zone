use axum::{
    extract::Query,
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::process::Command;
use tokio::sync::Mutex;
use url::Url;

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/fauzan1125/Zover_Overlay_Zone/releases/latest";
const CACHE_TTL_SECS: u64 = 6 * 60 * 60;
const MAX_NOTES_CHARS: usize = 800;

static UPDATE_CACHE: OnceLock<Mutex<Option<UpdateCheckResponse>>> = OnceLock::new();

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct UpdateCheckResponse {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_url: Option<String>,
    pub release_notes: Option<String>,
    pub installer_name: Option<String>,
    pub installer_url: Option<String>,
    pub installer_size: Option<u64>,
    pub checked_at: u64,
    pub offline: bool,
}

#[derive(Deserialize, Default)]
pub struct UpdateCheckQuery {
    pub force: Option<String>,
}

#[derive(Deserialize, Default)]
pub struct InstallUpdateRequest {
    pub installer_url: Option<String>,
    pub installer_name: Option<String>,
}

#[derive(Serialize)]
pub struct InstallUpdateResponse {
    pub ok: bool,
    pub status: String,
    pub installer_path: String,
    pub message: String,
}

fn current_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::from_secs(0))
        .as_secs()
}

fn offline_response(checked_at: u64) -> UpdateCheckResponse {
    UpdateCheckResponse {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: None,
        update_available: false,
        release_url: None,
        release_notes: None,
        installer_name: None,
        installer_url: None,
        installer_size: None,
        checked_at,
        offline: true,
    }
}

fn has_prerelease(raw: &str) -> bool {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let without_build = trimmed.split('+').next().unwrap_or(trimmed);
    without_build.contains('-')
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() {
        return None;
    }
    let core = trimmed
        .split(['-', '+'])
        .next()
        .unwrap_or("")
        .trim();
    let parts: Vec<&str> = core.split('.').collect();
    if parts.len() < 2 || parts.len() > 3 {
        return None;
    }
    let major = parts[0].parse::<u64>().ok()?;
    let minor = parts[1].parse::<u64>().ok()?;
    let patch = if parts.len() == 3 {
        parts[2].parse::<u64>().ok()?
    } else {
        0
    };
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let Some(curr_tuple) = parse_semver(current) else {
        return false;
    };
    let Some(latest_tuple) = parse_semver(latest) else {
        return false;
    };

    if latest_tuple > curr_tuple {
        return true;
    }
    if latest_tuple == curr_tuple {
        return has_prerelease(current) && !has_prerelease(latest);
    }
    false
}

fn truncate_notes(raw: &str, max_chars: usize) -> String {
    let trimmed = raw.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let prefix: String = trimmed.chars().take(max_chars).collect();
    format!("{}...", prefix.trim_end())
}

pub fn parse_github_release(
    current_version: &str,
    body: &str,
    checked_at: u64,
) -> Result<UpdateCheckResponse, String> {
    let v: Value = serde_json::from_str(body).map_err(|e| format!("Invalid JSON: {}", e))?;
    let tag_name = v
        .get("tag_name")
        .and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing tag_name".to_string())?;

    let latest_version = tag_name.trim_start_matches(['v', 'V']).to_string();
    let update_available = is_newer_version(current_version, &latest_version);

    let release_url = v
        .get("html_url")
        .and_then(|x| x.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let release_notes = v
        .get("body")
        .and_then(|x| x.as_str())
        .map(|s| truncate_notes(s, MAX_NOTES_CHARS))
        .filter(|s| !s.is_empty());

    let mut chosen_asset: Option<(String, String, Option<u64>)> = None;
    if let Some(assets) = v.get("assets").and_then(|x| x.as_array()) {
        for asset in assets {
            let name = asset
                .get("name")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            let dl_url = asset
                .get("browser_download_url")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            let size = asset.get("size").and_then(|x| x.as_u64());
            let lower_name = name.to_ascii_lowercase();
            if lower_name.ends_with(".exe") && !dl_url.is_empty() {
                if lower_name.starts_with("zover_installer_") {
                    chosen_asset = Some((name.to_string(), dl_url.to_string(), size));
                    break;
                }
                if chosen_asset.is_none() {
                    chosen_asset = Some((name.to_string(), dl_url.to_string(), size));
                }
            }
        }
    }

    let (installer_name, installer_url, installer_size) = match chosen_asset {
        Some((name, url, size)) => (Some(name), Some(url), size),
        None => (None, None, None),
    };

    Ok(UpdateCheckResponse {
        current_version: current_version.to_string(),
        latest_version: Some(latest_version),
        update_available,
        release_url,
        release_notes,
        installer_name,
        installer_url,
        installer_size,
        checked_at,
        offline: false,
    })
}

pub fn validate_installer_url(raw_url: &str, allow_local_test: bool) -> Result<Url, String> {
    let parsed = Url::parse(raw_url.trim()).map_err(|_| "URL installer tidak valid".to_string())?;
    let path_lower = parsed.path().to_ascii_lowercase();

    if path_lower.contains("..") || !path_lower.ends_with(".exe") {
        return Err("File installer harus berekstensi .exe dan path aman".to_string());
    }

    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if allow_local_test
        && parsed.scheme() == "http"
        && (host == "127.0.0.1" || host == "localhost")
    {
        return Ok(parsed);
    }

    if parsed.scheme() != "https" || host != "github.com" {
        return Err("Sumber unduhan harus dari https://github.com".to_string());
    }

    if !parsed
        .path()
        .starts_with("/fauzan1125/Zover_Overlay_Zone/releases/download/")
    {
        return Err("URL rilis harus berasal dari repositori resmi ZoVer".to_string());
    }

    Ok(parsed)
}

pub fn sanitize_installer_filename(raw: &str) -> Result<String, String> {
    let base = Path::new(raw.trim())
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");

    let cleaned: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '_' || *c == '-')
        .collect();

    if cleaned.is_empty()
        || cleaned.starts_with('.')
        || cleaned.contains("..")
        || !cleaned.to_ascii_lowercase().ends_with(".exe")
    {
        return Err("Nama file installer tidak valid".to_string());
    }

    Ok(cleaned)
}

fn resolve_check_url() -> (String, bool) {
    if let Ok(raw) = std::env::var("ZOVER_UPDATE_CHECK_URL") {
        let trimmed = raw.trim();
        if let Ok(parsed) = Url::parse(trimmed) {
            let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
            if parsed.scheme() == "http" && (host == "127.0.0.1" || host == "localhost") {
                return (trimmed.to_string(), true);
            }
        }
    }
    (GITHUB_LATEST_RELEASE_API.to_string(), false)
}

fn configure_hidden_command(cmd: &mut Command) {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub async fn check_for_update(force: bool) -> UpdateCheckResponse {
    let cache = UPDATE_CACHE.get_or_init(|| Mutex::new(None));
    let now = current_epoch_secs();

    if !force {
        let guard = cache.lock().await;
        if let Some(cached) = guard.as_ref() {
            if !cached.offline && now.saturating_sub(cached.checked_at) < CACHE_TTL_SECS {
                return cached.clone();
            }
        }
    }

    let (check_url, _) = resolve_check_url();
    let mut cmd = Command::new("curl.exe");
    cmd.args([
        "-s",
        "-f",
        "-L",
        "--max-time",
        "8",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        &format!("User-Agent: ZoVer-Updater/{}", CURRENT_VERSION),
        &check_url,
    ]);
    configure_hidden_command(&mut cmd);

    let result = match cmd.output().await {
        Ok(out) if out.status.success() && !out.stdout.is_empty() => {
            let body = String::from_utf8_lossy(&out.stdout);
            parse_github_release(CURRENT_VERSION, &body, now).unwrap_or_else(|_| offline_response(now))
        }
        _ => offline_response(now),
    };

    let mut guard = cache.lock().await;
    *guard = Some(result.clone());
    result
}

pub fn start_background_checker() {
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(2)).await;
        loop {
            let _ = check_for_update(false).await;
            tokio::time::sleep(Duration::from_secs(CACHE_TTL_SECS)).await;
        }
    });
}

pub async fn check_update_handler(Query(query): Query<UpdateCheckQuery>) -> impl IntoResponse {
    let force = query
        .force
        .as_deref()
        .map(|s| {
            let l = s.trim().to_ascii_lowercase();
            l == "1" || l == "true"
        })
        .unwrap_or(false);

    Json(check_for_update(force).await)
}

fn verify_pe_executable(path: &Path) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Gagal membaca installer: {}", e))?;
    if bytes.len() < 64 || &bytes[0..2] != b"MZ" {
        return Err("File yang diunduh bukan executable Windows yang valid".to_string());
    }
    Ok(())
}

fn spawn_installer_and_exit_self(installer_path: &Path) {
    let path_str = installer_path.to_string_lossy().to_string();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(700)).await;
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            const DETACHED_PROCESS: u32 = 0x00000008;
            use std::os::windows::process::CommandExt;

            let script = format!(
                "ping 127.0.0.1 -n 2 >nul & taskkill /IM ZoVer.exe /T /F >nul 2>&1 & taskkill /IM zover_engine.exe /T /F >nul 2>&1 & start \"\" \"{}\"",
                path_str.replace('"', "")
            );
            let _ = std::process::Command::new("cmd.exe")
                .args(["/c", &script])
                .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();
        }
    });
}

pub async fn install_update_handler(
    Json(payload): Json<InstallUpdateRequest>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let (_, allow_local_test) = resolve_check_url();

    let mut candidate_url = payload
        .installer_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let mut candidate_name = payload
        .installer_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    if candidate_url.is_none() {
        let info = check_for_update(false).await;
        candidate_url = info.installer_url;
        if candidate_name.is_none() {
            candidate_name = info.installer_name;
        }
    }

    let raw_url = candidate_url.ok_or_else(|| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({"ok": false, "error": "URL installer rilis belum tersedia"})),
        )
    })?;

    let validated_url = validate_installer_url(&raw_url, allow_local_test).map_err(|err| {
        (
            StatusCode::FORBIDDEN,
            Json(json!({"ok": false, "error": err})),
        )
    })?;

    let fallback_name = validated_url
        .path_segments()
        .and_then(|mut s| s.next_back())
        .unwrap_or("ZoVer_Installer_update.exe");
    let safe_name = sanitize_installer_filename(candidate_name.as_deref().unwrap_or(fallback_name))
        .map_err(|err| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({"ok": false, "error": err})),
            )
        })?;

    let update_dir: PathBuf = std::env::temp_dir().join("ZoVer_Updates");
    if let Err(e) = std::fs::create_dir_all(&update_dir) {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"ok": false, "error": format!("Gagal menyiapkan folder unduhan: {}", e)})),
        ));
    }

    let target_path = update_dir.join(&safe_name);
    let _ = std::fs::remove_file(&target_path);

    let mut cmd = Command::new("curl.exe");
    cmd.args([
        "-f",
        "-s",
        "-L",
        "--max-time",
        "180",
        "-H",
        &format!("User-Agent: ZoVer-Updater/{}", CURRENT_VERSION),
        "-o",
        &target_path.to_string_lossy(),
        validated_url.as_str(),
    ]);
    configure_hidden_command(&mut cmd);

    let output = cmd.output().await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({"ok": false, "error": format!("Gagal menjalankan pengunduh: {}", e)})),
        )
    })?;

    if !output.status.success() {
        let _ = std::fs::remove_file(&target_path);
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(json!({"ok": false, "error": "Gagal mengunduh file installer dari GitHub Releases"})),
        ));
    }

    if let Err(err) = verify_pe_executable(&target_path) {
        let _ = std::fs::remove_file(&target_path);
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(json!({"ok": false, "error": err})),
        ));
    }

    let dry_run = std::env::var("ZOVER_UPDATE_NO_LAUNCH")
        .map(|v| v.trim() == "1")
        .unwrap_or(false);

    if dry_run {
        return Ok(Json(InstallUpdateResponse {
            ok: true,
            status: "downloaded_dry_run".to_string(),
            installer_path: target_path.to_string_lossy().to_string(),
            message: "Installer berhasil diunduh (mode uji tanpa eksekusi GUI).".to_string(),
        }));
    }

    spawn_installer_and_exit_self(&target_path);

    Ok(Json(InstallUpdateResponse {
        ok: true,
        status: "launching".to_string(),
        installer_path: target_path.to_string_lossy().to_string(),
        message: "Installer berhasil diunduh. ZoVer akan ditutup sebentar untuk menjalankan pembaruan.".to_string(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_detects_newer_versions() {
        assert!(is_newer_version("3.0.0", "3.0.1"));
        assert!(is_newer_version("3.0.0", "v3.1.0"));
        assert!(is_newer_version("3.0.0-beta.1", "3.0.0"));
        assert!(!is_newer_version("3.0.0", "3.0.0"));
        assert!(!is_newer_version("3.0.1", "3.0.0"));
        assert!(!is_newer_version("3.0.0", "3.0.0-rc.1"));
    }

    #[test]
    fn parse_github_release_selects_installer_exe_asset() {
        let sample = r#"{
            "tag_name": "v3.1.0",
            "html_url": "https://github.com/fauzan1125/Zover_Overlay_Zone/releases/tag/v3.1.0",
            "body": "Perbaikan stabilitas TikTok.",
            "assets": [
                {
                    "name": "ZoVer_Portable_v3.1.0.zip",
                    "browser_download_url": "https://github.com/fauzan1125/Zover_Overlay_Zone/releases/download/v3.1.0/ZoVer_Portable_v3.1.0.zip",
                    "size": 19000000
                },
                {
                    "name": "ZoVer_Installer_v3.1.0.exe",
                    "browser_download_url": "https://github.com/fauzan1125/Zover_Overlay_Zone/releases/download/v3.1.0/ZoVer_Installer_v3.1.0.exe",
                    "size": 50197303
                }
            ]
        }"#;

        let parsed = parse_github_release("3.0.0", sample, 1700000000).unwrap();
        assert!(parsed.update_available);
        assert_eq!(parsed.latest_version.as_deref(), Some("3.1.0"));
        assert_eq!(parsed.installer_name.as_deref(), Some("ZoVer_Installer_v3.1.0.exe"));
        assert_eq!(parsed.installer_size, Some(50197303));
        assert!(!parsed.offline);
    }

    #[test]
    fn parse_github_release_returns_false_when_up_to_date() {
        let sample = r#"{
            "tag_name": "v3.0.0",
            "html_url": "https://github.com/fauzan1125/Zover_Overlay_Zone/releases/tag/v3.0.0",
            "assets": []
        }"#;

        let parsed = parse_github_release("3.0.0", sample, 1700000000).unwrap();
        assert!(!parsed.update_available);
        assert_eq!(parsed.latest_version.as_deref(), Some("3.0.0"));
    }

    #[test]
    fn validate_installer_url_allows_official_github_release_exe() {
        let url = "https://github.com/fauzan1125/Zover_Overlay_Zone/releases/download/v3.1.0/ZoVer_Installer_v3.1.0.exe";
        assert!(validate_installer_url(url, false).is_ok());
    }

    #[test]
    fn validate_installer_url_rejects_untrusted_host_and_non_exe() {
        assert!(validate_installer_url("https://evil.com/ZoVer_Installer_v3.1.0.exe", false).is_err());
        assert!(validate_installer_url("https://github.com/other/repo/releases/download/v3.1.0/app.exe", false).is_err());
        assert!(validate_installer_url("https://github.com/fauzan1125/Zover_Overlay_Zone/releases/download/v3.1.0/app.zip", false).is_err());
        assert!(validate_installer_url("http://github.com/fauzan1125/Zover_Overlay_Zone/releases/download/v3.1.0/app.exe", false).is_err());
        assert!(validate_installer_url("http://127.0.0.1:9000/ZoVer_Installer.exe", false).is_err());
        assert!(validate_installer_url("http://127.0.0.1:9000/ZoVer_Installer.exe", true).is_ok());
    }

    #[test]
    fn sanitize_installer_filename_rejects_traversal_and_non_exe() {
        assert_eq!(
            sanitize_installer_filename("ZoVer_Installer_v3.1.0.exe").unwrap(),
            "ZoVer_Installer_v3.1.0.exe"
        );
        assert_eq!(
            sanitize_installer_filename("../../ZoVer_Installer_v3.1.0.exe").unwrap(),
            "ZoVer_Installer_v3.1.0.exe"
        );
        assert!(sanitize_installer_filename("payload.bat").is_err());
        assert!(sanitize_installer_filename(".hidden.exe").is_err());
    }
}
