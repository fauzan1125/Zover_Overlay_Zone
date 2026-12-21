use axum::{
    extract::{Path as AxumPath, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

use crate::stats::StatsState;
use crate::ws_hub::AppState;

pub const RING_BUFFER_CAPACITY: usize = 8640;
pub const DISCONNECT_END_TIMEOUT_MS: u64 = 120_000;
const CHAT_SPIKE_COOLDOWN_MS: u64 = 60_000;
const CHAT_SPIKE_MIN_SAMPLES: u64 = 6;
const CHAT_SPIKE_MIN_RATE: u64 = 5;

#[derive(Debug, Clone, Serialize)]
pub struct SessionSummary {
    pub id: String,
    pub started_at: Option<u64>,
    pub ended_at: Option<u64>,
    pub duration_secs: u64,
    pub points: u64,
    pub active: bool,
}

#[derive(Debug)]
struct ActiveSession {
    id: String,
    path: PathBuf,
    disconnected_since_ms: Option<u64>,
    stats_points: u64,
    chat_rate_sum: u64,
    chat_rate_samples: u64,
    last_spike_marker_ms: Option<u64>,
    recent_marker_keys: HashMap<String, u64>,
}

pub struct SessionRecorder {
    base_dir: PathBuf,
    ring_buffer: VecDeque<Value>,
    active: Option<ActiveSession>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SessionReadError {
    InvalidId,
    NotFound,
    Io(String),
}

fn current_time_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::from_secs(0))
        .as_millis() as u64
}

/// Formats UTC unix seconds as YYYYMMDD-HHMMSS without external date crates.
pub fn format_utc_compact(unix_secs: u64) -> String {
    let days_since_epoch = (unix_secs / 86_400) as i64;
    let secs_of_day = unix_secs % 86_400;
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    // Howard Hinnant's civil-from-days algorithm
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if month <= 2 { 1 } else { 0 };

    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        year, month, day, hour, minute, second
    )
}

pub fn is_valid_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn append_jsonl_line(path: &Path, line_val: &Value) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        if let Ok(serialized) = serde_json::to_string(line_val) {
            let _ = writeln!(file, "{}", serialized);
        }
    }
}

impl SessionRecorder {
    pub fn new(base_dir: PathBuf) -> Self {
        Self {
            base_dir,
            ring_buffer: VecDeque::with_capacity(256),
            active: None,
        }
    }

    pub fn active_session_id(&self) -> Option<String> {
        self.active.as_ref().map(|s| s.id.clone())
    }

    pub fn ring_buffer_len(&self) -> usize {
        self.ring_buffer.len()
    }

    fn start_new_session(&mut self, now_ms: u64) {
        let _ = fs::create_dir_all(&self.base_dir);
        let ts_prefix = format_utc_compact(now_ms / 1000);
        let short_id = Uuid::new_v4().simple().to_string();
        let id = format!("{}-{}", ts_prefix, &short_id[..8]);
        let path = self.base_dir.join(format!("{}.jsonl", id));

        self.ring_buffer.clear();

        let start_line = json!({
            "ts": now_ms,
            "kind": "session_start",
            "session_id": id
        });
        append_jsonl_line(&path, &start_line);

        self.active = Some(ActiveSession {
            id,
            path,
            disconnected_since_ms: None,
            stats_points: 0,
            chat_rate_sum: 0,
            chat_rate_samples: 0,
            last_spike_marker_ms: None,
            recent_marker_keys: HashMap::new(),
        });
    }

    pub fn record_stats(&mut self, stats: &StatsState, now_ms: u64) {
        let any_connected = stats.yt.connected || stats.tt.connected;

        if self.active.is_none() {
            if !any_connected {
                return;
            }
            self.start_new_session(now_ms);
        }

        let stats_line = json!({
            "ts": now_ms,
            "kind": "stats",
            "data": stats
        });

        let mut spike_platform: Option<&'static str> = None;
        let mut should_close_timeout = false;

        if let Some(sess) = self.active.as_mut() {
            append_jsonl_line(&sess.path, &stats_line);
            sess.stats_points += 1;

            if self.ring_buffer.len() >= RING_BUFFER_CAPACITY {
                self.ring_buffer.pop_front();
            }
            self.ring_buffer.push_back(stats_line);

            // Detect relative chat rate spike (lightweight, no scoring/rendering)
            let combined_rate = stats
                .yt
                .chat_rate_per_min
                .saturating_add(stats.tt.chat_rate_per_min);
            if sess.chat_rate_samples >= CHAT_SPIKE_MIN_SAMPLES {
                let baseline = sess.chat_rate_sum as f64 / sess.chat_rate_samples as f64;
                let threshold = (baseline * 2.0).ceil().max(CHAT_SPIKE_MIN_RATE as f64) as u64;
                let cooldown_ok = sess
                    .last_spike_marker_ms
                    .map(|last| now_ms.saturating_sub(last) >= CHAT_SPIKE_COOLDOWN_MS)
                    .unwrap_or(true);
                if combined_rate >= threshold && cooldown_ok {
                    sess.last_spike_marker_ms = Some(now_ms);
                    spike_platform = if stats.tt.chat_rate_per_min >= stats.yt.chat_rate_per_min {
                        Some("tiktok")
                    } else {
                        Some("youtube")
                    };
                }
            }
            sess.chat_rate_sum = sess.chat_rate_sum.saturating_add(combined_rate);
            sess.chat_rate_samples += 1;

            if any_connected {
                sess.disconnected_since_ms = None;
            } else {
                match sess.disconnected_since_ms {
                    None => sess.disconnected_since_ms = Some(now_ms),
                    Some(since) => {
                        if now_ms.saturating_sub(since) > DISCONNECT_END_TIMEOUT_MS {
                            should_close_timeout = true;
                        }
                    }
                }
            }
        }

        if let Some(platform) = spike_platform {
            self.record_marker("chat_spike", platform, now_ms, None);
        }

        if should_close_timeout {
            self.close_session("disconnected_timeout", now_ms);
        }
    }

    pub fn check_timeout(&mut self, now_ms: u64) -> bool {
        let should_close = self
            .active
            .as_ref()
            .and_then(|s| s.disconnected_since_ms)
            .map(|since| now_ms.saturating_sub(since) > DISCONNECT_END_TIMEOUT_MS)
            .unwrap_or(false);

        if should_close {
            self.close_session("disconnected_timeout", now_ms)
        } else {
            false
        }
    }

    pub fn close_session(&mut self, reason: &str, now_ms: u64) -> bool {
        if let Some(sess) = self.active.take() {
            let end_line = json!({
                "ts": now_ms,
                "kind": "session_end",
                "reason": reason
            });
            append_jsonl_line(&sess.path, &end_line);
            true
        } else {
            false
        }
    }

    pub fn record_marker(
        &mut self,
        marker_type: &str,
        platform: &str,
        now_ms: u64,
        dedup_key: Option<&str>,
    ) -> bool {
        let Some(sess) = self.active.as_mut() else {
            return false;
        };

        if let Some(key) = dedup_key {
            sess.recent_marker_keys
                .retain(|_, &mut ts| now_ms.saturating_sub(ts) < 10_000);
            if sess.recent_marker_keys.contains_key(key) {
                return false;
            }
            sess.recent_marker_keys.insert(key.to_string(), now_ms);
        }

        let marker_line = json!({
            "kind": "marker",
            "type": marker_type,
            "ts": now_ms,
            "platform": platform
        });
        append_jsonl_line(&sess.path, &marker_line);
        true
    }

    pub fn list_sessions(&self) -> Vec<SessionSummary> {
        let mut summaries = Vec::new();
        let Ok(entries) = fs::read_dir(&self.base_dir) else {
            return summaries;
        };

        let active_id = self.active.as_ref().map(|s| s.id.as_str());

        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if !is_valid_session_id(stem) {
                continue;
            }

            let Ok(content) = fs::read_to_string(&path) else {
                continue;
            };

            let mut started_at: Option<u64> = None;
            let mut ended_at: Option<u64> = None;
            let mut last_ts: Option<u64> = None;
            let mut points: u64 = 0;

            for line in content.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                    let ts = val.get("ts").and_then(|v| v.as_u64());
                    if let Some(t) = ts {
                        if started_at.is_none() {
                            started_at = Some(t);
                        }
                        last_ts = Some(t);
                    }
                    match val.get("kind").and_then(|v| v.as_str()) {
                        Some("session_start") => {
                            if ts.is_some() {
                                started_at = ts;
                            }
                        }
                        Some("session_end") => {
                            ended_at = ts;
                        }
                        Some("stats") => {
                            points += 1;
                        }
                        _ => {}
                    }
                }
            }

            let is_active = active_id == Some(stem);
            let effective_end = ended_at.or(last_ts);
            let duration_secs = match (started_at, effective_end) {
                (Some(s), Some(e)) => e.saturating_sub(s) / 1000,
                _ => 0,
            };

            summaries.push(SessionSummary {
                id: stem.to_string(),
                started_at,
                ended_at,
                duration_secs,
                points,
                active: is_active,
            });
        }

        summaries.sort_by(|a, b| b.started_at.cmp(&a.started_at).then_with(|| b.id.cmp(&a.id)));
        summaries
    }

    pub fn read_session(&self, id: &str) -> Result<Vec<Value>, SessionReadError> {
        if !is_valid_session_id(id) {
            return Err(SessionReadError::InvalidId);
        }

        let path = self.base_dir.join(format!("{}.jsonl", id));
        if !path.is_file() {
            return Err(SessionReadError::NotFound);
        }

        let content = fs::read_to_string(&path).map_err(|e| SessionReadError::Io(e.to_string()))?;
        let mut records = Vec::new();
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                records.push(val);
            }
        }
        Ok(records)
    }
}

pub async fn get_sessions(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let recorder = state.session_recorder.lock().unwrap();
    Json(recorder.list_sessions())
}

pub async fn get_session_by_id(
    AxumPath(id): AxumPath<String>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let recorder = state.session_recorder.lock().unwrap();
    match recorder.read_session(&id) {
        Ok(records) => Ok(Json(records)),
        Err(SessionReadError::InvalidId) => Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid session id" })),
        )),
        Err(SessionReadError::NotFound) => Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Session not found" })),
        )),
        Err(SessionReadError::Io(e)) => Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )),
    }
}

pub async fn close_session_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let now_ms = current_time_millis();
    let closed = state
        .session_recorder
        .lock()
        .unwrap()
        .close_session("dashboard_close", now_ms);
    Json(json!({ "status": "ok", "closed": closed }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stats::{TtStats, YtStats};

    fn make_temp_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "zover_sessions_test_{}_{}",
            label,
            Uuid::new_v4()
        ))
    }

    fn make_stats(yt_conn: bool, tt_conn: bool, yt_rate: u64, tt_rate: u64, likes: u64, ts_sec: u64) -> StatsState {
        StatsState {
            yt: YtStats {
                connected: yt_conn,
                viewers: if yt_conn { Some(30) } else { None },
                viewers_updated_at: if yt_conn { Some(ts_sec) } else { None },
                chat_rate_per_min: yt_rate,
            },
            tt: TtStats {
                connected: tt_conn,
                viewers: if tt_conn { 100 } else { 0 },
                taptap_session: likes,
                taptap_delta_per_min: 50,
                follow_session: 5,
                share_session: 2,
                chat_rate_per_min: tt_rate,
            },
            live_started_at: Some(1766045000),
            updated_at: ts_sec,
        }
    }

    #[test]
    fn format_utc_compact_formats_known_timestamp() {
        // 2026-12-21 05:30:00 UTC = 1797831000
        assert_eq!(format_utc_compact(0), "19700101-000000");
        assert_eq!(format_utc_compact(1797831000), "20261221-053000");
    }

    #[test]
    fn ten_minute_session_records_120_stats_markers_and_roundtrips_via_read() {
        let dir = make_temp_dir("ten_min");
        let mut rec = SessionRecorder::new(dir.clone());
        let base_ms: u64 = 1766050000_000;

        // 120 ticks x 5s = 10 minutes
        for i in 0..120u64 {
            let now_ms = base_ms + i * 5_000;
            let tt_rate = if i == 40 { 25 } else { 2 }; // spike at tick 40
            let stats = make_stats(true, true, 1, tt_rate, i * 10, now_ms / 1000);
            rec.record_stats(&stats, now_ms);

            if i == 10 {
                assert!(rec.record_marker("gift", "tiktok", now_ms + 100, Some("g1")));
                // duplicate within 10s must be ignored
                assert!(!rec.record_marker("gift", "tiktok", now_ms + 200, Some("g1")));
            }
            if i == 20 {
                assert!(rec.record_marker("follow", "tiktok", now_ms + 100, Some("f1")));
            }
            if i == 30 {
                assert!(rec.record_marker("share", "tiktok", now_ms + 100, Some("s1")));
            }
        }

        let session_id = rec.active_session_id().expect("session must be active");
        assert!(rec.close_session("dashboard_close", base_ms + 600_000));
        assert!(rec.active_session_id().is_none());

        let list = rec.list_sessions();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, session_id);
        assert_eq!(list[0].points, 120);
        assert_eq!(list[0].duration_secs, 600);
        assert!(!list[0].active);

        let records = rec.read_session(&session_id).expect("session readable");
        assert_eq!(records.first().unwrap()["kind"], "session_start");
        assert_eq!(records.last().unwrap()["kind"], "session_end");
        assert_eq!(records.last().unwrap()["reason"], "dashboard_close");

        let stats_rows: Vec<&Value> = records.iter().filter(|r| r["kind"] == "stats").collect();
        assert_eq!(stats_rows.len(), 120);

        let marker_types: Vec<&str> = records
            .iter()
            .filter(|r| r["kind"] == "marker")
            .filter_map(|r| r["type"].as_str())
            .collect();
        assert!(marker_types.contains(&"gift"));
        assert!(marker_types.contains(&"follow"));
        assert!(marker_types.contains(&"share"));
        assert!(marker_types.contains(&"chat_spike"));

        // Verify no yt_likes anywhere in raw JSONL file
        let raw_file = fs::read_to_string(dir.join(format!("{}.jsonl", session_id))).unwrap();
        assert!(!raw_file.contains("yt_likes"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn transient_30s_disconnect_stays_same_session_and_over_120s_ends_session() {
        let dir = make_temp_dir("reconnect_timeout");
        let mut rec = SessionRecorder::new(dir.clone());
        let base_ms: u64 = 1766060000_000;

        // Connected at t=0
        rec.record_stats(&make_stats(true, true, 1, 2, 100, base_ms / 1000), base_ms);
        let first_id = rec.active_session_id().unwrap();

        // Both disconnected for 30s (t=5s .. t=35s)
        for step in 1..=7u64 {
            let t = base_ms + step * 5_000;
            rec.record_stats(&make_stats(false, false, 0, 0, 100, t / 1000), t);
        }
        assert_eq!(rec.active_session_id().as_deref(), Some(first_id.as_str()));

        // Reconnect at t=40s -> still SAME session file!
        let t_reconn = base_ms + 40_000;
        rec.record_stats(&make_stats(false, true, 0, 3, 150, t_reconn / 1000), t_reconn);
        assert_eq!(rec.active_session_id().as_deref(), Some(first_id.as_str()));

        // Now disconnect at t=45s and stay disconnected for >120s (t=170s = 125s later)
        rec.record_stats(&make_stats(false, false, 0, 0, 150, (base_ms + 45_000) / 1000), base_ms + 45_000);
        assert!(rec.active_session_id().is_some());
        rec.record_stats(&make_stats(false, false, 0, 0, 150, (base_ms + 170_000) / 1000), base_ms + 170_000);
        assert!(rec.active_session_id().is_none(), "session must end after >120s disconnected");

        let list = rec.list_sessions();
        assert_eq!(list.len(), 1);
        let records = rec.read_session(&first_id).unwrap();
        assert_eq!(records.last().unwrap()["kind"], "session_end");
        assert_eq!(records.last().unwrap()["reason"], "disconnected_timeout");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_session_rejects_path_traversal() {
        let dir = make_temp_dir("traversal");
        let rec = SessionRecorder::new(dir.clone());
        assert_eq!(rec.read_session("../config"), Err(SessionReadError::InvalidId));
        assert_eq!(rec.read_session("a/b"), Err(SessionReadError::InvalidId));
        assert_eq!(rec.read_session("a\\b"), Err(SessionReadError::InvalidId));
        assert_eq!(rec.read_session("CONFIG~1"), Err(SessionReadError::InvalidId));
        assert_eq!(rec.read_session("nonexistent-123"), Err(SessionReadError::NotFound));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ring_buffer_caps_at_8640_points() {
        let dir = make_temp_dir("ring_cap");
        let mut rec = SessionRecorder::new(dir.clone());
        let base_ms: u64 = 1766070000_000;
        for i in 0..(RING_BUFFER_CAPACITY as u64 + 15) {
            let t = base_ms + i * 5_000;
            rec.record_stats(&make_stats(true, false, 0, 0, 0, t / 1000), t);
        }
        assert_eq!(rec.ring_buffer_len(), RING_BUFFER_CAPACITY);
        let _ = fs::remove_dir_all(&dir);
    }
}
