import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { actions } from '../store.js';
import { mountApplet } from './applets.js';

const META = {
  notes: { label: 'Notes', kicker: 'Local markdown · ~/.grid/notes.md', icon: 'note' },
  downloads: { label: 'Downloads', kicker: 'Stream · progress · SHA-256', icon: 'download' },
  telemetry: { label: 'Resource Monitor', kicker: 'Grid processes · live', icon: 'gauge' },
  news: { label: 'News', kicker: 'RSS · Atom · JSON · no tracking', icon: 'news' },
  pocket: { label: 'Reading Pocket', kicker: 'Overflow queue', icon: 'inbox' },
  bookmarks: { label: 'Bookmarks', kicker: 'Saved pages · local only', icon: 'bookmark' },
  history: { label: 'History', kicker: 'Recent pages · stored in ~/.grid', icon: 'history' },
};
const ORDER = ['notes', 'downloads', 'telemetry', 'news', 'pocket', 'bookmarks', 'history'];

let currentName = null;
let currentApplet = null;
let lastTabsHtml = '';

function availableTabs(s) {
  const modules = s.settings.railModules || {};
  return ORDER.filter((id) => (id === 'pocket' ? s.pocket.length > 0 : modules[id]));
}

function tabsHtml(s) {
  return availableTabs(s).map((id) => {
    const m = META[id];
    let badge = '';
    if (id === 'pocket' && s.pocket.length) badge = `<span class="drawer-tab-badge">${s.pocket.length}</span>`;
    else if (id === 'bookmarks' && s.bookmarks.length) badge = `<span class="drawer-tab-badge">${s.bookmarks.length}</span>`;
    else if (id === 'history' && s.history.length) badge = `<span class="drawer-tab-badge">${s.history.length}</span>`;
    else if (id === 'downloads' && s.downloads.some((d) => d.status === 'active')) badge = '<span class="drawer-tab-dot"></span>';
    return `<button type="button" class="drawer-tab ${s.drawer === id ? 'active' : ''}" data-action="drawer-set" data-id="${id}" title="${esc(m.label)}">
      ${icon(m.icon, 14)}<span>${esc(m.label)}</span>${badge}
    </button>`;
  }).join('');
}

function buildShell(s) {
  const el = document.getElementById('drawer');
  const meta = META[s.drawer];
  el.innerHTML = `<header class="drawer-head">
      <div class="drawer-title">
        <span class="drawer-icon">${icon(meta.icon, 16)}</span>
        <div><div class="drawer-name">${esc(meta.label)}</div><div class="drawer-kicker">${esc(meta.kicker)}</div></div>
      </div>
      <button type="button" class="icon-btn" data-action="drawer-close" title="Close panel" aria-label="Close panel">${icon('x', 16)}</button>
    </header>
    <nav class="drawer-tabs" aria-label="Panels"></nav>
    <div class="drawer-body" id="drawer-body"></div>`;
  const nav = el.querySelector('.drawer-tabs');
  lastTabsHtml = tabsHtml(s);
  nav.innerHTML = lastTabsHtml;
}

export function renderDrawer(s) {
  const el = document.getElementById('drawer');
  if (!el) return;
  if (!s.drawer) {
    if (currentApplet) { try { currentApplet.destroy?.(); } catch { /* ignore */ } currentApplet = null; }
    currentName = null;
    lastTabsHtml = '';
    if (!el.classList.contains('hidden')) { el.classList.add('hidden'); el.innerHTML = ''; }
    return;
  }
  el.classList.remove('hidden');
  if (currentName !== s.drawer || !el.querySelector('#drawer-body')) {
    if (currentApplet) { try { currentApplet.destroy?.(); } catch { /* ignore */ } currentApplet = null; }
    currentName = s.drawer;
    buildShell(s);
    const body = el.querySelector('#drawer-body');
    currentApplet = mountApplet(s.drawer, body);
  } else {
    const html = tabsHtml(s);
    if (html !== lastTabsHtml) {
      lastTabsHtml = html;
      el.querySelector('.drawer-tabs').innerHTML = html;
    }
  }
  try { currentApplet?.update?.(s); } catch (e) { console.error('[grid] applet update failed', e); }
}

export function initDrawer() {
  const el = document.getElementById('drawer');
  if (!el) return;
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'drawer-close') actions.setDrawer(null);
    else if (btn.dataset.action === 'drawer-set') actions.setDrawer(btn.dataset.id);
  });
}
