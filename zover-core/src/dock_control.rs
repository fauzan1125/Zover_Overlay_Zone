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

const DOCK_HEARTBEAT_TTL_MS: u64 = 30_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DockAction {
    Show,
    Hide,
    Toggle,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DockControlRequest {
    pub action: DockAction,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DockStatePayload {
    pub visible: bool,
    pub manual_hidden: bool,
    pub ws_connected: bool,
}

#[derive(Debug, Clone)]
pub struct StoredDockState {
    pub payload: DockStatePayload,
    pub updated_at_ms: u64,
}

fn current_time_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::from_secs(0))
        .as_millis() as u64
}

pub async fn post_dock_control(
    State(state): State<Arc<AppState>>,
    body: Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let parsed = serde_json::from_slice::<DockControlRequest>(&body).map_err(|err| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("Invalid dock control payload: {}", err) })),
        )
    })?;

    let msg = json!({
        "type": "dock_control",
        "data": {
            "action": parsed.action
        }
    })
    .to_string();
    let _ = state.tx.send(msg);

    Ok(Json(json!({
        "status": "ok",
        "action": parsed.action
    })))
}

pub async fn post_dock_state(
    State(state): State<Arc<AppState>>,
    body: Bytes,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let parsed = serde_json::from_slice::<DockStatePayload>(&body).map_err(|err| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("Invalid dock state payload: {}", err) })),
        )
    })?;

    let now_ms = current_time_millis();
    {
        let mut guard = state.dock_state.lock().unwrap();
        *guard = Some(StoredDockState {
            payload: parsed.clone(),
            updated_at_ms: now_ms,
        });
    }

    let msg = json!({
        "type": "dock_state",
        "data": {
            "running": true,
            "visible": parsed.visible,
            "manual_hidden": parsed.manual_hidden,
            "ws_connected": parsed.ws_connected
        }
    })
    .to_string();
    let _ = state.tx.send(msg);

    Ok(Json(json!({ "status": "ok" })))
}

pub async fn get_dock_state(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let now_ms = current_time_millis();
    let guard = state.dock_state.lock().unwrap();
    if let Some(stored) = guard.as_ref() {
        if now_ms.saturating_sub(stored.updated_at_ms) <= DOCK_HEARTBEAT_TTL_MS {
            return Json(json!({
                "running": true,
                "visible": stored.payload.visible,
                "manual_hidden": stored.payload.manual_hidden,
                "ws_connected": stored.payload.ws_connected
            }));
        }
    }

    Json(json!({ "running": false }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_recorder::SessionRecorder;
    use tokio::sync::broadcast;

    fn make_state() -> Arc<AppState> {
        let (tx, _rx) = broadcast::channel::<String>(32);
        let (worker_cmd_tx, _wrx) = broadcast::channel::<String>(8);
        Arc::new(AppState {
            tx,
            worker_cmd_tx,
            event_queue: Arc::new(std::sync::Mutex::new(Vec::new())),
            audio_claims: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
            worker_auth_token: "test-token".to_string(),
            stats: Arc::new(std::sync::Mutex::new(None)),
            session_recorder: Arc::new(std::sync::Mutex::new(SessionRecorder::new(
                std::env::temp_dir().join("zover_dock_ctrl_test"),
            ))),
            dock_state: Arc::new(std::sync::Mutex::new(None)),
        })
    }

    #[tokio::test]
    async fn post_dock_control_rejects_invalid_action_and_unknown_fields() {
        let state = make_state();

        let bad_action = post_dock_control(
            State(state.clone()),
            Bytes::from_static(br#"{"action":"close"}"#),
        )
        .await;
        assert_eq!(bad_action.err().unwrap().0, StatusCode::BAD_REQUEST);

        let extra_field = post_dock_control(
            State(state.clone()),
            Bytes::from_static(br#"{"action":"toggle","extra":true}"#),
        )
        .await;
        assert_eq!(extra_field.err().unwrap().0, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn post_dock_control_broadcasts_valid_actions() {
        let state = make_state();
        let mut rx = state.tx.subscribe();

        for action in ["show", "hide", "toggle"] {
            let body = format!(r#"{{"action":"{}"}}"#, action);
            let res = post_dock_control(State(state.clone()), Bytes::from(body)).await;
            assert!(res.is_ok());

            let msg = rx.try_recv().expect("must broadcast dock_control");
            let v: Value = serde_json::from_str(&msg).unwrap();
            assert_eq!(v["type"], "dock_control");
            assert_eq!(v["data"]["action"], action);
        }
    }

    #[tokio::test]
    async fn dock_state_defaults_to_not_running_and_roundtrips_updates() {
        let state = make_state();
        let mut rx = state.tx.subscribe();

        let initial = get_dock_state(State(state.clone())).await.into_response();
        assert_eq!(initial.status(), StatusCode::OK);
        let init_bytes = axum::body::to_bytes(initial.into_body(), 1024).await.unwrap();
        let init_val: Value = serde_json::from_slice(&init_bytes).unwrap();
        assert_eq!(init_val, json!({ "running": false }));

        let bad = post_dock_state(
            State(state.clone()),
            Bytes::from_static(br#"{"visible":true,"manual_hidden":false,"ws_connected":true,"extra":1}"#),
        )
        .await;
        assert_eq!(bad.err().unwrap().0, StatusCode::BAD_REQUEST);

        let ok = post_dock_state(
            State(state.clone()),
            Bytes::from_static(br#"{"visible":true,"manual_hidden":false,"ws_connected":true}"#),
        )
        .await;
        assert!(ok.is_ok());

        let msg = rx.try_recv().expect("must broadcast dock_state");
        let bcast: Value = serde_json::from_str(&msg).unwrap();
        assert_eq!(bcast["type"], "dock_state");
        assert_eq!(bcast["data"]["running"], true);
        assert_eq!(bcast["data"]["visible"], true);

        let after = get_dock_state(State(state.clone())).await.into_response();
        let after_bytes = axum::body::to_bytes(after.into_body(), 1024).await.unwrap();
        let after_val: Value = serde_json::from_slice(&after_bytes).unwrap();
        assert_eq!(
            after_val,
            json!({
                "running": true,
                "visible": true,
                "manual_hidden": false,
                "ws_connected": true
            })
        );
    }
}
