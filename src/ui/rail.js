import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { state, actions } from '../store.js';
import { pinGlyphHtml } from './glyph.js';

const UTILITIES = [
  { id: 'notes', label: 'Notes', icon: 'note', hint: 'Markdown scratchpad' },
  { id: 'downloads', label: 'Downloads', icon: 'download', hint: 'Files and SHA-256' },
  { id: 'telemetry', label: 'Resource monitor', icon: 'gauge', hint: 'RAM, CPU and limits' },
  { id: 'news', label: 'News', icon: 'news', hint: 'RSS, Atom and JSON feeds' },
  { id: 'bookmarks', label: 'Bookmarks', icon: 'bookmark', hint: 'Saved pages' },
  { id: 'history', label: 'History', icon: 'history', hint: 'Recent pages' },
];

let lastSig = '';
let editingPinId = null;

export function railExpanded(s) {
  if (s.settings.railBehavior === 'expanded') return true;
  if (s.settings.railBehavior === 'autohide') return !!s.railHover;
  return !!(s.railPinned || s.railHover);
}

export function renderRail(s, force = false) {
  const rail = document.getElementById('rail');
  const app = document.getElementById('grid-root');
  if (!rail || !app) return;
  const expanded = railExpanded(s);
  const pinnedWide = s.settings.railBehavior === 'expanded' || (s.settings.railBehavior === 'always' && !!s.railPinned);
  const right = s.settings.railPosition === 'right';
  app.classList.toggle('rail-left', !right);
  app.classList.toggle('rail-right', right);
  app.classList.toggle('rail-autohide', s.settings.railBehavior === 'autohide');
  rail.classList.toggle('expanded', expanded);
  rail.classList.toggle('rail-overlay', expanded && !pinnedWide);
  rail.dataset.behavior = s.settings.railBehavior;

  const hotspot = document.getElementById('rail-hotspot');
  if (hotspot) {
    hotspot.classList.toggle('hidden', !(s.settings.railBehavior === 'autohide' && !s.railHover));
    hotspot.classList.toggle('right', right);
  }

  const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
  const activePinId = s.panelPinId || activeTab?.pinId || null;
  const activeDownloads = s.downloads.filter((d) => d.status === 'active').length;
  const modules = s.settings.railModules || {};
  const utils = UTILITIES.filter((u) => modules[u.id]);
  const sig = JSON.stringify([
    s.pins.map((p) => [p.id, p.name, p.url, p.icon || '', p.color, p.mode, p.sleep, p.badge || 0]),
    activePinId, s.drawer, s.pocket.length, activeDownloads, s.badgeScanner, s.activeSectorId, editingPinId,
    utils.map((u) => u.id), s.settings.railBehavior, s.settings.railPosition,
  ]);
  if (!force && sig === lastSig) return;
  lastSig = sig;

  rail.innerHTML = `
    <div class="rail-head">
      <button type="button" class="icon-btn rail-toggle" data-action="rail-toggle" title="${s.railPinned ? 'Collapse sidebar' : 'Keep sidebar open'}" aria-label="Toggle sidebar">${icon(s.railPinned ? 'panel-close' : 'panel-open', 16)}</button>
      <span class="rail-title">Sites</span>
    </div>
    <div class="rail-scroll">
      <div class="rail-group">
        ${s.pins.map((pin, index) => {
          const active = activePinId === pin.id;
          if (editingPinId === pin.id) {
            return `<div class="rail-item" data-pin-id="${esc(pin.id)}">
              <form class="rail-rename-form"><input class="rail-rename-input" value="${esc(pin.name)}" maxlength="28" aria-label="Rename pin"></form>
            </div>`;
          }
          return `<div class="rail-item" data-pin-id="${esc(pin.id)}">
            <button type="button" class="rail-pin ${active ? 'active' : ''}" data-action="open-pin" data-id="${esc(pin.id)}" aria-label="${esc(pin.name)}" title="">
              <span class="rail-pin-glyph">${pinGlyphHtml(pin, 17)}${s.settings.badgeScanner && pin.badge ? `<span class="rail-badge">${pin.badge > 99 ? '99+' : pin.badge}</span>` : ''}</span>
              <span class="rail-pin-text"><span class="rail-pin-name">${esc(pin.name)}</span><span class="rail-pin-sub">${index + 1} · ${pin.mode === 'panel' ? 'Panel' : 'Tab'}</span></span>
              <span class="rail-pin-meta">${pin.mode === 'panel' ? icon('panel', 12) : icon('arrow-up-right', 11)}${!pin.sleep ? '<span class="awake-dot" title="Stays awake"></span>' : ''}</span>
              <span class="rail-tip">${esc(pin.name)}${!pin.sleep ? ' · stays awake' : ''}</span>
            </button>
          </div>`;
        }).join('')}
        <div class="rail-item">
          <button type="button" class="rail-pin rail-add" data-action="add-pin" aria-label="Pin a site" title="">
            <span class="rail-pin-glyph"><span class="pin-add-icon">${icon('plus', 16)}</span></span>
            <span class="rail-pin-text"><span class="rail-pin-name">Pin a site</span></span>
            <span class="rail-tip">Pin a site</span>
          </button>
        </div>
      </div>
      <div class="rail-divider"></div>
      <div class="rail-group">
        ${utils.map((u) => `<div class="rail-item">
          <button type="button" class="rail-pin rail-utility ${s.drawer === u.id ? 'active' : ''}" data-action="open-drawer" data-id="${u.id}" aria-label="${esc(u.label)}" title="">
            <span class="rail-pin-glyph"><span class="rail-utility-icon">${icon(u.icon, 17)}</span>${u.id === 'downloads' && activeDownloads > 0 ? `<span class="rail-badge">${activeDownloads}</span>` : ''}</span>
            <span class="rail-pin-text"><span class="rail-pin-name">${esc(u.label)}</span><span class="rail-pin-sub">${esc(u.hint)}</span></span>
            <span class="rail-tip">${esc(u.label)}</span>
          </button>
        </div>`).join('')}
        ${s.pocket.length > 0 ? `<div class="rail-item">
          <button type="button" class="rail-pin rail-utility ${s.drawer === 'pocket' ? 'active' : ''}" data-action="open-drawer" data-id="pocket" aria-label="Reading Pocket" title="">
            <span class="rail-pin-glyph"><span class="rail-utility-icon">${icon('inbox', 17)}</span><span class="rail-badge">${s.pocket.length}</span></span>
            <span class="rail-pin-text"><span class="rail-pin-name">Reading Pocket</span><span class="rail-pin-sub">${s.pocket.length} saved</span></span>
            <span class="rail-tip">Reading Pocket</span>
          </button>
        </div>` : ''}
      </div>
    </div>
    <div class="rail-foot">
      <div class="rail-item">
        <button type="button" class="rail-pin rail-utility" data-action="hibernate-others" aria-label="Hibernate background tabs" title="">
          <span class="rail-pin-glyph"><span class="rail-utility-icon">${icon('moon', 17)}</span></span>
          <span class="rail-pin-text"><span class="rail-pin-name">Hibernate others</span></span>
          <span class="rail-tip">Hibernate others</span>
        </button>
      </div>
      <div class="rail-item">
        <button type="button" class="rail-pin rail-utility" data-action="rail-settings" aria-label="Settings" title="">
          <span class="rail-pin-glyph"><span class="rail-utility-icon">${icon('settings', 17)}</span></span>
          <span class="rail-pin-text"><span class="rail-pin-name">Settings</span><span class="rail-pin-sub">Control Room</span></span>
          <span class="rail-tip">Settings</span>
        </button>
      </div>
    </div>`;

  if (editingPinId) {
    const input = rail.querySelector('.rail-rename-input');
    if (input) { input.focus(); input.select(); }
  }
}

function commitPinRename(value) {
  const id = editingPinId;
  if (!id) return;
  editingPinId = null;
  const pin = state.pins.find((p) => p.id === id);
  const name = String(value || '').trim().slice(0, 28);
  if (pin && name) actions.addOrUpdatePin({ ...pin, name });
  else renderRail(state, true);
}

export function initRail() {
  const rail = document.getElementById('rail');
  if (!rail) return;

  rail.addEventListener('mouseenter', () => actions.setRailHover(true));
  rail.addEventListener('mouseover', (e) => {
    const pin = e.target.closest('.rail-pin');
    if (!pin || rail.classList.contains('expanded')) return;
    const tip = pin.querySelector('.rail-tip');
    if (!tip) return;
    const r = pin.getBoundingClientRect();
    const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1;
    tip.style.top = `${(r.top + r.height / 2) / z}px`;
    if (state.settings.railPosition === 'right') {
      tip.style.left = 'auto';
      tip.style.right = `${(window.innerWidth - r.left) / z + 10}px`;
    } else {
      tip.style.right = 'auto';
      tip.style.left = `${r.right / z + 10}px`;
    }
  });
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.parentElement?.classList.contains('pin-glyph')) img.parentElement.classList.add('img-failed');
  }, true);
  rail.addEventListener('mouseleave', () => {
    actions.setRailHover(false);
    if (editingPinId) { editingPinId = null; renderRail(state, true); }
  });

  document.getElementById('rail-hotspot')?.addEventListener('mouseenter', () => actions.setRailHover(true));
  document.getElementById('rail-hotspot')?.addEventListener('focus', () => actions.setRailHover(true));

  rail.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'rail-toggle') actions.toggleRailPinned();
    else if (action === 'open-pin') {
      const pin = state.pins.find((p) => p.id === el.dataset.id);
      if (!pin) return;
      if (pin.mode === 'panel' && state.panelPinId === pin.id) actions.closePanel();
      else actions.openPin(pin.id);
    } else if (action === 'add-pin') actions.setModal({ type: 'addPin' });
    else if (action === 'open-drawer') actions.toggleDrawer(el.dataset.id);
    else if (action === 'hibernate-others') actions.sleepOthers();
    else if (action === 'rail-settings') { actions.setDrawer(null); actions.openInternal('settings'); }
  });

  rail.addEventListener('contextmenu', (e) => {
    const item = e.target.closest('.rail-item');
    if (!item || !item.dataset.pinId || editingPinId) return;
    e.preventDefault();
    actions.setModal({ type: 'addPin', pinId: item.dataset.pinId });
  });

  rail.addEventListener('dblclick', (e) => {
    const item = e.target.closest('.rail-item');
    if (!item || !item.dataset.pinId) return;
    e.preventDefault();
    editingPinId = item.dataset.pinId;
    renderRail(state, true);
  });

  rail.addEventListener('keydown', (e) => {
    if (!e.target.classList?.contains('rail-rename-input')) return;
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); editingPinId = null; renderRail(state, true); }
  });

  rail.addEventListener('focusout', (e) => {
    if (!e.target.classList?.contains('rail-rename-input')) return;
    commitPinRename(e.target.value);
  });

  rail.addEventListener('submit', (e) => {
    if (!e.target.classList.contains('rail-rename-form')) return;
    e.preventDefault();
    commitPinRename(e.target.querySelector('input')?.value);
  });
}
