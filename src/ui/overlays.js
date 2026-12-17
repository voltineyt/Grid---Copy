import { backend } from '../lib/bridge.js';
import { icon } from '../lib/icons.js';
import { esc, clamp } from '../lib/dom.js';
import { fuzzyFilter, highlightParts } from '../lib/fuzzy.js';
import {
  ACCENT_PRESETS, ADBLOCK_LEVELS, SEARCH_ENGINES, SECTOR_HIBERNATE_OPTIONS, SECTOR_ICONS, SLEEP_OPTIONS,
} from '../lib/types.js';
import { hostOf, prettyUrl, normalizeUrl, titleFromUrl, isWhitelisted } from '../lib/url.js';
import { state, actions } from '../store.js';
import { openSettingsSection } from './nav.js';
import { activeSectorOf, sectorAccentHex } from './appearance.js';
import { pinGlyphHtml } from './glyph.js';

const keys = { palette: '', pin: '', sectorMenu: '', sectorModal: '', tabMenu: '', kill: '' };
let paletteItems = [];
let paletteResults = [];
let paletteActive = 0;
let killBusy = null;
let regions = {};

const zoomFactor = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1;

const PIN_COLORS = ['#00DDF5', '#FACC15', '#32D6A0', '#A78BFA', '#FF4D6A'];
const PIN_ICONS = [
  { key: '', label: 'Favicon' }, { key: 'si:github', label: 'GitHub' }, { key: 'si:youtube', label: 'YouTube' },
  { key: 'si:discord', label: 'Discord' }, { key: 'si:spotify', label: 'Spotify' }, { key: 'si:whatsapp', label: 'WhatsApp' },
  { key: 'spark', label: 'Spark' }, { key: 'local', label: 'Local' }, { key: 'hn', label: 'Hacker News' },
];

function sectorMeta(sec) {
  const tabs = sec.id === state.activeSectorId ? state.tabs.length : (sec.data?.tabs?.length || 0);
  const shield = sec.shieldLevel === null || sec.shieldLevel === undefined ? 'Shield default' : `Shield L${sec.shieldLevel}`;
  const vpn = sec.vpnLevel === null || sec.vpnLevel === undefined ? 'VPN default' : `VPN L${sec.vpnLevel}`;
  return `${tabs} tab${tabs === 1 ? '' : 's'} · ${shield} · ${vpn}`;
}

/* ------------------------------------------------------------------ */
/* Palette                                                             */
/* ------------------------------------------------------------------ */

function buildPaletteItems() {
  const engineName = (SEARCH_ENGINES.find((e) => e.id === state.settings.searchEngine) || SEARCH_ENGINES[0]).name;
  const S = () => state;
  const cmds = [
    { id: 'a-new', group: 'Commands', label: 'New tab', hint: 'Ctrl T', kw: 'open home dashboard', icon: icon('plus', 15), run: () => actions.newHomeTab() },
    { id: 'a-pin', group: 'Commands', label: 'Pin a site to the Busbar', hint: 'Discord, Spotify, localhost…', kw: 'add url busbar rail', icon: icon('pin', 15), run: () => actions.setModal({ type: 'addPin' }) },
    { id: 'a-split', group: 'Commands', label: S().splitTabs.length >= 2 ? 'Close Split View' : 'Tile tabs in Split View', hint: '2 columns', kw: 'split pane grid tile', icon: icon('columns', 15), run: () => actions.toggleSplit() },
    { id: 'a-grid', group: 'Commands', label: 'Tile up to 4 tabs in a 2×2 grid', hint: 'Split View', kw: 'split grid four panes', icon: icon('layers', 15), run: () => actions.applySplitLayout('grid') },
    { id: 'a-group', group: 'Commands', label: 'Auto-group tabs into islands', kw: 'island cluster group workspace', icon: icon('sparkles', 15), run: () => void actions.autoGroupTabs() },
    { id: 'a-sleep', group: 'Commands', label: 'Hibernate all background tabs', kw: 'sleep memory ram free', icon: icon('moon', 15), run: () => actions.sleepOthers() },
    { id: 'a-sync', group: 'Commands', label: S().settings.syncScroll ? 'Turn off synced scrolling' : 'Sync scrolling across Split View', kw: 'split scroll', icon: icon('up-down', 15), run: () => actions.updateSettings({ syncScroll: !S().settings.syncScroll }) },
    { id: 'a-settings', group: 'Commands', label: 'Open Settings', kw: 'preferences control room config', icon: icon('settings', 15), run: () => openSettingsSection('shields') },
    { id: 'a-notes', group: 'Commands', label: 'Open Notes', kw: 'scratchpad markdown', icon: icon('note', 15), run: () => actions.setDrawer('notes') },
    { id: 'a-downloads', group: 'Commands', label: 'Open Downloads', kw: 'fetch sha256 files', icon: icon('download', 15), run: () => actions.setDrawer('downloads') },
    { id: 'a-telemetry', group: 'Commands', label: 'Open Resource Monitor', kw: 'ram cpu memory limit telemetry', icon: icon('gauge', 15), run: () => actions.setDrawer('telemetry') },
    { id: 'a-news', group: 'Commands', label: 'Open News', kw: 'rss atom headlines the wire', icon: icon('news', 15), run: () => actions.setDrawer('news') },
    { id: 'a-routing', group: 'Commands', label: 'Open routing and DNS settings', kw: 'vpn proxy tor doh', icon: icon('globe', 15), run: () => openSettingsSection('routing') },
    ...ADBLOCK_LEVELS.map((l) => ({
      id: `a-shield-${l.level}`, group: 'Commands', label: `Shield → L${l.level} ${l.name}`, hint: l.tag, kw: 'adblock tracker shield block level',
      icon: icon('shield', 15),
      run: () => { actions.updateSettings({ adblockLevel: l.level }); actions.showToast(`Shield L${l.level} · ${l.name}. Reload pages for full effect.`, 'success'); },
    })),
  ];
  const tabs = S().tabs.filter((t) => t.id !== S().activeTabId).map((t) => ({
    id: `t-${t.id}`, group: 'Tabs', label: t.title, hint: t.internal ? t.url : prettyUrl(t.url), kw: t.url,
    icon: icon(t.internal ? 'layers' : 'globe', 15), run: () => actions.activateTab(t.id),
  }));
  const pins = S().pins.map((p) => ({
    id: `p-${p.id}`, group: 'Pins', label: p.name, hint: `${p.mode === 'panel' ? 'Panel' : 'Tab'} · ${hostOf(p.url) || p.url}`, kw: p.url,
    icon: p.mode === 'panel' ? icon('panel', 15) : icon('globe', 15),
    run: () => { actions.setDrawer(null); actions.openPin(p.id); },
  }));
  const sectors = S().sectors.map((sec, i) => ({
    id: `s-${sec.id}`, group: 'Sectors', label: `Switch to ${sec.icon} ${sec.name}`, hint: i < 9 ? `Ctrl ${i + 1}` : '', kw: `workspace sector ${sec.name}`,
    icon: icon('layers', 15), run: () => actions.switchSector(sec.id),
  }));
  return { engineName, items: [...cmds, ...sectors, ...tabs, ...pins] };
}

function paletteListHtml() {
  const q = document.querySelector('#palette-input')?.value || '';
  const trimmed = q.trim();
  const { engineName, items } = buildPaletteItems();
  const filtered = trimmed ? fuzzyFilter(trimmed, items, (i) => `${i.label} ${i.hint || ''} ${i.kw || ''}`).map((m) => m.item) : items;
  paletteResults = filtered.slice(0, 40);
  if (trimmed) {
    const looksUrl = /^https?:\/\//i.test(trimmed) || /\.[a-z]{2,}/i.test(trimmed) || trimmed.includes('localhost');
    paletteResults.push({
      id: 'go-query', group: 'Go', label: `Go to “${trimmed}”`, hint: looksUrl ? 'Open URL' : `Search ${engineName}`,
      icon: icon('search', 15), run: () => void actions.navigateActive(trimmed),
    });
  }
  if (paletteActive >= paletteResults.length) paletteActive = Math.max(0, paletteResults.length - 1);
  if (!paletteResults.length) return `<div class="palette-empty">No commands match “${esc(trimmed)}”.</div>`;
  let lastGroup = '';
  return paletteResults.map((item, idx) => {
    const showGroup = item.group !== lastGroup;
    lastGroup = item.group;
    const parts = highlightParts(item.label, trimmed);
    const label = parts.map((p) => (p.hit ? `<mark>${esc(p.text)}</mark>` : esc(p.text))).join('');
    return `${showGroup ? `<div class="palette-group">${esc(item.group)}</div>` : ''}
      <button type="button" class="palette-item ${idx === paletteActive ? 'active' : ''}" data-ov="palette-pick" data-index="${idx}">
        <span class="palette-icon">${item.icon}</span>
        <span class="palette-text"><span class="palette-label">${label}</span>${item.hint ? `<span class="palette-hint">${esc(item.hint)}</span>` : ''}</span>
        ${idx === paletteActive ? '<span class="palette-enter">↵</span>' : ''}
      </button>`;
  }).join('');
}

function updatePaletteList() {
  const list = document.querySelector('#palette-list');
  if (!list) return;
  list.innerHTML = paletteListHtml();
  list.querySelector('.palette-item.active')?.scrollIntoView({ block: 'nearest' });
}

function choosePalette(index) {
  const item = paletteResults[index];
  if (!item) return;
  actions.closeModal();
  item.run();
}

function renderPalette() {
  const key = state.modal?.type === 'palette' ? 'open' : '';
  if (key === keys.palette) return;
  keys.palette = key;
  if (!key) { regions.palette.innerHTML = ''; return; }
  paletteActive = 0;
  regions.palette.innerHTML = `<div class="overlay palette-overlay" data-ov="palette-backdrop">
    <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="palette-input-row">
        ${icon('search', 17)}
        <input id="palette-input" type="text" placeholder="Type a command, tab, pinned site or address…" spellcheck="false" autocomplete="off" aria-label="Command palette search">
        <kbd>Esc</kbd>
      </div>
      <div class="palette-list" id="palette-list"></div>
      <footer class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></footer>
    </div>
  </div>`;
  const input = regions.palette.querySelector('#palette-input');
  updatePaletteList();
  input.focus();
  input.addEventListener('input', () => { paletteActive = 0; updatePaletteList(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); if (paletteResults.length) paletteActive = (paletteActive + 1) % paletteResults.length; updatePaletteList(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); if (paletteResults.length) paletteActive = (paletteActive - 1 + paletteResults.length) % paletteResults.length; updatePaletteList(); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); choosePalette(paletteActive); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); actions.closeModal(); }
  });
}

/* ------------------------------------------------------------------ */
/* Add / edit pin modal                                                */
/* ------------------------------------------------------------------ */

function renderPinModal() {
  const modal = state.modal?.type === 'addPin' ? state.modal : null;
  const key = modal ? `pin:${modal.pinId || 'new'}` : '';
  if (key === keys.pin) return;
  keys.pin = key;
  if (!modal) { regions.modal.innerHTML = ''; return; }
  const editing = modal.pinId ? state.pins.find((p) => p.id === modal.pinId) : null;
  const form = {
    mode: editing?.mode || state.settings.defaultPinMode,
    color: editing?.color || PIN_COLORS[0],
    awake: editing ? !editing.sleep : false,
  };
  regions.modal.innerHTML = `<div class="overlay" data-ov="modal-backdrop">
    <form class="modal-card pin-modal" id="pin-form" role="dialog" aria-modal="true" aria-label="${editing ? 'Edit pin' : 'Pin a site'}">
      <header class="modal-head">
        <div><div class="modal-kicker">${editing ? 'Edit pin' : 'New pin'}</div><h2>${editing ? 'Edit pinned site' : 'Pin a site'}</h2></div>
        <button type="button" class="icon-btn" data-ov="close-modal" aria-label="Close">${icon('x', 16)}</button>
      </header>
      <div class="pin-preview">
        <span id="pin-preview-glyph"></span>
        <div class="pin-preview-text"><div class="pin-preview-name" id="pin-preview-name"></div><div class="pin-preview-url" id="pin-preview-url"></div></div>
        <span class="pin-preview-mode" id="pin-preview-mode"></span>
      </div>
      <div class="form-grid">
        <label class="field wide"><span>URL</span><input class="input" id="pin-url" type="text" value="${esc(editing?.url || '')}" placeholder="https://discord.com/app or localhost:5173" spellcheck="false" autocomplete="off" autofocus></label>
        <label class="field"><span>Name</span><input class="input" id="pin-name" type="text" value="${esc(editing?.name || '')}" placeholder="From domain" maxlength="28"></label>
        <label class="field"><span>Icon</span><select class="select" id="pin-icon">${PIN_ICONS.map((i) => `<option value="${esc(i.key)}" ${((editing?.icon || '') === i.key) ? 'selected' : ''}>${esc(i.label)}</option>`).join('')}</select></label>
      </div>
      <div class="pin-section">
        <span class="field-label">Open as</span>
        <div class="mode-grid">
          <button type="button" class="mode-card ${form.mode === 'panel' ? 'active' : ''}" data-pin-mode="panel" aria-pressed="${form.mode === 'panel'}">
            <span class="mode-icon">${icon('panel', 18)}</span>
            <span><strong>Side panel</strong><span>Docks beside the current page in a resizable web view.</span></span>
          </button>
          <button type="button" class="mode-card ${form.mode === 'tab' ? 'active' : ''}" data-pin-mode="tab" aria-pressed="${form.mode === 'tab'}">
            <span class="mode-icon">${icon('arrow-up-right', 18)}</span>
            <span><strong>Full tab</strong><span>Opens one persistent tab and returns to it on click.</span></span>
          </button>
        </div>
      </div>
      <div class="pin-row">
        <div class="pin-color-block">
          <span class="field-label">Colour</span>
          <div class="color-row">${PIN_COLORS.map((c) => `<button type="button" class="color-dot ${form.color === c ? 'active' : ''}" data-pin-color="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</div>
        </div>
        <button type="button" role="switch" aria-checked="${form.awake}" class="awake-toggle ${form.awake ? 'on' : ''}" id="pin-awake">
          <span class="toggle ${form.awake ? 'on' : ''}"><span class="toggle-knob"></span></span>
          <span><strong>Stay awake</strong><small>Never auto-sleep. Exempt from the tab limit.</small></span>
        </button>
      </div>
      <div class="form-error hidden" id="pin-error"></div>
      <footer class="modal-foot">
        ${editing ? `<button type="button" class="btn danger-ghost" data-ov="pin-delete" data-id="${esc(editing.id)}">${icon('trash', 14)} Remove pin</button>` : '<span class="modal-hint">Right-click a pin to edit. Double-click to rename.</span>'}
        <div class="modal-foot-right">
          <button type="button" class="btn" data-ov="close-modal">Cancel</button>
          <button type="submit" class="btn primary">${icon(editing ? 'check' : 'plus', 14)} ${editing ? 'Save pin' : 'Pin to Busbar'}</button>
        </div>
      </footer>
    </form>
  </div>`;

  const $ = (sel) => regions.modal.querySelector(sel);
  const urlInput = $('#pin-url');
  const nameInput = $('#pin-name');
  const iconSelect = $('#pin-icon');
  const errorEl = $('#pin-error');

  const refreshPreview = () => {
    const raw = urlInput.value.trim();
    const previewUrl = /^https?:\/\//i.test(raw) ? raw : (raw ? normalizeUrl(raw, state.settings.searchEngine) : '');
    const pin = {
      name: nameInput.value.trim() || hostOf(previewUrl) || 'Pinned site', url: previewUrl || 'https://…', icon: iconSelect.value, color: form.color,
    };
    $('#pin-preview-glyph').innerHTML = pinGlyphHtml(pin, 20);
    $('#pin-preview-name').textContent = pin.name;
    $('#pin-preview-url').textContent = previewUrl || 'https://…';
    $('#pin-preview-mode').textContent = form.mode === 'panel' ? 'Panel' : 'Tab';
  };

  regions.modal.querySelector('.pin-modal').addEventListener('click', (e) => {
    const modeBtn = e.target.closest('[data-pin-mode]');
    if (modeBtn) {
      form.mode = modeBtn.dataset.pinMode;
      regions.modal.querySelectorAll('[data-pin-mode]').forEach((b) => { b.classList.toggle('active', b === modeBtn); b.setAttribute('aria-pressed', String(b === modeBtn)); });
      refreshPreview();
      return;
    }
    const colorBtn = e.target.closest('[data-pin-color]');
    if (colorBtn) {
      form.color = colorBtn.dataset.pinColor;
      regions.modal.querySelectorAll('[data-pin-color]').forEach((b) => b.classList.toggle('active', b === colorBtn));
      refreshPreview();
    }
  });

  $('#pin-awake').addEventListener('click', (e) => {
    form.awake = !form.awake;
    e.currentTarget.classList.toggle('on', form.awake);
    e.currentTarget.setAttribute('aria-checked', String(form.awake));
    e.currentTarget.querySelector('.toggle').classList.toggle('on', form.awake);
  });

  urlInput.addEventListener('input', () => { errorEl.classList.add('hidden'); refreshPreview(); });
  nameInput.addEventListener('input', refreshPreview);
  iconSelect.addEventListener('change', refreshPreview);
  urlInput.addEventListener('blur', () => {
    if (nameInput.value.trim()) return;
    const host = hostOf(normalizeUrl(urlInput.value, state.settings.searchEngine));
    if (host) nameInput.value = host.split('.')[0].replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
    refreshPreview();
  });

  $('#pin-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = urlInput.value.trim();
    if (!raw) { errorEl.textContent = 'Enter a URL first.'; errorEl.classList.remove('hidden'); return; }
    const normalized = normalizeUrl(raw, state.settings.searchEngine);
    if (!/^https?:\/\//i.test(normalized)) { errorEl.textContent = 'Pins need an http or https URL.'; errorEl.classList.remove('hidden'); return; }
    const finalName = (nameInput.value.trim() || hostOf(normalized) || 'Pinned site').slice(0, 28);
    const pin = {
      id: editing?.id || `pin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: finalName, url: normalized, icon: iconSelect.value, color: form.color, mode: form.mode, sleep: !form.awake, badge: editing?.badge,
    };
    actions.addOrUpdatePin(pin);
    actions.closeModal();
    actions.showToast(editing ? `Updated ${pin.name}.` : `${pin.name} pinned to the Busbar.`, 'success');
  });
  refreshPreview();
}

/* ------------------------------------------------------------------ */
/* Sector menu, sector editor, tab menu, kill switch, hover card       */
/* ------------------------------------------------------------------ */

function renderSectorMenu() {
  const key = state.sectorMenuOpen ? `open:${state.activeSectorId}:${state.sectors.map((s) => `${s.id}:${s.name}:${s.icon}:${s.accent}:${s.shieldLevel}:${s.vpnLevel}`).join('|')}` : '';
  if (key === keys.sectorMenu) return;
  keys.sectorMenu = key;
  if (!key) { regions.sectorMenu.innerHTML = ''; return; }
  const pill = document.querySelector('.sector-pill');
  const rect = pill ? pill.getBoundingClientRect() : { left: 60, bottom: 48 };
  const z = zoomFactor();
  const vw = window.innerWidth / z;
  const vh = window.innerHeight / z;
  const left = clamp(Math.round(rect.left / z), 8, Math.max(8, vw - 300));
  const top = Math.min(Math.round(rect.bottom / z + 8), Math.max(8, vh - 360));
  const sector = activeSectorOf(state);
  regions.sectorMenu.innerHTML = `<div class="menu-backdrop" data-ov="close-menus"></div>
    <div class="popover sector-menu" id="sector-menu" role="menu" style="left:${left}px;top:${top}px">
      <div class="menu-label">Sectors</div>
      ${state.sectors.map((sec, i) => {
        const accent = sectorAccentHex(sec);
        return `<button type="button" class="sector-row ${sec.id === state.activeSectorId ? 'active' : ''}" data-ov="switch-sector" data-id="${esc(sec.id)}" role="menuitem">
          <span class="sector-row-icon" ${accent ? `style="color:${esc(accent)}"` : ''}>${esc(sec.icon)}</span>
          <span class="sector-row-text"><span class="sector-row-name">${esc(sec.name)}</span><span class="sector-row-meta">${esc(sectorMeta(sec))}</span></span>
          ${i < 9 ? `<kbd>Ctrl ${i + 1}</kbd>` : ''}
          ${sec.id === state.activeSectorId ? `<span class="sector-row-check">${icon('check', 13)}</span>` : ''}
        </button>`;
      }).join('')}
      <div class="menu-sep"></div>
      <button type="button" class="menu-item" data-ov="new-sector">${icon('plus', 14)} New sector</button>
      <button type="button" class="menu-item" data-ov="edit-sector">${icon('edit', 14)} Edit “${esc(sector?.name || 'Sector')}”</button>
    </div>`;
}

function renderSectorModal() {
  const modal = state.sectorModal;
  const key = modal ? `${modal.mode}` : '';
  if (key === keys.sectorModal) return;
  keys.sectorModal = key;
  if (!modal) { regions.modal.innerHTML = ''; return; }
  keys.pin = '';
  const editing = modal.mode === 'edit' ? activeSectorOf(state) : null;
  const accent = editing?.accent || '';
  const isCustom = accent.startsWith('#');
  const accentValue = isCustom ? 'custom' : accent;
  const colorValue = isCustom ? accent : '#00DDF5';
  regions.modal.innerHTML = `<div class="overlay" data-ov="modal-backdrop">
    <form class="modal-card sector-modal" id="sector-form" role="dialog" aria-modal="true" aria-label="${editing ? 'Edit sector' : 'New sector'}">
      <header class="modal-head">
        <div><div class="modal-kicker">Grid Sectors</div><h2>${editing ? 'Edit sector' : 'New sector'}</h2></div>
        <button type="button" class="icon-btn" data-ov="close-modal" aria-label="Close">${icon('x', 16)}</button>
      </header>
      <div class="form-grid">
        <label class="field wide"><span>Name</span><input class="input" id="sector-name" type="text" maxlength="24" value="${esc(editing?.name || '')}" placeholder="Research" autocomplete="off" autofocus></label>
      </div>
      <div class="pin-section"><span class="field-label">Icon</span>
        <div class="icon-picker" id="sector-icons">${SECTOR_ICONS.map((ic) => `<button type="button" class="icon-choice ${(editing?.icon || '⚡') === ic ? 'active' : ''}" data-icon="${esc(ic)}">${esc(ic)}</button>`).join('')}</div>
      </div>
      <div class="form-grid">
        <label class="field"><span>Accent</span>
          <select class="select" id="sector-accent">
            <option value="" ${accentValue === '' ? 'selected' : ''}>Inherit global accent</option>
            ${ACCENT_PRESETS.map((a) => `<option value="${a.id}" ${accentValue === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
            <option value="custom" ${accentValue === 'custom' ? 'selected' : ''}>Custom colour…</option>
          </select>
        </label>
        <label class="field ${isCustom ? '' : 'hidden'}" id="sector-color-field"><span>Custom colour</span><input class="input color-input" type="color" id="sector-color" value="${esc(colorValue)}"></label>
        <label class="field"><span>Default shield</span>
          <select class="select" id="sector-shield">
            <option value="" ${editing?.shieldLevel === null || editing?.shieldLevel === undefined ? 'selected' : ''}>Keep current level</option>
            ${ADBLOCK_LEVELS.map((l) => `<option value="${l.level}" ${editing?.shieldLevel === l.level ? 'selected' : ''}>L${l.level} · ${esc(l.name)}</option>`).join('')}
          </select>
        </label>
        <label class="field"><span>Default routing</span>
          <select class="select" id="sector-vpn">
            <option value="" ${editing?.vpnLevel === null || editing?.vpnLevel === undefined ? 'selected' : ''}>Keep current level</option>
            ${[0, 1, 2, 3, 4].map((n) => `<option value="${n}" ${editing?.vpnLevel === n ? 'selected' : ''}>Level ${n}</option>`).join('')}
          </select>
        </label>
        <label class="field"><span>Hibernate when inactive</span>
          <select class="select" id="sector-hibernate">
            ${SECTOR_HIBERNATE_OPTIONS.map((o) => `<option value="${o.value}" ${Number(editing?.hibernateSec ?? 300) === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
          </select>
        </label>
      </div>
      <p class="sector-note">Each sector keeps its own tabs, islands, pinned sites and panel widths. Inactive sectors go to sleep after the delay you choose.</p>
      <footer class="modal-foot">
        ${editing && state.sectors.length > 1 ? `<button type="button" class="btn danger-ghost" data-ov="sector-delete">${icon('trash', 14)} Delete sector</button>` : '<span class="modal-hint">Ctrl+1…9 jumps between sectors.</span>'}
        <div class="modal-foot-right">
          <button type="button" class="btn" data-ov="close-modal">Cancel</button>
          <button type="submit" class="btn primary">${icon('check', 14)} ${editing ? 'Save sector' : 'Create sector'}</button>
        </div>
      </footer>
    </form>
  </div>`;

  const form = regions.modal.querySelector('#sector-form');
  let selectedIcon = editing?.icon || '⚡';
  form.querySelector('#sector-icons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-icon]');
    if (!b) return;
    selectedIcon = b.dataset.icon;
    form.querySelectorAll('.icon-choice').forEach((x) => x.classList.toggle('active', x === b));
  });
  const accentSelect = form.querySelector('#sector-accent');
  accentSelect.addEventListener('change', () => {
    form.querySelector('#sector-color-field').classList.toggle('hidden', accentSelect.value !== 'custom');
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = form.querySelector('#sector-name').value.trim().slice(0, 24) || 'Sector';
    const accentSel = accentSelect.value;
    const accentFinal = accentSel === 'custom' ? form.querySelector('#sector-color').value.toUpperCase() : accentSel;
    const shieldRaw = form.querySelector('#sector-shield').value;
    const vpnRaw = form.querySelector('#sector-vpn').value;
    const meta = {
      name, icon: selectedIcon, accent: accentFinal,
      shieldLevel: shieldRaw === '' ? null : Number(shieldRaw),
      vpnLevel: vpnRaw === '' ? null : Number(vpnRaw),
      hibernateSec: Number(form.querySelector('#sector-hibernate').value),
    };
    if (editing) {
      actions.updateSector(meta);
      actions.setSectorModal(null);
      actions.showToast(`Sector “${name}” updated.`, 'success');
    } else {
      actions.setSectorModal(null);
      actions.addSector(meta);
    }
  });
}

function renderTabMenu() {
  const menu = state.tabMenu;
  const key = menu ? `${menu.tabId}:${menu.x}:${menu.y}` : '';
  if (key === keys.tabMenu) return;
  keys.tabMenu = key;
  if (!menu) { regions.tabMenu.innerHTML = ''; return; }
  const tab = state.tabs.find((t) => t.id === menu.tabId);
  if (!tab) { regions.tabMenu.innerHTML = ''; keys.tabMenu = ''; return; }
  const z = zoomFactor();
  const vw = window.innerWidth / z;
  const vh = window.innerHeight / z;
  const inSplit = state.splitTabs.includes(tab.id);
  const pinned = !!(tab.pinId && state.pins.some((p) => p.id === tab.pinId));
  const otherAwake = state.tabs.some((t) => !t.internal && !t.sleeping && t.id !== tab.id && (t.url || '').startsWith('http'));
  const left = clamp(Math.round(menu.x / z), 8, Math.max(8, vw - 264));
  const top = clamp(Math.round(menu.y / z), 8, Math.max(8, vh - 320));
  regions.tabMenu.innerHTML = `<div class="menu-backdrop" data-ov="close-menus"></div>
    <div class="popover tab-menu" id="tab-menu" role="menu" style="left:${left}px;top:${top}px">
      <div class="tab-menu-head"><strong>${esc(tab.title)}</strong><span>${esc(tab.internal ? tab.url : prettyUrl(tab.url))}</span></div>
      <div class="menu-sep"></div>
      <label class="tab-menu-field"><span>Island</span>
        <select data-ov="tab-island" data-tab="${esc(tab.id)}" ${tab.internal ? 'disabled' : ''}>
          <option value="">No island</option>
          ${state.islands.map((i) => `<option value="${esc(i.id)}" ${tab.islandId === i.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}
          ${!tab.internal && !tab.islandId ? '<option value="__new">+ New island</option>' : ''}
        </select>
      </label>
      ${!tab.internal ? `
        ${inSplit
          ? `<button type="button" class="menu-item" data-ov="tab-solo" data-tab="${esc(tab.id)}">${icon('maximize', 14)} Solo tab (close Split View)</button>`
          : `<button type="button" class="menu-item" data-ov="tab-split" data-tab="${esc(tab.id)}" ${!otherAwake || tab.sleeping ? 'disabled' : ''}>${icon('columns', 14)} Open in Split View</button>`}
        <button type="button" class="menu-item" data-ov="tab-pin" data-tab="${esc(tab.id)}" ${pinned ? 'disabled' : ''}>${icon('pin', 14)} Pin to Busbar</button>
        ${pinned ? `<button type="button" class="menu-item" data-ov="tab-unpin" data-tab="${esc(tab.id)}">${icon('x', 14)} Unpin from Busbar</button>` : ''}
        <button type="button" class="menu-item" data-ov="tab-sleep" data-tab="${esc(tab.id)}" ${tab.id === state.activeTabId || inSplit ? 'disabled' : ''}>${icon('moon', 14)} Sleep tab</button>
        <button type="button" class="menu-item" data-ov="tab-duplicate" data-tab="${esc(tab.id)}">${icon('copy', 14)} Duplicate</button>` : ''}
      <div class="menu-sep"></div>
      <button type="button" class="menu-item danger" data-ov="tab-close" data-tab="${esc(tab.id)}">${icon('trash', 14)} Close tab</button>
    </div>`;
}

function renderKillSwitch() {
  const key = state.networkStatus.killSwitchEngaged && state.hydrated ? 'on' : '';
  if (key === keys.kill) return;
  keys.kill = key;
  if (!key) { regions.kill.innerHTML = ''; return; }
  const network = state.networkStatus;
  regions.kill.innerHTML = `<div class="kill-overlay" role="alertdialog" aria-modal="true" aria-label="Kill switch engaged">
    <div class="kill-card">
      <div class="kill-icon">${icon('wifi-off', 28)}</div>
      <div class="kill-kicker">Kill switch active · Level ${state.settings.vpnLevel}</div>
      <h2>Tunnel dropped.</h2>
      <p>Grid refuses new remote navigation and web view creation, so your real IP cannot leak. Restore the proxy or endpoint, then retry the tunnel.</p>
      <div class="kill-details"><div><span>Next hop</span><strong>${esc(network.nextHop)}</strong></div><div><span>Detail</span><strong>${esc(network.message)}</strong></div></div>
      <div class="kill-actions">
        <button type="button" class="btn danger" data-ov="kill-retry">${icon('refresh', 14)} Retry tunnel</button>
        <button type="button" class="btn" data-ov="kill-direct">Set routing to Direct &amp; unlock</button>
      </div>
      <p class="kill-note">WebView2 keeps the proxy flags from launch. Switching back to Direct takes effect after a restart.</p>
    </div>
  </div>`;
}

async function killRetry() {
  if (killBusy) return;
  killBusy = 'retry';
  try {
    const n = await backend.retryNetwork();
    actions.setNetworkStatus(n);
    if (!n.killSwitchEngaged) actions.showToast('Tunnel restored. Pages unlocked.', 'success');
    else actions.showToast(n.message, 'warn');
  } catch (e) { actions.showToast(String(e), 'danger'); }
  finally { killBusy = null; }
}

async function killDirect() {
  if (killBusy) return;
  killBusy = 'direct';
  try {
    const next = { ...state.settings, vpnLevel: 0 };
    await backend.saveSettings(next);
    actions.updateSettings({ vpnLevel: 0 });
    const n = await backend.retryNetwork();
    actions.setNetworkStatus(n);
    actions.showToast('Routing set to Direct. Restart Grid to clear the proxy launch flags.', 'info');
  } catch (e) { actions.showToast(String(e), 'danger'); }
  finally { killBusy = null; }
}

export function showHoverCard(tabId, rect) {
  const card = regions.card;
  if (!card) return;
  const s = state;
  const tab = s.tabs.find((t) => t.id === tabId);
  if (!tab || !s.settings.tabHoverPreview) return;
  const awakeWeb = s.tabs.filter((t) => !t.internal && !t.sleeping).length || 1;
  const avg = s.telemetry.ramUsedMb > 0 ? s.telemetry.ramUsedMb / awakeWeb : 90;
  const ram = tab.internal || tab.sleeping ? 0 : Math.max(24, Math.round(avg / 4) * 4);
  const status = tab.internal ? 'Grid' : tab.sleeping ? 'Asleep' : tab.loading ? 'Loading' : 'Live';
  const z = zoomFactor();
  const vw = window.innerWidth / z;
  const vh = window.innerHeight / z;
  let left = clamp(rect.left / z, 8, Math.max(8, vw - 308));
  let top = rect.bottom / z + 8;
  if (s.settings.tabStripPosition === 'bottom') top = Math.max(8, rect.top / z - 130);
  if (s.settings.tabStripPosition === 'vertical') { left = Math.min(rect.right / z + 10, vw - 308); top = clamp(rect.top / z, 8, vh - 140); }
  const fav = tab.favicon && !tab.internal ? `<img src="${esc(tab.favicon)}" alt="" width="16" height="16">` : icon('globe', 16);
  card.innerHTML = `<div class="hover-card" role="tooltip" style="left:${left}px;top:${Math.max(8, top)}px">
    <div class="hover-card-head"><span class="hover-fav">${fav}</span><span class="hover-domain">${esc(tab.internal ? tab.url : hostOf(tab.url) || 'page')}</span><span class="hover-status">${status}</span></div>
    <div class="hover-title">${esc(tab.title)}</div>
    <div class="hover-url">${esc(prettyUrl(tab.url))}</div>
    <div class="hover-stats"><span>RAM ${tab.sleeping ? '0 MB · hibernated' : tab.internal ? '—' : `~${ram} MB`}</span>${tab.unread ? `<span>${tab.unread} unread</span>` : ''}</div>
  </div>`;
}

export function hideHoverCard() {
  if (regions.card) regions.card.innerHTML = '';
}

export function initOverlays() {
  const root = document.getElementById('overlays');
  if (!root) return;
  root.innerHTML = '<div id="ov-sector-menu"></div><div id="ov-tab-menu"></div><div id="ov-palette"></div><div id="ov-modal"></div><div id="ov-kill"></div><div id="ov-card"></div>';
  regions = {
    sectorMenu: root.querySelector('#ov-sector-menu'),
    tabMenu: root.querySelector('#ov-tab-menu'),
    palette: root.querySelector('#ov-palette'),
    modal: root.querySelector('#ov-modal'),
    kill: root.querySelector('#ov-kill'),
    card: root.querySelector('#ov-card'),
  };

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-ov]');
    if (!el) return;
    const ov = el.dataset.ov;
    if (ov === 'palette-backdrop') { if (e.target === el) actions.closeModal(); return; }
    if (ov === 'modal-backdrop') { if (e.target === el) actions.closeModal(); return; }
    if (ov === 'close-modal') { actions.closeModal(); return; }
    if (ov === 'close-menus') { actions.setSectorMenu(false); actions.setTabMenu(null); return; }
    if (ov === 'palette-pick') { choosePalette(Number(el.dataset.index)); return; }
    if (ov === 'switch-sector') { actions.switchSector(el.dataset.id); return; }
    if (ov === 'new-sector') { actions.setSectorModal({ mode: 'create' }); return; }
    if (ov === 'edit-sector') { actions.setSectorModal({ mode: 'edit' }); return; }
    if (ov === 'sector-delete') { actions.deleteSector(state.activeSectorId); actions.setSectorModal(null); return; }
    if (ov === 'pin-delete') { actions.removePin(el.dataset.id); actions.closeModal(); actions.showToast('Pin removed from the Busbar.', 'info'); return; }
    if (ov === 'tab-sleep') { actions.sleepTab(el.dataset.tab); actions.setTabMenu(null); return; }
    if (ov === 'tab-solo') { actions.soloTab(el.dataset.tab); actions.setTabMenu(null); return; }
    if (ov === 'tab-split') {
      const tab = state.tabs.find((t) => t.id === el.dataset.tab);
      actions.setTabMenu(null);
      if (!tab || tab.internal) return;
      actions.activateTab(tab.id);
      actions.toggleSplit();
      return;
    }
    if (ov === 'tab-pin') {
      const tab = state.tabs.find((t) => t.id === el.dataset.tab);
      actions.setTabMenu(null);
      if (!tab || tab.internal) return;
      const existing = state.pins.find((p) => p.url === tab.url);
      const pin = existing || {
        id: `pin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        name: (tab.title || hostOf(tab.url) || 'Pinned site').slice(0, 28), url: tab.url, icon: '', color: '#00DDF5', mode: 'tab', sleep: false,
      };
      if (!existing) actions.addOrUpdatePin(pin);
      actions.patchTab(tab.id, { pinId: pin.id });
      actions.showToast(existing ? `Linked tab to the pinned site “${pin.name}”.` : `“${pin.name}” pinned to the Busbar.`, 'success');
      return;
    }
    if (ov === 'tab-unpin') {
      const tab = state.tabs.find((t) => t.id === el.dataset.tab);
      actions.setTabMenu(null);
      if (!tab) return;
      if (tab.pinId) actions.removePin(tab.pinId);
      actions.patchTab(tab.id, { pinId: null });
      actions.showToast('Unpinned from the Busbar.', 'info');
      return;
    }
    if (ov === 'tab-close') { actions.closeTab(el.dataset.tab); return; }
    if (ov === 'tab-duplicate') {
      const tab = state.tabs.find((t) => t.id === el.dataset.tab);
      actions.setTabMenu(null);
      if (tab) actions.openExternalTab(tab.url, { title: tab.title, forceDuplicate: true });
      return;
    }
    if (ov === 'kill-retry') { void killRetry(); return; }
    if (ov === 'kill-direct') { void killDirect(); }
  });

  root.addEventListener('change', (e) => {
    const el = e.target.closest('[data-ov="tab-island"]');
    if (!el) return;
    const id = el.dataset.tab;
    const v = el.value;
    if (v === '__new') actions.newIslandWithTab(id);
    else if (!v) actions.removeTabFromIsland(id);
    else actions.moveTabToIsland(id, v);
    actions.setTabMenu(null);
  });
}

export function renderOverlays(s) {
  if (!regions.palette) return;
  renderPalette();
  if (s.sectorModal) {
    if (keys.pin) {
      keys.pin = '';
      if (regions.modal.querySelector('.pin-modal')) regions.modal.innerHTML = '';
    }
    renderSectorModal();
  } else {
    if (keys.sectorModal) {
      keys.sectorModal = '';
      if (regions.modal.querySelector('.sector-modal')) { regions.modal.innerHTML = ''; keys.pin = ''; }
    }
    renderPinModal();
  }
  renderSectorMenu();
  renderTabMenu();
  renderKillSwitch();
  if (!s.tabHoverPreview) hideHoverCard();
}
