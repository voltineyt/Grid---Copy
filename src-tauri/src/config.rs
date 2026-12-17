use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::time::Duration;

/// Default search engine for fresh installs and invalid saved values.
pub const DEFAULT_SEARCH_ENGINE: &str = "google";

/// Per-applet visibility toggles for the Busbar rail.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RailModules {
    pub notes: bool,
    pub downloads: bool,
    pub telemetry: bool,
    pub news: bool,
    pub bookmarks: bool,
    pub history: bool,
}

impl Default for RailModules {
    fn default() -> Self {
        Self {
            notes: true,
            downloads: true,
            telemetry: true,
            news: true,
            bookmarks: true,
            history: true,
        }
    }
}

/// User-editable settings, stored as camelCase TOML in ~/.grid/config.toml.
/// Covers the 10-category Settings Matrix: Appearance, Busbar, Tabs, Performance,
/// Shields, Routing, Mods, News/Reader, Search/Downloads, System.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    // 1. Appearance & Branding
    pub accent: String,
    pub custom_accent: String,
    pub surface: String,
    pub titlebar_style: String,
    pub corner_radius: u8,
    pub density: String,
    pub brand_name: String,
    pub brand_badge: String,
    pub brand_pulse: bool,
    pub ui_font: String,
    pub mono_font: String,
    pub ui_zoom: u16,
    pub reduce_motion: bool,
    pub tab_shape: String,
    pub glass_panels: bool,

    // 2. The Busbar
    pub rail_position: String,
    pub rail_behavior: String,
    pub default_pin_mode: String,
    pub panel_width: u16,
    pub remember_panel_widths: bool,
    pub badge_scanner: bool,
    pub rail_hibernate_sec: u16,
    pub rail_modules: RailModules,

    // 3. Tabs, Islands & Workspaces
    pub tab_strip_position: String,
    pub tab_islands_mode: String,
    pub auto_collapse_sec: u16,
    pub group_rules: Vec<String>,
    pub tab_close_behavior: String,
    pub tab_hover_preview: bool,
    pub new_tab_mode: String,
    pub new_tab_url: String,
    pub duplicate_guard: bool,
    pub auto_group: bool,
    pub sync_scroll: bool,

    // 4. DDR3 Performance & Resource Limiters
    pub ram_cap_mb: u64,
    pub ram_limit_enabled: bool,
    pub ram_action: String,
    pub cpu_cap_pct: u8,
    pub cpu_limit_enabled: bool,
    pub background_priority: String,
    pub max_tabs: u16,
    pub tab_overflow: String,
    pub sleep_after_sec: u32,
    pub sleep_whitelist: Vec<String>,
    pub hardware_acceleration: bool,
    pub lazy_load_media: bool,

    // 5. Shields, Ad Blocker & Privacy
    pub adblock_level: u8,
    pub site_shield_rules: Vec<String>,
    pub filter_subscriptions: Vec<String>,
    pub custom_filter_urls: Vec<String>,
    pub filter_update_hours: u16,
    pub strip_tracking: bool,
    pub fp_canvas: bool,
    pub fp_webgl: bool,
    pub fp_audio: bool,
    pub fp_battery: bool,
    pub https_only: bool,
    pub clear_on_exit_cookies: bool,
    pub clear_on_exit_cache: bool,
    pub clear_on_exit_history: bool,
    pub clear_on_exit_localstorage: bool,
    pub clear_on_exit_downloads: bool,

    // 6. VPN Levels & Network Routing
    pub vpn_level: u8,
    pub dns_provider: String,
    pub next_dns_id: String,
    pub custom_doh_url: String,
    pub proxy_protocol: String,
    pub proxy_host: String,
    pub proxy_port: u16,
    pub proxy_user: String,
    pub proxy_pass: String,
    /// Legacy single-string endpoint; kept so older configs and shortcuts still work.
    pub proxy_url: String,
    pub kill_switch_enabled: bool,
    pub webrtc_policy: String,
    pub user_agent_preset: String,
    pub custom_user_agent: String,

    // 7. Mods & Theme Studio
    pub folder_mods_enabled: bool,
    pub disabled_mods: Vec<String>,
    pub sound_effects: bool,
    pub sound_volume: u8,
    pub sound_on_open: bool,
    pub sound_on_close: bool,
    pub sound_on_block: bool,

    // 8. News Engine & Reader
    pub custom_feeds: Vec<String>,
    pub hidden_news_feeds: Vec<String>,
    pub reader_font_size: u8,
    pub reader_theme: String,

    // 9. Search & Shortcuts (search engine used by the Busbar omnibox)
    pub search_engine: String,

    // 10. System & Storage
    pub start_url: String,
    pub confirm_close_all: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            accent: "cyan".into(),
            custom_accent: String::new(),
            surface: "slate".into(),
            titlebar_style: "integrated".into(),
            corner_radius: 6,
            density: "standard".into(),
            brand_name: "GRID".into(),
            brand_badge: "PHASE 1".into(),
            brand_pulse: true,
            ui_font: String::new(),
            mono_font: String::new(),
            ui_zoom: 100,
            reduce_motion: false,
            tab_shape: "default".into(),
            glass_panels: false,

            rail_position: "left".into(),
            rail_behavior: "always".into(),
            default_pin_mode: "panel".into(),
            panel_width: 420,
            remember_panel_widths: true,
            badge_scanner: true,
            rail_hibernate_sec: 60,
            rail_modules: RailModules::default(),

            tab_strip_position: "top".into(),
            tab_islands_mode: "auto".into(),
            auto_collapse_sec: 0,
            group_rules: vec![
                "*.github.com -> Dev".into(),
                "*youtube.com* -> Media".into(),
                "*.reddit.com -> Reddit".into(),
            ],
            tab_close_behavior: "next".into(),
            tab_hover_preview: true,
            new_tab_mode: "dashboard".into(),
            new_tab_url: String::new(),
            duplicate_guard: true,
            auto_group: true,
            sync_scroll: false,

            ram_cap_mb: 2048,
            ram_limit_enabled: true,
            ram_action: "hibernate".into(),
            cpu_cap_pct: 60,
            cpu_limit_enabled: false,
            background_priority: "belowNormal".into(),
            max_tabs: 12,
            tab_overflow: "hibernate".into(),
            sleep_after_sec: 900,
            sleep_whitelist: vec![
                "youtube.com".into(),
                "discord.com".into(),
                "localhost".into(),
                "127.0.0.1".into(),
            ],
            hardware_acceleration: true,
            lazy_load_media: true,

            adblock_level: 2,
            site_shield_rules: Vec::new(),
            filter_subscriptions: vec!["easylist".into(), "easyprivacy".into(), "annoyances".into()],
            custom_filter_urls: Vec::new(),
            filter_update_hours: 24,
            strip_tracking: true,
            fp_canvas: false,
            fp_webgl: false,
            fp_audio: false,
            fp_battery: false,
            https_only: false,
            clear_on_exit_cookies: false,
            clear_on_exit_cache: false,
            clear_on_exit_history: false,
            clear_on_exit_localstorage: false,
            clear_on_exit_downloads: false,

            vpn_level: 0,
            dns_provider: "cloudflare".into(),
            next_dns_id: String::new(),
            custom_doh_url: String::new(),
            proxy_protocol: "socks5".into(),
            proxy_host: String::new(),
            proxy_port: 1080,
            proxy_user: String::new(),
            proxy_pass: String::new(),
            proxy_url: String::new(),
            kill_switch_enabled: true,
            webrtc_policy: "default".into(),
            user_agent_preset: "native".into(),
            custom_user_agent: String::new(),

            folder_mods_enabled: true,
            disabled_mods: Vec::new(),
            sound_effects: true,
            sound_volume: 35,
            sound_on_open: true,
            sound_on_close: true,
            sound_on_block: true,

            custom_feeds: Vec::new(),
            hidden_news_feeds: Vec::new(),
            reader_font_size: 17,
            reader_theme: "dark".into(),

            search_engine: DEFAULT_SEARCH_ENGINE.into(),

            start_url: "grid://home".into(),
            confirm_close_all: false,
        }
    }
}

fn dedupe_clean(items: Vec<String>, transform: impl Fn(&str) -> Option<String>, max: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .filter_map(|raw| transform(raw.trim()))
        .filter(|v| seen.insert(v.clone()))
        .take(max)
        .collect()
}

fn clean_text_arg(raw: &str, max: usize) -> String {
    raw.chars().filter(|c| !c.is_control()).take(max).collect()
}

impl Settings {
    /// Clamp values from disk or the UI into safe ranges.
    pub fn sanitized(mut self) -> Self {
        self.adblock_level = self.adblock_level.min(4);
        self.vpn_level = self.vpn_level.min(4);
        self.ram_cap_mb = self.ram_cap_mb.clamp(512, 16_384);
        self.cpu_cap_pct = self.cpu_cap_pct.clamp(10, 100);
        self.max_tabs = self.max_tabs.clamp(5, 100);
        self.corner_radius = self.corner_radius.min(14);
        self.ui_zoom = self.ui_zoom.clamp(80, 150);
        self.panel_width = self.panel_width.clamp(320, 800);
        self.reader_font_size = self.reader_font_size.clamp(14, 24);
        self.sound_volume = self.sound_volume.min(100);

        if !matches!(self.accent.as_str(), "cyan" | "amber" | "emerald" | "violet" | "rose") {
            self.accent = "cyan".into();
        }
        self.custom_accent = normalize_hex(&self.custom_accent).unwrap_or_default();
        if !matches!(self.surface.as_str(), "oled" | "slate" | "steel" | "light") {
            self.surface = "slate".into();
        }
        if !matches!(self.titlebar_style.as_str(), "integrated" | "native" | "zen") {
            self.titlebar_style = "integrated".into();
        }
        if !matches!(self.density.as_str(), "compact" | "standard" | "spacious") {
            self.density = "standard".into();
        }
        if !matches!(self.tab_shape.as_str(), "default" | "pill" | "trapezoid") {
            self.tab_shape = "default".into();
        }
        self.brand_name = clean_text_arg(self.brand_name.trim(), 24);
        if self.brand_name.is_empty() {
            self.brand_name = "GRID".into();
        }
        self.brand_badge = clean_text_arg(self.brand_badge.trim(), 18);
        self.ui_font = clean_text_arg(self.ui_font.trim(), 80);
        self.mono_font = clean_text_arg(self.mono_font.trim(), 80);

        if !matches!(self.rail_position.as_str(), "left" | "right") {
            self.rail_position = "left".into();
        }
        if !matches!(self.rail_behavior.as_str(), "always" | "expanded" | "autohide") {
            self.rail_behavior = "always".into();
        }
        if !matches!(self.default_pin_mode.as_str(), "panel" | "tab") {
            self.default_pin_mode = "panel".into();
        }
        if !(0..=600).contains(&self.rail_hibernate_sec) {
            self.rail_hibernate_sec = 60;
        }

        if !matches!(self.tab_strip_position.as_str(), "top" | "bottom" | "vertical") {
            self.tab_strip_position = "top".into();
        }
        if !matches!(self.tab_islands_mode.as_str(), "auto" | "manual" | "disabled") {
            self.tab_islands_mode = "auto".into();
        }
        if !matches!(self.auto_collapse_sec, 0 | 15 | 30 | 60) {
            self.auto_collapse_sec = 0;
        }
        self.group_rules = dedupe_clean(
            self.group_rules,
            |s| {
                let line = clean_text_arg(s, 120);
                if line.contains("->") || line.contains('=') { Some(line) } else { None }
            },
            40,
        );
        if !matches!(self.tab_close_behavior.as_str(), "next" | "prev" | "last") {
            self.tab_close_behavior = "next".into();
        }
        if !matches!(self.new_tab_mode.as_str(), "dashboard" | "blank" | "custom") {
            self.new_tab_mode = "dashboard".into();
        }
        self.new_tab_url = clean_text_arg(self.new_tab_url.trim(), 500);
        if self.new_tab_mode == "custom" && self.new_tab_url.is_empty() {
            self.new_tab_mode = "dashboard".into();
        }

        if !matches!(self.tab_overflow.as_str(), "hibernate" | "pocket" | "block") {
            self.tab_overflow = "hibernate".into();
        }
        if !matches!(self.ram_action.as_str(), "hibernate" | "throttleMedia" | "strict") {
            self.ram_action = "hibernate".into();
        }
        if !matches!(self.background_priority.as_str(), "normal" | "belowNormal" | "low") {
            self.background_priority = "belowNormal".into();
        }
        if !matches!(self.sleep_after_sec, 0 | 30 | 60 | 300 | 900 | 1800 | 3600) {
            self.sleep_after_sec = 900;
        }
        self.sleep_whitelist = dedupe_clean(
            self.sleep_whitelist,
            |w| {
                let clean = w
                    .to_lowercase()
                    .trim_start_matches("https://")
                    .trim_start_matches("http://")
                    .split('/')
                    .next()
                    .unwrap_or("")
                    .trim_start_matches("www.")
                    .to_string();
                if clean.is_empty() || clean.contains(char::is_whitespace) { None } else { Some(clean) }
            },
            128,
        );

        self.site_shield_rules = dedupe_clean(
            self.site_shield_rules,
            |raw| {
                let line = raw.replace("->", "=");
                let (host, level) = line.split_once('=')?;
                let host = host
                    .trim()
                    .to_lowercase()
                    .trim_start_matches("https://")
                    .trim_start_matches("http://")
                    .trim_start_matches("www.")
                    .trim_end_matches('/')
                    .to_string();
                let lvl: u8 = level.trim().parse().ok()?;
                if host.is_empty() || lvl > 4 || host.contains(char::is_whitespace) {
                    None
                } else {
                    Some(format!("{host}={lvl}"))
                }
            },
            200,
        );
        let allowed_lists = ["easylist", "easyprivacy", "annoyances", "peterlowe", "urlhaus"];
        self.filter_subscriptions = dedupe_clean(
            self.filter_subscriptions,
            |id| {
                let lower = id.to_lowercase();
                if allowed_lists.contains(&lower.as_str()) { Some(lower) } else { None }
            },
            8,
        );
        self.custom_filter_urls = dedupe_clean(
            self.custom_filter_urls,
            |raw| {
                let u = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
                if u.starts_with("https://") || u.starts_with("http://") { Some(clean_text_arg(&u, 400)) } else { None }
            },
            20,
        );
        if !matches!(self.filter_update_hours, 0 | 24 | 168) {
            self.filter_update_hours = 24;
        }

        if !matches!(
            self.dns_provider.as_str(),
            "system" | "cloudflare" | "quad9" | "mullvad" | "nextdns" | "custom"
        ) {
            self.dns_provider = "cloudflare".into();
        }
        self.next_dns_id = clean_text_arg(self.next_dns_id.trim(), 64);
        self.custom_doh_url = clean_text_arg(self.custom_doh_url.trim(), 300);
        if !matches!(self.proxy_protocol.as_str(), "socks5" | "http" | "https") {
            self.proxy_protocol = "socks5".into();
        }
        self.proxy_host = clean_text_arg(
            self.proxy_host
                .trim()
                .trim_start_matches("socks5://")
                .trim_start_matches("http://")
                .trim_start_matches("https://")
                .trim_end_matches('/'),
            120,
        );
        if self.proxy_port == 0 {
            self.proxy_port = 1080;
        }
        self.proxy_user = clean_text_arg(self.proxy_user.trim(), 80);
        self.proxy_pass = clean_text_arg(self.proxy_pass.trim(), 120);
        self.proxy_url = clean_text_arg(self.proxy_url.trim(), 300);
        if !matches!(self.webrtc_policy.as_str(), "default" | "disableUdp" | "disableAll") {
            self.webrtc_policy = "default".into();
        }
        if !matches!(
            self.user_agent_preset.as_str(),
            "native" | "chromeWin" | "firefoxLinux" | "ios" | "android" | "custom"
        ) {
            self.user_agent_preset = "native".into();
        }
        self.custom_user_agent = clean_text_arg(self.custom_user_agent.trim(), 300);

        self.disabled_mods = dedupe_clean(
            self.disabled_mods,
            |id| {
                let clean: String = id
                    .trim()
                    .to_lowercase()
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                    .take(60)
                    .collect();
                if clean.is_empty() { None } else { Some(clean) }
            },
            100,
        );
        self.custom_feeds = dedupe_clean(
            self.custom_feeds,
            |raw| {
                let t = clean_text_arg(raw.trim(), 400);
                if t.is_empty() {
                    None
                } else if t.contains("://") {
                    Some(t)
                } else {
                    Some(format!("https://{t}"))
                }
            },
            30,
        );
        self.hidden_news_feeds = dedupe_clean(
            self.hidden_news_feeds,
            |id| {
                let lower = id.trim().to_lowercase();
                if ["twir", "lobsters", "hn", "rust", "ars", "bleeping", "verge"].contains(&lower.as_str()) {
                    Some(lower)
                } else {
                    None
                }
            },
            7,
        );
        if !matches!(self.reader_theme.as_str(), "dark" | "sepia" | "light") {
            self.reader_theme = "dark".into();
        }
        if !matches!(self.search_engine.as_str(), "duckduckgo" | "google" | "bing" | "brave" | "startpage") {
            self.search_engine = DEFAULT_SEARCH_ENGINE.into();
        }
        self.start_url = clean_text_arg(self.start_url.trim(), 500);
        if self.start_url.is_empty() {
            self.start_url = "grid://home".into();
        }
        self
    }

    /// Effective Shield level for a host, honouring per-site overrides like `example.com=0`.
    pub fn shield_level_for(&self, host: &str) -> u8 {
        let host = host.to_lowercase();
        let host = host.trim_start_matches("www.");
        if host.is_empty() {
            return self.adblock_level;
        }
        for rule in &self.site_shield_rules {
            if let Some((rule_host, level)) = rule.split_once('=') {
                if let Ok(lvl) = level.parse::<u8>() {
                    let h = rule_host.trim();
                    let matched = host == h
                        || host.ends_with(&format!(".{h}"))
                        || (h.starts_with("*.") && (host == &h[2..] || host.ends_with(&format!(".{}", &h[2..]))));
                    if matched {
                        return lvl.min(4);
                    }
                }
            }
        }
        self.adblock_level
    }
}

pub fn normalize_hex(raw: &str) -> Option<String> {
    let s = raw.trim().trim_start_matches('#');
    if s.len() == 3 && s.chars().all(|c| c.is_ascii_hexdigit()) {
        let mut out = String::from("#");
        for c in s.chars() {
            out.push(c);
            out.push(c);
        }
        Some(out.to_uppercase())
    } else if s.len() == 6 && s.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(format!("#{}", s.to_uppercase()))
    } else {
        None
    }
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn grid_dir() -> PathBuf {
    home_dir().join(".grid")
}

pub fn config_path() -> PathBuf {
    grid_dir().join("config.toml")
}

pub fn workspace_path() -> PathBuf {
    grid_dir().join("workspace.json")
}

pub fn notes_path() -> PathBuf {
    grid_dir().join("notes.md")
}

pub fn mods_css_path() -> PathBuf {
    grid_dir().join("mods.css")
}

pub fn mods_js_path() -> PathBuf {
    grid_dir().join("mods.js")
}

pub fn mods_dir() -> PathBuf {
    grid_dir().join("mods")
}

pub fn lists_dir() -> PathBuf {
    grid_dir().join("lists")
}

pub fn downloads_dir() -> PathBuf {
    grid_dir().join("downloads")
}

fn ensure_grid_dir() {
    let _ = fs::create_dir_all(grid_dir());
}

pub fn load_settings() -> Settings {
    ensure_grid_dir();
    let path = config_path();
    if path.exists() {
        match fs::read_to_string(&path) {
            Ok(text) => match toml::from_str::<Settings>(&text) {
                Ok(s) => return s.sanitized(),
                Err(err) => eprintln!("[grid] config.toml is not valid ({err}); using defaults"),
            },
            Err(err) => eprintln!("[grid] cannot read config.toml ({err})"),
        }
    }
    let defaults = Settings::default();
    if !path.exists() {
        let _ = save_settings(&defaults);
    }
    defaults
}

pub fn save_settings(settings: &Settings) -> Result<Settings, String> {
    ensure_grid_dir();
    let clean = settings.clone().sanitized();
    let text = toml::to_string_pretty(&clean).map_err(|e| format!("Could not serialize config: {e}"))?;
    let header = "# GRID configuration — edit in Notepad or VS Code, Grid reloads changes live.\n# 10 categories: appearance, busbar, tabs, performance, shields, routing, mods, news, search, system.\n\n";
    fs::write(config_path(), format!("{header}{text}")).map_err(|e| format!("Could not write config.toml: {e}"))?;
    Ok(clean)
}

/// Strict read used by the live config watcher: returns None on parse errors so a
/// half-written file never overwrites the running settings.
pub fn read_settings_file() -> Option<Settings> {
    let text = fs::read_to_string(config_path()).ok()?;
    match toml::from_str::<Settings>(&text) {
        Ok(s) => Some(s.sanitized()),
        Err(err) => {
            eprintln!("[grid] config.toml reload failed ({err}); keeping previous settings");
            None
        }
    }
}

/// Normalize a proxy endpoint string, prepending socks5:// when no scheme is given.
pub fn normalize_proxy(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("socks5://{trimmed}")
    };
    Some(with_scheme.trim_end_matches('/').to_string())
}

fn structured_proxy(settings: &Settings) -> Option<String> {
    let host = settings.proxy_host.trim();
    if host.is_empty() {
        return None;
    }
    let scheme = settings.proxy_protocol.as_str();
    let auth = if settings.proxy_user.is_empty() {
        String::new()
    } else {
        format!("{}:{}@", settings.proxy_user, settings.proxy_pass)
    };
    Some(format!("{scheme}://{auth}{host}:{}", settings.proxy_port))
}

/// Resolve the next hop for the selected routing level.
pub fn proxy_endpoint(settings: &Settings) -> Option<String> {
    match settings.vpn_level {
        2 | 3 => structured_proxy(settings).or_else(|| normalize_proxy(&settings.proxy_url)),
        4 => structured_proxy(settings)
            .or_else(|| normalize_proxy(&settings.proxy_url))
            .or_else(|| Some("socks5://127.0.0.1:9050".to_string())),
        _ => None,
    }
}

pub fn doh_template(settings: &Settings) -> Option<String> {
    match settings.dns_provider.as_str() {
        "system" => None,
        "quad9" => Some("https://dns.quad9.net/dns-query".into()),
        "mullvad" => Some("https://dns.mullvad.net/dns-query".into()),
        "custom" => {
            let raw = settings.custom_doh_url.trim();
            if raw.starts_with("https://") {
                Some(raw.to_string())
            } else {
                None
            }
        }
        "nextdns" => {
            let id = settings.next_dns_id.trim();
            if id.is_empty() {
                Some("https://dns.nextdns.io".into())
            } else {
                Some(format!("https://dns.nextdns.io/{id}"))
            }
        }
        _ => Some("https://cloudflare-dns.com/dns-query".into()),
    }
}

/// WebView2 launch flags for the selected routing level.
/// Empty string = direct. Hardware acceleration and WebRTC policy add flags too.
pub fn launch_args(settings: &Settings) -> String {
    let mut args: Vec<String> = Vec::new();
    if !settings.hardware_acceleration {
        args.push("--disable-gpu".into());
    }
    match settings.vpn_level {
        0 => {}
        1 => {
            if let Some(template) = doh_template(settings) {
                args.push("--enable-features=DnsOverHttps".into());
                args.push("--dns-over-https-mode=secure".into());
                args.push(format!("--dns-over-https-templates={template}"));
            }
        }
        2..=4 => {
            if let Some(proxy) = proxy_endpoint(settings) {
                args.push(format!("--proxy-server={proxy}"));
            }
        }
        _ => {}
    }
    if matches!(settings.webrtc_policy.as_str(), "disableUdp" | "disableAll") {
        args.push("--force-webrtc-ip-handling-policy=disable_non_proxied_udp".into());
    }
    args.join(" ")
}

/// Human-readable next hop for the UI and network monitor.
pub fn next_hop_label(settings: &Settings) -> String {
    match settings.vpn_level {
        0 => "Direct / system DNS".into(),
        1 => match settings.dns_provider.as_str() {
            "system" => "System DNS (no DoH)".into(),
            "quad9" => "DoH · Quad9 (9.9.9.9)".into(),
            "mullvad" => "DoH · Mullvad".into(),
            "nextdns" => format!(
                "DoH · NextDNS ({})",
                if settings.next_dns_id.is_empty() { "no ID set" } else { &settings.next_dns_id }
            ),
            "custom" => {
                if settings.custom_doh_url.is_empty() {
                    "DoH · Custom URL not set".into()
                } else {
                    format!("DoH · {}", settings.custom_doh_url)
                }
            }
            _ => "DoH · Cloudflare (1.1.1.1)".into(),
        },
        2..=4 => match proxy_endpoint(settings) {
            Some(proxy) => match settings.vpn_level {
                4 => format!("Tor / multi-hop · {proxy}"),
                3 => format!("Full tunnel · {proxy}"),
                _ => format!("App proxy · {proxy}"),
            },
            None => "Proxy selected — no endpoint set".into(),
        },
        _ => "Direct / system DNS".into(),
    }
}

/* ------------------------------------------------------------------ */
/* Clear-on-exit                                                       */
/* ------------------------------------------------------------------ */

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ExitMarker {
    cookies: bool,
    cache: bool,
    local_storage: bool,
}

fn exit_marker_path() -> PathBuf {
    grid_dir().join("exit-cleanup.toml")
}

/// Remember which browsing data to wipe on the next start (WebView2 locks its
/// profile while running, so cookies/cache/localStorage are cleared at boot).
pub fn write_exit_marker(settings: &Settings) -> Result<(), String> {
    ensure_grid_dir();
    let marker = ExitMarker {
        cookies: settings.clear_on_exit_cookies,
        cache: settings.clear_on_exit_cache,
        local_storage: settings.clear_on_exit_localstorage,
    };
    let text = toml::to_string(&marker).map_err(|e| format!("Could not encode exit cleanup: {e}"))?;
    fs::write(exit_marker_path(), text).map_err(|e| format!("Could not write exit cleanup marker: {e}"))
}

fn webview_profile_dir() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?;
    let mut candidates = vec![
        local.join("dev.grid.browser").join("EBWebView").join("Default"),
        local.join("dev.grid.browser").join("Default"),
    ];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("EBWebView").join("Default"));
        }
    }
    candidates.into_iter().find(|p| p.exists())
}

/// Runs before WebView2 starts. Deletes the profile folders selected for clear-on-exit.
pub fn apply_exit_cleanup_at_startup() {
    let path = exit_marker_path();
    let Ok(text) = fs::read_to_string(&path) else {
        return;
    };
    let marker: ExitMarker = toml::from_str(&text).unwrap_or_default();
    let _ = fs::remove_file(&path);
    if !(marker.cookies || marker.cache || marker.local_storage) {
        return;
    }
    let Some(profile) = webview_profile_dir() else {
        return;
    };
    let mut targets: Vec<PathBuf> = Vec::new();
    if marker.cookies {
        targets.push(profile.join("Network").join("Cookies"));
        targets.push(profile.join("Network").join("Cookies-journal"));
        targets.push(profile.join("Cookies"));
        targets.push(profile.join("Cookies-journal"));
    }
    if marker.cache {
        targets.push(profile.join("Cache"));
        targets.push(profile.join("Code Cache"));
        targets.push(profile.join("GPUCache"));
        targets.push(profile.join("Service Worker").join("CacheStorage"));
    }
    if marker.local_storage {
        targets.push(profile.join("Local Storage"));
        targets.push(profile.join("Session Storage"));
    }
    for target in targets {
        if target.is_dir() {
            let _ = fs::remove_dir_all(&target);
        } else if target.is_file() {
            let _ = fs::remove_file(&target);
        }
    }
}

/// Apply routing flags to WebView2 before Tauri builds any webview.
/// Must run before the Tauri builder starts. Also applies pending "clear on exit" cleanup.
pub fn prepare_webview_environment() {
    apply_exit_cleanup_at_startup();
    if !cfg!(windows) {
        return;
    }
    let settings = load_settings();
    let args = launch_args(&settings);
    if args.is_empty() {
        return;
    }
    let merged = match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        Ok(existing) if !existing.trim().is_empty() => format!("{existing} {args}"),
        _ => args,
    };
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
}

/// Quick TCP reachability probe for the configured proxy endpoint.
pub fn probe_proxy(endpoint: &str) -> Result<(), String> {
    let url = url::Url::parse(endpoint).map_err(|e| format!("Invalid proxy URL: {e}"))?;
    let host = url.host_str().ok_or_else(|| "Proxy URL has no host".to_string())?;
    let default_port = match url.scheme() {
        "https" => 443,
        "http" => 8080,
        _ => 1080,
    };
    let port = url.port().unwrap_or(default_port);
    let target = format!("{host}:{port}");
    let addrs: Vec<SocketAddr> = target
        .to_socket_addrs()
        .map_err(|e| format!("Cannot resolve {target}: {e}"))?
        .collect();
    if addrs.is_empty() {
        return Err(format!("Cannot resolve {target}"));
    }
    let mut last_err = String::new();
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, Duration::from_millis(900)) {
            Ok(_) => return Ok(()),
            Err(e) => last_err = e.to_string(),
        }
    }
    Err(format!("{target} did not answer ({last_err})"))
}

/// Resolve the User-Agent override for browser webviews.
pub fn user_agent(settings: &Settings) -> Option<String> {
    match settings.user_agent_preset.as_str() {
        "chromeWin" => Some(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                .into(),
        ),
        "firefoxLinux" => Some("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0".into()),
        "ios" => Some(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
                .into(),
        ),
        "android" => Some(
            "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
                .into(),
        ),
        "custom" => {
            if settings.custom_user_agent.is_empty() {
                None
            } else {
                Some(settings.custom_user_agent.clone())
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_and_builds_launch_args() {
        let mut s = Settings::default();
        s.adblock_level = 9;
        s.sleep_whitelist = vec!["https://www.YouTube.com/feed".into(), "YouTube.com".into(), "  ".into()];
        let clean = s.sanitized();
        assert_eq!(clean.adblock_level, 4);
        assert_eq!(clean.sleep_whitelist, vec!["youtube.com"]);

        let mut doh = Settings { vpn_level: 1, ..Settings::default() };
        assert!(launch_args(&doh).contains("dns-over-https-templates"));
        doh.dns_provider = "nextdns".into();
        doh.next_dns_id = "abc".into();
        assert!(launch_args(&doh).contains("https://dns.nextdns.io/abc"));

        let tor = Settings { vpn_level: 4, ..Settings::default() };
        assert_eq!(proxy_endpoint(&tor).as_deref(), Some("socks5://127.0.0.1:9050"));
        assert_eq!(launch_args(&tor), "--proxy-server=socks5://127.0.0.1:9050");

        let structured = Settings {
            vpn_level: 2,
            proxy_protocol: "http".into(),
            proxy_host: "10.0.0.2".into(),
            proxy_port: 8080,
            ..Settings::default()
        };
        assert_eq!(proxy_endpoint(&structured).as_deref(), Some("http://10.0.0.2:8080"));
    }

    #[test]
    fn sanitizes_matrix_fields() {
        let s = Settings {
            custom_accent: "#0f8".into(),
            corner_radius: 99,
            ram_cap_mb: 99_999,
            max_tabs: 2,
            sleep_after_sec: 44,
            site_shield_rules: vec!["https://www.Example.com/=0".into(), "bad".into()],
            filter_subscriptions: vec!["easylist".into(), "easylist".into(), "bogus".into()],
            reader_font_size: 40,
            proxy_host: "socks5://127.0.0.1/".into(),
            ..Settings::default()
        }
        .sanitized();
        assert_eq!(s.custom_accent, "#00FF88");
        assert_eq!(s.corner_radius, 14);
        assert_eq!(s.ram_cap_mb, 16_384);
        assert_eq!(s.max_tabs, 5);
        assert_eq!(s.sleep_after_sec, 900);
        assert_eq!(s.site_shield_rules, vec!["example.com=0"]);
        assert_eq!(s.filter_subscriptions, vec!["easylist"]);
        assert_eq!(s.reader_font_size, 24);
        assert_eq!(s.proxy_host, "127.0.0.1");
        assert_eq!(s.shield_level_for("sub.example.com"), 0);
        assert_eq!(s.shield_level_for("other.com"), 2);
    }

    #[test]
    fn defaults_search_engine_to_google() {
        let mut s = Settings::default();
        assert_eq!(s.search_engine, "google");
        s.search_engine = "unknown".into();
        assert_eq!(s.sanitized().search_engine, "google");
        let duck = Settings { search_engine: "duckduckgo".into(), ..Settings::default() };
        assert_eq!(duck.sanitized().search_engine, "duckduckgo");
        let missing: Settings = toml::from_str("").unwrap();
        assert_eq!(missing.search_engine, "google");
        let saved: Settings = toml::from_str("searchEngine = \"duckduckgo\"").unwrap();
        assert_eq!(saved.search_engine, "duckduckgo");
    }

    #[test]
    fn hardware_webrtc_and_dns_flags() {
        let s = Settings {
            hardware_acceleration: false,
            webrtc_policy: "disableAll".into(),
            vpn_level: 1,
            dns_provider: "mullvad".into(),
            ..Settings::default()
        };
        let args = launch_args(&s);
        assert!(args.contains("--disable-gpu"));
        assert!(args.contains("webrtc"));
        assert!(args.contains("https://dns.mullvad.net/dns-query"));

        let sys = Settings { vpn_level: 1, dns_provider: "system".into(), ..Settings::default() };
        assert_eq!(launch_args(&sys), "");
    }
}
