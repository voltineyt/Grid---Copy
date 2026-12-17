use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::RwLock;
use std::time::{Instant, SystemTime};

use crate::adblock::AdblockHandle;
use crate::config::{self, Settings};
use crate::network_proxy::NetworkState;
use crate::resource_limiter::LimiterState;

pub struct ScrollSyncState {
    pub busy: bool,
    pub started: Option<Instant>,
    pub round: u64,
    pub collected: HashMap<String, f64>,
    pub last: HashMap<String, f64>,
}

impl Default for ScrollSyncState {
    fn default() -> Self {
        Self {
            busy: false,
            started: None,
            round: 0,
            collected: HashMap::new(),
            last: HashMap::new(),
        }
    }
}

pub struct AppState {
    pub settings: RwLock<Settings>,
    /// Routing flags that WebView2 actually received at startup.
    pub launch_args: Mutex<String>,
    pub config_mtime: Mutex<Option<SystemTime>>,
    pub adblock: AdblockHandle,
    pub network: Mutex<NetworkState>,
    pub limiter: Mutex<LimiterState>,
    pub scroll: Mutex<ScrollSyncState>,
    pub data_lock: Mutex<()>,
}

impl AppState {
    pub fn new(app: tauri::AppHandle) -> Self {
        let settings = config::load_settings();
        let launch_args = config::launch_args(&settings);
        let config_mtime = std::fs::metadata(config::config_path())
            .ok()
            .and_then(|m| m.modified().ok());
        let adblock = AdblockHandle::new(app, &settings);
        Self {
            settings: RwLock::new(settings),
            launch_args: Mutex::new(launch_args),
            config_mtime: Mutex::new(config_mtime),
            adblock,
            network: Mutex::new(NetworkState::default()),
            limiter: Mutex::new(LimiterState::new()),
            scroll: Mutex::new(ScrollSyncState::default()),
            data_lock: Mutex::new(()),
        }
    }

    pub fn settings_snapshot(&self) -> Settings {
        self.settings.read().map(|s| s.clone()).unwrap_or_default()
    }
}
