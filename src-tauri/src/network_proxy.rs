use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

use crate::config::{self, Settings};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkStatus {
    pub level: u8,
    pub next_hop: String,
    pub reachable: bool,
    pub kill_switch_engaged: bool,
    pub message: String,
    pub launch_args: String,
    pub restart_required: bool,
}

pub struct NetworkState {
    pub kill_switch_engaged: bool,
    pub reachable: bool,
    pub message: String,
    pub last_probe: Option<Instant>,
    pub last_probe_ok: bool,
    pub last_probe_endpoint: String,
    pub last_emitted: String,
}

impl Default for NetworkState {
    fn default() -> Self {
        Self {
            kill_switch_engaged: false,
            reachable: true,
            message: "Direct connection — system DNS and network.".into(),
            last_probe: None,
            last_probe_ok: true,
            last_probe_endpoint: String::new(),
            last_emitted: String::new(),
        }
    }
}

/// Evaluate routing health for the current settings.
/// `launch_args_snapshot` is the flag string WebView2 received at startup.
/// At proxy levels 2-4 the kill switch engages when the tunnel endpoint is missing
/// or stops answering and `killSwitchEnabled` is on.
pub fn evaluate(
    settings: &Settings,
    launch_args_snapshot: &str,
    net: &mut NetworkState,
    force_probe: bool,
) -> NetworkStatus {
    let level = settings.vpn_level;
    let args_now = config::launch_args(settings);
    let restart_required = args_now != launch_args_snapshot;
    let next_hop = config::next_hop_label(settings);

    match level {
        0 => {
            net.kill_switch_engaged = false;
            net.reachable = true;
            net.message = if restart_required {
                "Direct mode. Restart Grid to clear the startup routing flags.".into()
            } else {
                "Direct connection — system DNS and network.".into()
            };
        }
        1 => {
            net.kill_switch_engaged = false;
            net.reachable = true;
            net.message = if restart_required {
                "Encrypted DNS is configured. Restart Grid to apply the DoH startup flags.".into()
            } else {
                "Encrypted DNS (DoH) is active for browser webviews.".into()
            };
        }
        _ => {
            if let Some(endpoint) = config::proxy_endpoint(settings) {
                let due = net
                    .last_probe
                    .map(|t| t.elapsed() > Duration::from_secs(4))
                    .unwrap_or(true)
                    || net.last_probe_endpoint != endpoint;
                if force_probe || due {
                    let result = config::probe_proxy(&endpoint);
                    net.last_probe = Some(Instant::now());
                    net.last_probe_ok = result.is_ok();
                    net.last_probe_endpoint = endpoint.clone();
                    net.reachable = result.is_ok();
                    net.message = match result {
                        Ok(()) => format!("{endpoint} is reachable."),
                        Err(err) => format!("{endpoint} did not answer: {err}"),
                    };
                }
                if net.reachable {
                    net.kill_switch_engaged = false;
                    net.message = if restart_required {
                        format!(
                            "{next_hop} · endpoint answers. Restart Grid to apply the new routing flags."
                        )
                    } else {
                        format!("{next_hop} · tunnel endpoint answers. WebView2 routes through it.")
                    };
                } else if settings.kill_switch_enabled {
                    net.kill_switch_engaged = true;
                    net.message = format!(
                        "Kill switch engaged — {next_hop} is unreachable. Network access is blocked until the proxy returns."
                    );
                } else {
                    net.kill_switch_engaged = false;
                    net.message = format!(
                        "Warning: {next_hop} is not reachable and the kill switch is off. Pages may fail to load."
                    );
                }
            } else {
                net.reachable = false;
                if settings.kill_switch_enabled {
                    net.kill_switch_engaged = true;
                    net.message = "Kill switch engaged — no proxy endpoint is set. Open Settings → Routing and add a host and port (or pick level 4 for Tor on 127.0.0.1:9050).".into();
                } else {
                    net.kill_switch_engaged = false;
                    net.message = "No proxy endpoint set. Open Settings → Routing and add a host and port.".into();
                }
            }
        }
    }

    NetworkStatus {
        level,
        next_hop,
        reachable: net.reachable,
        kill_switch_engaged: net.kill_switch_engaged,
        message: net.message.clone(),
        launch_args: args_now,
        restart_required,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kill_switch_engages_for_level_3_without_proxy() {
        let settings = Settings { vpn_level: 3, proxy_url: String::new(), ..Settings::default() };
        let mut net = NetworkState::default();
        let status = evaluate(&settings, "", &mut net, true);
        // No endpoint configured at a proxy level: the kill switch treats the tunnel as down.
        assert!(!status.reachable);
        assert!(status.kill_switch_engaged);
        let off = Settings { kill_switch_enabled: false, ..settings.clone() };
        let status = evaluate(&off, "", &mut net, true);
        assert!(!status.kill_switch_engaged);
        settings_proxy_case();
    }

    fn settings_proxy_case() {
        // Port 1 on loopback is closed: probe fails quickly and the kill switch engages at level 3.
        let settings = Settings { vpn_level: 3, proxy_url: "socks5://127.0.0.1:1".into(), ..Settings::default() };
        let mut net = NetworkState::default();
        let status = evaluate(&settings, "", &mut net, true);
        assert!(!status.reachable);
        assert!(status.kill_switch_engaged);
        assert_eq!(status.level, 3);
    }

    #[test]
    fn direct_and_doh_never_engage_kill_switch() {
        let direct = Settings::default();
        let mut net = NetworkState::default();
        let s = evaluate(&direct, "", &mut net, true);
        assert!(s.reachable && !s.kill_switch_engaged && !s.restart_required);

        let doh = Settings { vpn_level: 1, ..Settings::default() };
        let s = evaluate(&doh, "", &mut net, true);
        assert!(s.reachable && !s.kill_switch_engaged && s.restart_required);
    }
}
