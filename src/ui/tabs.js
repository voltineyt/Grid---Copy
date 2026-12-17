import { icon } from '../lib/icons.js';
import { esc, clamp } from '../lib/dom.js';
import { hostOf, prettyUrl } from '../lib/url.js';
import { state, actions } from '../store.js';
import { showHoverCard, hideHoverCard } from './overlays.js';

let lastSig = '';
let editingIslandId = null;
let hoverTimer = 0;

function faviconHtml(tab) {
  if (tab.internal) return `<span class="tab-fav no-img">${icon('globe', 12)}</span>`;
  if (!tab.favicon) return `<span class="tab-fav no-img">${icon('globe', 12)}</span>`;
  return `<span class="tab-fav"><img src="${esc(tab.favicon)}" alt="" width="14" height="14" draggable="false"><span class="fav-fallback">${icon('globe', 12)}</span></span>`;
}

function tabHtml(tab, activeId) {
  const active = tab.id === activeId;
  return `<div class="tab ${active ? 'active' : ''} ${tab.sleeping ? 'sleeping' : ''}" role="tab" aria-selected="${active}" tabindex="0" draggable="true"
      data-action="activate-tab" data-tab="${esc(tab.id)}"
      title="${esc(tab.title)} — ${esc(tab.url)}${tab.sleeping ? ' (asleep)' : ''}">
      ${faviconHtml(tab)}
      <span class="tab-title">${esc(tab.title)}</span>
      ${tab.loading ? '<span class="spinner sm"></span>' : ''}
      ${tab.unread && !tab.loading ? `<span class="tab-unread">${tab.unread > 99 ? '99+' : tab.unread}</span>` : ''}
      ${tab.pinId ? `<span class="tab-pin" title="Pinned site">${icon('pin', 10)}</span>` : ''}
      <button type="button" class="tab-close" data-action="close-tab" data-tab="${esc(tab.id)}" title="Close tab" aria-label="Close ${esc(tab.title)}">${icon('x', 11)}</button>
    </div>`;
}

function islandHtml(island, tabs, activeId) {
  const members = tabs.filter((t) => t.islandId === island.id);
  const hasActive = members.some((t) => t.id === activeId);
  const unread = members.reduce((sum, t) => sum + (t.unread || 0), 0);
  const editing = editingIslandId === island.id;
  if (island.collapsed) {
    return `<button type="button" class="island-chip ${hasActive ? 'has-active' : ''}" data-action="island-toggle" data-island="${esc(island.id)}" style="--island:var(--island-${esc(island.color)})" title="${esc(island.name)} — ${members.length} tabs asleep">
      <span class="island-chip-bar"></span>${icon('chevron-right', 12)}<span class="island-chip-name">${esc(island.name)}</span>
      <span class="island-chip-count">${members.length}</span>${unread ? `<span class="island-chip-unread">${unread}</span>` : ''}
    </button>`;
  }
  return `<div class="island ${hasActive ? 'has-active' : ''}" data-island="${esc(island.id)}" style="--island:var(--island-${esc(island.color)})">
      <div class="island-head" data-action="island-toggle" data-island="${esc(island.id)}" title="Click to collapse and sleep · double-click to rename">
        ${icon('chevron-down', 12)}
        <button type="button" class="island-swatch" data-action="island-color" data-island="${esc(island.id)}" title="Change island colour" aria-label="Change island colour"></button>
        ${editing
          ? `<input class="island-rename" value="${esc(island.name)}" maxlength="22" aria-label="Rename island">`
          : `<span class="island-name">${esc(island.name)}</span>`}
        <span class="island-count">${members.length}</span>
      </div>
      <div class="island-tabs">${members.map((t) => tabHtml(t, activeId)).join('')}</div>
    </div>`;
}

export function renderTabs(s, force = false) {
  const el = document.getElementById('tabstrip');
  if (!el) return;
  const islandsOn = s.settings.tabIslandsMode !== 'disabled';
  const islands = islandsOn ? s.islands : [];
  const islandIds = new Set(islands.map((i) => i.id));
  const loose = s.tabs.filter((t) => !t.islandId || !islandIds.has(t.islandId));
  const sig = JSON.stringify([
    s.tabs.map((t) => [t.id, t.title, t.url, t.favicon || '', t.islandId || '', t.sleeping ? 1 : 0, t.loading ? 1 : 0, t.unread || 0, t.pinId || '']),
    islands.map((i) => [i.id, i.name, i.color, i.collapsed]),
    s.activeTabId, s.settings.tabIslandsMode, editingIslandId,
  ]);
  if (!force && sig === lastSig) return;
  lastSig = sig;
  el.innerHTML = `
    <div class="tabs-scroll" id="tabs-scroll">
      ${islands.map((i) => islandHtml(i, s.tabs, s.activeTabId)).join('')}
      ${loose.map((t) => tabHtml(t, s.activeTabId)).join('')}
      ${s.tabs.length === 0 ? '<span class="tabs-empty">No tabs</span>' : ''}
    </div>
    <div class="tabstrip-actions">
      <button type="button" class="strip-btn" data-action="new-tab" title="New tab (Ctrl+T)" aria-label="New tab">${icon('plus', 16)}</button>
      ${s.settings.tabIslandsMode === 'auto' ? `<button type="button" class="strip-btn" data-action="auto-group" title="Group tabs into islands" aria-label="Auto-group tabs">${icon('sparkles', 15)}</button>` : ''}
    </div>`;
  if (editingIslandId) {
    const input = el.querySelector('.island-rename');
    if (input) { input.focus(); input.select(); }
  }
}

function clearHover() {
  window.clearTimeout(hoverTimer);
  hoverTimer = 0;
  hideHoverCard();
}

function scheduleHover(tabId, tabEl) {
  if (!state.settings.tabHoverPreview) return;
  window.clearTimeout(hoverTimer);
  const rect = tabEl.getBoundingClientRect();
  hoverTimer = window.setTimeout(() => {
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    showHoverCard(tab.id, rect);
  }, 380);
}

export function initTabs() {
  const strip = document.getElementById('tabstrip');
  if (!strip) return;

  strip.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'new-tab') actions.newHomeTab();
    else if (action === 'auto-group') void actions.autoGroupTabs();
    else if (action === 'activate-tab') { if (state.tabMenu) actions.setTabMenu(null); actions.activateTab(el.dataset.tab); }
    else if (action === 'close-tab') { e.stopPropagation(); actions.closeTab(el.dataset.tab); }
    else if (action === 'island-toggle') {
      if (editingIslandId === el.dataset.island) return;
      actions.toggleIsland(el.dataset.island);
    } else if (action === 'island-color') {
      e.stopPropagation();
      const island = state.islands.find((i) => i.id === el.dataset.island);
      if (island) {
        const colors = ['cyan', 'amber', 'emerald', 'violet', 'rose'];
        const idx = colors.indexOf(island.color);
        actions.setIslandColor(island.id, colors[(idx + 1) % colors.length]);
      }
    }
  });

  strip.addEventListener('dblclick', (e) => {
    const head = e.target.closest('.island-head');
    if (!head || e.target.closest('input')) return;
    editingIslandId = head.dataset.island;
    renderTabs(state, true);
  });

  strip.addEventListener('focusout', (e) => {
    if (!e.target.classList?.contains('island-rename')) return;
    const id = editingIslandId;
    if (!id) return;
    editingIslandId = null;
    actions.renameIsland(id, e.target.value);
    renderTabs(state, true);
  });

  strip.addEventListener('keydown', (e) => {
    if (!e.target.classList?.contains('island-rename')) return;
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      editingIslandId = null;
      renderTabs(state, true);
    }
  });

  strip.addEventListener('contextmenu', (e) => {
    const tabEl = e.target.closest('.tab');
    if (!tabEl) return;
    e.preventDefault();
    actions.setTabMenu({ tabId: tabEl.dataset.tab, x: e.clientX, y: e.clientY });
  });

  strip.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const tabEl = e.target.closest('.tab');
    if (!tabEl) return;
    e.preventDefault();
    actions.closeTab(tabEl.dataset.tab);
  });

  strip.addEventListener('keydown', (e) => {
    if (e.target.classList?.contains('island-rename')) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const tabEl = e.target.closest('.tab');
    if (!tabEl) return;
    e.preventDefault();
    actions.activateTab(tabEl.dataset.tab);
  });

  strip.addEventListener('mouseover', (e) => {
    const tabEl = e.target.closest('.tab');
    if (!tabEl) return;
    if (e.relatedTarget && tabEl.contains(e.relatedTarget)) return;
    scheduleHover(tabEl.dataset.tab, tabEl);
  });
  strip.addEventListener('mouseout', (e) => {
    const tabEl = e.target.closest('.tab');
    if (!tabEl) return;
    if (e.relatedTarget && tabEl.contains(e.relatedTarget)) return;
    clearHover();
  });

  /* Drag and drop: tabs onto tabs or islands to group them. */
  strip.addEventListener('dragstart', (e) => {
    const tabEl = e.target.closest('.tab');
    if (!tabEl) return;
    e.dataTransfer.setData('text/plain', tabEl.dataset.tab);
    e.dataTransfer.setData('application/x-grid-tab', tabEl.dataset.tab);
    e.dataTransfer.effectAllowed = 'move';
    tabEl.classList.add('dragging');
    clearHover();
  });
  strip.addEventListener('dragend', () => {
    strip.querySelectorAll('.dragging,.drop-target').forEach((n) => n.classList.remove('dragging', 'drop-target'));
  });
  strip.addEventListener('dragover', (e) => {
    const dragTab = strip.querySelector('.tab.dragging');
    if (!dragTab) return;
    const target = e.target.closest('.tab, .island, .island-chip');
    if (!target) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    strip.querySelectorAll('.drop-target').forEach((n) => { if (n !== target) n.classList.remove('drop-target'); });
    if (!(target.classList.contains('tab') && target === dragTab)) target.classList.add('drop-target');
  });
  strip.addEventListener('drop', (e) => {
    const dragTab = strip.querySelector('.tab.dragging');
    const source = e.dataTransfer.getData('application/x-grid-tab') || dragTab?.dataset.tab;
    if (!source) return;
    e.preventDefault();
    const tabEl = e.target.closest('.tab');
    const islandEl = e.target.closest('.island, .island-chip');
    strip.querySelectorAll('.dragging,.drop-target').forEach((n) => n.classList.remove('dragging', 'drop-target'));
    if (tabEl && tabEl.dataset.tab !== source) actions.fuseTabs(source, tabEl.dataset.tab);
    else if (islandEl?.dataset.island) actions.moveTabToIsland(source, islandEl.dataset.island);
  });

  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.parentElement?.classList.contains('tab-fav')) img.parentElement.classList.add('img-failed');
  }, true);
}
