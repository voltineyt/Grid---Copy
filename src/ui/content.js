import { isTauri } from '../lib/bridge.js';
import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { hostOf, isWhitelisted, prettyUrl } from '../lib/url.js';
import { state as storeState, actions } from '../store.js';
import { mountHome } from './home.js';
import { mountSettings } from './settings.js';

let lastKey = '';
let mountedCleanup = null;

export function previewSurface(url, compact = false) {
  const host = hostOf(url) || 'page';
  return `<div class="preview-surface ${compact ? 'compact' : ''}">
    <div class="preview-top"><span class="preview-dot"></span><span class="preview-host">${esc(host)}</span><span class="preview-mode">Preview</span></div>
    <div class="preview-body">
      <div class="preview-icon">${icon('globe', compact ? 22 : 30)}</div>
      <div class="preview-title">${esc(host)}</div>
      <div class="preview-desc">The live page loads here in the desktop app.</div>
      <div class="preview-pill">${esc(prettyUrl(url))}</div>
      ${compact ? '' : '<div class="preview-lines"><span></span><span></span><span></span></div>'}
    </div>
  </div>`;
}

function faviconHtml(tab, size = 13) {
  if (!tab.favicon || tab.internal) return `<span class="pane-fav">${icon('globe', size - 2)}</span>`;
  return `<span class="pane-fav has-img"><img src="${esc(tab.favicon)}" alt="" width="${size}" height="${size}"><span class="fav-fallback">${icon('globe', size - 2)}</span></span>`;
}

function paneHtml(tab, focused, s) {
  const label = `tab-${tab.id}`;
  const awake = !tab.internal && isWhitelisted(tab.url, s.settings.sleepWhitelist);
  return `<section class="pane ${focused ? 'focused' : ''}" data-pane-tab="${esc(tab.id)}">
    <header class="pane-head">
      ${faviconHtml(tab)}
      <span class="pane-title">${esc(tab.title)}</span>
      <span class="pane-url">${esc(prettyUrl(tab.url))}</span>
      ${awake ? '<span class="pane-tag">Awake</span>' : ''}
      ${tab.loading ? '<span class="spinner sm"></span>' : ''}
      <button type="button" class="icon-btn sm" data-action="pane-solo" data-tab="${esc(tab.id)}" title="Focus this tab" aria-label="Focus this tab">${icon('maximize', 12)}</button>
      <button type="button" class="icon-btn sm" data-action="pane-close" data-tab="${esc(tab.id)}" title="Close pane" aria-label="Close pane">${icon('x', 13)}</button>
    </header>
    ${tab.sleeping
      ? `<div class="pane-sleep">${icon('moon', 19)}<span><strong>${esc(tab.title)}</strong> is asleep.</span><button type="button" class="btn primary sm" data-action="wake-tab" data-tab="${esc(tab.id)}">Wake</button></div>`
      : `<div class="webview-slot pane-slot" data-webview-slot="${esc(label)}">
          ${!isTauri ? previewSurface(tab.url) : `<div class="slot-backdrop"><div class="slot-backdrop-inner"><span class="spinner"></span><span>${tab.loading ? 'Loading' : 'Waking'} ${esc(prettyUrl(tab.url))}</span></div></div>`}
        </div>`}
  </section>`;
}

function webSlotHtml(label, url, loading) {
  return `<div class="webview-slot single-slot" data-webview-slot="${esc(label)}">
    ${!isTauri ? previewSurface(url) : `<div class="slot-backdrop"><div class="slot-backdrop-inner"><span class="spinner"></span><span>${loading ? 'Loading' : 'Opening'} ${esc(prettyUrl(url))}</span></div></div>`}
  </div>`;
}

function sleepHtml(tab) {
  return `<div class="content-area"><div class="sleep-screen">
    <div class="sleep-card">
      <div class="sleep-icon">${icon('moon', 26)}</div>
      <div class="sleep-kicker">Tab asleep</div>
      <h2>${esc(tab.title)}</h2>
      <p class="sleep-url">${esc(tab.url)}</p>
      <p class="sleep-copy">This page is unloaded to keep memory free. Wake it to load the page again.</p>
      <div class="sleep-actions">
        <button type="button" class="btn primary" data-action="wake-tab" data-tab="${esc(tab.id)}">Wake tab</button>
        <button type="button" class="btn" data-action="fresh-tab" data-tab="${esc(tab.id)}">Open a new copy</button>
      </div>
    </div>
  </div></div>`;
}

export function renderContent(s) {
  const el = document.getElementById('content');
  if (!el) return;
  const active = s.tabs.find((t) => t.id === s.activeTabId);
  let key = 'none';
  let kind = 'none';
  if (!active) { key = 'none'; kind = 'none'; }
  else if (active.internal) { key = `internal:${active.internal}:${active.id}`; kind = 'internal'; }
  else if (s.splitTabs.length >= 2) {
    const panes = s.splitTabs.map((id) => s.tabs.find((t) => t.id === id)).filter(Boolean);
    key = `split:${s.splitLayout}:${s.activeTabId}:${s.settings.syncScroll ? 1 : 0}:${panes.map((t) => `${t.id}:${t.title}:${t.url}:${t.sleeping ? 1 : 0}:${t.loading ? 1 : 0}:${isWhitelisted(t.url, s.settings.sleepWhitelist) ? 1 : 0}`).join('|')}`;
    kind = 'split';
  } else if (active.sleeping) { key = `sleep:${active.id}`; kind = 'sleep'; }
  else { key = `web:${active.id}:${active.url}:${active.loading ? 1 : 0}`; kind = 'web'; }

  if (key === lastKey) return;
  lastKey = key;
  if (mountedCleanup) { try { mountedCleanup(); } catch { /* ignore */ } mountedCleanup = null; }

  if (kind === 'internal') {
    el.className = 'content-area internal-page';
    el.innerHTML = `<div class="internal-scroll" id="internal-scroll"><div id="internal-mount"></div></div>`;
    const mount = el.querySelector('#internal-mount');
    if (active.internal === 'home') mountedCleanup = mountHome(mount);
    else if (active.internal === 'settings') mountedCleanup = mountSettings(mount);
    else el.querySelector('#internal-scroll').innerHTML = '<div class="blank-void" aria-hidden="true"></div>';
    return;
  }
  if (kind === 'none') {
    el.className = 'content-area';
    el.innerHTML = '';
    return;
  }
  if (kind === 'sleep') {
    el.className = 'content-area';
    el.innerHTML = sleepHtml(active);
    return;
  }
  if (kind === 'split') {
    const panes = s.splitTabs.map((id) => s.tabs.find((t) => t.id === id)).filter((t) => t && !t.internal);
    el.className = 'content-area split-area';
    el.innerHTML = `<div class="pane-grid layout-${esc(s.splitLayout)} panes-${panes.length}">
        ${panes.map((t) => paneHtml(t, t.id === s.activeTabId, s)).join('')}
      </div>
      ${s.settings.syncScroll ? `<div class="split-sync-badge">${icon('up-down', 11)} Synced scrolling · ${panes.length} panes</div>` : ''}`;
    return;
  }
  el.className = 'content-area single-area';
  el.innerHTML = webSlotHtml(`tab-${active.id}`, active.url, active.loading);
}

export function initContent() {
  const el = document.getElementById('content');
  if (!el) return;

  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'wake-tab') actions.wakeTab(btn.dataset.tab);
    else if (action === 'fresh-tab') {
      const tab = storeState.tabs.find((t) => t.id === btn.dataset.tab);
      if (tab) actions.openExternalTab(tab.url, { title: tab.title });
    } else if (action === 'pane-solo') actions.soloTab(btn.dataset.tab);
    else if (action === 'pane-close') actions.closePane(btn.dataset.tab);
  });

  el.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    const pane = e.target.closest('.pane');
    if (!pane) return;
    if (pane.classList.contains('focused')) return;
    actions.activateTab(pane.dataset.paneTab);
  });

  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.parentElement?.classList.contains('pane-fav')) img.parentElement.classList.add('img-failed');
  }, true);
}
