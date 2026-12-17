use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{Pid, ProcessesToUpdate, System};

use crate::config::Settings;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySnapshot {
    pub ram_used_mb: u64,
    pub ram_cap_mb: u64,
    pub ram_limit_enabled: bool,
    pub ram_percent: u8,
    pub cpu_percent: f32,
    pub cpu_cap_pct: u8,
    pub cpu_limit_enabled: bool,
    pub system_ram_used_mb: u64,
    pub system_ram_total_mb: u64,
    pub logical_cpus: usize,
    pub child_processes: usize,
    pub webviews: usize,
    pub trimmed_count: u64,
    pub timestamp: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Priority {
    Normal = 0,
    BelowNormal = 1,
    Idle = 2,
}

static MANUAL_TRIM_COUNT: AtomicU64 = AtomicU64::new(0);

pub struct LimiterState {
    sys: System,
    pid: Pid,
    logical_cpus: usize,
    last_tree: Vec<u32>,
    last_priority: HashMap<u32, Priority>,
    trimmed_count: u64,
    last_trim: Option<Instant>,
}

impl LimiterState {
    pub fn new() -> Self {
        let mut sys = System::new();
        sys.refresh_memory();
        let logical_cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
        Self {
            sys,
            pid: Pid::from_u32(std::process::id()),
            logical_cpus,
            last_tree: vec![std::process::id()],
            last_priority: HashMap::new(),
            trimmed_count: MANUAL_TRIM_COUNT.load(Ordering::Relaxed),
            last_trim: None,
        }
    }

    /// Group GRID's own process with its descendants (WebView2 / WebKit processes).
    fn tree_pids(&self) -> Vec<u32> {
        let self_u32 = self.pid.as_u32();
        let mut set: HashSet<u32> = HashSet::new();
        set.insert(self_u32);
        for (&pid, proc_) in self.sys.processes() {
            let mut cur = proc_.parent();
            let mut depth = 0;
            while let Some(parent) = cur {
                if parent == self.pid {
                    set.insert(pid.as_u32());
                    break;
                }
                if depth > 16 || parent.as_u32() == 0 {
                    break;
                }
                cur = self.sys.process(parent).and_then(|p| p.parent());
                depth += 1;
            }
        }
        let mut v: Vec<u32> = set.into_iter().collect();
        v.sort_unstable();
        v
    }

    fn trim_tree(&mut self, pids: &[u32]) -> usize {
        let mut trimmed = 0usize;
        for pid in pids {
            if platform::trim_working_set(*pid) {
                trimmed += 1;
            }
        }
        if trimmed > 0 {
            self.trimmed_count += trimmed as u64;
            MANUAL_TRIM_COUNT.store(self.trimmed_count, Ordering::Relaxed);
        }
        trimmed
    }

    fn apply_priorities(&mut self, pids: &[u32], desired: Priority) {
        let mut next: HashMap<u32, Priority> = HashMap::new();
        for pid in pids {
            let prev = self.last_priority.get(pid).copied();
            if prev != Some(desired) {
                platform::set_priority(*pid, desired);
            }
            next.insert(*pid, desired);
        }
        self.last_priority = next;
    }

    /// Sample resources, enforce RAM + CPU rules, and return the telemetry snapshot.
    pub fn sample(&mut self, settings: &Settings, webviews: usize) -> TelemetrySnapshot {
        self.sys.refresh_memory();
        self.sys.refresh_processes(ProcessesToUpdate::All);

        let tree = self.tree_pids();
        self.last_tree = tree.clone();

        let mut tree_bytes: u64 = 0;
        let mut tree_cpu_sum: f32 = 0.0;
        for pid_u32 in &tree {
            if let Some(p) = self.sys.process(Pid::from_u32(*pid_u32)) {
                tree_bytes = tree_bytes.saturating_add(p.memory());
                tree_cpu_sum += p.cpu_usage();
            }
        }

        let logical = self.logical_cpus.max(1);
        let cpu_percent = ((tree_cpu_sum / logical as f32).clamp(0.0, 100.0) * 10.0).round() / 10.0;
        let ram_used_mb = tree_bytes / (1024 * 1024);
        let cap_mb = settings.ram_cap_mb.max(1);
        let ram_percent = (((ram_used_mb as f64 / cap_mb as f64) * 100.0).min(100.0)).round() as u8;

        let soft = settings.ram_limit_enabled && ram_percent >= 80;
        let hard = settings.ram_limit_enabled && ram_percent >= 95;

        if hard || soft {
            let cooldown = if hard { Duration::from_secs(2) } else { Duration::from_secs(8) };
            let due = self.last_trim.map(|t| t.elapsed() >= cooldown).unwrap_or(true);
            if due {
                self.trim_tree(&tree);
                self.last_trim = Some(Instant::now());
            }
        }

        // Baseline process priority comes from the Performance settings; pressure raises it.
        let mut priority = match settings.background_priority.as_str() {
            "low" => Priority::Idle,
            "belowNormal" => Priority::BelowNormal,
            _ => Priority::Normal,
        };
        if settings.cpu_limit_enabled && cpu_percent > settings.cpu_cap_pct as f32 {
            let capped = if settings.cpu_cap_pct <= 30 { Priority::Idle } else { Priority::BelowNormal };
            priority = priority.max(capped);
        }
        if soft {
            priority = priority.max(Priority::BelowNormal);
        }
        if hard {
            priority = Priority::Idle;
        }
        self.apply_priorities(&tree, priority);

        let system_ram_total_mb = self.sys.total_memory() / (1024 * 1024);
        let system_ram_used_mb = self.sys.used_memory() / (1024 * 1024);
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        TelemetrySnapshot {
            ram_used_mb,
            ram_cap_mb: cap_mb,
            ram_limit_enabled: settings.ram_limit_enabled,
            ram_percent,
            cpu_percent,
            cpu_cap_pct: settings.cpu_cap_pct,
            cpu_limit_enabled: settings.cpu_limit_enabled,
            system_ram_used_mb,
            system_ram_total_mb,
            logical_cpus: logical,
            child_processes: tree.len().saturating_sub(1),
            webviews,
            trimmed_count: self.trimmed_count,
            timestamp,
        }
    }

    /// Force a working-set trim now (manual "Compact memory" button).
    pub fn trim_now(&mut self) -> usize {
        self.sys.refresh_processes(ProcessesToUpdate::All);
        let tree = self.tree_pids();
        let n = self.trim_tree(&tree);
        self.last_trim = Some(Instant::now());
        n
    }
}

#[cfg(windows)]
mod platform {
    use super::Priority;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::ProcessStatus::K32EmptyWorkingSet;
    use windows_sys::Win32::System::Threading::{OpenProcess, SetPriorityClass};

    const PROCESS_SET_QUOTA: u32 = 0x0100;
    const PROCESS_SET_INFORMATION: u32 = 0x0200;
    const PROCESS_QUERY_INFORMATION: u32 = 0x0400;

    const NORMAL_PRIORITY_CLASS: u32 = 0x0000_0020;
    const IDLE_PRIORITY_CLASS: u32 = 0x0000_0040;
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

    fn open(pid: u32, access: u32) -> *mut core::ffi::c_void {
        unsafe { OpenProcess(access, 0, pid) }
    }

    pub fn set_priority(pid: u32, level: Priority) {
        let class = match level {
            Priority::Normal => NORMAL_PRIORITY_CLASS,
            Priority::BelowNormal => BELOW_NORMAL_PRIORITY_CLASS,
            Priority::Idle => IDLE_PRIORITY_CLASS,
        };
        let handle = open(pid, PROCESS_SET_INFORMATION);
        if !handle.is_null() {
            unsafe {
                SetPriorityClass(handle, class);
                CloseHandle(handle);
            }
        }
    }

    pub fn trim_working_set(pid: u32) -> bool {
        let handle = open(pid, PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION);
        if handle.is_null() {
            return false;
        }
        let ok = unsafe {
            let res = K32EmptyWorkingSet(handle);
            CloseHandle(handle);
            res != 0
        };
        ok
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Priority;

    pub fn set_priority(_pid: u32, _level: Priority) {
        // Phase 1: priority governor and working-set trimming are implemented for Windows WebView2 only.
    }

    pub fn trim_working_set(_pid: u32) -> bool {
        false
    }
}
