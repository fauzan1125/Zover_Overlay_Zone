use axum::{
    body::Bytes,
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::ws_hub::AppState;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct YtStats {
    pub connected: bool,
    pub viewers: Option<u64>,
    pub viewers_updated_at: Option<u64>,
    pub chat_rate_per_min: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct TtStats {
    pub connected: bool,
    pub viewers: u64,
    pub taptap_session: u64,
    pub taptap_delta_per_min: u64,
    pub follow_session: u64,
    pub share_session: u64,
    pub chat_rate_per_min: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct StatsState {
    pub yt: YtStats,
    pub tt: TtStats,
    pub live_started_at: Option<u64>,
    pub updated_at: u64,
}

impl StatsState {
    /// Returns true if any consumer-visible statistic changed (ignoring updated_at heartbeat ticks).
    pub fn has_meaningful_change(&self, other: &StatsState) -> bool {
        self.yt != other.yt || self.tt != other.tt || self.live_started_at != other.live_started_at
    }
}

fn current_time_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::from_secs(0))
        .as_millis() as u64
}

pub fn parse_stats_payload(body: &[u8]) -> Result<StatsState, String> {
    serde_json::from_slice::<StatsState>(body).map_err(|e| e.to_string())
}

pub async fn get_stats(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let snapshot = state.stats.lock().unwrap().clone();
    Json(snapshot)
}

pub async fn post_stats(
    State(state): State<Arc<AppState>>,
    body: Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let parsed = parse_stats_payload(&body).map_err(|err| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("Invalid StatsState payload: {}", err) })),
        )
    })?;

    let should_broadcast = {
        let mut guard = state.stats.lock().unwrap();
        let changed = match guard.as_ref() {
            Some(prev) => prev.has_meaningful_change(&parsed),
            None => true,
        };
        *guard = Some(parsed.clone());
        changed
    };

    {
        let now_ms = current_time_millis();
        let mut recorder = state.session_recorder.lock().unwrap();
        recorder.record_stats(&parsed, now_ms);
    }

    if should_broadcast {
        let msg = json!({
            "type": "stats",
            "data": parsed
        })
        .to_string();
        let _ = state.tx.send(msg);
    }

    Ok(Json(json!({
        "status": "ok",
        "broadcasted": should_broadcast
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_recorder::SessionRecorder;
    use tokio::sync::broadcast;

    fn sample_valid_stats(updated_at: u64) -> StatsState {
        StatsState {
            yt: YtStats {
                connected: true,
                viewers: Some(42),
                viewers_updated_at: Some(1766050000),
                chat_rate_per_min: 3,
            },
            tt: TtStats {
                connected: true,
                viewers: 128,
                taptap_session: 12480,
                taptap_delta_per_min: 210,
                follow_session: 36,
                share_session: 9,
                chat_rate_per_min: 15,
            },
            live_started_at: Some(1766045000),
            updated_at,
        }
    }

    fn create_test_state(label: &str) -> (Arc<AppState>, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "zover_stats_test_{}_{}",
            label,
            uuid::Uuid::new_v4()
        ));
        let (tx, _rx) = broadcast::channel::<String>(64);
        let (worker_cmd_tx, _wrx) = broadcast::channel::<String>(16);
        let state = Arc::new(AppState {
            tx,
            worker_cmd_tx,
            event_queue: Arc::new(std::sync::Mutex::new(Vec::new())),
            audio_claims: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
            worker_auth_token: "test-token".to_string(),
            stats: Arc::new(std::sync::Mutex::new(None)),
            session_recorder: Arc::new(std::sync::Mutex::new(SessionRecorder::new(dir.clone()))),
            dock_state: Arc::new(std::sync::Mutex::new(None)),
        });
        (state, dir)
    }

    #[tokio::test]
    async fn post_stats_rejects_yt_likes_with_400_at_all_levels() {
        let (state, dir) = create_test_state("reject_yt_likes");

        // Top-level yt_likes
        let payload_top = br#"{
            "yt": {"connected": true, "viewers": 42, "viewers_updated_at": 1766050000, "chat_rate_per_min": 3},
            "tt": {"connected": true, "viewers": 128, "taptap_session": 100, "taptap_delta_per_min": 10, "follow_session": 1, "share_session": 1, "chat_rate_per_min": 2},
            "live_started_at": 1766045000,
            "updated_at": 1766050000,
            "yt_likes": 99
        }"#;
        let res_top = post_stats(State(state.clone()), Bytes::from_static(payload_top)).await;
        assert!(res_top.is_err());
        assert_eq!(res_top.err().unwrap().0, StatusCode::BAD_REQUEST);

        // Nested inside yt
        let payload_yt = br#"{
            "yt": {"connected": true, "viewers": 42, "viewers_updated_at": 1766050000, "chat_rate_per_min": 3, "yt_likes": 55},
            "tt": {"connected": true, "viewers": 128, "taptap_session": 100, "taptap_delta_per_min": 10, "follow_session": 1, "share_session": 1, "chat_rate_per_min": 2},
            "live_started_at": 1766045000,
            "updated_at": 1766050000
        }"#;
        let res_yt = post_stats(State(state.clone()), Bytes::from_static(payload_yt)).await;
        assert!(res_yt.is_err());
        assert_eq!(res_yt.err().unwrap().0, StatusCode::BAD_REQUEST);

        // Unknown field inside tt
        let payload_tt = br#"{
            "yt": {"connected": true, "viewers": null, "viewers_updated_at": null, "chat_rate_per_min": 0},
            "tt": {"connected": true, "viewers": 10, "taptap_session": 0, "taptap_delta_per_min": 0, "follow_session": 0, "share_session": 0, "chat_rate_per_min": 0, "extra": 1},
            "live_started_at": 1766045000,
            "updated_at": 1766050000
        }"#;
        let res_tt = post_stats(State(state.clone()), Bytes::from_static(payload_tt)).await;
        assert!(res_tt.is_err());
        assert_eq!(res_tt.err().unwrap().0, StatusCode::BAD_REQUEST);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn post_stats_stores_and_broadcasts_only_on_meaningful_change() {
        let (state, dir) = create_test_state("broadcast_change");
        let mut rx = state.tx.subscribe();

        let s1 = sample_valid_stats(1766050000);
        let b1 = Bytes::from(serde_json::to_vec(&s1).unwrap());
        let r1 = post_stats(State(state.clone()), b1).await;
        assert!(r1.is_ok());

        let msg1 = rx.try_recv().expect("first stats post must broadcast");
        let v1: Value = serde_json::from_str(&msg1).unwrap();
        assert_eq!(v1["type"], "stats");
        assert_eq!(v1["data"]["yt"]["viewers"], 42);
        assert!(v1["data"].get("yt_likes").is_none());
        assert!(v1["data"]["yt"].get("yt_likes").is_none());

        // Second post with only updated_at changed -> should NOT broadcast
        let s2 = sample_valid_stats(1766050005);
        let b2 = Bytes::from(serde_json::to_vec(&s2).unwrap());
        let r2 = post_stats(State(state.clone()), b2).await;
        assert!(r2.is_ok());
        assert!(rx.try_recv().is_err(), "unchanged stats must not re-broadcast");

        // Stored state updated_at reflects latest post
        let stored = state.stats.lock().unwrap().clone().unwrap();
        assert_eq!(stored.updated_at, 1766050005);

        // Third post with changed share_session -> MUST broadcast
        let mut s3 = sample_valid_stats(1766050010);
        s3.tt.share_session = 10;
        let b3 = Bytes::from(serde_json::to_vec(&s3).unwrap());
        let r3 = post_stats(State(state.clone()), b3).await;
        assert!(r3.is_ok());
        let msg3 = rx.try_recv().expect("changed stats must broadcast");
        let v3: Value = serde_json::from_str(&msg3).unwrap();
        assert_eq!(v3["data"]["tt"]["share_session"], 10);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
