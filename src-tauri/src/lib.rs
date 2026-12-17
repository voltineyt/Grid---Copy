mod adblock;
mod config;
mod mods_engine;
mod network_proxy;
mod news_fetcher;
mod resource_limiter;
mod state;
mod tab_engine;
mod webview_manager;

use serde_json::Value;
use std::fs;
use std::path::Path;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::mods_engine::Mods;
use crate::news_fetcher::NewsItem;
use crate::state::AppState;
use crate::webview_manager::*;

const MAX_WORKSPACE_BYTES: usize = 8 * 1024 * 1024;
const DEFAULT_NOTES: &str = "# Scratchpad\n\nNotes live in `~/.grid/notes.md` on this computer.\n\n- [x] Pin your daily sites to the Busbar\n- [ ] Try Split View with two tabs\n- [ ] Set a RAM cap in Telemetry\n";

fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create {}: {e}", parent.display()))?;
    }
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|s| s.to_str()).unwrap_or("file")
    ));
    fs::write(&tmp, content).map_err(|e| format!("Cannot write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("Cannot replace {}: {e}", path.display()))
}

/// Honor clear-on-exit for history and downloads even when the window is closed through the
/// native OS titlebar, Alt+F4 or the taskbar (TitleBar.tsx handles the custom close button path).
fn cleanup_workspace_on_exit(settings: &config::Settings) {
    if !settings.clear_on_exit_history && !settings.clear_on_exit_downloads {
        return;
    }
    let path = config::workspace_path();
    let Ok(text) = fs::read_to_string(&path) else {
        return;
    };
    let Ok(mut value) = serde_json::from_str::<Value>(&text) else {
        return;
    };
    let Some(obj) = value.as_object_mut() else {
        return;
    };
    let mut changed = false;
    if settings.clear_on_exit_history {
        obj.insert("history".into(), Value::Array(vec![]));
        changed = true;
    }
    if settings.clear_on_exit_downloads {
        obj.insert("downloads".into(), Value::Array(vec![]));
        changed = true;
    }
    if changed {
        if let Ok(out) = serde_json::to_string(&value) {
            let _ = write_atomic(&path, &out);
        }
    }
}

/* ------------------------------------------------------------------ */
/* Workspace                                                           */
/* ------------------------------------------------------------------ */

#[tauri::command]
fn load_workspace(state: State<'_, AppState>) -> Result<Value, String> {
    let _guard = state.data_lock.lock().map_err(|_| "Workspace lock failed".to_string())?;
    let path = config::workspace_path();
    if !path.exists() {
        return Ok(Value::Null);
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("Cannot read workspace.json: {e}"))?;
    match serde_json::from_str::<Value>(&text) {
        Ok(v) => Ok(v),
        Err(err) => {
            eprintln!("[grid] workspace.json is damaged ({err}); starting with a fresh workspace");
            let backup = config::grid_dir().join("workspace.json.corrupt");
            let _ = fs::copy(&path, backup);
            Ok(Value::Null)
        }
    }
}

#[tauri::command]
fn save_workspace(state: State<'_, AppState>, workspace: Value) -> Result<(), String> {
    let _guard = state.data_lock.lock().map_err(|_| "Workspace lock failed".to_string())?;
    let text = serde_json::to_string(&workspace).map_err(|e| format!("Cannot serialize workspace: {e}"))?;
    if text.len() > MAX_WORKSPACE_BYTES {
        return Err("Workspace data is too large to save.".into());
    }
    write_atomic(&config::workspace_path(), &text)
}

/* ------------------------------------------------------------------ */
/* Grid Sectors (workspaces)                                           */
/* ------------------------------------------------------------------ */

fn sectors_path() -> std::path::PathBuf {
    config::grid_dir().join("workspaces.json")
}

#[tauri::command]
fn load_sectors(state: State<'_, AppState>) -> Result<Value, String> {
    let _guard = state.data_lock.lock().map_err(|_| "Sectors lock failed".to_string())?;
    let path = sectors_path();
    if !path.exists() {
        return Ok(Value::Null);
    }
    let text = fs::read_to_string(&path).map_err(|e| format!("Cannot read workspaces.json: {e}"))?;
    match serde_json::from_str::<Value>(&text) {
        Ok(v) => Ok(v),
        Err(err) => {
            eprintln!("[grid] workspaces.json is damaged ({err}); starting with fresh sectors");
            let backup = config::grid_dir().join("workspaces.json.corrupt");
            let _ = fs::copy(&path, backup);
            Ok(Value::Null)
        }
    }
}

#[tauri::command]
fn save_sectors(state: State<'_, AppState>, data: Value) -> Result<(), String> {
    let _guard = state.data_lock.lock().map_err(|_| "Sectors lock failed".to_string())?;
    let text = serde_json::to_string(&data).map_err(|e| format!("Cannot serialize sectors: {e}"))?;
    if text.len() > MAX_WORKSPACE_BYTES {
        return Err("Sector data is too large to save.".into());
    }
    write_atomic(&sectors_path(), &text)
}

/* ------------------------------------------------------------------ */
/* Notes and mods                                                      */
/* ------------------------------------------------------------------ */

#[tauri::command]
fn load_notes(state: State<'_, AppState>) -> Result<String, String> {
    let _guard = state.data_lock.lock().map_err(|_| "Notes lock failed".to_string())?;
    let path = config::notes_path();
    if !path.exists() {
        let _ = write_atomic(&path, DEFAULT_NOTES);
        return Ok(DEFAULT_NOTES.to_string());
    }
    fs::read_to_string(&path).map_err(|e| format!("Cannot read notes.md: {e}"))
}

#[tauri::command]
fn save_notes(state: State<'_, AppState>, content: String) -> Result<(), String> {
    if content.len() > 4 * 1024 * 1024 {
        return Err("Scratchpad is too large (limit 4 MB).".into());
    }
    let _guard = state.data_lock.lock().map_err(|_| "Notes lock failed".to_string())?;
    write_atomic(&config::notes_path(), &content)
}

#[tauri::command]
fn load_mods() -> Mods {
    mods_engine::load_mods()
}

#[tauri::command]
fn save_mods(state: State<'_, AppState>, mods: Mods) -> Result<Mods, String> {
    let _guard = state.data_lock.lock().map_err(|_| "Mods lock failed".to_string())?;
    mods_engine::save_mods(&mods)
}

/* ------------------------------------------------------------------ */
/* News                                                                */
/* ------------------------------------------------------------------ */

#[tauri::command]
async fn fetch_news(feed: String) -> Result<Vec<NewsItem>, String> {
    news_fetcher::fetch_news(&feed).await
}

/* ------------------------------------------------------------------ */
/* Background monitors                                                 */
/* ------------------------------------------------------------------ */

fn spawn_config_watcher(app: AppHandle) {
    let _ = thread::Builder::new().name("grid-config-watch".into()).spawn(move || loop {
        thread::sleep(Duration::from_secs(2));
        let state = app.state::<AppState>();
        let mtime = fs::metadata(config::config_path()).ok().and_then(|m| m.modified().ok());
        let changed = match state.config_mtime.lock() {
            Ok(mut guard) => {
                if *guard == mtime {
                    false
                } else {
                    *guard = mtime;
                    true
                }
            }
            Err(_) => false,
        };
        if !changed {
            continue;
        }
        let Some(disk) = config::read_settings_file() else {
            continue;
        };
        let current = state.settings_snapshot();
        let same = serde_json::to_value(&disk).ok() == serde_json::to_value(&current).ok();
        if same {
            continue;
        }
        if let Ok(mut guard) = state.settings.write() {
            *guard = disk.clone();
        }
        // Manual edits to config.toml apply live too: filter lists, shield shim and folder mods.
        webview_manager::apply_settings_effects(&app, &current, &disk);
        let _ = app.emit("config-changed", disk.clone());
        let launch = state.launch_args.lock().map(|g| g.clone()).unwrap_or_default();
        let status = {
            let mut net = match state.network.lock() {
                Ok(n) => n,
                Err(_) => continue,
            };
            let status = network_proxy::evaluate(&disk, &launch, &mut net, true);
            net.last_emitted = serde_json::to_string(&status).unwrap_or_default();
            status
        };
        let _ = app.emit("network-status", status);
    });
}

fn spawn_network_monitor(app: AppHandle) {
    let _ = thread::Builder::new().name("grid-network-watch".into()).spawn(move || loop {
        thread::sleep(Duration::from_secs(2));
        let state = app.state::<AppState>();
        let settings = state.settings_snapshot();
        let launch = state.launch_args.lock().map(|g| g.clone()).unwrap_or_default();
        let status = {
            let mut net = match state.network.lock() {
                Ok(n) => n,
                Err(_) => continue,
            };
            network_proxy::evaluate(&settings, &launch, &mut net, false)
        };
        let json = serde_json::to_string(&status).unwrap_or_default();
        let changed = {
            let mut net = match state.network.lock() {
                Ok(n) => n,
                Err(_) => continue,
            };
            if net.last_emitted == json {
                false
            } else {
                net.last_emitted = json;
                true
            }
        };
        if changed {
            let _ = app.emit("network-status", status);
        }
    });
}

/// Hot-reload ~/.grid/mods/: poll file stamps and push new CSS to open pages.
fn spawn_mods_watcher(app: AppHandle) {
    let _ = thread::Builder::new().name("grid-mods-watch".into()).spawn(move || {
        let mut last = mods_engine::mods_fingerprint();
        loop {
            thread::sleep(Duration::from_millis(1500));
            let current = mods_engine::mods_fingerprint();
            if current == last {
                continue;
            }
            last = current;
            let state = app.state::<AppState>();
            let settings = state.settings_snapshot();
            let catalog = mods_engine::catalog(&settings);
            webview_manager::apply_runtime_mods(&app, &settings);
            let _ = app.emit("mods-updated", catalog);
        }
    });
}

/// Refresh filter lists on the schedule picked in Settings (24h, weekly, or manual = 0).
fn spawn_filter_scheduler(app: AppHandle) {
    let _ = thread::Builder::new().name("grid-filter-schedule".into()).spawn(move || {
        let mut last_refresh = std::time::Instant::now();
        loop {
            thread::sleep(Duration::from_secs(30));
            let state = app.state::<AppState>();
            let settings = state.settings_snapshot();
            let hours = settings.filter_update_hours;
            if hours == 0 {
                continue;
            }
            let due = Duration::from_secs(hours as u64 * 3600);
            if last_refresh.elapsed() >= due {
                last_refresh = std::time::Instant::now();
                let handle = state.adblock.clone();
                tauri::async_runtime::spawn(async move {
                    adblock::refresh_lists(handle, settings).await;
                });
            }
        }
    });
}

fn spawn_runtime_services(app: &AppHandle) {
    let handle = app.clone();
    let state = AppState::new(handle.clone());
    let adblock_handle = state.adblock.clone();
    let initial_settings = state.settings_snapshot();
    app.manage(state);

    // Manual Only (0 hours) starts from cached lists without touching the network.
    if initial_settings.filter_update_hours > 0 {
        tauri::async_runtime::spawn(async move {
            adblock::refresh_lists(adblock_handle, initial_settings).await;
        });
    }
    spawn_config_watcher(app.clone());
    spawn_network_monitor(app.clone());
    spawn_mods_watcher(app.clone());
    spawn_filter_scheduler(app.clone());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Routing flags must be in the environment before WebView2 starts.
    config::prepare_webview_environment();

    tauri::Builder::default()
        .setup(|app| {
            spawn_runtime_services(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let settings = window.state::<AppState>().settings_snapshot();
                if settings.clear_on_exit_cookies || settings.clear_on_exit_cache || settings.clear_on_exit_localstorage {
                    let _ = config::write_exit_marker(&settings);
                }
                cleanup_workspace_on_exit(&settings);
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            load_workspace,
            save_workspace,
            load_sectors,
            save_sectors,
            load_notes,
            save_notes,
            load_mods,
            save_mods,
            fetch_news,
            fetch_reader,
            get_adblock_status,
            check_url,
            create_browser_webview,
            set_webview_layout,
            close_browser_webview,
            navigate_browser_webview,
            browser_webview_action,
            browser_webview_url,
            apply_shield_to_webviews,
            apply_mods_to_webviews,
            list_mods,
            reload_mods,
            get_mod_sound,
            throttle_media_webviews,
            apply_window_decorations,
            prepare_exit,
            scroll_sync_tick,
            get_telemetry,
            trim_memory_now,
            auto_group_tabs,
            get_network_status,
            retry_network,
            start_download,
            sha256_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Grid");
}
