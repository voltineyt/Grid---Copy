use adblock::lists::{FilterFormat, FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::Engine;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::config;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListStatus {
    pub id: String,
    pub name: String,
    pub rules: usize,
    pub loaded: bool,
    pub enabled: bool,
    pub updated_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdblockStatus {
    pub ready: bool,
    pub level: u8,
    pub total_rules: usize,
    pub essential_rules: usize,
    pub nav_blocks: u64,
    pub lists: Vec<ListStatus>,
}

/// Filter lists fetched at runtime and cached in ~/.grid/lists.
pub const FILTER_LISTS: [(&str, &str, &str); 5] = [
    ("easylist", "EasyList", "https://easylist.to/easylist/easylist.txt"),
    ("easyprivacy", "EasyPrivacy", "https://easylist.to/easylist/easyprivacy.txt"),
    (
        "annoyances",
        "uBlock Annoyances",
        "https://ublockorigin.github.io/uAssets/filters/annoyances.txt",
    ),
    (
        "peterlowe",
        "Peter Lowe's Ad Server List",
        "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext",
    ),
    (
        "urlhaus",
        "URLhaus Malware URLs",
        "https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt",
    ),
];

pub fn custom_list_id(url: &str) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    url.trim().hash(&mut h);
    format!("custom-{:x}", h.finish() & 0xffff_ffff)
}

/// Active list ids and custom list labels derived from settings.
pub fn active_ids(settings: &config::Settings) -> (HashSet<String>, HashMap<String, String>) {
    let mut active: HashSet<String> = settings.filter_subscriptions.iter().cloned().collect();
    let mut names: HashMap<String, String> = HashMap::new();
    for url in &settings.custom_filter_urls {
        let id = custom_list_id(url);
        active.insert(id.clone());
        let label = url
            .split("://")
            .nth(1)
            .unwrap_or(url)
            .split('/')
            .next()
            .unwrap_or(url)
            .trim_start_matches("www.")
            .to_string();
        names.insert(id, format!("Custom · {label}"));
    }
    (active, names)
}

/// Policies passed into the document-start shield shim.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ShieldOptions {
    pub strip_tracking: bool,
    pub fp_canvas: bool,
    pub fp_webgl: bool,
    pub fp_audio: bool,
    pub fp_battery: bool,
    pub lazy_load: bool,
    pub block_autoplay: bool,
    pub webrtc: String,
}

impl ShieldOptions {
    pub fn from_settings(level: u8, settings: &config::Settings) -> Self {
        Self {
            strip_tracking: settings.strip_tracking && level >= 1,
            fp_canvas: settings.fp_canvas,
            fp_webgl: settings.fp_webgl,
            fp_audio: settings.fp_audio,
            fp_battery: settings.fp_battery,
            lazy_load: settings.lazy_load_media,
            block_autoplay: settings.lazy_load_media,
            webrtc: settings.webrtc_policy.clone(),
        }
    }
}

/// Always-present rules for Level 1: malware, miners, pop-unders and major ad exchanges.
pub const BUILTIN_RULES: &str = r#"! Grid Shield essentials
||doubleclick.net^
||googlesyndication.com^
||googleadservices.com^
||google-analytics.com^
||googletagmanager.com^
||googletagservices.com^
||2mdn.net^
||adnxs.com^
||adsrvr.org^
||amazon-adsystem.com^
||casalemedia.com^
||criteo.com^
||criteo.net^
||moatads.com^
||outbrain.com^
||pubmatic.com^
||quantserve.com^
||rubiconproject.com^
||scorecardresearch.com^
||taboola.com^
||openx.net^
||doubleverify.com^
||adsafeprotected.com^
||connect.facebook.net^
||facebook.com/tr^
||hotjar.com^
||segment.io^
||segment.com^
||mixpanel.com^
||amplitude.com^
||fullstory.com^
||coinhive.com^
||coin-hive.com^
||cryptoloot.pro^
||crypto-loot.com^
||webminepool.com^
||authedmine.com^
||jsecoin.com^
||minecrunch.co^
||coinimp.com^
||popads.net^
||popcash.net^
||propellerads.com^
||adf.ly^
||shorte.st^
||onclickads.net^
||adsterra.com^
||exoclick.com^
||juicyads.com^
||trafficjunky.net^
||clickadu.com^
||hilltopads.net^
||revcontent.com^
||mgid.com^
||bidvertiser.com^
||adcash.com^
||zeroredirect1.com^
||exponential.com^
||adnxs-simple.com^
||adroll.com^
||smartadserver.com^
||yieldmo.com^
||teads.tv^
||spotxchange.com^
||freewheel.tv^
||inner-active.mobi^
||adcolony.com^
||applovin.com^
||unityads.unity3d.com^
"#;

struct Handlers {
    tx: Sender<Cmd>,
    shared: Arc<RwLock<Shared>>,
}

#[derive(Clone, Debug)]
struct Shared {
    status: AdblockStatus,
    essential_hosts: Vec<String>,
    full_hosts: Vec<String>,
}

enum Cmd {
    Check {
        level: u8,
        url: String,
        source_url: String,
        reply: Sender<Result<Option<String>, String>>,
    },
    Reload {
        texts: Vec<(String, String)>,
        active: HashSet<String>,
        custom_names: HashMap<String, String>,
    },
}

/// Handle used by Tauri commands. All Engine access happens on one dedicated thread,
/// because adblock::Engine is not Send/Sync.
#[derive(Clone)]
pub struct AdblockHandle {
    inner: Arc<Handlers>,
}

impl AdblockHandle {
    pub fn new(app: AppHandle, settings: &config::Settings) -> Self {
        let cached = read_cached_lists();
        let (active, custom_names) = active_ids(settings);
        let shared = Arc::new(RwLock::new(Shared {
            status: AdblockStatus {
                ready: false,
                level: settings.adblock_level,
                total_rules: count_rules(BUILTIN_RULES),
                essential_rules: count_rules(BUILTIN_RULES),
                nav_blocks: 0,
                lists: initial_list_status(&cached, &active, &custom_names),
            },
            essential_hosts: parse_hosts(BUILTIN_RULES),
            full_hosts: parse_hosts(BUILTIN_RULES),
        }));
        let (tx, rx) = mpsc::channel::<Cmd>();
        let actor_shared = shared.clone();
        thread::Builder::new()
            .name("grid-adblock".into())
            .spawn(move || actor_loop(app, rx, actor_shared, cached, active, custom_names))
            .expect("spawn adblock thread");
        Self {
            inner: Arc::new(Handlers { tx, shared }),
        }
    }

    pub fn status(&self, level: u8) -> AdblockStatus {
        let mut s = self.inner.shared.read().map(|g| g.status.clone()).unwrap_or(AdblockStatus {
            ready: false,
            level,
            total_rules: 0,
            essential_rules: 0,
            nav_blocks: 0,
            lists: vec![],
        });
        s.level = level;
        s
    }

    pub fn hosts(&self, level: u8) -> Vec<String> {
        let shared = match self.inner.shared.read() {
            Ok(g) => g,
            Err(_) => return vec![],
        };
        if level <= 1 {
            shared.essential_hosts.clone()
        } else {
            shared.full_hosts.clone()
        }
    }

    /// Check a top-level navigation. Level 0 = allow, 1 = essential engine, 2+ = full engine.
    pub fn check_navigation(&self, level: u8, url: &str, source_url: &str) -> Result<Option<String>, String> {
        if level == 0 {
            return Ok(None);
        }
        if is_local_url(url) {
            return Ok(None);
        }
        let (reply_tx, reply_rx) = mpsc::channel();
        self.inner
            .tx
            .send(Cmd::Check {
                level,
                url: url.to_string(),
                source_url: source_url.to_string(),
                reply: reply_tx,
            })
            .map_err(|_| "Shield engine is not running".to_string())?;
        match reply_rx.recv_timeout(Duration::from_millis(300)) {
            Ok(res) => res,
            Err(_) => Ok(None),
        }
    }

    pub fn reload(&self, texts: Vec<(String, String)>, active: HashSet<String>, custom_names: HashMap<String, String>) {
        let _ = self.inner.tx.send(Cmd::Reload { texts, active, custom_names });
    }

    /// Swap the active filter lists without fetching new rules.
    pub fn set_active(&self, active: HashSet<String>, custom_names: HashMap<String, String>) {
        let _ = self.inner.tx.send(Cmd::Reload { texts: vec![], active, custom_names });
    }
}

fn is_local_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    lower.starts_with("http://localhost")
        || lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://[::1]")
        || lower.starts_with("https://localhost")
}

fn read_cached_lists() -> HashMap<String, String> {
    let mut map = HashMap::new();
    let dir = config::lists_dir();
    for (id, _, _) in FILTER_LISTS {
        let path = dir.join(format!("{id}.txt"));
        if let Ok(text) = fs::read_to_string(&path) {
            if text.len() > 512 {
                map.insert(id.to_string(), text);
            }
        }
    }
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("custom-") && name.ends_with(".txt") {
                if let Ok(text) = fs::read_to_string(entry.path()) {
                    if text.len() > 512 {
                        map.insert(name.trim_end_matches(".txt").to_string(), text);
                    }
                }
            }
        }
    }
    map
}

fn list_statuses(
    lists: &HashMap<String, String>,
    active: &HashSet<String>,
    custom_names: &HashMap<String, String>,
) -> Vec<ListStatus> {
    let mut out: Vec<ListStatus> = FILTER_LISTS
        .iter()
        .map(|(id, name, _)| {
            let text = lists.get(*id);
            ListStatus {
                id: (*id).into(),
                name: (*name).into(),
                rules: text.map(|t| count_rules(t)).unwrap_or(0),
                loaded: text.is_some(),
                enabled: active.contains(*id),
                updated_at: None,
            }
        })
        .collect();
    let mut custom_ids: Vec<&String> = active.iter().filter(|id| id.starts_with("custom-")).collect();
    custom_ids.sort();
    for id in custom_ids {
        let text = lists.get(id);
        out.push(ListStatus {
            id: id.clone(),
            name: custom_names.get(id).cloned().unwrap_or_else(|| "Custom filter list".into()),
            rules: text.map(|t| count_rules(t)).unwrap_or(0),
            loaded: text.is_some(),
            enabled: true,
            updated_at: None,
        });
    }
    out
}

fn initial_list_status(
    cached: &HashMap<String, String>,
    active: &HashSet<String>,
    custom_names: &HashMap<String, String>,
) -> Vec<ListStatus> {
    list_statuses(cached, active, custom_names)
}

fn count_rules(text: &str) -> usize {
    text.lines()
        .filter(|l| {
            let t = l.trim();
            !t.is_empty() && !t.starts_with('!') && !t.starts_with('[') && !t.starts_with('#')
        })
        .count()
}

/// Extract pure third-party host rules (`||domain^`) for the in-page shim.
fn parse_hosts(text: &str) -> Vec<String> {
    let mut set: HashSet<String> = HashSet::new();
    for line in text.lines() {
        let l = line.trim();
        if !l.starts_with("||") {
            continue;
        }
        let rest = &l[2..];
        let domain = match rest.find('^') {
            Some(i) => &rest[..i],
            None => continue,
        };
        let after = &rest[domain.len() + 1..];
        if !(after.is_empty() || after.starts_with('$')) {
            continue;
        }
        if domain.len() < 4 || domain.len() > 80 || !domain.contains('.') {
            continue;
        }
        if !domain
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
        {
            continue;
        }
        set.insert(domain.to_string());
        if set.len() >= 12_000 {
            break;
        }
    }
    let mut v: Vec<String> = set.into_iter().collect();
    v.sort();
    v
}

fn make_engine(lists: &[String]) -> Option<Engine> {
    let mut set = FilterSet::new(false);
    let opts = ParseOptions {
        format: FilterFormat::Standard,
        ..Default::default()
    };
    let _ = set.add_filter_list(BUILTIN_RULES, opts.clone());
    for text in lists {
        let _ = set.add_filter_list(text.as_str(), opts.clone());
    }
    Some(Engine::from_filter_set(set, true))
}

fn actor_loop(
    app: AppHandle,
    rx: Receiver<Cmd>,
    shared: Arc<RwLock<Shared>>,
    cached: HashMap<String, String>,
    initial_active: HashSet<String>,
    initial_custom: HashMap<String, String>,
) {
    let mut lists = cached;
    let mut active_ids = initial_active;
    let mut custom_names = initial_custom;
    let rebuild = |lists: &HashMap<String, String>,
                   shared: &Arc<RwLock<Shared>>,
                   active: &HashSet<String>,
                   custom_names: &HashMap<String, String>|
     -> (Engine, Engine) {
        let essential = make_engine(&[]).unwrap_or_default();
        let mut active_list: Vec<(&String, &String)> = lists.iter().filter(|(id, _)| active.contains(*id)).collect();
        active_list.sort_by(|a, b| a.0.cmp(b.0));
        let all_texts: Vec<String> = active_list.into_iter().map(|(_, t)| t.clone()).collect();
        let full = make_engine(&all_texts).unwrap_or_default();
        let essential_hosts = parse_hosts(BUILTIN_RULES);
        let full_hosts = parse_hosts(&format!("{}\n{}", BUILTIN_RULES, all_texts.join("\n")));
        let essential_rules = count_rules(BUILTIN_RULES);
        let total_rules = count_rules(&format!("{}\n{}", BUILTIN_RULES, all_texts.join("\n")));
        let list_status = list_statuses(lists, active, custom_names);
        if let Ok(mut guard) = shared.write() {
            guard.status.ready = true;
            guard.status.essential_rules = essential_rules;
            guard.status.total_rules = total_rules;
            guard.status.lists = list_status;
            guard.essential_hosts = essential_hosts;
            guard.full_hosts = full_hosts;
        }
        (essential, full)
    };

    let (essential, mut full) = rebuild(&lists, &shared, &active_ids, &custom_names);
    let mut essential = Some(essential);
    let _ = app.emit("adblock-updated", shared.read().map(|g| g.status.clone()).ok());

    while let Ok(cmd) = rx.recv() {
        match cmd {
            Cmd::Check { level, url, source_url, reply } => {
                if level == 0 {
                    let _ = reply.send(Ok(None));
                    continue;
                }
                let source = if source_url.is_empty() { url.as_str() } else { source_url.as_str() };
                let result = match Request::new(url.as_str(), source, "document") {
                    Ok(req) => {
                        let engine = if level <= 1 {
                            essential.as_ref().unwrap_or(&full)
                        } else {
                            &full
                        };
                        let res = engine.check_network_request(&req);
                        if res.matched {
                            if let Ok(mut guard) = shared.write() {
                                guard.status.nav_blocks += 1;
                            }
                            let rule = res.filter.clone().unwrap_or_else(|| "Grid Shield filter list".to_string());
                            let _ = app.emit(
                                "grid-shield-blocked",
                                serde_json::json!({ "url": url, "rule": rule, "sourceUrl": source_url }),
                            );
                            Ok(Some(rule))
                        } else {
                            Ok(None)
                        }
                    }
                    Err(e) => Err(format!("Bad URL for shield check: {e}")),
                };
                let _ = reply.send(result);
            }
            Cmd::Reload { texts, active, custom_names: names } => {
                for (id, text) in texts {
                    if text.len() > 512 {
                        lists.insert(id, text);
                    }
                }
                active_ids = active;
                custom_names = names;
                let (e, f) = rebuild(&lists, &shared, &active_ids, &custom_names);
                essential = Some(e);
                full = f;
                if let Ok(guard) = shared.read() {
                    let _ = app.emit("adblock-updated", guard.status.clone());
                }
            }
        }
    }
}

/// Download the enabled filter lists and custom lists, cache them on disk, and hot-swap the engine.
pub async fn refresh_lists(handle: AdblockHandle, settings: config::Settings) {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Grid/0.1")
        .build()
    {
        Ok(c) => c,
        Err(_) => return,
    };
    let dir = config::lists_dir();
    let _ = fs::create_dir_all(&dir);
    let (active, custom_names) = active_ids(&settings);
    let mut texts = Vec::new();
    let mut jobs: Vec<(String, String)> = Vec::new();
    for (id, _name, url) in FILTER_LISTS {
        if active.contains(id) {
            jobs.push((id.to_string(), url.to_string()));
        }
    }
    for url in &settings.custom_filter_urls {
        jobs.push((custom_list_id(url), url.clone()));
    }
    for (id, url) in jobs {
        let fetched = async {
            let resp = client.get(&url).send().await.ok()?;
            if !resp.status().is_success() {
                return None;
            }
            let text = resp.text().await.ok()?;
            if text.len() < 16 {
                return None;
            }
            Some(text)
        }
        .await;
        if let Some(text) = fetched {
            let path = dir.join(format!("{id}.txt"));
            let cache_ok = write_cache(&path, &text).is_ok();
            // Custom lists may be short, subscription lists need real content.
            let substantial = text.len() > 512 || (id.starts_with("custom-") && !text.trim().is_empty());
            if cache_ok && substantial {
                texts.push((id, text));
            }
        }
    }
    if !texts.is_empty() {
        handle.reload(texts, active, custom_names);
    }
}

fn write_cache(path: &Path, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("txt.tmp");
    fs::write(&tmp, text)?;
    fs::rename(&tmp, path)
}

/// Document-start shim injected into browser webviews.
pub fn build_shield_script(level: u8, hosts: &[String], opts: &ShieldOptions) -> String {
    let any_opt = opts.strip_tracking
        || opts.fp_canvas
        || opts.fp_webgl
        || opts.fp_audio
        || opts.fp_battery
        || opts.lazy_load
        || opts.block_autoplay
        || opts.webrtc != "default";
    if level == 0 && !any_opt {
        return String::new();
    }
    let hosts_json = serde_json::to_string(hosts).unwrap_or_else(|_| "[]".to_string());
    let opts_json = serde_json::to_string(opts).unwrap_or_else(|_| "{}".to_string());
    let template = r#"(function(){
  'use strict';
  if (window.__gridShieldInstalled) return;
  window.__gridShieldInstalled = true;
  var LEVEL = __LEVEL__;
  var HOSTS = new Set(__HOSTS__);
  var OPTS = __OPTS__;
  var PAGE_HOST = String(location.hostname || '').toLowerCase();
  var STRICT = LEVEL >= 3;
  var CAGE = LEVEL >= 4;
  var FP_CANVAS = STRICT || !!OPTS.fpCanvas;
  var FP_WEBGL = STRICT || !!OPTS.fpWebgl;
  var FP_AUDIO = STRICT || !!OPTS.fpAudio;
  var FP_BATTERY = STRICT || !!OPTS.fpBattery;
  var STRIP_TRACKING = STRICT || !!OPTS.stripTracking;
  var LAZY_MEDIA = !!OPTS.lazyLoad;
  var NO_AUTOPLAY = !!OPTS.blockAutoplay;
  var WEBRTC = String(OPTS.webrtc || 'default');
  function isLocal(h){ return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1'; }
  function isThirdParty(h){
    h = h.toLowerCase();
    if (!h || h === PAGE_HOST) return false;
    if (PAGE_HOST && (h.slice(-PAGE_HOST.length - 1) === '.' + PAGE_HOST || PAGE_HOST.slice(-h.length - 1) === '.' + h)) return false;
    return true;
  }
  function hostBlocked(h){
    if (HOSTS.has(h)) return true;
    var parts = h.split('.');
    for (var i = 1; i < parts.length - 1; i++) { if (HOSTS.has(parts.slice(i).join('.'))) return true; }
    return false;
  }
  var BAD_PATH = /(^|[\/._-])(ads?|advert|advertising|adserver|adservice|adunits?|adview|pagead|doubleclick|analytics|telemetry|tracking|tracker|beacon|pixel|sponsor(ed)?|popunder|prebid|vast|vmap|preroll|adconsent|adsbygoogle)([\/._-]|$)/i;
  var SAME_HOST_AD = /(\/ads?\/|\/adserver|\/adservice|\/adunit|\/pagead|\/adview|\/analytics|\/telemetry|\/beacon|\/tracking|\/pixel|\/vast|\/vmap|\/preroll|\/gampad|\/adsystem|\/adservice|\/adrequest|\/adcall)/i;
  function blocked(raw){
    var u;
    try { u = new URL(String(raw), location.href); } catch (e) { return false; }
    if (!/^https?:$|^wss?:$/i.test(u.protocol)) return false;
    var h = (u.hostname || '').toLowerCase();
    if (isLocal(h)) return false;
    var third = isThirdParty(h);
    if (third) {
      if (CAGE) return true;
      if (STRICT || LEVEL >= 1) { if (hostBlocked(h)) return true; }
      if (LEVEL >= 2 && BAD_PATH.test(u.pathname + ' ' + u.search)) return true;
    } else if (!CAGE && LEVEL >= 2) {
      if (SAME_HOST_AD.test(u.pathname)) return true;
    }
    return false;
  }
  function logBlock(url, kind){
    try { window.dispatchEvent(new CustomEvent('grid-shield-block', { detail: { url: String(url), kind: kind } })); } catch (e) {}
  }
  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function(input, init){
      var u = '';
      try { u = typeof input === 'string' ? input : (input && input.url) ? input.url : String(input); } catch (e) {}
      if (u && blocked(u)) { logBlock(u, 'fetch'); return Promise.resolve(new Response(null, { status: 204, statusText: 'Blocked by Grid Shield' })); }
      return nativeFetch.apply(this, arguments);
    };
  }
  var xhrOpen = XMLHttpRequest.prototype.open;
  var xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url){
    this.__gridBlocked = blocked(url);
    if (this.__gridBlocked) logBlock(url, 'xhr');
    return xhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function(){
    if (this.__gridBlocked) {
      var self = this;
      setTimeout(function(){ try { self.abort(); } catch (e) {} }, 0);
      return;
    }
    return xhrSend.apply(this, arguments);
  };
  if (navigator.sendBeacon) {
    var nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function(url, data){
      if (blocked(url)) { logBlock(url, 'beacon'); return true; }
      return nativeBeacon(url, data);
    };
  }
  var NativeWS = window.WebSocket;
  if (NativeWS) {
    var GridWS = function(url, protocols){
      if (blocked(url)) { logBlock(url, 'websocket'); throw new Error('Blocked by Grid Shield'); }
      return protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
    };
    GridWS.prototype = NativeWS.prototype;
    try {
      Object.defineProperties(GridWS, { CONNECTING: { value: 0 }, OPEN: { value: 1 }, CLOSING: { value: 2 }, CLOSED: { value: 3 } });
      window.WebSocket = GridWS;
    } catch (e) {}
  }
  if (STRICT) {
    try {
      if (!document.querySelector('meta[name="referrer"]')) {
        var meta = document.createElement('meta');
        meta.name = 'referrer';
        meta.content = 'no-referrer';
        (document.head || document.documentElement).appendChild(meta);
      }
    } catch (e) {}
    try { Object.defineProperty(navigator, 'doNotTrack', { get: function(){ return '1'; } }); } catch (e) {}
  }
  if (STRIP_TRACKING) {
    try {
      var DROP_PARAMS = ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','utm_id','utm_reader','utm_name','fbclid','gclid','dclid','msclkid','mc_eid','mc_cid','igshid','yclid','_openstat','vero_id','wickedid','oly_anon_id','oly_enc_id','ref'];
      document.addEventListener('click', function(ev){
        var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
        if (!a) return;
        try {
          var u = new URL(a.href, location.href);
          var changed = false;
          for (var i = 0; i < DROP_PARAMS.length; i++) { if (u.searchParams.has(DROP_PARAMS[i])) { u.searchParams.delete(DROP_PARAMS[i]); changed = true; } }
          if (changed) a.href = u.toString();
        } catch (e) {}
      }, true);
    } catch (e) {}
  }
  if (FP_CANVAS) {
    try {
      var nativeToDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function(){
        try {
          var ctx = this.getContext('2d');
          if (ctx) {
            var w = Math.min(this.width, 24), h = Math.min(this.height, 24);
            if (w > 0 && h > 0) {
              var d = ctx.getImageData(0, 0, w, h);
              for (var i = 0; i < d.data.length; i += 4) { d.data[i] = (d.data[i] + ((i * 7 + 13) % 5) - 2) & 255; }
              ctx.putImageData(d, 0, 0);
            }
          }
        } catch (e) {}
        return nativeToDataURL.apply(this, arguments);
      };
    } catch (e) {}
  }
  if (FP_WEBGL) {
    try {
      var spoofGL = function(proto){
        if (!proto || !proto.getParameter || proto.__gridGL) return;
        var orig = proto.getParameter;
        proto.getParameter = function(param){
          if (param === 37445) return 'Grid Graphics';            // UNMASKED_VENDOR_WEBGL
          if (param === 37446) return 'Grid Integrated Renderer'; // UNMASKED_RENDERER_WEBGL
          if (param === 7936) return 'WebKit';
          if (param === 7937) return 'WebKit WebGL';
          return orig.apply(this, arguments);
        };
        proto.__gridGL = true;
      };
      spoofGL(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
      spoofGL(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
    } catch (e) {}
  }
  if (FP_AUDIO) {
    try {
      if (window.AudioBuffer && AudioBuffer.prototype && AudioBuffer.prototype.getChannelData) {
        var origChannel = AudioBuffer.prototype.getChannelData;
        AudioBuffer.prototype.getChannelData = function(){
          var data = origChannel.apply(this, arguments);
          try { for (var i = 0; i < Math.min(data.length, 64); i++) { data[i] = data[i] + (Math.random() - 0.5) * 1e-7; } } catch (e) {}
          return data;
        };
      }
      if (window.AnalyserNode && AnalyserNode.prototype && AnalyserNode.prototype.getFloatFrequencyData) {
        var origAnalyser = AnalyserNode.prototype.getFloatFrequencyData;
        AnalyserNode.prototype.getFloatFrequencyData = function(arr){
          origAnalyser.apply(this, arguments);
          try { for (var i = 0; i < Math.min(arr.length, 12); i++) { arr[i] = arr[i] + (Math.random() - 0.5) * 0.0001; } } catch (e) {}
        };
      }
    } catch (e) {}
  }
  if (FP_BATTERY) {
    try { Object.defineProperty(navigator, 'getBattery', { value: undefined, configurable: true }); } catch (e) {}
    try { if (window.BatteryManager) { delete window.BatteryManager; } } catch (e) {}
  }
  if (WEBRTC === 'disableAll') {
    try { window.RTCPeerConnection = undefined; window.webkitRTCPeerConnection = undefined; window.mozRTCPeerConnection = undefined; } catch (e) {}
  } else if (WEBRTC === 'disableUdp') {
    try {
      var OrigPC = window.RTCPeerConnection;
      if (OrigPC) {
        var GridPC = function(config, constraints){
          var cfg = Object.assign({}, config || {});
          cfg.iceTransportPolicy = 'relay';
          return new OrigPC(cfg, constraints);
        };
        GridPC.prototype = OrigPC.prototype;
        window.RTCPeerConnection = GridPC;
      }
    } catch (e) {}
  }
  if (LAZY_MEDIA || NO_AUTOPLAY) {
    try {
      if (NO_AUTOPLAY && window.HTMLMediaElement && HTMLMediaElement.prototype.play) {
        var nativePlay = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function(){
          var active = false;
          try { active = !!(navigator.userActivation && navigator.userActivation.isActive); } catch (e) {}
          if (!active) return Promise.reject(new DOMException('Autoplay blocked by Grid Shield', 'NotAllowedError'));
          return nativePlay.apply(this, arguments);
        };
      }
      var applyMedia = function(root){
        try {
          if (NO_AUTOPLAY) {
            if (root.matches && root.matches('video[autoplay], audio[autoplay]')) { root.autoplay = false; root.removeAttribute('autoplay'); try { root.pause(); } catch (e) {} }
            var vids = root.querySelectorAll ? root.querySelectorAll('video[autoplay], audio[autoplay]') : [];
            for (var i = 0; i < vids.length; i++) { vids[i].autoplay = false; vids[i].removeAttribute('autoplay'); try { vids[i].pause(); } catch (e) {} }
          }
          if (LAZY_MEDIA) {
            if (root.tagName === 'IMG' && !root.hasAttribute('loading') && !root.hasAttribute('data-grid-eager')) root.setAttribute('loading', 'lazy');
            var imgs = root.querySelectorAll ? root.querySelectorAll('img:not([loading])') : [];
            for (var j = 0; j < imgs.length; j++) imgs[j].setAttribute('loading', 'lazy');
          }
        } catch (e) {}
      };
      document.addEventListener('DOMContentLoaded', function(){
        applyMedia(document.documentElement);
        try {
          var mediaObs = new MutationObserver(function(muts){
            for (var i = 0; i < muts.length; i++) for (var j = 0; j < muts[i].addedNodes.length; j++) applyMedia(muts[i].addedNodes[j]);
          });
          mediaObs.observe(document.documentElement, { childList: true, subtree: true });
        } catch (e) {}
      }, { once: true });
    } catch (e) {}
  }
  var SELECTORS = [
    'iframe[src*="doubleclick"]','iframe[src*="googlesyndication"]','iframe[src*="adnxs"]','iframe[src*="amazon-adsystem"]','iframe[src*="criteo"]','iframe[src*="taboola"]','iframe[src*="outbrain"]',
    'ins.adsbygoogle','[id^="google_ads_iframe"]','[id^="div-gpt-ad"]','[id^="ad-slot"]','[id^="ad-banner"]','[data-ad-slot]','[data-ad-client]','[class*="ad-slot"]','[class*="adsbygoogle"]','[class*="sponsored-ad"]'
  ];
  function sweep(root){
    if (!root || root.nodeType !== 1) return;
    try { if (root.matches && root.matches(SELECTORS.join(','))) { root.style.setProperty('display', 'none', 'important'); } } catch (e) {}
    try {
      var found = root.querySelectorAll(SELECTORS.join(','));
      for (var i = 0; i < found.length; i++) found[i].style.setProperty('display', 'none', 'important');
    } catch (e) {}
  }
  function startSweep(){
    sweep(document.documentElement);
    try {
      var obs = new MutationObserver(function(muts){
        for (var i = 0; i < muts.length; i++) {
          var added = muts[i].addedNodes;
          for (var j = 0; j < added.length; j++) sweep(added[j]);
        }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startSweep, { once: true });
  } else {
    startSweep();
  }
})();"#;
    template
        .replace("__LEVEL__", &level.to_string())
        .replace("__HOSTS__", &hosts_json)
        .replace("__OPTS__", &opts_json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_pure_host_rules_only() {
        let text = "! comment\n||ads.example.com^\n||tracker.example.org^$third-party\n||bad.com/path^\n@@||ok.com^\n||UPPER.com^\n||cdn.example.net^\n";
        let hosts = parse_hosts(text);
        assert!(hosts.contains(&"ads.example.com".to_string()));
        assert!(hosts.contains(&"tracker.example.org".to_string()));
        assert!(!hosts.contains(&"bad.com".to_string()));
        assert!(!hosts.contains(&"ok.com".to_string()));
    }

    #[test]
    fn builds_engine_and_blocks_known_host() {
        let engine = make_engine(&[]).expect("engine");
        let req = Request::new("https://doubleclick.net/ad.js", "https://example.com/", "document").unwrap();
        assert!(engine.check_network_request(&req).matched);
        let ok = Request::new("https://example.com/", "https://example.com/", "document").unwrap();
        assert!(!engine.check_network_request(&ok).matched);
    }

    #[test]
    fn shield_script_contains_level_and_hosts() {
        let opts = ShieldOptions { strip_tracking: true, fp_canvas: true, fp_webgl: true, webrtc: "disableUdp".into(), ..ShieldOptions::default() };
        let script = build_shield_script(2, &["ads.example.com".to_string()], &opts);
        assert!(script.contains("var LEVEL = 2;"));
        assert!(script.contains("ads.example.com"));
        assert!(script.contains("\"stripTracking\":true"));
        assert!(script.contains("FP_WEBGL"));
        assert!(script.contains("disableUdp"));
        assert!(build_shield_script(0, &[], &ShieldOptions::default()).is_empty());
        // Media / fingerprint policies still apply at level 0 when explicitly enabled.
        assert!(!build_shield_script(0, &[], &opts).is_empty());
    }

    #[test]
    fn five_subscriptions_and_active_ids() {
        assert_eq!(FILTER_LISTS.len(), 5);
        let ids: Vec<&str> = FILTER_LISTS.iter().map(|l| l.0).collect();
        for id in ["easylist", "easyprivacy", "annoyances", "peterlowe", "urlhaus"] {
            assert!(ids.contains(&id));
        }
        let settings = config::Settings {
            filter_subscriptions: vec!["easylist".into(), "peterlowe".into()],
            custom_filter_urls: vec!["https://example.com/filters.txt".into()],
            ..config::Settings::default()
        };
        let (active, names) = active_ids(&settings);
        assert!(active.contains("easylist") && active.contains("peterlowe"));
        assert!(!active.contains("urlhaus"));
        let custom = custom_list_id("https://example.com/filters.txt");
        assert!(active.contains(&custom));
        assert_eq!(names.get(&custom).map(String::as_str), Some("Custom · example.com"));
    }

    #[test]
    fn shield_options_respect_settings() {
        let settings = config::Settings {
            strip_tracking: true,
            fp_webgl: true,
            lazy_load_media: true,
            webrtc_policy: "disableAll".into(),
            ..config::Settings::default()
        };
        let opts = ShieldOptions::from_settings(2, &settings);
        assert!(opts.strip_tracking);
        assert!(opts.fp_webgl);
        assert!(!opts.fp_canvas);
        assert!(opts.lazy_load && opts.block_autoplay);
        assert_eq!(opts.webrtc, "disableAll");
    }
}
