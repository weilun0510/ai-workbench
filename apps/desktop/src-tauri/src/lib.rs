mod browser;

use browser::{
    browser_close_tab, browser_hide_all, browser_open_or_navigate, browser_sync_bounds,
    BrowserState,
};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, RunEvent};

struct SidecarServerState(Mutex<Option<Child>>);

fn is_server_running() -> bool {
    let addr: SocketAddr = "127.0.0.1:4310".parse().expect("valid localhost addr");
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn resolve_node_binary() -> String {
    for candidate in ["/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node"] {
        if PathBuf::from(candidate).exists() {
            return candidate.to_string();
        }
    }
    "node".to_string()
}

fn spawn_local_hono_server() -> Option<Child> {
    if is_server_running() {
        return None;
    }

    let repo_root = std::env::var("WORKBENCH_REPO_ROOT")
        .ok()
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .and_then(|p| p.parent())
                .and_then(|p| p.parent())
                .map(PathBuf::from)
                .unwrap_or_else(|| {
                    PathBuf::from("/Users/chenweilun/Documents/my-github/ai-workbench")
                })
        });

    let server_dir = repo_root.join("apps/server");
    let tsx_cli = server_dir.join("node_modules/tsx/dist/cli.mjs");
    let entry_file = server_dir.join("src/index.ts");
    if !tsx_cli.exists() || !entry_file.exists() {
        return None;
    }

    let home = std::env::var("HOME").unwrap_or_else(|_| "/Users/chenweilun".to_string());
    let existing_path = std::env::var("PATH").unwrap_or_default();
    let full_path = format!(
        "{home}/.local/bin:{home}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:{existing_path}"
    );

    Command::new(resolve_node_binary())
        .arg(tsx_cli)
        .arg(entry_file)
        .current_dir(&server_dir)
        .env("PATH", full_path)
        .env("HOME", home)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(BrowserState::default())
        .manage(SidecarServerState(Mutex::new(None)))
        .setup(|app| {
            if let Some(child) = spawn_local_hono_server() {
                if let Ok(mut guard) = app.state::<SidecarServerState>().0.lock() {
                    *guard = Some(child);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            browser_open_or_navigate,
            browser_sync_bounds,
            browser_hide_all,
            browser_close_tab,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Ok(mut guard) = app_handle.state::<SidecarServerState>().0.lock() {
                if let Some(mut child) = guard.take() {
                    let _ = child.kill();
                }
            }
        }
    });
}
