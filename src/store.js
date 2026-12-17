import { backend, isTauri } from './lib/bridge.js';
import { playCue } from './lib/sounds.js';
import {
  DEFAULT_PINS, DEFAULT_SETTINGS, settingsFromPartial,
} from './lib/types.js';
import { faviconFor, hostOf, isWhitelisted, normalizeUrl, titleFromUrl } from './lib/url.js';

const ISLAND_COLORS = ['cyan', 'amber', 'emerald', 'violet', 'rose'];

let seq = 0;
function uid(prefix) {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const NUMERIC_FEEDBACK = /^\(\d+\+?\)\s*/;
const UNREAD_RE = /^\((\d+\+?)\)/;

function cleanTitle(title) {
  const m = String(title || '').match(UNREAD_RE);
  return { title: String(title || '').replace(NUMERIC_FEEDBACK, '').trim() || 'Untitled', unread: m ? parseInt(m[1], 10) || 1 : 0 };
}

function defaultHomeTab(settings, id = null) {
  const blank = settings?.newTabMode === 'blank';
  return {
    id: id || uid('tab'), title: 'New Tab', url: blank ? 'grid://blank' : 'grid://home',
    internal: blank ? 'blank' : 'home', createdAt: Date.now(), lastActive: Date.now(), sleeping: false, islandId: null,
  };
}

function globToRegex(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  try { return new RegExp(`^${escaped}$`, 'i'); } catch { return null; }
}

/** Parse settings.groupRules lines like `*.github.com -> Dev` or `*youtube.com* = Media`. */
export function parseGroupRules(rules) {
  const out = [];
  for (const raw of rules || []) {
    const line = String(raw).trim();
    if (!line) continue;
    const sep = line.includes('->') ? '->' : '=';
    const idx = line.indexOf(sep);
    if (idx <= 0) continue;
    const glob = line.slice(0, idx).trim();
    const name = line.slice(idx + sep.length).trim();
    if (!glob || !name) continue;
    const pattern = globToRegex(glob);
    if (pattern) out.push({ pattern, name: name.slice(0, 22) });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Grid Sectors (workspaces)                                           */
/* ------------------------------------------------------------------ */

export const SECTOR_SHORTCUTS = ['Ctrl+1', 'Ctrl+2', 'Ctrl+3', 'Ctrl+4', 'Ctrl+5', 'Ctrl+6', 'Ctrl+7', 'Ctrl+8', 'Ctrl+9'];

const SECTOR_SEEDS = [
  { id: 'sector-main', name: 'Main', icon: '⚡', accent: '', shieldLevel: null, vpnLevel: null, hibernateSec: 300, pinIds: null },
  { id: 'sector-dev', name: 'Dev', icon: '💻', accent: 'amber', shieldLevel: null, vpnLevel: null, hibernateSec: 120, pinIds: ['pin-github', 'pin-local', 'pin-hn'] },
  { id: 'sector-gaming', name: 'Gaming', icon: '🎮', accent: 'rose', shieldLevel: null, vpnLevel: null, hibernateSec: 300, pinIds: ['pin-youtube', 'pin-discord', 'pin-spotify'] },
  { id: 'sector-research', name: 'Research', icon: '📚', accent: 'violet', shieldLevel: null, vpnLevel: null, hibernateSec: 600, pinIds: ['pin-hn', 'pin-chatgpt'] },
];

const SLICE_KEYS = ['pins', 'tabs', 'islands', 'activeTabId', 'splitTabs', 'splitLayout', 'panelPinId', 'panelWidth', 'pinWidths', 'pocket', 'recentTabs'];

function cleanupIslands(tabs, islands) {
  const used = new Set(tabs.map((t) => t.islandId).filter(Boolean));
  return (islands || []).filter((i) => used.has(i.id));
}

function validTabs(raw, settings, { restoreSleep = false } = {}) {
  let tabs = Array.isArray(raw)
    ? raw.filter((t) => t && typeof t.id === 'string').map((t, i) => ({
        ...t,
        createdAt: t.createdAt || Date.now() - i * 1000,
        lastActive: t.lastActive || Date.now() - i * 1000,
        sleeping: t.internal ? false : (restoreSleep ? true : !!t.sleeping),
        loading: false,
      }))
    : [];
  if (!tabs.length) tabs = [defaultHomeTab(settings)];
  return tabs;
}

/** Normalize one workspace slice (pins, tabs, islands, split, panel, pocket). */
export function normalizeSlice(raw, settings, { restoreSleep = false, wakeActive = true } = {}) {
  const pins = Array.isArray(raw?.pins) ? raw.pins : [];
  let tabs = validTabs(raw?.tabs, settings, { restoreSleep });
  const islands = cleanupIslands(tabs, Array.isArray(raw?.islands) ? raw.islands.map((i) => ({ ...i, collapsed: i.collapsed ?? false })) : []);
  const islandIds = new Set(islands.map((i) => i.id));
  tabs = tabs.map((t) => ({ ...t, islandId: t.islandId && islandIds.has(t.islandId) ? t.islandId : null }));
  const activeTabId = raw?.activeTabId && tabs.some((t) => t.id === raw.activeTabId) ? raw.activeTabId : tabs[0].id;
  tabs = tabs.map((t) => (wakeActive && t.id === activeTabId
    ? { ...t, sleeping: false, lastActive: Date.now() }
    : t));
  return {
    pins,
    tabs,
    islands,
    activeTabId,
    splitTabs: [],
    splitLayout: raw?.splitLayout === 'rows' || raw?.splitLayout === 'grid' ? raw.splitLayout : 'cols',
    panelPinId: raw?.panelPinId && pins.some((p) => p.id === raw.panelPinId) ? raw.panelPinId : null,
    panelWidth: Math.min(800, Math.max(320, Number(raw?.panelWidth) || settings.panelWidth || 400)),
    pinWidths: raw?.pinWidths && typeof raw.pinWidths === 'object' ? raw.pinWidths : {},
    pocket: Array.isArray(raw?.pocket) ? raw.pocket : [],
    recentTabs: Array.isArray(raw?.recentTabs) && raw.recentTabs.length ? raw.recentTabs.slice(0, 30) : [activeTabId],
  };
}

function seedSectorData(seed, settings, ws) {
  if (seed.id === 'sector-main') {
    const pins = Array.isArray(ws?.pins) ? ws.pins : DEFAULT_PINS;
    const tabs = Array.isArray(ws?.tabs) && ws.tabs.length ? ws.tabs : null;
    const raw = {
      pins, tabs, islands: ws?.islands, activeTabId: ws?.activeTabId, splitLayout: ws?.splitLayout,
      panelPinId: ws?.panelPinId, panelWidth: ws?.panelWidth, pinWidths: ws?.pinWidths, pocket: ws?.pocket, recentTabs: ws?.recentTabs,
    };
    const slice = normalizeSlice(raw, settings, { restoreSleep: true, wakeActive: true });
    return slice;
  }
  const pins = (seed.pinIds || []).map((id) => DEFAULT_PINS.find((p) => p.id === id)).filter(Boolean).map((p) => ({ ...p }));
  return normalizeSlice({ pins }, settings, { wakeActive: true });
}

export function normalizeSector(raw, settings, { inactive = false } = {}) {
  const base = {
    id: raw.id || uid('sector'),
    name: String(raw.name || 'Sector').slice(0, 24),
    icon: raw.icon || '🌐',
    accent: typeof raw.accent === 'string' ? raw.accent : '',
    shieldLevel: Number.isInteger(raw.shieldLevel) ? raw.shieldLevel : null,
    vpnLevel: Number.isInteger(raw.vpnLevel) ? raw.vpnLevel : null,
    hibernateSec: Number.isFinite(Number(raw.hibernateSec)) ? Math.max(0, Number(raw.hibernateSec)) : 300,
    data: normalizeSlice(raw.data || {}, settings, { restoreSleep: inactive, wakeActive: !inactive }),
  };
  return base;
}

/* ------------------------------------------------------------------ */
/* Store state                                                         */
/* ------------------------------------------------------------------ */

const initialTelemetry = {
  ramUsedMb: 0, ramCapMb: DEFAULT_SETTINGS.ramCapMb, ramLimitEnabled: true, ramPercent: 0, cpuPercent: 0,
  cpuCapPct: DEFAULT_SETTINGS.cpuCapPct, cpuLimitEnabled: false, systemRamUsedMb: 0, systemRamTotalMb: 0,
  logicalCpus: 0, childProcesses: 0, webviews: 0, trimmedCount: 0, timestamp: 0,
};
const initialAdblock = { ready: false, level: 2, totalRules: 0, essentialRules: 0, navBlocks: 0, lists: [] };
const initialNetwork = { level: 0, nextHop: 'Direct / system DNS', reachable: true, killSwitchEngaged: false, message: 'Direct connection.', launchArgs: '', restartRequired: false };

export const state = {
  hydrated: false,
  pins: DEFAULT_PINS,
  tabs: [],
  islands: [],
  activeTabId: '',
  splitTabs: [],
  splitLayout: 'cols',
  panelPinId: null,
  panelWidth: 400,
  pinWidths: {},
  parkedPanel: null,
  panelUrl: '',
  panelLoading: false,
  drawer: null,
  railPinned: false,
  railHover: false,
  modal: null,
  sectorModal: null,
  sectorMenuOpen: false,
  tabMenu: null,
  pocket: [],
  downloads: [],
  bookmarks: [],
  history: [],
  recentTabs: [],
  reader: null,
  readerLoading: false,
  readerError: '',
  modCatalog: null,
  settings: DEFAULT_SETTINGS,
  adblockStatus: initialAdblock,
  networkStatus: initialNetwork,
  telemetry: initialTelemetry,
  toast: null,
  restartRequired: false,
  sectors: [],
  activeSectorId: '',
  editingIslandId: null,
};

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  for (const fn of [...listeners]) {
    try { fn(state); } catch (e) { console.error('[grid] render error', e); }
  }
}
export function set(patch) {
  Object.assign(state, patch);
  emit();
}

let readerSeq = 0;
const timers = new Map();
const hibernateTimers = new Map();

function cue(event) {
  playCue(event, state.settings, state.modCatalog);
}

function activeSector() {
  return state.sectors.find((s) => s.id === state.activeSectorId) || state.sectors[0];
}

function currentSlice() {
  const slice = {};
  for (const key of SLICE_KEYS) slice[key] = state[key];
  slice.tabs = state.tabs.map((t) => ({ ...t, loading: false }));
  return JSON.parse(JSON.stringify(slice));
}

export function sectorsSnapshot() {
  const active = state.activeSectorId;
  const live = currentSlice();
  return {
    activeSectorId: active,
    sectors: state.sectors.map((s) => ({
      id: s.id, name: s.name, icon: s.icon, accent: s.accent, shieldLevel: s.shieldLevel, vpnLevel: s.vpnLevel, hibernateSec: s.hibernateSec,
      data: s.id === active ? live : JSON.parse(JSON.stringify(s.data || {})),
    })),
  };
}

export function workspaceSnapshot() {
  return {
    pins: state.pins,
    tabs: state.tabs.map((t) => ({ ...t, loading: false })),
    islands: state.islands,
    activeTabId: state.activeTabId,
    splitTabs: state.splitTabs,
    splitLayout: state.splitLayout,
    panelPinId: state.panelPinId,
    panelWidth: state.panelWidth,
    pinWidths: state.pinWidths,
    pocket: state.pocket,
    downloads: state.downloads,
    bookmarks: state.bookmarks,
    history: state.history,
    activeSectorId: state.activeSectorId,
  };
}

function setTabsPatch(tabs, id, patch) {
  return tabs.map((t) => (t.id === id ? { ...t, ...patch } : t));
}

function sleepCandidates(exemptPins) {
  return state.tabs
    .filter((t) => !t.internal && !t.sleeping && t.id !== state.activeTabId && !state.splitTabs.includes(t.id) &&
      !(t.pinId && exemptPins.has(t.pinId)) && !isWhitelisted(t.url, state.settings.sleepWhitelist) && /^https?:\/\//i.test(t.url))
    .sort((a, b) => a.lastActive - b.lastActive);
}

function sectorTimerKey(id) { return `sector-${id}`; }

function emitSectorHibernation() {
  // Inactive sectors hibernate on a timer. Only stored slices change; the UI does not need a repaint.
  emit();
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

export const actions = {
  hydrate(ws, settingsPartial, sectorsPayload) {
    let settings = settingsFromPartial(settingsPartial);

    const downloads = Array.isArray(ws?.downloads)
      ? ws.downloads.map((d) => (d.status === 'active' ? { ...d, status: 'error', error: 'Interrupted by app restart' } : d)) : [];
    const bookmarks = Array.isArray(ws?.bookmarks) ? ws.bookmarks : [];
    const history = Array.isArray(ws?.history) ? ws.history : [];

    let sectors = [];
    let activeId = '';
    if (sectorsPayload && Array.isArray(sectorsPayload.sectors) && sectorsPayload.sectors.length) {
      activeId = sectorsPayload.sectors.some((s) => s.id === sectorsPayload.activeSectorId) ? sectorsPayload.activeSectorId : sectorsPayload.sectors[0].id;
      sectors = sectorsPayload.sectors.map((raw) => normalizeSector(raw, settings, { inactive: raw.id !== activeId }));
    } else {
      sectors = SECTOR_SEEDS.map((seed) => normalizeSector({
        ...seed, data: seedSectorData(seed, settings, ws),
      }, settings, { inactive: seed.id !== 'sector-main' }));
      activeId = 'sector-main';
    }
    const active = sectors.find((s) => s.id === activeId) || sectors[0];
    activeId = active.id;
    const slice = normalizeSlice(active.data, settings, { restoreSleep: true, wakeActive: true });
    active.data = slice;

    if (active.shieldLevel !== null) settings = { ...settings, adblockLevel: active.shieldLevel };
    if (active.vpnLevel !== null) settings = { ...settings, vpnLevel: active.vpnLevel };

    set({
      hydrated: true,
      ...slice,
      sectors,
      activeSectorId: activeId,
      splitTabs: [],
      parkedPanel: null,
      panelPinId: null,
      panelLoading: false,
      drawer: null,
      modal: null,
      sectorModal: null,
      sectorMenuOpen: false,
      tabMenu: null,
      reader: null,
      readerLoading: false,
      readerError: '',
      downloads,
      bookmarks,
      history,
      settings,
      telemetry: { ...initialTelemetry, ramCapMb: settings.ramCapMb, ramLimitEnabled: settings.ramLimitEnabled },
      recentTabs: slice.recentTabs,
    });
  },

  showToast(message, tone = 'info') {
    const id = Date.now() + Math.random();
    set({ toast: { id, message, tone } });
    window.clearTimeout(timers.get('toast'));
    timers.set('toast', window.setTimeout(() => {
      if (state.toast?.id === id) set({ toast: null });
    }, 3600));
  },

  setModal(modal) { set({ modal, sectorModal: null, tabMenu: null, sectorMenuOpen: false }); },
  closeModal() { set({ modal: null, sectorModal: null }); },
  setSectorModal(sectorModal) { set({ sectorModal, modal: null, sectorMenuOpen: false }); },
  setSectorMenu(open) { set({ sectorMenuOpen: !!open }); },
  setTabMenu(tabMenu) { set({ tabMenu }); },
  setRailHover(railHover) { if (state.railHover !== railHover) set({ railHover }); },
  toggleRailPinned() { set({ railPinned: !state.railPinned }); },
  setDrawer(drawer) { set(drawer ? { drawer, panelPinId: null, panelLoading: false, tabMenu: null } : { drawer }); },
  toggleDrawer(applet) {
    if (state.drawer === applet) set({ drawer: null });
    else set({ drawer: applet, panelPinId: null, panelLoading: false, tabMenu: null });
  },

  /* ---------------- Sectors ---------------- */
  switchSector(id) {
    if (id === state.activeSectorId) { set({ sectorMenuOpen: false }); return true; }
    const target = state.sectors.find((s) => s.id === id);
    if (!target) return false;
    const cur = state.sectors.find((s) => s.id === state.activeSectorId);
    if (cur) {
      cur.data = currentSlice();
      cur.inactiveSince = Date.now();
    }
    const slice = normalizeSlice(target.data, state.settings, { restoreSleep: false, wakeActive: true });
    target.data = slice;
    let settings = state.settings;
    const patch = {};
    if (target.shieldLevel !== null && target.shieldLevel !== undefined && settings.adblockLevel !== target.shieldLevel) patch.adblockLevel = target.shieldLevel;
    if (target.vpnLevel !== null && target.vpnLevel !== undefined && settings.vpnLevel !== target.vpnLevel) patch.vpnLevel = target.vpnLevel;
    if (Object.keys(patch).length) settings = { ...settings, ...patch };
    set({
      ...slice,
      splitTabs: [],
      activeSectorId: id,
      parkedPanel: null,
      panelPinId: null,
      panelLoading: false,
      drawer: null,
      reader: null,
      readerLoading: false,
      readerError: '',
      tabMenu: null,
      sectorMenuOpen: false,
      sectorModal: null,
      settings,
    });
    return true;
  },

  updateSector(patch, sectorId = state.activeSectorId) {
    const sector = state.sectors.find((s) => s.id === sectorId);
    if (!sector) return;
    Object.assign(sector, patch);
    if (sectorId === state.activeSectorId) {
      const sp = {};
      if (Number.isInteger(sector.shieldLevel) && state.settings.adblockLevel !== sector.shieldLevel) sp.adblockLevel = sector.shieldLevel;
      if (Number.isInteger(sector.vpnLevel) && state.settings.vpnLevel !== sector.vpnLevel) sp.vpnLevel = sector.vpnLevel;
      if (Object.keys(sp).length) set({ settings: { ...state.settings, ...sp } });
      else emit();
    } else emit();
  },

  addSector(meta) {
    const cur = state.sectors.find((s) => s.id === state.activeSectorId);
    if (cur) cur.data = currentSlice();
    const sector = normalizeSector({
      id: uid('sector'), name: meta.name || 'Sector', icon: meta.icon || '🌐', accent: meta.accent || '',
      shieldLevel: Number.isInteger(meta.shieldLevel) ? meta.shieldLevel : null,
      vpnLevel: Number.isInteger(meta.vpnLevel) ? meta.vpnLevel : null,
      hibernateSec: Number.isFinite(Number(meta.hibernateSec)) ? Number(meta.hibernateSec) : 300,
      data: { pins: [] },
    }, state.settings, { inactive: false });
    const sectors = [...state.sectors, sector];
    set({ sectors });
    actions.switchSector(sector.id);
    actions.showToast(`Sector “${sector.name}” created.`, 'success');
  },

  deleteSector(id) {
    if (state.sectors.length <= 1) { actions.showToast('Keep at least one sector.', 'warn'); return; }
    const remaining = state.sectors.filter((s) => s.id !== id);
    if (id === state.activeSectorId) {
      set({ sectors: remaining, activeSectorId: '' });
      actions.switchSector(remaining[0].id);
    } else {
      set({ sectors: remaining });
    }
    actions.showToast('Sector removed.', 'info');
  },

  hibernateSector(id) {
    const sector = state.sectors.find((s) => s.id === id);
    if (!sector || id === state.activeSectorId || !sector.data || !Array.isArray(sector.data.tabs)) return;
    let count = 0;
    sector.data = {
      ...sector.data,
      tabs: sector.data.tabs.map((t) => {
        if (!t.internal && !t.sleeping) { count += 1; return { ...t, sleeping: true }; }
        return t;
      }),
    };
    if (count > 0) emitSectorHibernation();
  },

  /* ---------------- Pins and panel ---------------- */
  addOrUpdatePin(pin) {
    const exists = state.pins.some((p) => p.id === pin.id);
    set({ pins: exists ? state.pins.map((p) => (p.id === pin.id ? pin : p)) : [...state.pins, pin] });
  },
  removePin(pinId) {
    set({ pins: state.pins.filter((p) => p.id !== pinId), panelPinId: state.panelPinId === pinId ? null : state.panelPinId });
  },
  openPin(pinId) {
    const pin = state.pins.find((p) => p.id === pinId);
    if (!pin) return;
    if (pin.mode === 'panel') { actions.openPanel(pinId); return; }
    const existing = state.tabs.find((t) => t.pinId === pinId && !t.internal);
    if (existing) actions.activateTab(existing.id);
    else actions.openExternalTab(pin.url, { pinId, title: pin.name });
  },
  openPanel(pinId) {
    const pin = state.pins.find((p) => p.id === pinId);
    if (!pin || state.panelPinId === pinId) return;
    const saved = state.pinWidths[pinId];
    const base = state.settings.rememberPanelWidths && saved ? saved : state.settings.panelWidth || state.panelWidth || 400;
    actions.recordHistory(pin.url, pin.name);
    set({
      panelPinId: pinId, panelUrl: pin.url, panelLoading: true, drawer: null, parkedPanel: null,
      panelWidth: Math.min(800, Math.max(320, Math.round(base))),
    });
    if (!isTauri) {
      // Preview builds have no native page-status events; settle the panel spinner shortly after.
      window.setTimeout(() => {
        if (state.panelPinId === pinId && state.panelLoading) actions.setPanelState({ loading: false });
      }, 420);
    }
  },
  closePanel() {
    const s = state;
    if (s.panelPinId && s.panelUrl && s.settings.railHibernateSec > 0) {
      set({ parkedPanel: { pinId: s.panelPinId, url: s.panelUrl }, panelPinId: null, panelLoading: false });
    } else {
      set({ panelPinId: null, panelLoading: false, parkedPanel: null });
    }
  },
  clearParkedPanel() { if (state.parkedPanel) set({ parkedPanel: null }); },
  setPanelWidth(width) {
    const clamped = Math.min(800, Math.max(320, Math.round(width)));
    const pinWidths = state.settings.rememberPanelWidths && state.panelPinId
      ? { ...state.pinWidths, [state.panelPinId]: clamped } : state.pinWidths;
    set({ panelWidth: clamped, pinWidths });
  },
  setPanelState(patch) {
    const next = {};
    if (patch.url !== undefined) next.panelUrl = patch.url;
    if (patch.loading !== undefined) next.panelLoading = patch.loading;
    set(next);
  },

  /* ---------------- Tabs ---------------- */
  openInternal(page) {
    const existing = state.tabs.find((t) => t.internal === page);
    if (existing) {
      set({
        activeTabId: existing.id, splitTabs: [], modal: null, tabMenu: null, sectorMenuOpen: false,
        reader: page === 'settings' ? null : state.reader,
        tabs: setTabsPatch(state.tabs, existing.id, { sleeping: false, lastActive: Date.now() }),
      });
    } else {
      const tab = {
        id: uid('tab'), title: page === 'settings' ? 'Settings' : 'New Tab', url: `grid://${page}`, internal: page,
        sleeping: false, createdAt: Date.now(), lastActive: Date.now(), islandId: null,
      };
      set({
        tabs: [...state.tabs, tab], activeTabId: tab.id, splitTabs: [], modal: null, tabMenu: null, sectorMenuOpen: false,
        reader: page === 'settings' ? null : state.reader,
      });
    }
  },

  newHomeTab() {
    const s = state.settings;
    if (s.newTabMode === 'custom' && s.newTabUrl.trim()) { actions.openExternalTab(s.newTabUrl.trim()); return; }
    actions.openInternal(s.newTabMode === 'blank' ? 'blank' : 'home');
  },

  openExternalTab(rawUrl, opts = {}) {
    const settings = state.settings;
    const url = String(rawUrl).startsWith('grid://') ? rawUrl : normalizeUrl(rawUrl, settings.searchEngine);
    if (url === 'grid://home' || url === 'grid://settings' || url === 'grid://blank') {
      actions.openInternal(url === 'grid://home' ? 'home' : url === 'grid://blank' ? 'blank' : 'settings');
      return state.activeTabId;
    }
    if (settings.duplicateGuard && !opts.forceDuplicate) {
      const norm = (u) => u.replace(/#.*$/, '').replace(/\/$/, '').toLowerCase();
      const existing = state.tabs.find((t) => !t.internal && /^https?:/i.test(t.url) && norm(t.url) === norm(url));
      if (existing) {
        actions.activateTab(existing.id);
        actions.showToast(`Already open — jumped to “${existing.title}”.`, 'info');
        return existing.id;
      }
    }
    const pin = opts.pinId ? state.pins.find((p) => p.id === opts.pinId) : undefined;
    actions.recordHistory(url, opts.title);
    const pinsToExempt = new Set(state.pins.filter((p) => !p.sleep).map((p) => p.id));
    const countable = state.tabs.filter((t) => !t.pinId || !pinsToExempt.has(t.pinId));
    if (countable.length >= settings.maxTabs) {
      if (settings.tabOverflow === 'pocket') {
        const item = { id: uid('pocket'), title: opts.title || titleFromUrl(url), url, addedAt: Date.now() };
        set({ pocket: [item, ...state.pocket], modal: null });
        actions.showToast(`Tab limit (${settings.maxTabs}) reached. Saved to Pocket.`, 'warn');
        return null;
      }
      if (settings.tabOverflow === 'block') {
        actions.showToast(`Tab limit reached (${settings.maxTabs}). Close a tab or raise the cap.`, 'danger');
        return null;
      }
      let tabs = state.tabs;
      let sleptTitle;
      while (tabs.filter((t) => !t.pinId || !pinsToExempt.has(t.pinId)).length >= settings.maxTabs) {
        const candidates = tabs
          .filter((t) => !t.internal && !t.sleeping && t.id !== state.activeTabId && !state.splitTabs.includes(t.id) &&
            !(t.pinId && pinsToExempt.has(t.pinId)) && !isWhitelisted(t.url, settings.sleepWhitelist))
          .sort((a, b) => a.lastActive - b.lastActive);
        if (!candidates.length) {
          actions.showToast(`Tab limit reached (${settings.maxTabs}). Close a tab or raise the cap.`, 'danger');
          return null;
        }
        sleptTitle = candidates[0].title;
        tabs = setTabsPatch(tabs, candidates[0].id, { sleeping: true });
      }
      set({ tabs });
      if (sleptTitle) actions.showToast(`Tab limit: hibernated “${sleptTitle}”.`, 'info');
    }

    const now = Date.now();
    const tab = {
      id: uid('tab'), title: opts.title || titleFromUrl(url), url, favicon: faviconFor(url), sleeping: false,
      createdAt: now, lastActive: now, islandId: null, pinId: opts.pinId ?? null,
    };
    let tabs = state.tabs;
    let islands = state.islands;
    if (opts.fuseFromTabId && settings.tabIslandsMode === 'auto') {
      const parent = tabs.find((t) => t.id === opts.fuseFromTabId);
      if (parent && !parent.internal) {
        if (parent.islandId && islands.some((i) => i.id === parent.islandId)) {
          tab.islandId = parent.islandId;
          islands = islands.map((i) => (i.id === parent.islandId ? { ...i, collapsed: false } : i));
        } else {
          const island = { id: uid('island'), name: hostOf(url) || 'Cluster', color: ISLAND_COLORS[islands.length % ISLAND_COLORS.length], collapsed: false };
          islands = [...islands, island];
          tabs = tabs.map((t) => (t.id === parent.id ? { ...t, islandId: island.id } : t));
          tab.islandId = island.id;
        }
      }
    }
    set({
      tabs: [...tabs, tab], islands, activeTabId: tab.id, splitTabs: opts.activate === false ? state.splitTabs : [],
      modal: null, tabMenu: null, reader: null,
      recentTabs: [tab.id, ...state.recentTabs.filter((x) => x !== tab.id)].slice(0, 30),
    });
    cue('open');
    return tab.id;
  },

  activateTab(id) {
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
    let splitTabs = state.splitTabs;
    if (splitTabs.length && !splitTabs.includes(id)) splitTabs = [];
    if (splitTabs.length === 1) splitTabs = [];
    set({
      activeTabId: id, splitTabs, modal: null, tabMenu: null, reader: null,
      recentTabs: [id, ...state.recentTabs.filter((x) => x !== id)].slice(0, 30),
      tabs: state.tabs.map((t) => (t.id === id ? { ...t, sleeping: false, lastActive: Date.now() } : t)),
    });
  },

  wakeTab(id) {
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
    set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, sleeping: false, loading: false, lastActive: Date.now() } : t)) });
  },

  sleepTab(id) {
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab || tab.internal) return;
    if (id === state.activeTabId || state.splitTabs.includes(id)) {
      actions.showToast('The active tab cannot sleep. Switch away first.', 'warn');
      return;
    }
    set({ tabs: setTabsPatch(state.tabs, id, { sleeping: true }) });
  },

  sleepOthers() {
    let count = 0;
    const next = state.tabs.map((t) => {
      if (!t.internal && !t.sleeping && t.id !== state.activeTabId && !state.splitTabs.includes(t.id)) {
        count += 1;
        return { ...t, sleeping: true };
      }
      return t;
    });
    set({ tabs: next });
    actions.showToast(count ? `Hibernated ${count} background tab${count === 1 ? '' : 's'}.` : 'No background tabs to hibernate.', count ? 'success' : 'info');
  },

  closeTab(id) {
    const idx = state.tabs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const closing = state.tabs[idx];
    let tabs = state.tabs.filter((t) => t.id !== id);
    let splitTabs = state.splitTabs.filter((t) => t !== id);
    if (splitTabs.length < 2) splitTabs = [];
    let islands = cleanupIslands(tabs, state.islands);
    let activeTabId = state.activeTabId;
    if (tabs.length === 0) {
      const fresh = defaultHomeTab(state.settings);
      tabs = [fresh];
      activeTabId = fresh.id;
      splitTabs = [];
      islands = [];
    } else if (closing.id === activeTabId) {
      let candidate;
      if (state.settings.tabCloseBehavior === 'last') {
        const lastId = state.recentTabs.find((rid) => rid !== id && tabs.some((t) => t.id === rid));
        candidate = tabs.find((t) => t.id === lastId);
      } else if (state.settings.tabCloseBehavior === 'prev') {
        candidate = tabs[Math.max(0, idx - 1)] || tabs[tabs.length - 1];
      }
      if (!candidate) candidate = tabs[Math.min(idx, tabs.length - 1)];
      activeTabId = candidate.id;
      if (splitTabs.length) activeTabId = splitTabs[0];
    }
    if (splitTabs.length && !splitTabs.includes(activeTabId)) activeTabId = splitTabs[0];
    tabs = tabs.map((t) => (t.id === activeTabId ? { ...t, sleeping: false, lastActive: Date.now() } : t));
    set({
      tabs, islands, splitTabs: splitTabs.length >= 2 ? splitTabs : [], activeTabId,
      recentTabs: state.recentTabs.filter((x) => x !== id), tabMenu: null,
    });
    cue('close');
  },

  updateTabFromPage(label, patch) {
    if (!label.startsWith('tab-')) return;
    const id = label.slice(4);
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
    const next = {};
    if (patch.url) { next.url = patch.url; next.favicon = faviconFor(patch.url); }
    if (patch.title) {
      const { title, unread } = cleanTitle(patch.title);
      if (title && !/^https?:\/\//i.test(title)) next.title = title;
      if (unread) next.unread = unread;
    }
    if (patch.loading !== undefined) next.loading = patch.loading;
    if (patch.url && patch.loading === false) next.sleeping = false;
    set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, ...next } : t)) });
  },

  patchTab(id, patch) {
    set({ tabs: setTabsPatch(state.tabs, id, patch) });
  },

  async navigateActive(input) {
    // Preview builds have no native page-status events; settle the spinner shortly after.
    function settlePreviewLoad(id) {
      window.setTimeout(() => {
        const t = state.tabs.find((x) => x.id === id);
        if (t && t.loading) actions.patchTab(id, { loading: false });
      }, 420);
    }
    const url = normalizeUrl(input, state.settings.searchEngine);
    if (url === 'grid://home' || url === 'grid://settings' || url === 'grid://blank') {
      actions.openInternal(url === 'grid://home' ? 'home' : url === 'grid://blank' ? 'blank' : 'settings');
      return;
    }
    const tab = state.tabs.find((t) => t.id === state.activeTabId);
    if (!tab) { actions.openExternalTab(url); return; }
    const now = Date.now();
    if (tab.internal === 'home' || tab.internal === 'blank') {
      set({
        tabs: state.tabs.map((t) => (t.id === tab.id
          ? { ...t, internal: undefined, url, title: titleFromUrl(url), favicon: faviconFor(url), sleeping: false, loading: true, lastActive: now, islandId: null }
          : t)),
        modal: null, splitTabs: [],
      });
      actions.recordHistory(url);
      if (!isTauri) settlePreviewLoad(tab.id);
      return;
    }
    if (tab.internal === 'settings') { actions.openExternalTab(url); return; }
    if (tab.sleeping) {
      set({
        tabs: state.tabs.map((t) => (t.id === tab.id
          ? { ...t, url, title: titleFromUrl(url), favicon: faviconFor(url), sleeping: false, loading: true, lastActive: now }
          : t)),
      });
      actions.recordHistory(url);
      if (!isTauri) settlePreviewLoad(tab.id);
      return;
    }
    set({ tabs: state.tabs.map((t) => (t.id === tab.id ? { ...t, loading: true } : t)) });
    try {
      const finalUrl = await backend.navigateWebview(`tab-${tab.id}`, url);
      const safeUrl = /^https?:/i.test(finalUrl) ? finalUrl : url;
      set({
        tabs: state.tabs.map((t) => (t.id === tab.id
          ? { ...t, url: safeUrl, title: titleFromUrl(safeUrl), favicon: faviconFor(safeUrl), lastActive: now, loading: false }
          : t)),
      });
      actions.recordHistory(safeUrl);
    } catch (e) {
      set({ tabs: state.tabs.map((t) => (t.id === tab.id ? { ...t, loading: false } : t)) });
      actions.showToast(String(e), 'danger');
    }
  },

  /* ---------------- Islands ---------------- */
  newIslandWithTab(tabId) {
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab || tab.internal || tab.islandId) return;
    const island = { id: uid('island'), name: hostOf(tab.url) || 'Cluster', color: ISLAND_COLORS[state.islands.length % ISLAND_COLORS.length], collapsed: false };
    set({
      islands: [...state.islands, island],
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, islandId: island.id } : t)),
      tabMenu: null,
    });
    actions.showToast('New island created. Drag tabs onto it to add them.', 'success');
  },
  soloTab(id) {
    set({ splitTabs: [], splitLayout: 'cols', activeTabId: id, tabs: setTabsPatch(state.tabs, id, { sleeping: false, lastActive: Date.now() }) });
  },
  fuseTabs(sourceId, targetId) {
    if (sourceId === targetId) return;
    const source = state.tabs.find((t) => t.id === sourceId);
    const target = state.tabs.find((t) => t.id === targetId);
    if (!source || !target || source.internal || target.internal) {
      actions.showToast('Only web tabs can join an island.', 'info');
      return;
    }
    let nextIslands = [...state.islands];
    let targetIslandId = target.islandId;
    if (!targetIslandId || !nextIslands.some((i) => i.id === targetIslandId)) {
      const island = { id: uid('island'), name: hostOf(target.url) || 'Cluster', color: ISLAND_COLORS[nextIslands.length % ISLAND_COLORS.length], collapsed: false };
      nextIslands.push(island);
      targetIslandId = island.id;
    }
    const nextTabs = state.tabs.map((t) => {
      if (t.id === target.id || t.id === source.id) return { ...t, islandId: targetIslandId };
      return t;
    });
    const cleaned = cleanupIslands(nextTabs, nextIslands).map((i) => (i.id === targetIslandId ? { ...i, collapsed: false } : i));
    set({ tabs: nextTabs, islands: cleaned });
  },
  moveTabToIsland(tabId, islandId) {
    const tab = state.tabs.find((t) => t.id === tabId);
    const island = state.islands.find((i) => i.id === islandId);
    if (!tab || !island || tab.internal) return;
    const nextTabs = state.tabs.map((t) => (t.id === tabId ? { ...t, islandId } : t));
    set({ tabs: nextTabs, islands: cleanupIslands(nextTabs, state.islands).map((i) => (i.id === islandId ? { ...i, collapsed: false } : i)) });
  },
  removeTabFromIsland(tabId) {
    const nextTabs = state.tabs.map((t) => (t.id === tabId ? { ...t, islandId: null } : t));
    set({ tabs: nextTabs, islands: cleanupIslands(nextTabs, state.islands) });
  },
  toggleIsland(islandId) {
    const island = state.islands.find((i) => i.id === islandId);
    if (!island) return;
    const members = state.tabs.filter((t) => t.islandId === islandId);
    if (island.collapsed) {
      set({ islands: state.islands.map((i) => (i.id === islandId ? { ...i, collapsed: false } : i)) });
      return;
    }
    let slept = 0;
    const nextTabs = state.tabs.map((t) => {
      if (t.islandId === islandId && !t.internal && !t.sleeping && t.id !== state.activeTabId && !state.splitTabs.includes(t.id)) {
        slept += 1;
        return { ...t, sleeping: true };
      }
      return t;
    });
    set({ islands: state.islands.map((i) => (i.id === islandId ? { ...i, collapsed: true } : i)), tabs: nextTabs });
    actions.showToast(`Island collapsed · ${members.length} tab${members.length === 1 ? '' : 's'}, ${slept} asleep.`, 'info');
  },
  setIslandColor(islandId, color) {
    set({ islands: state.islands.map((i) => (i.id === islandId ? { ...i, color } : i)) });
  },
  renameIsland(islandId, name) {
    set({ islands: state.islands.map((i) => (i.id === islandId ? { ...i, name: String(name).trim().slice(0, 22) || i.name } : i)) });
  },
  ungroupIsland(islandId) {
    set({ tabs: state.tabs.map((t) => (t.islandId === islandId ? { ...t, islandId: null } : t)), islands: state.islands.filter((i) => i.id !== islandId) });
  },
  async autoGroupTabs() {
    if (state.settings.tabIslandsMode !== 'auto') {
      actions.showToast('Tab Islands are set to manual or disabled in Settings → Tabs.', 'info');
      return;
    }
    const external = state.tabs.filter((t) => !t.internal && t.url.startsWith('http'));
    if (!external.length) { actions.showToast('No web tabs to group yet. Open a few sites first.', 'info'); return; }
    try {
      const suggestions = await backend.autoGroupTabs(external.map((t) => ({ id: t.id, title: t.title, url: t.url })));
      const customRules = parseGroupRules(state.settings.groupRules);
      const newIslands = [];
      const assignments = new Map();
      const customNames = new Map();
      const customMembers = new Map();
      for (const t of external) {
        const host = hostOf(t.url);
        const rule = customRules.find((r) => r.pattern.test(host) || r.pattern.test(t.url));
        if (rule) customMembers.set(rule.name, [...(customMembers.get(rule.name) || []), t.id]);
      }
      for (const [name, ids] of customMembers) {
        if (ids.length < 2) continue;
        const island = { id: uid('island'), name, color: ISLAND_COLORS[newIslands.length % ISLAND_COLORS.length], collapsed: false };
        newIslands.push(island);
        customNames.set(name, island.id);
        ids.forEach((id) => assignments.set(id, island.id));
      }
      for (const group of suggestions) {
        const remaining = group.tabIds.filter((id) => !assignments.has(id));
        if (remaining.length < 2) { group.tabIds.forEach((id) => { if (!assignments.has(id)) assignments.set(id, null); }); continue; }
        const existingName = [...customNames.keys()].find((n) => n.toLowerCase() === group.name.toLowerCase());
        if (existingName) { remaining.forEach((id) => assignments.set(id, customNames.get(existingName))); continue; }
        const island = {
          id: uid('island'), name: group.name,
          color: ISLAND_COLORS.includes(group.color) ? group.color : ISLAND_COLORS[newIslands.length % ISLAND_COLORS.length], collapsed: false,
        };
        newIslands.push(island);
        remaining.forEach((id) => assignments.set(id, island.id));
      }
      set({
        tabs: state.tabs.map((t) => (assignments.has(t.id) ? { ...t, islandId: assignments.get(t.id) ?? null } : { ...t, islandId: null })),
        islands: newIslands,
      });
      actions.showToast(newIslands.length ? `Grouped tabs into ${newIslands.length} island${newIslands.length === 1 ? '' : 's'}.` : 'No matching groups found.', 'success');
    } catch (e) {
      actions.showToast(`Auto-group failed: ${String(e)}`, 'danger');
    }
  },

  /* ---------------- Split view ---------------- */
  toggleSplit() {
    if (state.splitTabs.length >= 2) { set({ splitTabs: [], splitLayout: 'cols' }); actions.showToast('Split View closed.', 'info'); return; }
    const active = state.tabs.find((t) => t.id === state.activeTabId);
    if (!active || active.internal) { actions.showToast('Open a web page to use Split View.', 'warn'); return; }
    const other = state.tabs
      .filter((t) => !t.internal && !t.sleeping && t.id !== state.activeTabId && t.url.startsWith('http'))
      .sort((a, b) => b.lastActive - a.lastActive)[0];
    if (!other) { actions.showToast('Open a second awake tab to tile it beside this one.', 'warn'); return; }
    set({ splitTabs: [state.activeTabId, other.id], splitLayout: 'cols' });
  },
  applySplitLayout(layout) {
    const active = state.tabs.find((t) => t.id === state.activeTabId);
    if (!active || active.internal) { actions.showToast('Open a web page first.', 'warn'); return; }
    const desired = layout === 'grid' ? 4 : 2;
    const chosen = [state.activeTabId];
    for (const id of state.splitTabs) {
      if (id !== state.activeTabId && chosen.length < desired) {
        const t = state.tabs.find((x) => x.id === id);
        if (t && !t.internal && !t.sleeping) chosen.push(id);
      }
    }
    for (const t of [...state.tabs].filter((t) => !t.internal && !t.sleeping && t.id !== state.activeTabId && !chosen.includes(t.id) && t.url.startsWith('http')).sort((a, b) => b.lastActive - a.lastActive)) {
      if (chosen.length >= desired) break;
      chosen.push(t.id);
    }
    if (chosen.length < 2) { actions.showToast('Split View needs at least two awake web tabs.', 'warn'); return; }
    const chosenSet = new Set(chosen);
    set({
      splitTabs: chosen, splitLayout: layout, tabMenu: null,
      islands: state.islands.map((i) => (state.tabs.some((t) => chosenSet.has(t.id) && t.islandId === i.id) ? { ...i, collapsed: false } : i)),
    });
  },
  closePane(tabId) {
    const remaining = state.splitTabs.filter((id) => id !== tabId);
    if (remaining.length < 2) set({ splitTabs: [], activeTabId: remaining[0] || state.activeTabId });
    else set({ splitTabs: remaining, activeTabId: state.activeTabId === tabId ? remaining[0] : state.activeTabId });
  },

  /* ---------------- Bookmarks, history, pocket, downloads ---------------- */
  addBookmark(url, title) {
    if (!/^https?:/i.test(url)) { actions.showToast('Only web pages can be bookmarked.', 'warn'); return; }
    if (state.bookmarks.some((b) => b.url === url)) { actions.showToast('Already in Bookmarks.', 'info'); return; }
    const item = { id: uid('bm'), url, title: title || titleFromUrl(url), addedAt: Date.now() };
    set({ bookmarks: [item, ...state.bookmarks].slice(0, 500) });
    actions.showToast('Bookmark saved.', 'success');
  },
  removeBookmark(id) { set({ bookmarks: state.bookmarks.filter((b) => b.id !== id) }); },
  recordHistory(url, title) {
    if (!/^https?:/i.test(url)) return;
    if (state.history[0]?.url === url) return;
    const item = { id: uid('hist'), url, title: title || titleFromUrl(url), visitedAt: Date.now() };
    set({ history: [item, ...state.history].slice(0, 300) });
  },
  removeHistory(id) { set({ history: state.history.filter((h) => h.id !== id) }); },
  clearHistory() { set({ history: [] }); actions.showToast('History cleared.', 'success'); },
  removePocket(id) { set({ pocket: state.pocket.filter((p) => p.id !== id) }); },
  openPocketItem(id) {
    const item = state.pocket.find((p) => p.id === id);
    if (!item) return;
    const tabId = actions.openExternalTab(item.url, { title: item.title });
    if (tabId) set({ pocket: state.pocket.filter((p) => p.id !== id) });
  },
  addDownload(item) {
    const existing = state.downloads.find((d) => d.id === item.id);
    set({ downloads: existing ? state.downloads.map((d) => (d.id === item.id ? { ...d, ...item } : d)) : [item, ...state.downloads] });
  },
  updateDownload(id, patch) { set({ downloads: state.downloads.map((d) => (d.id === id ? { ...d, ...patch } : d)) }); },
  removeDownload(id) { set({ downloads: state.downloads.filter((d) => d.id !== id) }); },
  clearFinishedDownloads() {
    const finished = state.downloads.filter((d) => d.status !== 'active');
    if (!finished.length) { actions.showToast('No finished downloads to clear.', 'info'); return; }
    set({ downloads: state.downloads.filter((d) => d.status === 'active') });
    actions.showToast(`Cleared ${finished.length} finished download${finished.length === 1 ? '' : 's'} from the list.`, 'info');
  },

  /* ---------------- Reader ---------------- */
  async openReader(url) {
    if (!/^https?:/i.test(url)) { actions.showToast('Open a web page first to use Reader Mode.', 'warn'); return; }
    const seq = ++readerSeq;
    set({ readerLoading: true, readerError: '', reader: null });
    try {
      const article = await backend.fetchReader(url);
      if (seq !== readerSeq) return;
      set({ reader: article, readerLoading: false, readerError: '' });
    } catch (e) {
      if (seq !== readerSeq) return;
      set({ readerLoading: false, readerError: String(e).replace(/^Error:\s*/, '') || 'Reader Mode could not extract this page.' });
    }
  },
  closeReader() {
    readerSeq += 1;
    set({ reader: null, readerLoading: false, readerError: '' });
  },

  /* ---------------- Settings and status ---------------- */
  updateSettings(patch) { set({ settings: { ...state.settings, ...patch } }); },
  replaceSettingsFromDisk(settings) {
    if (JSON.stringify(settings) === JSON.stringify(state.settings)) return;
    set({ settings });
  },
  setModCatalog(modCatalog) { set({ modCatalog }); },
  setRestartRequired(restartRequired) { if (state.restartRequired !== restartRequired) set({ restartRequired }); },
  setAdblockStatus(adblockStatus) { set({ adblockStatus }); },
  setNetworkStatus(networkStatus) { set({ networkStatus, restartRequired: networkStatus.restartRequired || state.restartRequired }); },
  setTelemetry(telemetry) { set({ telemetry }); },
};

/** Sector hibernation timers live outside the store. Called by main.js when the active sector changes. */
export function scheduleSectorHibernation(id) {
  window.clearTimeout(hibernateTimers.get(id));
  hibernateTimers.delete(id);
  if (!id || id === state.activeSectorId) return;
  const sector = state.sectors.find((s) => s.id === id);
  if (!sector || !sector.hibernateSec) return;
  hibernateTimers.set(id, window.setTimeout(() => {
    hibernateTimers.delete(id);
    actions.hibernateSector(id);
  }, sector.hibernateSec * 1000));
}
export function clearSectorHibernation(id) {
  window.clearTimeout(hibernateTimers.get(id));
  hibernateTimers.delete(id);
}
export function cancelPanelPark() {
  if (state.parkedPanel) set({ parkedPanel: null });
}

export function activeTabOf() {
  return state.tabs.find((t) => t.id === state.activeTabId);
}
