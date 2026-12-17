import { backend } from '../lib/bridge.js';
import { icon, brandMark } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { state, actions, workspaceSnapshot, sectorsSnapshot } from '../store.js';
import { activeSectorOf, sectorAccentHex } from './appearance.js';

const ROUTE_SHORT = ['Direct', 'DoH', 'Proxy', 'Tunnel', 'Tor'];
const SHIELD_NAMES = ['Off', 'Essential', 'Standard', 'Strict', 'Faraday'];

export async function closeWindowFlow() {
  if (state.settings.confirmCloseAll && state.tabs.length > 1 && !window.confirm(`Close Grid with ${state.tabs.length} tabs open?`)) return;
  const patch = {};
  if (state.settings.clearOnExitHistory) patch.history = [];
  if (state.settings.clearOnExitDownloads) patch.downloads = [];
  if (patch.history || patch.downloads) {
    Object.assign(state, patch);
    await new Promise((r) => window.setTimeout(r, 60));
  }
  try { await backend.saveWorkspace(workspaceSnapshot()); } catch { /* best effort */ }
  try { await backend.saveSectors(sectorsSnapshot()); } catch { /* best effort */ }
  try { await backend.windowControl('close'); } catch { /* preview */ }
}

let tbRefs = null;

function buildTitlebar(el) {
  el.innerHTML = `
    <div class="titlebar-left">
      <span class="brand" title="Grid">${brandMark(19)}<span class="brand-word" id="tb-brand-word">GRID</span><span class="brand-badge hidden" id="tb-brand-badge"></span></span>
      <button type="button" class="sector-pill" id="tb-sector-pill" data-action="open-sectors" title="Switch sector (Ctrl+Tab)">
        <span class="sector-pill-icon" id="tb-sector-icon">⚡</span>
        <span class="sector-pill-name" id="tb-sector-name">Main</span>
        ${icon('chevron-down', 12)}
      </button>
    </div>
    <div class="titlebar-drag" data-tauri-drag-region></div>
    <div class="titlebar-center" id="tb-center">
      <button type="button" class="title-status" id="tb-status" data-action="open-telemetry" title="Open resource monitor">
        <span class="status-dot" id="tb-status-dot"></span>
        <span class="status-strong" id="tb-status-shield"></span>
        <span class="status-sep">·</span><span id="tb-status-route"></span>
        <span class="status-sep">·</span><span id="tb-status-ram"></span>
      </button>
      <div class="title-toast hidden" id="tb-toast" role="status"></div>
    </div>
    <div class="titlebar-right" data-tauri-drag-region>
      <span class="kill-chip hidden" id="tb-kill-chip">${icon('wifi-off', 11)} Tunnel dropped</span>
    </div>
    <div class="window-controls">
      <button type="button" class="win-btn" data-action="win-min" title="Minimize" aria-label="Minimize"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M2 6h8" stroke="currentColor" stroke-width="1.2" fill="none"/></svg></button>
      <button type="button" class="win-btn" data-action="win-max" title="Maximize" aria-label="Maximize"><svg width="12" height="12" viewBox="0 0 12 12"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1" stroke="currentColor" stroke-width="1.1" fill="none"/></svg></button>
      <button type="button" class="win-btn close" data-action="win-close" title="Close" aria-label="Close"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.2" fill="none"/></svg></button>
    </div>`;
  tbRefs = {
    word: el.querySelector('#tb-brand-word'), badge: el.querySelector('#tb-brand-badge'),
    pill: el.querySelector('#tb-sector-pill'), sectorIcon: el.querySelector('#tb-sector-icon'), sectorName: el.querySelector('#tb-sector-name'),
    status: el.querySelector('#tb-status'), dot: el.querySelector('#tb-status-dot'), shield: el.querySelector('#tb-status-shield'),
    route: el.querySelector('#tb-status-route'), ram: el.querySelector('#tb-status-ram'),
    toast: el.querySelector('#tb-toast'), kill: el.querySelector('#tb-kill-chip'), toastKey: '',
  };
}

export function renderTitlebar(s) {
  const el = document.getElementById('titlebar');
  if (!el) return;
  if (!tbRefs || tbRefs.pill?.closest('#titlebar') !== el) buildTitlebar(el);
  const r = tbRefs;
  const sector = activeSectorOf(s);
  const accent = sectorAccentHex(sector) || '';
  const net = s.networkStatus;
  const toast = s.toast;
  const route = net.killSwitchEngaged ? 'Kill switch' : (ROUTE_SHORT[s.settings.vpnLevel] || 'Direct');

  // Patch text and classes in place so the 2 s telemetry poll never replaces controls under the pointer.
  const brand = s.settings.brandName || 'GRID';
  if (r.word.textContent !== brand) r.word.textContent = brand;
  const badge = (s.settings.brandBadge || '').trim();
  r.badge.classList.toggle('hidden', !badge);
  if (badge && r.badge.textContent !== badge) r.badge.textContent = badge;

  const name = sector?.name || 'Main';
  if (r.sectorName.textContent !== name) r.sectorName.textContent = name;
  const secIcon = sector?.icon || '⚡';
  if (r.sectorIcon.textContent !== secIcon) r.sectorIcon.textContent = secIcon;
  r.pill.classList.toggle('open', !!s.sectorMenuOpen);
  if (accent) r.pill.style.setProperty('--sector-accent', accent); else r.pill.style.removeProperty('--sector-accent');

  r.status.classList.toggle('hidden', !!toast);
  r.toast.classList.toggle('hidden', !toast);
  if (toast) {
    const key = `${toast.id}:${toast.tone}:${toast.message}`;
    if (r.toastKey !== key) {
      r.toastKey = key;
      r.toast.className = `title-toast tone-${esc(toast.tone)}`;
      r.toast.innerHTML = `${icon(toast.tone === 'danger' || toast.tone === 'warn' ? 'alert' : toast.tone === 'success' ? 'check' : 'info', 13)}<span>${esc(toast.message)}</span>`;
    }
  }
  r.dot.className = `status-dot ${net.killSwitchEngaged ? 'danger' : ''}`;
  r.shield.textContent = SHIELD_NAMES[s.settings.adblockLevel] || `L${s.settings.adblockLevel}`;
  r.route.textContent = route;
  r.route.className = net.killSwitchEngaged ? 'danger-text' : '';
  r.ram.textContent = `${s.telemetry.ramUsedMb || 0} MB`;
  r.kill.classList.toggle('hidden', !net.killSwitchEngaged);
}

export function initTitlebar() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'open-sectors') actions.setSectorMenu(!state.sectorMenuOpen);
    else if (action === 'open-telemetry') actions.toggleDrawer('telemetry');
    else if (action === 'win-min') backend.windowControl('minimize').catch(() => {});
    else if (action === 'win-max') backend.windowControl('maximize').catch(() => {});
    else if (action === 'win-close') void closeWindowFlow();
  });
}
