use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;
use tokio::time::sleep;

pub struct SidecarManager {
    auth_token: String,
}

impl SidecarManager {
    pub fn new(auth_token: impl Into<String>) -> Self {
        Self {
            auth_token: auth_token.into(),
        }
    }

    pub fn resolve_script_path() -> Option<PathBuf> {
        let candidates = [
            PathBuf::from("sidecar/tiktok_worker.js"),
            PathBuf::from("../sidecar/tiktok_worker.js"),
        ];

        for c in &candidates {
            if c.exists() {
                return Some(c.clone());
            }
        }

        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                let p1 = parent.join("sidecar").join("tiktok_worker.js");
                if p1.exists() {
                    return Some(p1);
                }
                let p2 = parent.join("..").join("sidecar").join("tiktok_worker.js");
                if p2.exists() {
                    return Some(p2);
                }
            }
        }

        None
    }

    pub fn resolve_node_executable() -> PathBuf {
        let cwd = std::env::current_dir().ok();
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()));
        Self::resolve_node_executable_from(cwd.as_deref(), exe_dir.as_deref())
    }

    pub fn resolve_node_executable_from(cwd: Option<&Path>, exe_dir: Option<&Path>) -> PathBuf {
        let portable_candidates = |base: &Path| -> [PathBuf; 4] {
            [
                base.join("runtime").join("node").join("node.exe"),
                base.join("..").join("runtime").join("node").join("node.exe"),
                base.join("node-portable").join("node.exe"),
                base.join("..").join("node-portable").join("node.exe"),
            ]
        };

        if let Some(dir) = exe_dir {
            for candidate in portable_candidates(dir) {
                if candidate.is_file() {
                    return candidate;
                }
            }
        }

        if let Some(dir) = cwd {
            for candidate in portable_candidates(dir) {
                if candidate.is_file() {
                    return candidate;
                }
            }
        }

        PathBuf::from("node")
    }

    /// Menjalankan worker sidecar Node.js dengan watchdog auto-restart
    pub async fn run_watchdog(&self) {
        let token = self.auth_token.clone();
        tokio::spawn(async move {
            loop {
                let script_path = match Self::resolve_script_path() {
                    Some(p) => p,
                    None => {
                        eprintln!("[Sidecar Watchdog Error] Berkas sidecar/tiktok_worker.js tidak ditemukan.");
                        sleep(Duration::from_secs(10)).await;
                        continue;
                    }
                };

                let node_exe = Self::resolve_node_executable();
                println!(
                    "[Sidecar Watchdog] Meluncurkan Node.js TikTok Worker: {:?} (Node: {:?})",
                    script_path, node_exe
                );

                let mut cmd = Command::new(&node_exe);
                cmd.arg(&script_path)
                    .env("ZOVER_WORKER_TOKEN", &token)
                    .env("ZOVER_HUB_WS", format!("ws://127.0.0.1:8765/api/worker/tiktok?token={}", token))
                    .stdout(Stdio::inherit())
                    .stderr(Stdio::inherit());

                #[cfg(windows)]
                {
                    const CREATE_NO_WINDOW: u32 = 0x08000000;
                    cmd.creation_flags(CREATE_NO_WINDOW);
                }

                let mut child = match cmd.spawn() {
                    Ok(child) => child,
                    Err(err) => {
                        eprintln!("[Sidecar Watchdog Error] Gagal mengeksekusi node: {}. Pastikan Node.js terinstal.", err);
                        sleep(Duration::from_secs(10)).await;
                        continue;
                    }
                };

                let status = child.wait().await;
                eprintln!(
                    "[Sidecar Watchdog] Worker sidecar terhenti dengan status: {:?}. Me-restart dalam 5 detik...",
                    status
                );
                sleep(Duration::from_secs(5)).await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_temp_root(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "zover_sidecar_test_{}_{}",
            label,
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    #[test]
    fn prefers_portable_node_relative_to_exe_parent() {
        let root = create_temp_root("exe_parent");
        let exe_dir = root.join("bin");
        let node_path = root.join("runtime").join("node").join("node.exe");
        std::fs::create_dir_all(&exe_dir).unwrap();
        std::fs::create_dir_all(node_path.parent().unwrap()).unwrap();
        std::fs::write(&node_path, b"").unwrap();

        let other_cwd = root.join("other");
        std::fs::create_dir_all(&other_cwd).unwrap();

        let resolved = SidecarManager::resolve_node_executable_from(Some(&other_cwd), Some(&exe_dir));
        assert_eq!(resolved, exe_dir.join("..").join("runtime").join("node").join("node.exe"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn falls_back_to_cwd_portable_node_when_exe_dir_has_none() {
        let root = create_temp_root("cwd");
        let exe_dir = root.join("empty_exe");
        let cwd_dir = root.join("cwd_app");
        let node_path = cwd_dir.join("runtime").join("node").join("node.exe");
        std::fs::create_dir_all(&exe_dir).unwrap();
        std::fs::create_dir_all(node_path.parent().unwrap()).unwrap();
        std::fs::write(&node_path, b"").unwrap();

        let resolved = SidecarManager::resolve_node_executable_from(Some(&cwd_dir), Some(&exe_dir));
        assert_eq!(resolved, node_path);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn falls_back_to_system_node_when_no_portable_node_exists() {
        let root = create_temp_root("fallback");
        let exe_dir = root.join("exe");
        let cwd_dir = root.join("cwd");
        std::fs::create_dir_all(&exe_dir).unwrap();
        std::fs::create_dir_all(&cwd_dir).unwrap();

        let resolved = SidecarManager::resolve_node_executable_from(Some(&cwd_dir), Some(&exe_dir));
        assert_eq!(resolved, PathBuf::from("node"));

        let _ = std::fs::remove_dir_all(&root);
    }
}
