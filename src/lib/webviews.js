import { backend, isTauri } from './bridge.js';

const OFFSCREEN = { x: -20000, y: 0, width: 8, height: 8 };

function readSlot(label) {
  const el = document.querySelector(`[data-webview-slot="${label}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  return {
    x: Math.round(r.left * 100) / 100, y: Math.round(r.top * 100) / 100,
    width: Math.round(r.width * 100) / 100, height: Math.round(r.height * 100) / 100,
  };
}

const boundsKey = (b) => `${b.x},${b.y},${b.width},${b.height}`;

/**
 * Keeps native child WebViews in sync with the DOM layout.
 * Visible slots (data-webview-slot="tab-<id>" / "panel-<pinId>") get a real Tauri WebView over them.
 * In browser preview mode this is a no-op; slots show a preview surface instead.
 */
export function createWebviewManager({ getState, actions }) {
  let loaded = new Map();
  let pending = new Set();
  let failed = new Map();
  let shown = new Set();
  let bounds = new Map();
  let desiredRef = new Map();
  let visibleRef = new Set();
  let desiredKey = '';
  let raf = 0;
  let reconciling = false;
  let rerun = false;
  let pollTimer = 0;
  let lastUrlPoll = 0;

  function computeDesired(s) {
    const map = new Map();
    if (!isTauri || !s.hydrated || s.networkStatus.killSwitchEngaged) return map;
    for (const t of s.tabs) {
      if (!t.internal && !t.sleeping && /^https?:\/\//i.test(t.url)) map.set(`tab-${t.id}`, { url: t.url, kind: 'tab', id: t.id });
    }
    const hasPanel = s.panelPinId && s.pins.some((p) => p.id === s.panelPinId) && /^https?:\/\//i.test(s.panelUrl);
    if (hasPanel) {
      map.set(`panel-${s.panelPinId}`, { url: s.panelUrl, kind: 'panel', id: s.panelPinId });
    } else if (!s.panelPinId && s.parkedPanel && s.pins.some((p) => p.id === s.parkedPanel.pinId) && /^https?:\/\//i.test(s.parkedPanel.url)) {
      map.set(`panel-${s.parkedPanel.pinId}`, { url: s.parkedPanel.url, kind: 'panel', id: s.parkedPanel.pinId });
    }
    return map;
  }

  function computeVisible(s) {
    const set = new Set();
    const overlayOpen = s.modal || s.sectorModal || s.tabMenu || s.reader || s.readerLoading || s.readerError;
    if (!isTauri || !s.hydrated || s.networkStatus.killSwitchEngaged || overlayOpen) return set;
    const active = s.tabs.find((t) => t.id === s.activeTabId);
    if (active && !active.internal) {
      if (s.splitTabs.length >= 2) {
        for (const id of s.splitTabs) {
          const t = s.tabs.find((x) => x.id === id);
          if (t && !t.internal && !t.sleeping && /^https?:\/\//i.test(t.url)) set.add(`tab-${id}`);
        }
      } else if (!active.sleeping && /^https?:\/\//i.test(active.url)) {
        set.add(`tab-${active.id}`);
      }
    }
    if (s.panelPinId && s.pins.some((p) => p.id === s.panelPinId) && /^https?:\/\//i.test(s.panelUrl)) set.add(`panel-${s.panelPinId}`);
    return set;
  }

  function handleCreateError(label, info, err) {
    const msg = String(err ?? 'Unknown error').replace(/^Error:\s*/, '');
    const kind = info.kind === 'panel' ? 'panel' : 'tab';
    actions.showToast(`Could not open ${kind}: ${msg}`, 'danger');
    if (info.kind === 'tab') actions.patchTab(info.id, { sleeping: true, loading: false });
    else actions.closePanel();
    failed.set(label, info.url);
  }

  function syncLayout() {
    if (!isTauri) return;
    for (const [label] of desiredRef) {
      if (!loaded.has(label)) continue;
      if (visibleRef.has(label)) {
        const b = readSlot(label);
        if (!b) continue;
        const key = boundsKey(b);
        if (shown.has(label) && bounds.get(label) === key) continue;
        shown.add(label);
        bounds.set(label, key);
        backend.setWebviewLayout(label, b, true).catch(() => { shown.delete(label); bounds.delete(label); });
      } else if (shown.has(label)) {
        shown.delete(label);
        bounds.delete(label);
        backend.setWebviewLayout(label, OFFSCREEN, false).catch(() => {});
      }
    }
  }

  function scheduleSync() {
    if (!isTauri || raf) return;
    raf = requestAnimationFrame(() => { raf = 0; syncLayout(); });
  }

  async function reconcile() {
    if (!isTauri) return;
    if (reconciling) { rerun = true; return; }
    reconciling = true;
    try {
      do {
        rerun = false;
        const desired = computeDesired(getState());
        desiredRef = desired;
        for (const label of [...loaded.keys()]) {
          if (!desired.has(label)) {
            loaded.delete(label); shown.delete(label); bounds.delete(label); failed.delete(label);
            backend.closeWebview(label).catch(() => {});
          }
        }
        for (const [label, info] of desired) {
          if (rerun) break;
          if (loaded.has(label) || pending.has(label)) continue;
          if (failed.get(label) === info.url) continue;
          pending.add(label);
          try {
            const finalUrl = await backend.createWebview(label, info.url, OFFSCREEN);
            const current = desiredRef.get(label);
            if (!current) {
              backend.closeWebview(label).catch(() => {});
            } else if (current.url !== info.url) {
              backend.closeWebview(label).catch(() => {});
              rerun = true;
            } else {
              loaded.set(label, finalUrl);
              failed.delete(label);
            }
          } catch (e) {
            handleCreateError(label, info, e);
          } finally {
            pending.delete(label);
            scheduleSync();
          }
        }
      } while (rerun);
    } finally {
      reconciling = false;
    }
  }

  function update(state) {
    // A parked panel's webview stays loaded; reopening it fires no page-load event, so clear the spinner here.
    if (isTauri && state.panelPinId && state.panelLoading && loaded.has(`panel-${state.panelPinId}`)) {
      const pinId = state.panelPinId;
      queueMicrotask(() => {
        const st = getState();
        if (st.panelPinId === pinId && st.panelLoading) actions.setPanelState({ loading: false });
      });
    }
    const desired = computeDesired(state);
    const visible = computeVisible(state);
    desiredRef = desired;
    visibleRef = visible;
    const key = [...desired.keys()].sort().join('|');
    if (key !== desiredKey) {
      desiredKey = key;
      reconcile().catch(() => {});
    }
    scheduleSync();
  }

  function start() {
    if (!isTauri) return;
    const root = document.getElementById('grid-root');
    if (root && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => scheduleSync()).observe(root);
    }
    window.addEventListener('resize', () => scheduleSync());
    pollTimer = window.setInterval(async () => {
      if (document.hidden || Date.now() - lastUrlPoll < 900) return;
      lastUrlPoll = Date.now();
      const s = getState();
      if (s.modal || s.sectorModal || s.networkStatus.killSwitchEngaged) return;
      for (const label of [...visibleRef]) {
        try {
          const url = await backend.webviewCurrentUrl(label);
          if (!url || !/^https?:\/\//i.test(url)) continue;
          if (label.startsWith('tab-')) {
            const id = label.slice(4);
            const tab = getState().tabs.find((t) => t.id === id);
            if (tab && !tab.loading && tab.url !== url) actions.updateTabFromPage(label, { url });
          } else if (label.startsWith('panel-')) {
            const st = getState();
            if (st.panelPinId === label.slice(6) && !st.panelLoading && st.panelUrl !== url) actions.setPanelState({ url });
          }
        } catch { /* webview may be mid-creation or closing */ }
      }
    }, 900);
  }

  return { update, start, scheduleSync, reconcile, stop() { window.clearInterval(pollTimer); if (raf) cancelAnimationFrame(raf); } };
}
