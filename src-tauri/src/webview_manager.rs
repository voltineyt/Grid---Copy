use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewBuilder, WebviewUrl,
};
use tokio::io::AsyncWriteExt;

use crate::adblock;
use crate::config::{self, Settings};
use crate::mods_engine::{self, ModCatalog, Mods};
use crate::news_fetcher::{self, ReaderArticle};
use crate::network_proxy::{self, NetworkStatus};
use crate::resource_limiter::TelemetrySnapshot;
use crate::state::AppState;
use crate::tab_engine::{self, AutoGroupSuggestion, TabInput};

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSettingsResult {
    pub settings: Settings,
    pub restart_required: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShieldVerdict {
    pub blocked: bool,
    pub rule: Option<String>,
    pub level: u8,
}

const OFFSCREEN_X: f64 = -20000.0;

fn validate_label(label: &str) -> Result<(), String> {
    if label.len() < 3 || label.len() > 96 {
        return Err("Invalid webview label.".into());
    }
    if !(label.starts_with("tab-") || label.starts_with("panel-")) {
        return Err("Invalid webview label prefix.".into());
    }
    if !label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("Invalid characters in webview label.".into());
    }
    Ok(())
}

fn parse_external(raw: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "That address is not a valid URL.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Grid opens only http and https pages in browser tabs.".into());
    }
    Ok(parsed)
}

const TRACKING_KEYS: [&str; 17] = [
    "fbclid", "gclid", "dclid", "msclkid", "mc_eid", "mc_cid", "igshid", "yclid", "_openstat", "vero_id",
    "wickedid", "oly_anon_id", "oly_enc_id", "mkt_tok", "s_cid", "icid", "ref",
];

fn is_tracking_key(key: &str) -> bool {
    let lower = key.to_lowercase();
    lower.starts_with("utm_") || TRACKING_KEYS.contains(&lower.as_str())
}

fn host_of(url: &url::Url) -> String {
    url.host_str().unwrap_or("").trim_start_matches("www.").to_lowercase()
}

/// Apply HTTPS-Only upgrades and the tracking parameter stripper before navigation.
fn sanitize_url(mut url: url::Url, level: u8, settings: &Settings) -> url::Url {
    if settings.https_only && url.scheme() == "http" {
        let _ = url.set_scheme("https");
    }
    if !(settings.strip_tracking && level >= 1) {
        return url;
    }
    let has_tracking = url.query_pairs().any(|(k, _)| is_tracking_key(&k));
    if !has_tracking {
        return url;
    }
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| !is_tracking_key(k))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    url.query_pairs_mut().clear().extend_pairs(kept);
    url
}

fn kill_switch_engaged(state: &AppState) -> bool {
    state.network.lock().map(|n| n.kill_switch_engaged).unwrap_or(false)
}

fn kill_switch_error() -> String {
    "Blocked by the VPN kill switch. The tunnel is down. Reconnect the proxy or turn off the kill switch in Settings → Routing.".into()
}

pub fn apply_runtime_mods(app: &AppHandle, settings: &Settings) {
    let legacy = mods_engine::load_mods();
    let script = mods_engine::build_runtime_script(settings, &legacy);
    let Some(window) = app.get_window("main") else {
        return;
    };
    for webview in window.webviews() {
        if webview.label() == "main" {
            continue;
        }
        let _ = webview.eval(script.clone());
    }
}

fn is_httpish(url: &url::Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "about")
}

fn shield_check(state: &AppState, level: u8, url: &str, source: &str) -> Result<(), String> {
    match state.adblock.check_navigation(level, url, source) {
        Ok(Some(rule)) => Err(format!(
            "Blocked by Grid Shield: {rule}. Change the shield level in Settings to open this site."
        )),
        _ => Ok(()),
    }
}

fn count_child_webviews(app: &AppHandle) -> usize {
    app.get_window("main")
        .map(|w| w.webviews().iter().filter(|v| v.label() != "main").count())
        .unwrap_or(0)
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings_snapshot()
}

#[tauri::command]
pub fn save_settings(app: AppHandle, state: State<'_, AppState>, settings: Settings) -> Result<SaveSettingsResult, String> {
    let previous = state.settings_snapshot();
    let clean = config::save_settings(&settings)?;
    if let Ok(mut guard) = state.settings.write() {
        *guard = clean.clone();
    }
    if let Ok(mut m) = state.config_mtime.lock() {
        *m = fs::metadata(config::config_path()).ok().and_then(|f| f.modified().ok());
    }
    let launch = state.launch_args.lock().map(|g| g.clone()).unwrap_or_default();
    let restart_required = config::launch_args(&clean) != launch;
    let net = {
        let mut net = state.network.lock().map_err(|_| "Network state lock failed")?;
        let status = network_proxy::evaluate(&clean, &launch, &mut net, false);
        net.last_emitted = serde_json::to_string(&status).unwrap_or_default();
        status
    };

    // One shared path pushes filter lists, shield shim and folder mods to open webviews.
    apply_settings_effects(&app, &previous, &clean);

    let _ = app.emit("config-changed", clean.clone());
    let _ = app.emit("network-status", net);
    Ok(SaveSettingsResult {
        settings: clean,
        restart_required,
    })
}

/* ------------------------------------------------------------------ */
/* Browser webviews                                                    */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub async fn create_browser_webview(
    app: AppHandle,
    label: String,
    url: String,
    bounds: Bounds,
) -> Result<String, String> {
    validate_label(&label)?;
    let parsed = parse_external(&url)?;
    let state = app.state::<AppState>();
    if kill_switch_engaged(&state) {
        return Err(kill_switch_error());
    }
    let settings = state.settings_snapshot();
    let level = settings.shield_level_for(&host_of(&parsed));
    let target = sanitize_url(parsed, level, &settings);
    shield_check(&state, level, target.as_str(), "")?;

    let window = app.get_window("main").ok_or_else(|| "Main window is not available.".to_string())?;

    if let Some(existing) = app.get_webview(&label) {
        let _ = existing.set_position(LogicalPosition::new(bounds.x, bounds.y));
        let _ = existing.set_size(LogicalSize::new(bounds.width, bounds.height));
        let same = existing.url().map(|u| u == target).unwrap_or(false);
        if !same {
            existing.navigate(target.clone()).map_err(|e| e.to_string())?;
        }
        return Ok(target.to_string());
    }

    let legacy_mods = mods_engine::load_mods();
    let mut script = {
        let hosts = if level == 0 { vec![] } else { state.adblock.hosts(level) };
        let opts = adblock::ShieldOptions::from_settings(level, &settings);
        adblock::build_shield_script(level, &hosts, &opts)
    };
    let mods_script = mods_engine::build_init_mods_script_for(&settings, &legacy_mods, target.as_str());
    if !mods_script.is_empty() {
        script.push('\n');
        script.push_str(&mods_script);
    }
    if script.trim().is_empty() {
        // Keep one harmless init script so the builder always gets a valid string.
        script.push_str("/* grid: no policies for this page */");
    }
    let user_agent = config::user_agent(&settings);

    let app_nav = app.clone();
    let app_new = app.clone();
    let label_new = label.clone();
    let app_load = app.clone();
    let label_load = label.clone();
    let app_title = app.clone();
    let label_title = label.clone();
    let app_dl = app.clone();

    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External(target.clone()))
        .initialization_script(&script)
        .on_navigation(move |url| {
            if !is_httpish(url) {
                return false;
            }
            if !matches!(url.scheme(), "http" | "https") {
                return true;
            }
            let st = app_nav.state::<AppState>();
            if kill_switch_engaged(&st) {
                return false;
            }
            let settings = st.settings_snapshot();
            let level = settings.shield_level_for(&host_of(url));
            if level == 0 {
                return true;
            }
            match st.adblock.check_navigation(level, url.as_str(), "") {
                Ok(Some(rule)) => {
                    eprintln!("[grid] shield blocked navigation to {url}: {rule}");
                    false
                }
                _ => true,
            }
        })
        .on_new_window(move |url, _features| {
            if matches!(url.scheme(), "http" | "https") {
                let _ = app_new.emit(
                    "grid-new-tab",
                    serde_json::json!({ "sourceLabel": label_new, "url": url.to_string() }),
                );
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |_webview, payload| {
            let phase = match payload.event() {
                PageLoadEvent::Started => "started",
                PageLoadEvent::Finished => "finished",
            };
            let _ = app_load.emit(
                "grid-page-status",
                serde_json::json!({
                    "label": label_load,
                    "url": payload.url().to_string(),
                    "phase": phase,
                }),
            );
        })
        .on_document_title_changed(move |_webview, title| {
            let _ = app_title.emit(
                "grid-webview-title",
                serde_json::json!({ "label": label_title, "title": title }),
            );
        })
        .on_download(move |_webview, event| {
            if let DownloadEvent::Requested { url, .. } = event {
                let id = new_download_id();
                let app2 = app_dl.clone();
                let url_string = url.to_string();
                tauri::async_runtime::spawn(async move {
                    run_download(app2, id, url_string).await;
                });
                return false;
            }
            true
        });

    if let Some(ua) = user_agent {
        builder = builder.user_agent(&ua);
    }

    let webview = window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map_err(|e| format!("WebView2 could not start: {e}"))?;
    // Stay hidden offscreen until the UI reports the slot rectangle.
    let _ = webview.hide();
    let _ = webview.set_position(LogicalPosition::new(OFFSCREEN_X, 0.0));
    Ok(target.to_string())
}

#[tauri::command]
pub fn set_webview_layout(app: AppHandle, label: String, bounds: Bounds, visible: bool) -> Result<(), String> {
    validate_label(&label)?;
    let Some(webview) = app.get_webview(&label) else {
        return Err("Webview is not loaded.".into());
    };
    if visible {
        let width = bounds.width.max(1.0);
        let height = bounds.height.max(1.0);
        webview
            .set_position(LogicalPosition::new(bounds.x, bounds.y))
            .map_err(|e| e.to_string())?;
        webview.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
        webview.show().map_err(|e| e.to_string())?;
    } else {
        let _ = webview.hide();
        let _ = webview.set_position(LogicalPosition::new(OFFSCREEN_X, 0.0));
    }
    Ok(())
}

#[tauri::command]
pub fn close_browser_webview(app: AppHandle, label: String) -> Result<(), String> {
    validate_label(&label)?;
    if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn navigate_browser_webview(app: AppHandle, label: String, url: String) -> Result<String, String> {
    validate_label(&label)?;
    let parsed = parse_external(&url)?;
    let state = app.state::<AppState>();
    if kill_switch_engaged(&state) {
        return Err(kill_switch_error());
    }
    let settings = state.settings_snapshot();
    let level = settings.shield_level_for(&host_of(&parsed));
    let target = sanitize_url(parsed, level, &settings);
    shield_check(&state, level, target.as_str(), "")?;
    let webview = app.get_webview(&label).ok_or_else(|| "Webview is not loaded.".to_string())?;
    webview.navigate(target.clone()).map_err(|e| e.to_string())?;
    Ok(target.to_string())
}

#[tauri::command]
pub fn browser_webview_action(app: AppHandle, label: String, action: String) -> Result<(), String> {
    validate_label(&label)?;
    let webview = app.get_webview(&label).ok_or_else(|| "Webview is not loaded.".to_string())?;
    match action.as_str() {
        "back" => webview.eval("history.back()").map_err(|e| e.to_string())?,
        "forward" => webview.eval("history.forward()").map_err(|e| e.to_string())?,
        "reload" => webview.reload().map_err(|e| e.to_string())?,
        other => return Err(format!("Unknown browser action: {other}")),
    }
    Ok(())
}

#[tauri::command]
pub fn browser_webview_url(app: AppHandle, label: String) -> Result<String, String> {
    validate_label(&label)?;
    let Some(webview) = app.get_webview(&label) else {
        return Ok(String::new());
    };
    match webview.url() {
        Ok(url) => Ok(url.to_string()),
        Err(_) => Ok(String::new()),
    }
}

/// Re-inject the shield shim into every open page using the given settings snapshot.
/// `override_level` is only used by the legacy apply_shield_to_webviews command.
fn inject_shield_all(app: &AppHandle, settings: &Settings, override_level: Option<u8>) {
    let state = app.state::<AppState>();
    let Some(window) = app.get_window("main") else {
        return;
    };
    for webview in window.webviews() {
        let label = webview.label().to_string();
        if label == "main" {
            continue;
        }
        let host = webview.url().ok().map(|u| host_of(&u)).unwrap_or_default();
        let effective = match override_level {
            Some(requested) if requested.min(4) != settings.adblock_level => requested.min(4),
            _ => settings.shield_level_for(&host),
        };
        let hosts = if effective == 0 { vec![] } else { state.adblock.hosts(effective) };
        let opts = adblock::ShieldOptions::from_settings(effective, settings);
        let script = adblock::build_shield_script(effective, &hosts, &opts);
        let _ = webview.eval("try { window.__gridShieldInstalled = false; } catch (e) {}");
        if !script.is_empty() {
            // Re-injecting wraps fetch/XHR once more; that is harmless and keeps existing pages covered
            // until the next reload, which installs exactly one clean shim.
            let _ = webview.eval(script);
        }
    }
}

/// Apply settings changes to the live app: active filter lists, shield/privacy options in open
/// webviews and folder mod toggles. Called after save_settings and from the config.toml watcher.
pub fn apply_settings_effects(app: &AppHandle, previous: &Settings, clean: &Settings) {
    let state = app.state::<AppState>();
    let filters_changed = previous.filter_subscriptions != clean.filter_subscriptions
        || previous.custom_filter_urls != clean.custom_filter_urls;
    if filters_changed {
        let (active, names) = adblock::active_ids(clean);
        state.adblock.set_active(active, names);
        if !clean.filter_subscriptions.is_empty() || !clean.custom_filter_urls.is_empty() {
            let handle = state.adblock.clone();
            let for_fetch = clean.clone();
            tauri::async_runtime::spawn(async move {
                adblock::refresh_lists(handle, for_fetch).await;
            });
        }
    }
    // Re-inject only when a shield/privacy option (or the list set) changed, so unrelated saves
    // do not stack extra shim wrappers in already-open pages.
    let shield_changed = filters_changed
        || previous.adblock_level != clean.adblock_level
        || previous.site_shield_rules != clean.site_shield_rules
        || previous.strip_tracking != clean.strip_tracking
        || previous.fp_canvas != clean.fp_canvas
        || previous.fp_webgl != clean.fp_webgl
        || previous.fp_audio != clean.fp_audio
        || previous.fp_battery != clean.fp_battery
        || previous.lazy_load_media != clean.lazy_load_media
        || previous.https_only != clean.https_only
        || previous.webrtc_policy != clean.webrtc_policy;
    if shield_changed {
        inject_shield_all(app, clean, None);
    }
    if previous.disabled_mods != clean.disabled_mods || previous.folder_mods_enabled != clean.folder_mods_enabled {
        apply_runtime_mods(app, clean);
        let _ = app.emit("mods-updated", mods_engine::catalog(clean));
    }
}

#[tauri::command]
pub fn apply_shield_to_webviews(app: AppHandle, level: u8) -> Result<(), String> {
    let settings = app.state::<AppState>().settings_snapshot();
    inject_shield_all(&app, &settings, Some(level.min(4)));
    Ok(())
}

#[tauri::command]
pub fn apply_mods_to_webviews(app: AppHandle, css: String, js: String) -> Result<(), String> {
    let state = app.state::<AppState>();
    let settings = state.settings_snapshot();
    let legacy = Mods { css, js };
    let script = mods_engine::build_runtime_script(&settings, &legacy);
    let Some(window) = app.get_window("main") else {
        return Ok(());
    };
    for webview in window.webviews() {
        if webview.label() == "main" {
            continue;
        }
        let _ = webview.eval(script.clone());
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/* Mods folder, Reader Mode, media policy, window chrome, exit cleanup */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub fn list_mods(state: State<'_, AppState>) -> ModCatalog {
    mods_engine::catalog(&state.settings_snapshot())
}

#[tauri::command]
pub fn reload_mods(app: AppHandle, state: State<'_, AppState>) -> ModCatalog {
    let settings = state.settings_snapshot();
    let catalog = mods_engine::catalog(&settings);
    apply_runtime_mods(&app, &settings);
    let _ = app.emit("mods-updated", catalog.clone());
    catalog
}

#[tauri::command]
pub fn get_mod_sound(state: State<'_, AppState>, mod_id: String, event: String) -> Result<String, String> {
    mods_engine::mod_sound_data_url(&state.settings_snapshot(), &mod_id, &event)
}

#[tauri::command]
pub async fn fetch_reader(state: State<'_, AppState>, url: String) -> Result<ReaderArticle, String> {
    let ua = config::user_agent(&state.settings_snapshot());
    news_fetcher::fetch_reader(&url, ua).await
}

#[tauri::command]
pub fn throttle_media_webviews(app: AppHandle, labels: Vec<String>) -> Result<(), String> {
    let Some(window) = app.get_window("main") else {
        return Ok(());
    };
    let js = "(function(){try{document.querySelectorAll('video,audio').forEach(function(m){try{m.pause();}catch(e){}});}catch(e){}})()";
    for label in labels {
        if label == "main" || validate_label(&label).is_err() {
            continue;
        }
        if let Some(webview) = window.webviews().into_iter().find(|w| w.label() == label) {
            let _ = webview.eval(js);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn apply_window_decorations(app: AppHandle, native: bool) -> Result<(), String> {
    let Some(window) = app.get_window("main") else {
        return Err("Main window is not available.".into());
    };
    window.set_decorations(native).map_err(|e| format!("Could not change titlebar: {e}"))
}

#[tauri::command]
pub fn prepare_exit(state: State<'_, AppState>) -> Result<bool, String> {
    let settings = state.settings_snapshot();
    let any = settings.clear_on_exit_cookies
        || settings.clear_on_exit_cache
        || settings.clear_on_exit_localstorage;
    if any {
        config::write_exit_marker(&settings)?;
    }
    Ok(any)
}

#[tauri::command]
pub fn scroll_sync_tick(app: AppHandle, labels: Vec<String>) -> Result<(), String> {
    if labels.len() < 2 {
        return Ok(());
    }
    let state = app.state::<AppState>();
    let (round, procs) = {
        let mut sc = state.scroll.lock().map_err(|_| "Scroll sync lock failed".to_string())?;
        if sc.busy {
            if sc.started.map(|t| t.elapsed() > Duration::from_millis(1500)).unwrap_or(false) {
                sc.busy = false;
                sc.collected.clear();
            } else {
                return Ok(());
            }
        }
        sc.busy = true;
        sc.started = Some(Instant::now());
        sc.round = sc.round.wrapping_add(1);
        sc.collected.clear();
        let r = sc.round;
        let mut list = Vec::new();
        for l in &labels {
            if let Some(wv) = app.get_webview(l) {
                list.push((l.clone(), wv));
            }
        }
        (r, list)
    };
    if procs.len() < 2 {
        if let Ok(mut sc) = state.scroll.lock() {
            sc.busy = false;
        }
        return Ok(());
    }
    let expected = procs.len();
    let read_js = "(function(){var d=document.scrollingElement||document.documentElement; if(!d) return '0'; var max=d.scrollHeight-window.innerHeight; if(max<=0) return '0'; return String(Math.min(1, Math.max(0, window.scrollY/max)));})()";
    let mut any_failed = false;
    for (label, webview) in procs {
        let app_cb = app.clone();
        let label_cb = label.clone();
        let labels_cb = labels.clone();
        let res = webview.eval_with_callback(read_js, move |result| {
            let ratio: f64 = result.trim().trim_matches('"').parse::<f64>().unwrap_or(0.0);
            let st = app_cb.state::<AppState>();
            let mut sc = match st.scroll.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            if sc.round != round {
                return;
            }
            sc.collected.insert(label_cb.clone(), ratio);
            if sc.collected.len() < expected {
                return;
            }
            let mut target_label = label_cb.clone();
            let mut target_ratio = ratio;
            let mut best_delta = -1.0f64;
            for (l, r) in sc.collected.iter() {
                let prev = sc.last.get(l).copied().unwrap_or(*r);
                let delta = (r - prev).abs();
                if delta > best_delta {
                    best_delta = delta;
                    target_label = l.clone();
                    target_ratio = *r;
                }
            }
            let snapshot: Vec<(String, f64)> = sc.collected.iter().map(|(k, v)| (k.clone(), *v)).collect();
            for (l, r) in snapshot {
                sc.last.insert(l, r);
            }
            sc.collected.clear();
            sc.busy = false;
            if best_delta > 0.004 {
                for other in &labels_cb {
                    if other == &target_label {
                        continue;
                    }
                    if let Some(wv) = app_cb.get_webview(other) {
                        let js = format!(
                            "(function(){{var d=document.scrollingElement||document.documentElement; if(!d) return; var max=d.scrollHeight-window.innerHeight; if(max>0) window.scrollTo(0, Math.round({target_ratio} * max));}})()"
                        );
                        let _ = wv.eval(js);
                    }
                }
            }
        });
        if res.is_err() {
            any_failed = true;
        }
    }
    if any_failed {
        if let Ok(mut sc) = state.scroll.lock() {
            sc.busy = false;
            sc.collected.clear();
        }
    }
    Ok(())
}

/* ------------------------------------------------------------------ */
/* Telemetry, network, adblock status, grouping                        */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub fn get_adblock_status(state: State<'_, AppState>) -> adblock::AdblockStatus {
    let settings = state.settings_snapshot();
    state.adblock.status(settings.adblock_level)
}

#[tauri::command]
pub fn check_url(state: State<'_, AppState>, url: String, source_url: String) -> ShieldVerdict {
    let settings = state.settings_snapshot();
    let host = url::Url::parse(&url).map(|u| host_of(&u)).unwrap_or_default();
    let level = settings.shield_level_for(&host);
    let verdict = state.adblock.check_navigation(level, &url, &source_url).unwrap_or(None);
    ShieldVerdict {
        blocked: verdict.is_some(),
        rule: verdict,
        level,
    }
}

#[tauri::command]
pub fn get_telemetry(app: AppHandle, state: State<'_, AppState>) -> Result<TelemetrySnapshot, String> {
    let settings = state.settings_snapshot();
    let webviews = count_child_webviews(&app);
    let mut limiter = state.limiter.lock().map_err(|_| "Limiter lock failed".to_string())?;
    Ok(limiter.sample(&settings, webviews))
}

#[tauri::command]
pub fn trim_memory_now(state: State<'_, AppState>) -> Result<u64, String> {
    let mut limiter = state.limiter.lock().map_err(|_| "Limiter lock failed".to_string())?;
    Ok(limiter.trim_now() as u64)
}

#[tauri::command]
pub fn auto_group_tabs(tabs: Vec<TabInput>) -> Vec<AutoGroupSuggestion> {
    tab_engine::auto_group_tabs(&tabs)
}

#[tauri::command]
pub fn get_network_status(state: State<'_, AppState>) -> Result<NetworkStatus, String> {
    let settings = state.settings_snapshot();
    let launch = state.launch_args.lock().map(|g| g.clone()).unwrap_or_default();
    let mut net = state.network.lock().map_err(|_| "Network state lock failed".to_string())?;
    Ok(network_proxy::evaluate(&settings, &launch, &mut net, false))
}

#[tauri::command]
pub fn retry_network(app: AppHandle, state: State<'_, AppState>) -> Result<NetworkStatus, String> {
    let settings = state.settings_snapshot();
    let launch = state.launch_args.lock().map(|g| g.clone()).unwrap_or_default();
    let mut net = state.network.lock().map_err(|_| "Network state lock failed".to_string())?;
    let status = network_proxy::evaluate(&settings, &launch, &mut net, true);
    net.last_emitted = serde_json::to_string(&status).unwrap_or_default();
    drop(net);
    let _ = app.emit("network-status", status.clone());
    Ok(status)
}

/* ------------------------------------------------------------------ */
/* Downloads                                                           */
/* ------------------------------------------------------------------ */

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadPayload {
    id: String,
    url: String,
    filename: String,
    received: u64,
    total: u64,
    speed_bps: f64,
    status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

static DOWNLOAD_COUNTER: AtomicU64 = AtomicU64::new(1);

fn new_download_id() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("dl-{millis}-{}", DOWNLOAD_COUNTER.fetch_add(1, Ordering::Relaxed))
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn filename_from_url(raw: &str) -> String {
    let parsed = url::Url::parse(raw).ok();
    let from_path = parsed
        .as_ref()
        .and_then(|u| u.path_segments())
        .and_then(|mut s| s.next_back())
        .map(percent_decode)
        .unwrap_or_default();
    let candidate = from_path.trim();
    if candidate.is_empty() || candidate == "/" {
        return "download.bin".into();
    }
    let cleaned: String = candidate
        .chars()
        .map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace()).to_string();
    if cleaned.is_empty() {
        "download.bin".into()
    } else if cleaned.len() > 160 {
        cleaned.chars().take(160).collect()
    } else {
        cleaned
    }
}

fn unique_download_path(filename: &str) -> PathBuf {
    let dir = config::downloads_dir();
    let _ = fs::create_dir_all(&dir);
    let base = Path::new(filename);
    let stem = base.file_stem().and_then(|s| s.to_str()).unwrap_or("download");
    let ext = base.extension().and_then(|s| s.to_str()).unwrap_or("");
    let mut candidate = dir.join(filename);
    let mut n = 1;
    while candidate.exists() {
        let name = if ext.is_empty() {
            format!("{stem}-{n}")
        } else {
            format!("{stem}-{n}.{ext}")
        };
        candidate = dir.join(name);
        n += 1;
        if n > 9999 {
            break;
        }
    }
    candidate
}

fn emit_download(app: &AppHandle, payload: &DownloadPayload) {
    let _ = app.emit("grid-download", payload.clone());
}

async fn run_download(app: AppHandle, id: String, url: String) {
    let mut filename = filename_from_url(&url);
    let mut received: u64 = 0;
    let base_payload = |filename: &str, received: u64, total: u64, speed: f64, status: &str| DownloadPayload {
        id: id.clone(),
        url: url.clone(),
        filename: filename.to_string(),
        received,
        total,
        speed_bps: speed,
        status: status.to_string(),
        sha256: None,
        path: None,
        error: None,
    };
    emit_download(&app, &base_payload(&filename, 0, 0, 0.0, "active"));

    let client = match reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .connect_timeout(Duration::from_secs(20))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Grid/0.1")
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            let mut p = base_payload(&filename, 0, 0, 0.0, "error");
            p.error = Some(format!("HTTP client error: {e}"));
            emit_download(&app, &p);
            return;
        }
    };

    let response = match client.get(&url).send().await {
        Ok(r) => r,
        Err(e) => {
            let mut p = base_payload(&filename, 0, 0, 0.0, "error");
            p.error = Some(format!("Download failed: {e}"));
            emit_download(&app, &p);
            return;
        }
    };
    if !response.status().is_success() {
        let mut p = base_payload(&filename, 0, 0, 0.0, "error");
        p.error = Some(format!("Server returned HTTP {}", response.status().as_u16()));
        emit_download(&app, &p);
        return;
    }
    let final_url = response.url().to_string();
    if filename == "download.bin" {
        filename = filename_from_url(&final_url);
    }
    let total: u64 = response.content_length().unwrap_or(0);

    let path = unique_download_path(&filename);
    let display_path = path.to_string_lossy().to_string();
    let mut file = match tokio::fs::File::create(&path).await {
        Ok(f) => f,
        Err(e) => {
            let mut p = base_payload(&filename, 0, 0, 0.0, "error");
            p.error = Some(format!("Cannot create download file: {e}"));
            emit_download(&app, &p);
            return;
        }
    };

    let mut hasher = Sha256::new();
    let started = Instant::now();
    let mut last_emit = Instant::now();
    let mut last_bytes: u64 = 0;
    let mut last_speed: f64 = 0.0;
    let mut stream = response.bytes_stream();
    while let Some(item) = stream.next().await {
        match item {
            Ok(chunk) => {
                if let Err(e) = file.write_all(&chunk).await {
                    let mut p = base_payload(&filename, received, total, last_speed, "error");
                    p.error = Some(format!("Could not write file: {e}"));
                    emit_download(&app, &p);
                    return;
                }
                hasher.update(&chunk);
                received += chunk.len() as u64;
                if last_emit.elapsed() >= Duration::from_millis(280) {
                    let dt = last_emit.elapsed().as_secs_f64().max(0.001);
                    last_speed = (received.saturating_sub(last_bytes) as f64) / dt;
                    last_bytes = received;
                    last_emit = Instant::now();
                    emit_download(
                        &app,
                        &base_payload(&filename, received, total, last_speed, "active"),
                    );
                }
            }
            Err(e) => {
                let mut p = base_payload(&filename, received, total, last_speed, "error");
                p.error = Some(format!("Download stream interrupted: {e}"));
                emit_download(&app, &p);
                return;
            }
        }
    }
    if let Err(e) = file.flush().await {
        let mut p = base_payload(&filename, received, total, last_speed, "error");
        p.error = Some(format!("Could not flush file: {e}"));
        emit_download(&app, &p);
        return;
    }
    let digest = hasher.finalize();
    let sha_hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    let elapsed = started.elapsed().as_secs_f64().max(0.001);
    let avg_speed = received as f64 / elapsed;
    let mut done = base_payload(&filename, received, if total == 0 { received } else { total }, avg_speed, "done");
    done.sha256 = Some(sha_hex);
    done.path = Some(display_path);
    emit_download(&app, &done);
}

#[tauri::command]
pub fn start_download(app: AppHandle, url: String) -> Result<String, String> {
    let parsed = parse_external(&url)?;
    let id = new_download_id();
    let app2 = app.clone();
    let id2 = id.clone();
    let target = parsed.to_string();
    tauri::async_runtime::spawn(async move {
        run_download(app2, id2, target).await;
    });
    Ok(id)
}

#[tauri::command]
pub async fn sha256_file(path: String) -> Result<String, String> {
    let requested = PathBuf::from(&path);
    let downloads = config::downloads_dir();
    let canonical_downloads = fs::canonicalize(&downloads).map_err(|e| format!("Downloads directory unavailable: {e}"))?;
    let canonical_file = fs::canonicalize(&requested).map_err(|e| format!("File not found: {e}"))?;
    if !canonical_file.starts_with(&canonical_downloads) {
        return Err("Grid only verifies files inside ~/.grid/downloads.".into());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let mut f = fs::File::open(&canonical_file).map_err(|e| format!("Cannot open file: {e}"))?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = f.read(&mut buf).map_err(|e| format!("Read error: {e}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
    })
    .await
    .map_err(|e| format!("Hash task failed: {e}"))?
}
