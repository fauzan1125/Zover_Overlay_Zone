# ZoVer (Zone Overlay) v3.0.1

**Live Chat Aggregator, Stream Alert Hub, & Central Dock Privat (Kick + YouTube + TikTok) dengan Pembaca Komentar Otomatis "Mbak Google" Indonesia.**

ZoVer adalah aplikasi live streaming overlay multi-platform yang menyatukan obrolan, dynamic alert, viewer counter, running text, soundboard, text-to-speech (TTS), dan panel monitor privat di atas game ke dalam satu ekosistem lokal untuk OBS Studio.

Dibangun dengan **Arsitektur Hybrid v3.0**: **Rust Core Engine (Axum + Tokio)** sebagai server utama yang ringan dan stabil, dipadukan dengan **Node.js Sidecar Worker** terisolasi khusus untuk ingestion TikTok Live dan **Desktop Launcher C# WinForms** (`ZoVer.exe`).

---

## Fitur Utama

- **Central Dock (Monitor Privat di Atas Game):**
  - Panel monitor mode **Kolom** di kanan layar untuk memantau penonton & komentar YouTube + TikTok, serta Tap-Tap, Follow, dan Share TikTok tanpa alt-tab ke OBS atau aplikasi TikTok.
  - Menampilkan foto profil penonton dan logo platform asli ala Chalert, dengan transparansi frosted (slider opacity 25–85%, default 55%).
  - **Privat secara default:** menggunakan `WDA_EXCLUDEFROMCAPTURE` sehingga tidak muncul di OBS Display Capture maupun tangkapan layar (dapat diubah di pengaturan dock).
  - **AUTO HIDE:** menyembunyikan dock otomatis saat chat sepi (default 15 detik, gift menahan 10 detik, tampil minimum 5 detik) dan memunculkan kembali saat pesan baru masuk.
  - **Click-through & Hotkey Global:** tampil/sembunyi (`Ctrl+Shift+Z`), toggle tembus klik ke game (`Ctrl+Shift+X`), dan buka pengaturan di dalam dock (`Ctrl+Shift+,`), ditambah tombol shortcut **Central Dock** di kiri bawah sidebar dashboard dan submenu System Tray.
  - **Tanpa injeksi DLL:** bekerja sebagai jendela topmost biasa untuk game **borderless/windowed** (Minecraft, SAMP, ETS2, dll.); game exclusive fullscreen tidak dapat ditembus jendela topmost Windows.
- **Native Desktop Launcher (`ZoVer.exe`) & Auto-Updater:**
  - Berjalan 100% lokal di latar belakang tanpa jendela terminal hitam, terintegrasi dengan Windows System Tray untuk kontrol cepat, restart server, dan salin link OBS.
  - Dilengkapi pengecekan & pemasangan pembaruan otomatis dari GitHub Releases (dengan validasi URL repositori resmi dan header executable Windows).
- **Agregator 3 Platform Sekaligus:**
  - **Kick Live:** terhubung langsung ke Kick Pusher WebSocket.
  - **YouTube Live:** mendukung **Multi-Live** sekaligus (mis. stream portrait + landscape bersamaan), dengan validasi provenans concurrent viewers (menampilkan `—` bila hanya tersedia fallback total views).
  - **TikTok Live:** menggunakan worker open-source `tiklive` (tanpa EulerStream) untuk chat, follower baru ter-dedupe per sesi, share, hadiah gift combo, tap-tap like milestone, dan viewer count realtime.
- **TTS "Mbak Google" Indonesia (Anti-Ghost Audio):**
  - Suara perempuan Bahasa Indonesia dengan **BroadcastChannel Tab Killer**, klaim audio atomik di server (`/api/claim`), dan antrean FIFO agar tidak terjadi suara ganda saat OBS di-refresh.
  - Template pembacaan kustom (`{user} berkata {message}`), daftar kata terlarang, serta pembersih spam simbol khusus suara tanpa mengubah teks di layar.
- **Koleksi Widget OBS Mandiri (Browser Source):**
  - **`overlay_chat.html`:** chatbox transparan dengan 5 tema (Gamer Neon, Cyberpunk, Glassmorphic, Minimal, Bubble).
  - **`overlay_alert.html`:** alert subs/gifts/follow/like dengan media (MP4/WebM/GIF) dan audio MP3.
  - **`overlay_chalert.html`:** widget ala *Dynamic Island* yang menggabungkan Chat + Alert dalam satu kapsul animasi.
  - **`overlay_viewcount.html`:** bar pill viewcount gabungan TikTok + YouTube + Kick.
  - **`overlay_running_text.html`:** teks berjalan 3D flip vertikal untuk promo, subathon, atau info streamer.
- **Statistik Terpusat & Riwayat Sesi Lokal:**
  - Sumber kebenaran tunggal `StatsState` di Rust core (`GET/POST /api/stats` & broadcast `/ws`) tanpa polling tambahan ke platform.
  - Perekaman riwayat sesi append-only (`data/sessions/<YYYYMMDD-HHMMSS>-<session_id>.jsonl`, ring buffer 12 jam / 8.640 titik) beserta penanda gift, follow, share, dan lonjakan chat, dapat dibaca lewat `GET /api/sessions` dan `GET /api/sessions/<id>`.
- **Keamanan Lokal:**
  - Binding ketat ke loopback IPv4 `127.0.0.1:8765` dengan guard `Origin`/`Host` anti-DNS rebinding.
  - Proteksi terhadap path traversal, akses folder internal (`data/`, `node_modules/`), dan Windows 8.3 Short Filename bypass (`CONFIG~1.JSO`).
  - Token autentikasi UUID internal antara Rust Core dan worker sidecar TikTok.

---

## Kebutuhan Sistem

| Komponen | Spesifikasi |
|---|---|
| **Sistem Operasi** | Windows 10 (2004+) / Windows 11 (64-bit) |
| **Jalur Installer (Rekomendasi)** | `ZoVer_Installer_v3.0.1.exe` — sudah membundel Rust Engine & Node.js portabel (tidak perlu install Node.js terpisah) |
| **Jalur Source / Developer** | Node.js LTS (v18+ / v20+), Rust toolchain (untuk rebuild engine), .NET Framework `csc.exe` (untuk rebuild `ZoVer.exe`) |
| **Browser / OBS** | OBS Studio v28+ (CEF Browser Source) & Chrome / Edge / Brave modern |

---

## Cara Menjalankan

### 1. Menggunakan Windows Installer (Rekomendasi)
1. Unduh **`ZoVer_Installer_v3.0.1.exe`** dari halaman [GitHub Releases](https://github.com/fauzan1125/Zover_Overlay_Zone/releases).
2. Jalankan installer dan ikuti wizard hingga selesai (tidak membutuhkan hak Administrator; data `config.json` dan media kustom pengguna dilindungi saat upgrade/uninstall).
3. ZoVer otomatis aktif di `http://127.0.0.1:8765`, membuka dashboard di browser, dan menampilkan ikon di System Tray Windows.
4. Masukkan channel Kick / YouTube / TikTok di tab **Connection**, lalu klik **Hubungkan**.
5. Salin link widget OBS dari dashboard atau klik **Central Dock** di kiri bawah sidebar (atau tekan `Ctrl+Shift+Z`) untuk membuka monitor di atas game borderless.

### 2. Menjalankan dari Clone Repository
1. Clone repository ini, lalu jalankan `npm install` (cukup sekali di awal bila tidak menggunakan runtime Node portabel).
2. Klik ganda **`ZoVer.exe`** (akan menjalankan `bin/zover_engine.exe` di latar belakang dan membuka dashboard di `http://127.0.0.1:8765`).

---

## Struktur Proyek

```text
chat_yt_kick_tiktok/
├── ZoVer.exe                    # Launcher desktop Windows (System Tray + Central Dock)
├── bin/
│   └── zover_engine.exe         # Biner Rust Core Engine (aset web/ tertanam via rust-embed)
├── src_launcher/
│   ├── ZoVerApp.cs              # Entry point C# WinForms System Tray Launcher
│   ├── CentralDockForm.cs       # Jendela Central Dock (Kolom, acrylic/scrim, hotkey, settings)
│   ├── DockClient.cs            # Client WebSocket (/ws) & REST (/api/stats, /api/dock/state)
│   ├── DockLogic.cs             # AutoHideMachine, formatter angka, milestone, dedupe pesan
│   └── DockSettings.cs          # Persistensi dock_settings.json per monitor
├── config.example.json          # Template konfigurasi awal
├── config.json                  # Konfigurasi lokal pengguna (diabaikan git)
├── dock_settings.json           # Pengaturan posisi/opacity/hotkey dock lokal (diabaikan git)
├── data/sessions/               # File riwayat sesi JSONL lokal (diabaikan git)
├── server.js                    # Server Node.js alternatif
├── server.ps1                   # Server PowerShell alternatif
├── package.json                 # Manifest dependensi & skrip test
│
├── zover-core/                  # Engine Utama (Rust Axum + Tokio)
│   ├── Cargo.toml               # Konfigurasi paket & profile release LTO
│   └── src/
│       ├── main.rs              # Entry point Axum, guard lokal, rust-embed
│       ├── api.rs               # REST API (/api/config, /api/events, /proxy, /api/upload, /api/claim)
│       ├── ws_hub.rs            # Tokio Broadcast Hub & autentikasi worker TikTok
│       ├── sidecar_manager.rs   # Watchdog sidecar TikTok + resolusi Node portabel
│       ├── updater.rs           # Auto-checker & installer GitHub Releases
│       ├── stats.rs             # StatsState tervalidasi (deny_unknown_fields) & /api/stats
│       ├── session_recorder.rs  # Ring buffer 8.640 titik, JSONL sesi, & /api/sessions
│       └── dock_control.rs      # Kontrol & status Central Dock (/api/dock/control & /api/dock/state)
│
├── sidecar/
│   └── tiktok_worker.js         # Worker TikTok Live (tiklive open-source: chat, gift, like, follow, share)
│
├── web/                         # Salinan Frontend yang di-embed ke dalam zover_engine.exe
│   ├── index.html               # Dashboard kontrol utama (termasuk shortcut Central Dock)
│   ├── overlay_chat.html        # Widget live chatbox
│   ├── overlay_alert.html       # Widget media & soundboard alert
│   ├── overlay_chalert.html     # Widget dynamic island chat+alert
│   ├── overlay_viewcount.html   # Widget counter penonton
│   ├── overlay_running_text.html # Widget banner running text
│   ├── css/                     # Stylesheet tema dan animasi
│   ├── js/                      # Logika widget client, konektor, & mesin TTS
│   └── logo_platform/           # Asset logo platform (TikTok, YouTube, Kick, ZoVer)
│
├── installer/
│   └── zover_setup.iss          # Skrip Windows Installer (Inno Setup)
│
└── tests/                       # Test suite otomatis
    ├── test_server.ps1          # 52 unit test logika server & keamanan
    ├── test_server_security.js  # 8 unit test proteksi Windows 8.3 & path traversal
    ├── run_node_tests.js        # Runner CLI untuk 283 test klien (tests.js Suite 1–11)
    ├── test_sidecar_worker.js   # Unit test event share/social & logging sidecar TikTok
    ├── test_dock_logic.cs       # 33 unit test C# AutoHideMachine, formatter, & DockSettings
    ├── test_suite.html          # Test runner visual browser
    └── run_tests.bat            # Script runner lokal developer
```

---

## Menjalankan Pengujian (Testing)

```powershell
# 1. Server logic (52 test) & keamanan Windows 8.3 (8 test)
npm test

# 2. Test klien JS lengkap Suite 1-11 (283 test) & worker sidecar TikTok
node tests/run_node_tests.js
node tests/test_sidecar_worker.js

# 3. Unit test Rust Core (24 test: stats, yt_likes -> 400, session recorder, dock_control, updater)
cd zover-core
cargo test
```

---

## Tips Penggunaan di OBS Studio & Game

1. **Scene Gameplay OBS:** gunakan opsi **"Add Existing"** saat memasang widget ke scene lain. Matikan centang *"Shutdown source when not visible"* dan *"Refresh browser when scene becomes active"* agar koneksi chat dan antrean TTS tidak terputus.
2. **Audio Monitoring:** bila ingin mendengar suara TTS langsung di headset saat streaming, aktifkan Audio Monitoring pada Browser Source OBS atau biarkan dashboard terbuka sesuai pengaturan TTS.
3. **Central Dock di Atas Game:** atur game ke mode **Borderless Windowed** atau **Windowed**. Bila mode **Click-through** sedang aktif dan Anda ingin menggeser atau membuka pengaturan dock, tekan **`Ctrl+Shift+X`** untuk mematikan click-through atau **`Ctrl+Shift+,`** untuk langsung membuka pengaturan dock (bisa juga lewat klik kanan ikon ZoVer di System Tray → **Central Dock**).

---

## Lisensi

Didistribusikan di bawah lisensi open source [MIT License](LICENSE). Bebas digunakan dan dimodifikasi untuk kebutuhan live streaming Anda.
