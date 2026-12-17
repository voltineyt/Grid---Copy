import './styles/base.css';
import './styles/shell.css';
import './styles/overlays.css';
import './styles/pages.css';

import { backend, downloadPayloadToItem, isTauri, setPreviewNetworkLevel } from './lib/bridge.js';
import { playCue } from './lib/sounds.js';
import { sleepLabel } from './lib/types.js';
import { isWhitelisted } from './lib/url.js';
import { createWebviewManager } from './lib/webviews.js';
import {
  state, set, subscribe, actions, workspaceSnapshot, sectorsSnapshot,
  scheduleSectorHibernation, clearSectorHibernation, cancelPanelPark,
} from './store.js';
import { applyAppearance } from './ui/appearance.js';
import { initTitlebar, renderTitlebar } from './ui/titlebar.js';
import { initTabs, renderTabs } from './ui/tabs.js';
import { initToolbar, renderToolbar } from './ui/toolbar.js';
import { initRail, renderRail } from './ui/rail.js';
import { initContent, renderContent } from './ui/content.js';
import { initPanel, renderPanel } from './ui/panel.js';
import { initDrawer, renderDrawer } from './ui/drawer.js';
import { initReader, renderReader } from './ui/reader.js';
import { initOverlays, renderOverlays } from './ui/overlays.js';

window.__gridState = state;

const gridRoot = document.getElementById('grid-root');
const zenHotspot = document.getElementById('zen-hotspot');
const bootEl = document.getElementById('boot');

/* ------------------------------------------------------------------ */
/* Render pipeline                                                     */
/* ------------------------------------------------------------------ */

let lastActiveSector = '';
let lastTitlebarStyle = '';
let restartedTelemetry = true;

function renderChrome(s) {
  if (zenHotspot) zenHotspot.classList.toggle('hidden', s.settings.titlebarStyle !== 'zen');
  if (zenHotspot && !zenHotspot.dataset.bound) {
    zenHotspot.dataset.bound = '1';
    zenHotspot.addEventListener('mouseenter', () => gridRoot?.classList.add('zen-open'));
    zenHotspot.addEventListener('click', () => gridRoot?.classList.add('zen-open'));
  }
  if (s.hydrated && isTauri && s.settings.titlebarStyle !== lastTitlebarStyle) {
    lastTitlebarStyle = s.settings.titlebarStyle;
    backend.applyWindowDecorations(lastTitlebarStyle === 'native').catch(() => {});
  }
  if (bootEl) bootEl.classList.toggle('hidden', s.hydrated);
}

function syncSectorTimers(s) {
  if (!s.hydrated) return;
  if (s.activeSectorId === lastActiveSector) return;
  const prev = lastActiveSector;
  lastActiveSector = s.activeSectorId;
  if (prev) scheduleSectorHibernation(prev);
  if (s.activeSectorId) clearSectorHibernation(s.activeSectorId);
}

function render(s) {
  applyAppearance(s);
  renderTitlebar(s);
  renderTabs(s);
  renderToolbar(s);
  renderRail(s);
  renderContent(s);
  renderPanel(s);
  renderReader(s);
  renderDrawer(s);
  renderOverlays(s);
  renderChrome(s);
  syncSectorTimers(s);
  wm.update(s);
}

/* ------------------------------------------------------------------ */
/* WebViews                                                            */
/* ------------------------------------------------------------------ */

const wm = createWebviewManager({ getState: () => state, actions });

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

let persistInit = false;
let lastWsKey = '';
let lastSecKey = '';
let wsTimer = 0;
let secTimer = 0;

let settingsInit = false;
let settingsSavedKey = '';
let settingsTimer = 0;
let settingsSaving = false;
let lastShieldSig = '';
let settingsFailed = false;

function shieldSignature(st) {
  return JSON.stringify([
    st.adblockLevel, st.siteShieldRules, st.stripTracking, st.fpCanvas, st.fpWebgl, st.fpAudio, st.fpBattery,
    st.lazyLoadMedia, st.webrtcPolicy, st.httpsOnly,
  ]);
}

function persistCheck(s) {
  if (!s.hydrated) return;
  const wsKey = JSON.stringify(workspaceSnapshot());
  const secKey = JSON.stringify(sectorsSnapshot());
  if (!persistInit) {
    persistInit = true;
    lastWsKey = wsKey;
    lastSecKey = secKey;
    return;
  }
  if (wsKey !== lastWsKey) {
    lastWsKey = wsKey;
    window.clearTimeout(wsTimer);
    wsTimer = window.setTimeout(() => {
      backend.saveWorkspace(workspaceSnapshot()).catch(() => {});
    }, 700);
  }
  if (secKey !== lastSecKey) {
    lastSecKey = secKey;
    window.clearTimeout(secTimer);
    secTimer = window.setTimeout(() => {
      backend.saveSectors(sectorsSnapshot()).catch(() => {});
    }, 700);
  }
}

async function saveSettingsNow(toSave, key) {
  if (settingsSaving) return;
  settingsSaving = true;
  settingsFailed = false;
  try {
    const res = await backend.saveSettings(toSave);
    setPreviewNetworkLevel(toSave.vpnLevel);
    if (res && typeof res.restartRequired === 'boolean') actions.setRestartRequired(res.restartRequired);
    if (res && res.settings) {
      const normalizedKey = JSON.stringify(res.settings);
      if (normalizedKey !== key) {
        settingsSavedKey = normalizedKey;
        if (JSON.stringify(state.settings) === key) actions.updateSettings(res.settings);
      } else {
        settingsSavedKey = key;
      }
    } else {
      settingsSavedKey = key;
    }
    const [ab, net, cat] = await Promise.all([
      backend.getAdblockStatus().catch(() => null),
      backend.getNetworkStatus().catch(() => null),
      backend.listMods().catch(() => null),
    ]);
    if (ab) actions.setAdblockStatus(ab);
    if (net) actions.setNetworkStatus(net);
    if (cat) actions.setModCatalog(cat);
  } catch (e) {
    settingsFailed = true;
    settingsSavedKey = key;
    actions.showToast(`Could not save settings: ${String(e)}`, 'danger');
  } finally {
    settingsSaving = false;
    const curKey = JSON.stringify(state.settings);
    if (!settingsFailed && curKey !== settingsSavedKey) {
      window.clearTimeout(settingsTimer);
      settingsTimer = window.setTimeout(() => { void saveSettingsNow(state.settings, JSON.stringify(state.settings)); }, 120);
    }
  }
}

function settingsCheck(s) {
  if (!s.hydrated) return;
  const sig = shieldSignature(s.settings);
  if (!settingsInit) {
    settingsInit = true;
    settingsSavedKey = JSON.stringify(s.settings);
    lastShieldSig = sig;
    return;
  }
  if (sig !== lastShieldSig) {
    lastShieldSig = sig;
    backend.webviewApplyShield(s.settings.adblockLevel).catch(() => {});
    backend.getAdblockStatus().then((ab) => actions.setAdblockStatus(ab)).catch(() => {});
  }
  const key = JSON.stringify(s.settings);
  if (key === settingsSavedKey) return;
  window.clearTimeout(settingsTimer);
  const toSave = s.settings;
  settingsTimer = window.setTimeout(() => { void saveSettingsNow(toSave, key); }, 420);
}

/* ------------------------------------------------------------------ */
/* RAM limiter                                                         */
/* ------------------------------------------------------------------ */

let lastThrottleAt = 0;
let lastGuardAt = 0;

function checkRamLimiter(s) {
  if (!s.hydrated || !s.settings.ramLimitEnabled) return;
  const t = s.telemetry;
  if (!t.timestamp) return;
  const pct = t.ramPercent;
  const strict = s.settings.ramAction === 'strict';
  const softAt = strict ? 70 : 80;
  const hardAt = strict ? 85 : 95;
  const throttleMedia = s.settings.ramAction === 'throttleMedia';
  if (pct >= hardAt) {
    if (Date.now() - lastGuardAt > 15_000) {
      lastGuardAt = Date.now();
      backend.trimMemoryNow().catch(() => {});
    }
    if (Date.now() - lastThrottleAt < 12_000) return;
  } else if (pct >= softAt) {
    if (Date.now() - lastThrottleAt < 12_000) return;
  } else {
    return;
  }
  const exemptPins = new Set(s.pins.filter((p) => !p.sleep).map((p) => p.id));
  const candidates = s.tabs
    .filter((tab) => !tab.internal && !tab.sleeping && tab.id !== s.activeTabId && !s.splitTabs.includes(tab.id) &&
      !(tab.pinId && exemptPins.has(tab.pinId)) && !isWhitelisted(tab.url, s.settings.sleepWhitelist) && /^https?:\/\//i.test(tab.url))
    .sort((a, b) => a.lastActive - b.lastActive);
  if (!candidates.length) return;
  if (throttleMedia) {
    lastThrottleAt = Date.now();
    if (pct >= hardAt) backend.trimMemoryNow().catch(() => {});
    backend.throttleMediaWebviews(candidates.map((tab) => `tab-${tab.id}`)).catch(() => {});
    actions.showToast(`RAM ${pct}%: paused media in ${candidates.length} background tab${candidates.length === 1 ? '' : 's'}.`, 'warn');
    return;
  }
  let projected = pct;
  const sleepIds = new Set();
  for (const tab of candidates) {
    if (projected < softAt - 4) break;
    sleepIds.add(tab.id);
    projected -= strict ? 10 : 7;
  }
  if (sleepIds.size > 0) {
    lastThrottleAt = Date.now();
    set({ tabs: s.tabs.map((tab) => (sleepIds.has(tab.id) ? { ...tab, sleeping: true } : tab)) });
    actions.showToast(pct >= hardAt
      ? `RAM hard guard at ${pct}%: compacted memory and hibernated ${sleepIds.size} tab${sleepIds.size === 1 ? '' : 's'}.`
      : `RAM soft throttle at ${pct}%: hibernated ${sleepIds.size} tab${sleepIds.size === 1 ? '' : 's'}.`, 'warn');
  }
}

/* ------------------------------------------------------------------ */
/* Store subscription                                                  */
/* ------------------------------------------------------------------ */

let lastTelemetryRef = null;

subscribe((s) => {
  render(s);
  if (!s.hydrated) return;
  persistCheck(s);
  settingsCheck(s);
  if (s.telemetry !== lastTelemetryRef) {
    lastTelemetryRef = s.telemetry;
    checkRamLimiter(s);
  }
});

/* ------------------------------------------------------------------ */
/* Backend events                                                      */
/* ------------------------------------------------------------------ */

async function wireEvents() {
  const add = async (event, handler) => {
    try { await backend.onEvent(event, handler); } catch { /* listener unavailable */ }
  };

  await add('grid-page-status', (p) => {
    if (p.label.startsWith('tab-')) {
      actions.updateTabFromPage(p.label, { url: p.url, loading: p.phase === 'started' });
      if (p.phase === 'finished' && /^https?:/i.test(p.url)) {
        const tab = state.tabs.find((t) => `tab-${t.id}` === p.label);
        actions.recordHistory(p.url, tab?.title);
      }
    } else if (p.label.startsWith('panel-')) {
      if (state.panelPinId === p.label.slice(6)) actions.setPanelState({ url: p.url, loading: p.phase === 'started' });
    }
  });

  await add('grid-webview-title', (p) => {
    if (p.label.startsWith('tab-')) {
      actions.updateTabFromPage(p.label, { title: p.title });
      const tab = state.tabs.find((t) => `tab-${t.id}` === p.label);
      if (tab && state.hydrated) {
        const hist = state.history[0];
        if (hist && hist.url === tab.url) {
          const title = String(p.title || '').replace(/^\(\d+\+?\)\s*/, '').trim();
          if (title && title !== hist.title) set({ history: [{ ...hist, title }, ...state.history.slice(1)] });
        }
      }
    } else if (p.label.startsWith('panel-')) {
      const pinId = p.label.slice(6);
      const pin = state.pins.find((x) => x.id === pinId);
      const m = /^\((\d+\+?)\)/.exec(p.title || '');
      const badge = m ? parseInt(m[1], 10) || 1 : 0;
      if (pin && state.settings.badgeScanner && (pin.badge || 0) !== badge) actions.addOrUpdatePin({ ...pin, badge });
    }
  });

  await add('grid-new-tab', (p) => {
    if (!/^https?:\/\//i.test(p.url)) return;
    const parentId = p.sourceLabel && p.sourceLabel.startsWith('tab-') ? p.sourceLabel.slice(4) : undefined;
    actions.openExternalTab(p.url, { fuseFromTabId: parentId });
  });

  await add('grid-shield-blocked', (p) => {
    playCue('block', state.settings, state.modCatalog);
    let host = p.url;
    try { host = new URL(p.url).hostname; } catch { /* keep full url */ }
    actions.showToast(`Shield blocked ${host}`, 'warn');
    backend.getAdblockStatus().then((ab) => actions.setAdblockStatus(ab)).catch(() => {});
  });

  await add('mods-updated', (cat) => { if (cat) actions.setModCatalog(cat); });

  await add('grid-download', (p) => {
    const existing = state.downloads.find((d) => d.id === p.id);
    actions.addDownload({ ...downloadPayloadToItem(p), startedAt: existing?.startedAt || Date.now() });
    if (p.status === 'done') actions.showToast(`Downloaded ${p.filename} · SHA-256 ready.`, 'success');
    else if (p.status === 'error' && p.error) actions.showToast(`Download failed: ${p.error}`, 'danger');
  });

  await add('adblock-updated', (ab) => { if (ab) actions.setAdblockStatus(ab); });

  await add('network-status', (n) => {
    const prev = state.networkStatus;
    actions.setNetworkStatus(n);
    if (n.killSwitchEngaged && !prev.killSwitchEngaged) actions.showToast('Tunnel dropped. Kill switch engaged.', 'danger');
    if (!n.killSwitchEngaged && prev.killSwitchEngaged) actions.showToast('Tunnel restored. Pages unlocked.', 'success');
  });

  await add('telemetry-tick', (t) => { if (t) actions.setTelemetry(t); });

  await add('config-changed', (next) => {
    if (!next) return;
    const prevAccent = state.settings.accent;
    settingsSavedKey = JSON.stringify(next);
    lastShieldSig = shieldSignature(next);
    actions.replaceSettingsFromDisk(next);
    if (prevAccent !== next.accent) actions.showToast('config.toml reloaded from disk.', 'info');
    backend.getAdblockStatus().then((ab) => actions.setAdblockStatus(ab)).catch(() => {});
    backend.listMods().then((cat) => { if (cat) actions.setModCatalog(cat); }).catch(() => {});
  });
}

/* ------------------------------------------------------------------ */
/* Keyboard shortcuts                                                  */
/* ------------------------------------------------------------------ */

function onKeydown(e) {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const S = state;
  const A = actions;
  if (mod && (key === 'k' || e.code === 'Space')) {
    e.preventDefault();
    if (S.modal?.type === 'palette') A.closeModal();
    else A.setModal({ type: 'palette' });
    return;
  }
  if (e.key === 'Escape') {
    if (S.reader || S.readerLoading || S.readerError) { A.closeReader(); return; }
    if (S.modal) { A.closeModal(); return; }
    if (S.sectorModal) { A.setSectorModal(null); return; }
    if (S.tabMenu) { A.setTabMenu(null); return; }
    if (S.sectorMenuOpen) { A.setSectorMenu(false); return; }
    return;
  }
  // Grid Sectors: Ctrl+Tab cycles, Ctrl+Shift+Tab reverses, Ctrl+1..9 jumps. Ignored while a modal is open.
  if (mod && e.key === 'Tab' && !S.modal && !S.sectorModal) {
    if (S.sectors.length > 1) {
      e.preventDefault();
      const idx = S.sectors.findIndex((x) => x.id === S.activeSectorId);
      const next = S.sectors[(idx + (e.shiftKey ? -1 : 1) + S.sectors.length) % S.sectors.length];
      if (next) A.switchSector(next.id);
    }
    return;
  }
  if (mod && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key) && !S.modal && !S.sectorModal) {
    const sec = S.sectors[Number(e.key) - 1];
    if (sec) { e.preventDefault(); A.switchSector(sec.id); }
    return;
  }
  if (mod && key === 'l') {
    e.preventDefault();
    document.dispatchEvent(new CustomEvent('grid:focus-omnibox'));
    return;
  }
  if (mod && key === 't') {
    e.preventDefault();
    A.newHomeTab();
    return;
  }
  if (mod && key === 'w' && !e.shiftKey) {
    e.preventDefault();
    A.closeTab(S.activeTabId);
    return;
  }
  const active = S.tabs.find((t) => t.id === S.activeTabId);
  if (mod && e.shiftKey && key === 'r' && active && !active.internal) {
    e.preventDefault();
    if (S.reader) A.closeReader();
    else void A.openReader(active.url);
    return;
  }
  if (mod && key === 'd' && active && !active.internal) {
    e.preventDefault();
    A.addBookmark(active.url, active.title);
    return;
  }
  const isWeb = active && !active.internal && !active.sleeping;
  if (isWeb && !S.modal) {
    if ((e.altKey && e.key === 'ArrowLeft') || (mod && key === '[')) {
      e.preventDefault();
      backend.webviewAction(`tab-${active.id}`, 'back').catch(() => {});
    } else if ((e.altKey && e.key === 'ArrowRight') || (mod && key === ']')) {
      e.preventDefault();
      backend.webviewAction(`tab-${active.id}`, 'forward').catch(() => {});
    } else if (e.key === 'F5' || (mod && key === 'r')) {
      e.preventDefault();
      A.patchTab(active.id, { loading: true });
      if (!isTauri) {
        window.setTimeout(() => { if (state.tabs.some((t) => t.id === active.id)) actions.patchTab(active.id, { loading: false }); }, 450);
      } else {
        backend.webviewAction(`tab-${active.id}`, 'reload').catch(() => A.patchTab(active.id, { loading: false }));
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Timers                                                              */
/* ------------------------------------------------------------------ */

function startTimers() {
  // Auto-sleep for idle background tabs.
  window.setInterval(() => {
    const S = state;
    if (!S.hydrated) return;
    const seconds = S.settings.sleepAfterSec;
    if (!seconds) return;
    const now = Date.now();
    const exemptPins = new Set(S.pins.filter((p) => !p.sleep).map((p) => p.id));
    let count = 0;
    const next = S.tabs.map((t) => {
      if (t.internal || t.sleeping) return t;
      if (t.id === S.activeTabId || S.splitTabs.includes(t.id)) return t;
      if (t.pinId && exemptPins.has(t.pinId)) return t;
      if (isWhitelisted(t.url, S.settings.sleepWhitelist)) return t;
      if (now - t.lastActive < seconds * 1000) return t;
      count += 1;
      return { ...t, sleeping: true };
    });
    if (count > 0) {
      set({ tabs: next });
      actions.showToast(`Auto-slept ${count} idle tab${count === 1 ? '' : 's'} (limit ${sleepLabel(seconds)}).`, 'info');
    }
  }, 10_000);

  // Parked panel hibernation.
  let parkedKey = '';
  let parkedSince = 0;
  window.setInterval(() => {
    const S = state;
    if (!S.hydrated) return;
    const p = S.parkedPanel;
    const key = p ? `${p.pinId}|${p.url}` : '';
    if (!key) { parkedKey = ''; return; }
    if (parkedKey !== key) { parkedKey = key; parkedSince = Date.now(); }
    const sec = S.settings.railHibernateSec;
    if (sec <= 0) { parkedKey = ''; cancelPanelPark(); return; }
    if (Date.now() - parkedSince >= sec * 1000) { parkedKey = ''; cancelPanelPark(); }
  }, 500);

  // Auto-collapse idle islands.
  const islandIdle = new Map();
  window.setInterval(() => {
    const S = state;
    if (!S.hydrated) return;
    const sec = S.settings.autoCollapseSec;
    if (!sec) { islandIdle.clear(); return; }
    const now = Date.now();
    const active = S.tabs.find((t) => t.id === S.activeTabId);
    for (const island of S.islands) {
      const hasActive = active?.islandId === island.id || S.splitTabs.some((id) => S.tabs.find((t) => t.id === id)?.islandId === island.id);
      const last = islandIdle.get(island.id);
      if (hasActive || island.collapsed || last === undefined) { islandIdle.set(island.id, now); continue; }
      if (now - last >= sec * 1000) {
        islandIdle.set(island.id, now);
        actions.toggleIsland(island.id);
      }
    }
    for (const id of [...islandIdle.keys()]) if (!S.islands.some((i) => i.id === id)) islandIdle.delete(id);
  }, 5000);

  // Synced scrolling across split panes (desktop only).
  window.setInterval(() => {
    if (!isTauri || !state.hydrated || !state.settings.syncScroll) return;
    if (state.splitTabs.length < 2) return;
    const labels = state.splitTabs
      .map((id) => state.tabs.find((t) => t.id === id))
      .filter((t) => t && !t.internal && !t.sleeping)
      .map((t) => `tab-${t.id}`);
    if (labels.length >= 2) backend.scrollSyncTick(labels).catch(() => {});
  }, 550);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function boot() {
  initTitlebar();
  initTabs();
  initToolbar();
  initRail();
  initContent();
  initPanel();
  initDrawer();
  initReader();
  initOverlays();

  if (gridRoot) {
    gridRoot.addEventListener('mouseleave', () => gridRoot.classList.remove('zen-open'));
  }
  window.addEventListener('keydown', onKeydown);
  startTimers();

  let ws = null;
  let cfg = null;
  let sectorsPayload = null;
  let bootError = null;
  try {
    [ws, cfg] = await Promise.all([backend.loadWorkspace(), backend.getSettings()]);
  } catch (e) {
    bootError = e;
  }
  try { sectorsPayload = await backend.loadSectors(); } catch { sectorsPayload = null; }
  actions.hydrate(ws, cfg, sectorsPayload);
  if (bootError) actions.showToast(`Started with defaults: ${String(bootError)}`, 'warn');
  // If the restored active sector overrides shield/VPN, push that override into Rust settings once.
  if (isTauri && cfg) {
    const sec = state.sectors.find((x) => x.id === state.activeSectorId);
    const shieldDiffers = sec && Number.isInteger(sec.shieldLevel) && sec.shieldLevel !== cfg.adblockLevel;
    const vpnDiffers = sec && Number.isInteger(sec.vpnLevel) && sec.vpnLevel !== cfg.vpnLevel;
    if (shieldDiffers || vpnDiffers) {
      settingsInit = true;
      lastShieldSig = shieldSignature(state.settings);
      void saveSettingsNow(state.settings, JSON.stringify(state.settings));
    }
  }

  render(state);

  // Post-hydration status reads, telemetry poll and backend events.
  backend.listMods().then((cat) => { if (cat) actions.setModCatalog(cat); }).catch(() => {});
  backend.getAdblockStatus().then((ab) => actions.setAdblockStatus(ab)).catch(() => {});
  backend.getNetworkStatus().then((n) => actions.setNetworkStatus(n)).catch(() => {});
  const poll = () => backend.getTelemetry().then((t) => { if (t) actions.setTelemetry(t); }).catch(() => {});
  poll();
  window.setInterval(poll, 2000);

  if (isTauri) {
    backend.applyWindowDecorations(state.settings.titlebarStyle === 'native').catch(() => {});
    lastTitlebarStyle = state.settings.titlebarStyle;
  }
  void wireEvents();
  wm.start();

  window.addEventListener('beforeunload', () => {
    if (!state.hydrated) return;
    // Mirror the clear-on-exit flags so this save cannot resurrect data Rust's exit hook clears.
    const ws = workspaceSnapshot();
    if (state.settings.clearOnExitHistory) ws.history = [];
    if (state.settings.clearOnExitDownloads) ws.downloads = [];
    backend.saveWorkspace(ws).catch(() => {});
    backend.saveSectors(sectorsSnapshot()).catch(() => {});
  });
}

void boot();
