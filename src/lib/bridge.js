import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { DEFAULT_SETTINGS, settingsFromPartial } from './types.js';

/** True inside the Tauri desktop shell. A normal browser uses the preview adapter. */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const PREVIEW_WS_KEY = 'grid.workspace.preview';
const PREVIEW_SECTORS_KEY = 'grid.workspaces.preview';

/* ------------------------------------------------------------------ */
/* Browser preview adapter                                             */
/* ------------------------------------------------------------------ */

const previewHandlers = new Map();

function emitPreview(event, payload) {
  previewHandlers.get(event)?.forEach((h) => {
    try { h(payload); } catch { /* preview listener errors must not break the UI */ }
  });
}

const previewAdblock = {
  ready: true, level: 2, totalRules: 0, essentialRules: 142, navBlocks: 0,
  lists: [
    { id: 'easylist', name: 'EasyList', rules: 0, loaded: false, enabled: true },
    { id: 'easyprivacy', name: 'EasyPrivacy', rules: 0, loaded: false, enabled: true },
    { id: 'annoyances', name: 'uBlock Annoyances', rules: 0, loaded: false, enabled: true },
    { id: 'peterlowe', name: "Peter Lowe's Ad Server List", rules: 0, loaded: false, enabled: false },
    { id: 'urlhaus', name: 'URLhaus Malware URLs', rules: 0, loaded: false, enabled: false },
  ],
};

function previewNewsFor(feed) {
  const now = Date.now();
  const feedKey = String(feed || 'hn').trim();
  const channel = feedKey.startsWith('http') ? null : feedKey;
  const host = feedKey.startsWith('http') ? feedKey.replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '') : '';
  const sets = {
    hn: { source: 'Hacker News', items: [
      'Rust in the browser: embedded webviews get a stable multi-view API',
      'Why low-RAM machines deserve fast browsers too',
      'Show HN: A zero-tracking RSS reader written in Rust',
      'The DDR3 comeback: keeping old laptops useful in 2026',
    ] },
    rust: { source: 'Rust Blog', items: ['Announcing Rust 1.90', 'cargo 1.90: faster incremental builds on spinning disks', 'This Development Cycle in Rust'] },
    twir: { source: 'This Week in Rust', items: ['This Week in Rust #580', 'This Week in Rust #579', 'This Week in Rust #578'] },
    lobsters: { source: 'Lobste.rs', items: ['Writing a tiny TCP proxy in Rust', 'The hidden cost of CSS backdrop filters', 'Plain-text accounting in 2026', 'How WebView2 stores cookies on Windows'] },
    ars: { source: 'Ars Technica', items: ['The 2026 browser privacy report: who still tracks you', 'Testing the new wave of encrypted DNS resolvers', 'Inside the effort to keep old laptops alive'] },
    bleeping: { source: 'BleepingComputer', items: ['Malicious browser extensions found harvesting form data', 'New phishing wave abuses calendar invites', 'Critical router firmware flaw actively exploited'] },
    verge: { source: 'The Verge', items: ['The browser is becoming the operating system again', 'How indie browser makers are winning users back', 'The best low-power laptops for 2026'] },
  };
  const chosen = (channel && sets[channel]) || {
    source: host || 'Custom feed',
    items: [`Latest from ${host || 'your custom feed'}`, 'Second post from the custom RSS feed', 'Third post from the custom feed'],
  };
  return chosen.items.map((title, idx) => ({
    id: `${feedKey}-${idx}`, title, link: `https://example.com/${channel || 'custom'}/${idx + 1}`, source: chosen.source,
    published: new Date(now - (idx + 1) * 1000 * 60 * (47 + idx * 31)).toISOString(),
    summary: 'Preview headline. The desktop app fetches live RSS, Atom and JSON feeds directly with Rust — no middleman, no tracking.',
    feed: feedKey,
  }));
}

function previewReader(url) {
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'example.com'; } })();
  const paragraphs = [
    'Reader Mode strips ads, scripts, navigation chrome and tracker pixels out of the page, leaving only the article. In the desktop app this extraction runs in Rust: Grid fetches the HTML itself, picks the main article container, and rebuilds a small safe document from headings, paragraphs, links, quotes, code blocks and images.',
    'Typography is tuned for long reading sessions. Use the text size buttons and the Dark / Sepia / Light selector in the Reader toolbar; both are saved into ~/.grid/config.toml so every article opens the way you like it.',
    'This preview article is sample content served by the browser preview adapter. Open Grid as the desktop app to extract real pages from any site.',
  ];
  const contentHtml = `<h1>${host} — Reader preview</h1>${paragraphs.map((p) => `<p>${p}</p>`).join('')}<blockquote>Reader Mode never loads the original page scripts.</blockquote><h2>Why it matters</h2><p>Tracking scripts and heavy ads often outweigh the article itself. A clean reading view loads faster on old hardware and keeps your attention on the text.</p>`;
  const words = paragraphs.join(' ').split(/\s+/).length + 40;
  return {
    url, resolvedUrl: url, title: `${host} — Reader preview`, site: host, byline: 'Grid preview',
    published: new Date().toISOString(), excerpt: 'A clean reading view with typography tuned for long sessions, rebuilt from the extracted article only.', contentHtml, wordCount: words, readingMinutes: Math.max(1, Math.ceil(words / 220)),
  };
}

const PREVIEW_MOD_CATALOG = {
  dir: 'C:\\Users\\you\\.grid\\mods', updatedAt: Date.now(),
  mods: [
    {
      id: 'crt-amber', name: 'CRT Amber Terminal', version: '1.0.0', description: 'Sample folder mod. Warm amber tokens, scanline vignette and trapezoidal tabs.',
      author: 'Grid Labs', enabled: true, hasCss: true, hasJs: false, cssBytes: 1840, jsBytes: 0, matches: ['*://*/*'],
      boosts: [{ domain: 'youtube.com', hasCss: true, hasJs: false }],
      userscripts: [{ name: 'Hide YouTube Shorts', description: 'Removes Shorts shelves and the sidebar entry.', version: '1.0', matches: ['https://*.youtube.com/*'], runAt: 'document-idle', sourceFile: 'youtube.user.js' }],
      sounds: ['open', 'close'], folder: 'crt-amber', error: null,
    },
    {
      id: 'glass-studio', name: 'Glass Studio', version: '0.9.0', description: 'Sample folder mod. Translucent glass panels and floating pill tabs.',
      author: 'community', enabled: true, hasCss: true, hasJs: true, cssBytes: 960, jsBytes: 420, matches: ['*://*/*'],
      boosts: [{ domain: 'github.com', hasCss: true, hasJs: false }, { domain: 'reddit.com', hasCss: true, hasJs: false }],
      userscripts: [], sounds: ['block'], folder: 'glass-studio', error: null,
    },
    {
      id: 'broken-example', name: 'half-written-mod', version: '', description: '', author: '', enabled: false, hasCss: false, hasJs: false,
      cssBytes: 0, jsBytes: 0, matches: [], boosts: [], userscripts: [], sounds: [], folder: 'half-written-mod',
      error: 'manifest.json is not valid JSON: expected value at line 2 column 3',
    },
  ],
};

function readPreviewSettings() {
  try { return settingsFromPartial(JSON.parse(localStorage.getItem('grid.preview.settings') || '{}')); } catch { return { ...DEFAULT_SETTINGS }; }
}

function previewCatalog() {
  const s = readPreviewSettings();
  return {
    ...PREVIEW_MOD_CATALOG, updatedAt: Date.now(),
    mods: PREVIEW_MOD_CATALOG.mods.map((m) => ({ ...m, enabled: !m.error && s.folderModsEnabled && !s.disabledMods.includes(m.id) })),
  };
}

let previewTelemetryTick = 0;
function previewTelemetry() {
  previewTelemetryTick += 1;
  const s = readPreviewSettings();
  const cap = s.ramCapMb || 2048;
  const used = Math.round(212 + Math.sin(previewTelemetryTick / 3) * 28 + (previewTelemetryTick % 5) * 3);
  return {
    ramUsedMb: used, ramCapMb: cap, ramLimitEnabled: s.ramLimitEnabled, ramPercent: Math.min(100, Math.round((used / cap) * 100)),
    cpuPercent: Math.round((2.4 + Math.abs(Math.sin(previewTelemetryTick / 4)) * 6.2) * 10) / 10,
    cpuCapPct: s.cpuCapPct, cpuLimitEnabled: s.cpuLimitEnabled, systemRamUsedMb: 7420, systemRamTotalMb: 16288,
    logicalCpus: navigator.hardwareConcurrency || 4, childProcesses: 3, webviews: 0, trimmedCount: 0, timestamp: Date.now(),
  };
}

function previewAutoGroup(tabs) {
  const groups = {};
  let n = 0;
  const add = (key, name, color, id) => {
    if (!groups[key]) groups[key] = { key, name, color, tabIds: [] };
    if (!groups[key].tabIds.includes(id)) groups[key].tabIds.push(id);
  };
  for (const t of tabs) {
    let host = '';
    try { host = new URL(t.url).hostname; } catch { /* ignore */ }
    const blob = `${t.title} ${t.url}`.toLowerCase();
    if (host.includes('github') || host.includes('gitlab')) add('code', 'Code', 'violet', t.id);
    else if (host.includes('youtube') || host.includes('twitch') || host.includes('spotify')) add('media', 'Media', 'rose', t.id);
    else if (host.includes('discord') || host.includes('whatsapp') || host.includes('telegram')) add('chat', 'Chat', 'emerald', t.id);
    else if (host.includes('localhost') || host.includes('127.0.0.1')) add('local', 'Local Dev', 'amber', t.id);
    else if (blob.includes('rust')) add('rust', 'Rust', 'cyan', t.id);
    else { n += 1; add(`other-${n % 3}`, 'Reading', 'cyan', t.id); }
  }
  return Object.values(groups);
}

let previewNetworkLevel = 0;
let previewKillSwitch = false;
export function setPreviewNetworkLevel(level) { previewNetworkLevel = level; }
export function emitPreviewEvent(event, payload) { emitPreview(event, payload); }

const preview = {
  async getSettings() { try { return JSON.parse(localStorage.getItem('grid.preview.settings') || '{}'); } catch { return {}; } },
  async saveSettings(s) {
    localStorage.setItem('grid.preview.settings', JSON.stringify(s));
    const cat = previewCatalog();
    emitPreview('mods-updated', cat);
    return { settings: s, restartRequired: false };
  },
  async loadWorkspace() { try { return JSON.parse(localStorage.getItem(PREVIEW_WS_KEY) || 'null'); } catch { return null; } },
  async saveWorkspace(ws) { localStorage.setItem(PREVIEW_WS_KEY, JSON.stringify(ws)); },
  async loadSectors() { try { return JSON.parse(localStorage.getItem(PREVIEW_SECTORS_KEY) || 'null'); } catch { return null; } },
  async saveSectors(data) { localStorage.setItem(PREVIEW_SECTORS_KEY, JSON.stringify(data)); },
  async getAdblockStatus() {
    const s = readPreviewSettings();
    return { ...previewAdblock, level: s.adblockLevel, lists: previewAdblock.lists.map((l) => ({ ...l, enabled: s.filterSubscriptions.includes(l.id) })) };
  },
  async checkUrl(url) { return { blocked: false, level: readPreviewSettings().adblockLevel, rule: url }; },
  async createWebview(_label, url) { return url; },
  async setWebviewLayout() {},
  async closeWebview() {},
  async navigateWebview(_label, url) { return url; },
  async webviewAction() {},
  async webviewCurrentUrl() { return ''; },
  async webviewApplyShield() {},
  async webviewInjectMods() {},
  async listMods() { return previewCatalog(); },
  async reloadMods() { const catalog = previewCatalog(); emitPreview('mods-updated', catalog); return catalog; },
  async getModSound() { throw new Error('Preview has no mod sound files. Grid synthesizes a click instead.'); },
  async fetchReader(url) { await new Promise((r) => setTimeout(r, 200)); return previewReader(url); },
  async throttleMediaWebviews() {},
  async applyWindowDecorations() {},
  async prepareExit() { return false; },
  async scrollSyncTick() {},
  async getTelemetry() { return previewTelemetry(); },
  async trimMemoryNow() {},
  async autoGroupTabs(tabs) { return previewAutoGroup(tabs); },
  async fetchNews(feed) { return previewNewsFor(feed); },
  async loadNotes() {
    return localStorage.getItem('grid.preview.notes') ||
      '# Scratchpad\n\nNotes live in `~/.grid/notes.md` in the desktop app.\n\n- [x] Pin your daily sites to the Busbar\n- [ ] Try Split View with two tabs\n- [ ] Set a RAM cap in Telemetry\n';
  },
  async saveNotes(content) { localStorage.setItem('grid.preview.notes', content); },
  async loadMods() { try { return JSON.parse(localStorage.getItem('grid.preview.mods') || 'null') || { css: '', js: '' }; } catch { return { css: '', js: '' }; } },
  async saveMods(mods) { localStorage.setItem('grid.preview.mods', JSON.stringify(mods)); },
  async startDownload() { throw new Error('Downloads need the Grid desktop app (Rust backend).'); },
  async sha256File() { throw new Error('File hashing needs the Grid desktop app (Rust backend).'); },
  async getNetworkStatus() {
    const s = readPreviewSettings();
    const level = previewNetworkLevel || s.vpnLevel;
    const labels = ['Direct / system DNS', 'Encrypted DNS (DoH)', 'App proxy', 'Full tunnel + kill switch', 'Tor / multi-hop'];
    const engaged = previewKillSwitch && (level === 3 || level === 4);
    return {
      level, nextHop: labels[level] || labels[0], reachable: !engaged, killSwitchEngaged: engaged,
      message: engaged ? 'Preview adapter: tunnel endpoint is unreachable.' : 'Preview adapter: routing flags apply in the desktop app.',
      launchArgs: '', restartRequired: false,
    };
  },
  async retryNetwork() { previewKillSwitch = false; return preview.getNetworkStatus(); },
  async windowControl() {},
  async onEvent(event, handler) {
    if (!previewHandlers.has(event)) previewHandlers.set(event, new Set());
    previewHandlers.get(event).add(handler);
    return () => previewHandlers.get(event)?.delete(handler);
  },
};

/* ------------------------------------------------------------------ */
/* Desktop adapter (Tauri invoke / events)                             */
/* ------------------------------------------------------------------ */

const tauri = {
  async getSettings() { return invoke('get_settings'); },
  async saveSettings(s) { return invoke('save_settings', { settings: s }); },
  async loadWorkspace() { return invoke('load_workspace'); },
  async saveWorkspace(ws) { return invoke('save_workspace', { workspace: ws }); },
  async loadSectors() { return invoke('load_sectors'); },
  async saveSectors(data) { return invoke('save_sectors', { data }); },
  async getAdblockStatus() { return invoke('get_adblock_status'); },
  async checkUrl(url, sourceUrl = '') { return invoke('check_url', { url, sourceUrl }); },
  async createWebview(label, url, bounds) { return invoke('create_browser_webview', { label, url, bounds }); },
  async setWebviewLayout(label, bounds, visible) { return invoke('set_webview_layout', { label, bounds, visible }); },
  async closeWebview(label) { return invoke('close_browser_webview', { label }); },
  async navigateWebview(label, url) { return invoke('navigate_browser_webview', { label, url }); },
  async webviewAction(label, action) { return invoke('browser_webview_action', { label, action }); },
  async webviewCurrentUrl(label) { return invoke('browser_webview_url', { label }); },
  async webviewApplyShield(level) { return invoke('apply_shield_to_webviews', { level }); },
  async webviewInjectMods(css, js) { return invoke('apply_mods_to_webviews', { css, js }); },
  async listMods() { return invoke('list_mods'); },
  async reloadMods() { return invoke('reload_mods'); },
  async getModSound(modId, event) { return invoke('get_mod_sound', { modId, event }); },
  async fetchReader(url) { return invoke('fetch_reader', { url }); },
  async throttleMediaWebviews(labels) { return invoke('throttle_media_webviews', { labels }); },
  async applyWindowDecorations(native) { return invoke('apply_window_decorations', { native }); },
  async prepareExit() { return invoke('prepare_exit'); },
  async scrollSyncTick(labels) { return invoke('scroll_sync_tick', { labels }); },
  async getTelemetry() { return invoke('get_telemetry'); },
  async trimMemoryNow() { return invoke('trim_memory_now'); },
  async autoGroupTabs(tabs) { return invoke('auto_group_tabs', { tabs }); },
  async fetchNews(feed) { return invoke('fetch_news', { feed }); },
  async loadNotes() { return invoke('load_notes'); },
  async saveNotes(content) { return invoke('save_notes', { content }); },
  async loadMods() { return invoke('load_mods'); },
  async saveMods(mods) { return invoke('save_mods', { mods }); },
  async startDownload(url) { return invoke('start_download', { url }); },
  async sha256File(path) { return invoke('sha256_file', { path }); },
  async getNetworkStatus() { return invoke('get_network_status'); },
  async retryNetwork() { return invoke('retry_network'); },
  async windowControl(action) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    if (action === 'minimize') await win.minimize();
    else if (action === 'maximize') await win.toggleMaximize();
    else {
      try { await invoke('prepare_exit'); } catch { /* best effort */ }
      await win.close();
    }
  },
  async onEvent(event, handler) { return listen(event, (e) => handler(e.payload)); },
};

export const backend = isTauri ? tauri : preview;

export function downloadPayloadToItem(p) {
  return {
    id: p.id, url: p.url, filename: p.filename, received: p.received, total: p.total, speedBps: p.speedBps,
    status: p.status, sha256: p.sha256, path: p.path, error: p.error, startedAt: Date.now(),
  };
}
