# ZoVer Central Dock Fase 1 (Lapisan Data & Riwayat Sesi) Implementation Plan

**Goal:** Implement the Central Dock Phase 1 data layer across TikTok sidecar, frontend connectors/dashboard, and Rust core (`StatsState`, `POST/GET /api/stats`, `/ws` broadcast on change, and append-only session history JSONL + `/api/sessions`).

**Architecture:** Dashboard (`!isOverlayMode`) aggregates connection state, YouTube concurrent-proven viewers, TikTok Tap-Tap/follow/share counters, and per-platform 60s chat rates into a single `StatsState` JSON snapshot posted to Rust core every 5s and on status changes. Rust core strictly validates `StatsState` with `#[serde(deny_unknown_fields)]` (rejecting `yt_likes` with HTTP 400), broadcasts deltas over `/ws`, and records session snapshots + markers into an in-memory 8,640-point ring buffer and append-only `data/sessions/<YYYYMMDD-HHMMSS>-<session_id>.jsonl` files.

**Tech Stack:** Rust (Axum 0.7, Tokio, Serde), Node.js (`tiklive/core` sidecar), Vanilla JS (`js/` mirrored 1:1 to `web/js/`).

**Spec:** [zover-central-dock-prd.md](../../../zover-central-dock-prd.md)

## Global Constraints
- Bind remains strictly `127.0.0.1:8765` (no LAN/internet exposure).
- No new fetches or extra polling to YouTube/TikTok; no extra API quota.
- Zero regressions to existing chat/TTS/chalert pipelines.
- No `yt_likes` field anywhere in schema, payloads, or session JSONL files.
- `yt.viewers` is `null` unless concurrent viewers are proven (`watching`/`penonton`/`menonton` or live renderer); total views never enter `yt.viewers`.
- Every edit in `js/` must be mirrored identically to `web/js/` (`diff` empty).
- Phase 2/3 items (native dock window, hotkeys, charts, chat reply, moderation) are out of scope.

## Review Focus
1. Axum `Json<T>` returns 422 on unknown fields by default — `POST /api/stats` must manually deserialize bytes and return HTTP `400` when `yt_likes` or any unknown field is present at top-level, `yt`, or `tt`.
2. Transient TikTok reconnect (`scheduleReconnect()` -> `connect(..., { isReconnect: true })`) must NOT reset `accumulatedLikes`, `lastLikeMilestone`, `seenFollowers`, `shareSessionCount`, or `liveStartedAt`.
3. `StatsState` broadcast on `/ws` must fire only when meaningful fields (`yt`, `tt`, `live_started_at`) change, not merely because `updated_at` advanced every 5s.
4. `chat_rate_per_min` must ignore `isHistory` chat events so initial backlog does not spike chat rate or trigger false `chat_spike` markers.
5. `GET /api/sessions/:id` must reject path traversal (`..`, `/`, `\`, `~`) with HTTP `400`.

---

### Task 1: Sidecar Share & Social Forwarding (`sidecar/tiktok_worker.js`)
- **Modify:** `sidecar/tiktok_worker.js`
- **Tests:** Node unit test verifying `share`, `social` (follow vs share discrimination), and unknown `ev.type` logged once per type.
- Guard `connectToRustHub()` with `if (require.main === module)` and export `handleTikliveEvent`, `classifySocialEvent`, `_resetForTest` for deterministic unit tests.

### Task 2: TikTok & TikFinity Share Counter + Explicit Session Reset
- **Modify:** `js/connectors/tiktok.js`, `js/connectors/tikfinity.js`
- **Tests:** `tests/tests.js` Suite 5 (TikFinity share) and Suite 6 (native share, IndoFinity share, `followSessionCount === seenFollowers.size`, transient reconnect preserves counters & `seenFollowers`, explicit new session / username change / `streamEnd` resets counters).

### Task 3: YouTube Concurrent Viewer Provenance
- **Modify:** `js/viewcount.js`
- **Tests:** `tests/tests.js` Suite 3 verifying `ytConcurrentProven` and `getYouTubeStats()` return number when `watching`/`penonton`/`menonton` is present, and `yt.viewers = null` on plain `viewCount`/total-views fallback, plus `ytViewersUpdatedAt` reflects source poll time.

### Task 4: Dashboard Stats Aggregation & `POST /api/stats`
- **Modify:** `js/app.js`
- **Tests:** `tests/tests.js` Suite 9 verifying status tracking before overlay return, `chat_rate_per_min` excluding `isHistory`, `taptap_delta_per_min`, snapshot schema without `yt_likes`, and `!isOverlayMode` guard (overlay mode never POSTs `/api/stats`).

### Task 5 & 8: Rust Core `StatsState`, `/api/stats`, & Session Recorder
- **Create:** `zover-core/src/stats.rs`, `zover-core/src/session_recorder.rs`
- **Modify:** `zover-core/src/ws_hub.rs`, `zover-core/src/api.rs`, `zover-core/src/main.rs`
- **Tests:** Rust unit & router tests for `yt_likes` -> HTTP `400` (all levels), valid `POST/GET /api/stats`, broadcast-on-change only, 10-minute simulated session (~120 stats rows + `session_start`/`session_end`), 30s transient disconnect staying in single session, >120s disconnect ending session, marker recording (`gift`, `follow`, `share`, `chat_spike`), `GET /api/sessions` & `GET /api/sessions/:id` matching JSONL, and path traversal rejection.

### Task 6 & Verification: Mirror `js/` -> `web/js/`, Full Test Suites, Release Build
- Mirror all modified `js/` files to `web/js/` and verify empty SHA-256 diff.
- Run `node tests/run_node_tests.js`, `npm test`, `cargo test` (in `zover-core`), and `cargo build --release` copying `D:\cargo-target\zover-core\release\zover.exe` to `bin\zover_engine.exe`.
