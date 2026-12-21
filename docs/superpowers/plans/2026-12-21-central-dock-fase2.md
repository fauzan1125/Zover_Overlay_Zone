# ZoVer Central Dock Fase 2 Implementation Plan

**Goal:** Build the native Windows WinForms Central Dock (Kolom-only v1), Rust dock control/state endpoints, and dashboard sidebar shortcut button, then rebuild `ZoVer.exe` and `bin/zover_engine.exe`.

**Architecture:** Rust core adds `dock_control.rs` (`POST /api/dock/control`, `POST /api/dock/state`, `GET /api/dock/state`) broadcasting `dock_control` and `dock_state` over `/ws`. The dashboard adds a single shortcut button in `.sidebar-footer` above Beliin Kopi that toggles dock visibility and polls `/api/dock/state` every 2s while visible. The C# WinForms launcher (`ZoVer.exe`) runs a hidden-at-startup `CentralDockForm` connected via `ClientWebSocket` (`DockClient`), driven by pure testable `DockLogic` (`AutoHideMachine`, `FormatCount`, `NextMilestone`, message ID dedupe) and `DockSettings` (`dock_settings.json`).

**Tech Stack:** Rust (Axum 0.7, Tokio, Serde), C# (.NET Framework 4.5+ WinForms compiled via `csc.exe`, `System.Web.Extensions` `JavaScriptSerializer`, `ClientWebSocket`, `user32`/`dwmapi` P/Invoke), Vanilla HTML/CSS/JS mirrored to `web/`.

**Spec:** [zover-central-dock-prd.md](../../../zover-central-dock-prd.md) (Fase 2 Final)

## Global Constraints
- Localhost `127.0.0.1:8765` only; no extra polling to YouTube/TikTok; no `yt_likes`; no DLL injection.
- Phase 1 data layer (`stats.rs`, `session_recorder.rs`, `sidecar/tiktok_worker.js`, `js/connectors/tiktok.js`, `js/viewcount.js`) stays untouched.
- Kolom-only in v1 (no Pill mode, no mode switcher).
- `WDA_EXCLUDEFROMCAPTURE` default ON; `WS_EX_NOACTIVATE` always; AUTO HIDE default ON.
- Mirror every `index.html`, `css/dashboard.css`, `js/app.js` edit identically to `web/` (`diff` empty).
- Apply `antislop-ui` and `antislop-code` during implementation (no decorative emoji, no glow/pulse on status dots, honest states, clean minimal comments).

---

### Task 1: Rust Core `dock_control.rs` + `main.rs`
- **Create:** `zover-core/src/dock_control.rs`
- **Modify:** `zover-core/src/ws_hub.rs`, `zover-core/src/main.rs`
- Endpoints:
  - `POST /api/dock/control` — `#[serde(deny_unknown_fields)]`, `action` strictly `"show" | "hide" | "toggle"`, returns HTTP `400` otherwise; broadcasts `{"type":"dock_control","data":{"action":...}}` via `tx`.
  - `POST /api/dock/state` — `#[serde(deny_unknown_fields)]`, `{ visible, manual_hidden, ws_connected }`, saves with `running: true` + `updated_at_ms`, broadcasts `{"type":"dock_state","data":...}`.
  - `GET /api/dock/state` — returns latest state with `running: true` (or `{"running":false}` if never reported or heartbeat stale >30s).
- **Tests:** Rust unit tests for invalid action / unknown field -> 400, valid control broadcast, state roundtrip, and initial `{running:false}`.

### Task 2: Dashboard Sidebar Shortcut (`index.html`, `css/dashboard.css`, `js/app.js` + mirror `web/`)
- **Modify:** `index.html`, `css/dashboard.css`, `js/app.js`, `tests/tests.js`, and mirror to `web/`.
- Button `#btn-central-dock-shortcut` placed in `.sidebar-footer` strictly between `.sidebar-server-chip` and `.sidebar-coffee-link`.
- Click -> `POST /api/dock/control` `{ "action": "toggle" }`.
- Poll `GET /api/dock/state` every 2s only for active state class, pausing when `document.hidden === true` and resuming on `visibilitychange`.
- **Tests:** Suite 9 tests in `tests/tests.js` verifying toggle POST body, active state sync from `GET /api/dock/state`, and visibility pause.

### Task 3: Pure C# `DockLogic.cs` & `DockSettings.cs` + Automated C# Test Runner
- **Create:** `src_launcher/DockLogic.cs`, `src_launcher/DockSettings.cs`, `tests/test_dock_logic.cs`
- `AutoHideMachine`: pure timestamp state machine (`lastEventAt`, `giftHoldUntil`, `shownSince`, `manualHidden`, `settingsOpen`), 15s default idle (5–60s), >=10s gift hold, >=5s min display anti-flap, sticky manual hide, settings panel holds open.
- `FormatCount` (Indonesian dot thousands: `12.480`), `NextMilestone(likes, step)`, `MessageDeduper` (cap 1000).
- `DockSettings`: load/save `dock_settings.json` per `Screen.DeviceName` via `JavaScriptSerializer`.
- Compile & run `tests/test_dock_logic.cs` against `DockLogic.cs` + `DockSettings.cs` via `csc.exe` (TDD Red/Green).

### Task 4: C# `DockClient.cs`, `CentralDockForm.cs`, & `ZoVerApp.cs` Integration
- **Create:** `src_launcher/DockClient.cs`, `src_launcher/CentralDockForm.cs`
- **Modify:** `src_launcher/ZoVerApp.cs`, `.gitignore` (`dock_settings.json`)
- `DockClient`: background `ClientWebSocket` to `ws://127.0.0.1:8765/ws`, initial `GET /api/stats` & `GET /api/config`, `POST /api/dock/state` + 10s heartbeat, reconnect backoff 1s..5s, `JavaScriptSerializer` parsing.
- `CentralDockForm`: `FormBorderStyle.None`, `TopMost`, `ShowInTaskbar=false`, `WS_EX_NOACTIVATE` always, click-through `WS_EX_TRANSPARENT|WS_EX_LAYERED`, `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`, `RegisterHotKey` (`Ctrl+Shift+Z`, `Ctrl+Shift+X`, `Ctrl+Shift+,`), per-monitor DPI scaling (`DeviceDpi/96`), rounded corners 10px, acrylic blur with solid scrim fallback, custom-painted Kolom UI + embedded in-dock settings panel.
- `ZoVerApp.cs`: submenu tray `"Central Dock"` (Tampilkan/Sembunyikan Dock, Click-through on/off, Buka Pengaturan Dock), instantiate hidden dock at startup, clean disposal on exit.

### Task 5: Rebuild & Full Verification
- Compile `ZoVer.exe` (`winexe`, `/win32icon:logo_app.ico`) from `src_launcher/*.cs`, report exact byte size.
- Run `cargo test` + `cargo build --release` (Drive D target-dir) -> update `bin/zover_engine.exe`.
- Verify 0 diff between root (`index.html`, `css/`, `js/`) and `web/`, run all JS/PS1/security/C#/Rust tests, and run live HTTP smoke test for `/api/dock/control` & `/api/dock/state`.
