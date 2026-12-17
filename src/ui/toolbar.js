import { backend, isTauri } from '../lib/bridge.js';
import { icon } from '../lib/icons.js';
import { SEARCH_ENGINES } from '../lib/types.js';
import { isWhitelisted } from '../lib/url.js';
import { esc } from '../lib/dom.js';
import { state, actions } from '../store.js';
import { openSettingsSection } from './nav.js';

const SHIELD_SHORT = ['Off', 'Essential', 'Standard', 'Strict', 'Faraday'];
const ROUTE_SHORT = ['Direct', 'DoH', 'Proxy', 'Tunnel', 'Tor'];

let refs = null;
let lastTabId = '';

function runNetworkAction(action) {
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (!active || active.internal) return;
  if (active.sleeping) {
    if (action === 'reload') actions.wakeTab(active.id);
    return;
  }
  if (action === 'reload') actions.patchTab(active.id, { loading: true });
  if (!isTauri) {
    if (action === 'reload') window.setTimeout(() => {
      if (state.tabs.some((t) => t.id === active.id)) actions.patchTab(active.id, { loading: false });
    }, 450);
    return;
  }
  backend.webviewAction(`tab-${active.id}`, action).catch((e) => {
    actions.patchTab(active.id, { loading: false });
    actions.showToast(String(e), 'warn');
  });
}

export function focusOmnibox() {
  if (!refs) return;
  refs.input.focus();
  refs.input.select();
}

export function initToolbar() {
  const root = document.getElementById('toolbar');
  if (!root) return;
  root.innerHTML = `
    <div class="nav-group">
      <button type="button" class="icon-btn nav-btn" id="tb-back" data-action="nav-back" title="Back (Alt+Left)" aria-label="Back">${icon('arrow-left', 17)}</button>
      <button type="button" class="icon-btn nav-btn" id="tb-forward" data-action="nav-forward" title="Forward (Alt+Right)" aria-label="Forward">${icon('arrow-right', 17)}</button>
      <button type="button" class="icon-btn nav-btn" id="tb-reload" data-action="nav-reload" title="Reload (Ctrl+R)" aria-label="Reload">${icon('reload', 16)}</button>
      <button type="button" class="icon-btn nav-btn" id="tb-home" data-action="nav-home" title="Home" aria-label="Home">${icon('home', 16)}</button>
    </div>
    <form class="omnibox" id="omnibox-form" autocomplete="off">
      <button type="button" class="omni-shield" id="omni-shield" data-action="open-shields" title="Shield settings">${icon('shield', 14)}<span id="omni-shield-txt">L2</span></button>
      <input id="omnibox-input" class="omni-input" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Address and search" placeholder="Search or enter address">
      <span class="omni-tag hidden" id="omni-awake" title="This domain is on the sleep whitelist">AWAKE</span>
      <span class="omni-tag secure hidden" id="omni-tls" title="Encrypted connection">${icon('lock', 11)} TLS</span>
    </form>
    <div class="toolbar-right">
      <button type="button" class="icon-btn" id="tb-reader" data-action="toggle-reader" title="Reader Mode (Ctrl+Shift+R)" aria-label="Reader Mode">${icon('book-open', 16)}</button>
      <button type="button" class="icon-btn" id="tb-bookmark" data-action="toggle-bookmark" title="Bookmark (Ctrl+D)" aria-label="Bookmark">${icon('bookmark', 16)}</button>
      <button type="button" class="route-pill" id="route-pill" data-action="open-routing" title="Network routing settings">${icon('globe', 13)}<span id="route-txt">Direct</span></button>
      <div class="seg" role="group" aria-label="Split view layout">
        <button type="button" class="seg-btn" id="split-single" data-action="split-single" title="Single view" aria-label="Single view">${icon('square', 12)}</button>
        <button type="button" class="seg-btn" id="split-cols" data-action="split-cols" title="Split: 2 columns" aria-label="Split columns">${icon('columns', 14)}</button>
        <button type="button" class="seg-btn" id="split-rows" data-action="split-rows" title="Split: 2 rows" aria-label="Split rows">${icon('rows', 14)}</button>
        <button type="button" class="seg-btn" id="split-grid" data-action="split-grid" title="Split: 2×2 grid" aria-label="Split grid">${icon('grid', 14)}</button>
      </div>
      <button type="button" class="icon-btn" id="tb-sync" data-action="toggle-sync" title="Synced scrolling in Split View" aria-label="Synced scrolling">${icon('up-down', 15)}</button>
      <button type="button" class="icon-btn" id="tb-sleep" data-action="hibernate-others" title="Hibernate background tabs" aria-label="Hibernate background tabs">${icon('moon', 15)}</button>
      <button type="button" class="palette-trigger" data-action="open-palette" title="Command palette (Ctrl+K)">${icon('search', 14)}<span>Ctrl K</span></button>
    </div>`;

  refs = {
    input: root.querySelector('#omnibox-input'),
    form: root.querySelector('#omnibox-form'),
    shield: root.querySelector('#omni-shield'),
    shieldTxt: root.querySelector('#omni-shield-txt'),
    awake: root.querySelector('#omni-awake'),
    tls: root.querySelector('#omni-tls'),
    back: root.querySelector('#tb-back'),
    forward: root.querySelector('#tb-forward'),
    reload: root.querySelector('#tb-reload'),
    reader: root.querySelector('#tb-reader'),
    bookmark: root.querySelector('#tb-bookmark'),
    routePill: root.querySelector('#route-pill'),
    routeTxt: root.querySelector('#route-txt'),
    single: root.querySelector('#split-single'),
    cols: root.querySelector('#split-cols'),
    rows: root.querySelector('#split-rows'),
    grid: root.querySelector('#split-grid'),
    sync: root.querySelector('#tb-sync'),
  };

  refs.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = refs.input.value.trim();
    if (!value) return;
    refs.input.blur();
    void actions.navigateActive(value);
  });

  refs.input.addEventListener('focus', (e) => {
    const active = state.tabs.find((t) => t.id === state.activeTabId);
    if (active?.internal === 'home' || active?.internal === 'blank') {
      e.currentTarget.value = '';
    } else {
      e.currentTarget.select();
    }
  });

  refs.input.addEventListener('blur', () => {
    const active = state.tabs.find((t) => t.id === state.activeTabId);
    refs.input.value = active ? active.url : '';
  });

  refs.input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      refs.input.blur();
    }
  });

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const active = state.tabs.find((t) => t.id === state.activeTabId);
    if (action === 'nav-back') runNetworkAction('back');
    else if (action === 'nav-forward') runNetworkAction('forward');
    else if (action === 'nav-reload') runNetworkAction('reload');
    else if (action === 'nav-home') {
      const home = state.settings.startUrl && !/^(grid:\/\/|about:)/i.test(state.settings.startUrl) ? state.settings.startUrl : '';
      if (home) actions.openExternalTab(home); else actions.openInternal('home');
    } else if (action === 'open-shields') openSettingsSection('shields');
    else if (action === 'open-routing') openSettingsSection('routing');
    else if (action === 'toggle-reader') {
      if (state.reader || state.readerLoading) actions.closeReader();
      else if (active && !active.internal) void actions.openReader(active.url);
    } else if (action === 'toggle-bookmark') {
      if (!active || active.internal) return;
      const existing = state.bookmarks.find((b) => b.url === active.url);
      if (existing) { actions.removeBookmark(existing.id); actions.showToast('Bookmark removed.', 'info'); }
      else actions.addBookmark(active.url, active.title);
    } else if (action === 'split-single') { if (state.splitTabs.length >= 2) actions.toggleSplit(); }
    else if (action === 'split-cols') actions.applySplitLayout('cols');
    else if (action === 'split-rows') actions.applySplitLayout('rows');
    else if (action === 'split-grid') actions.applySplitLayout('grid');
    else if (action === 'toggle-sync') {
      const next = !state.settings.syncScroll;
      actions.updateSettings({ syncScroll: next });
      actions.showToast(next ? 'Synced scrolling armed for Split View.' : 'Synced scrolling off.', 'info');
    } else if (action === 'hibernate-others') actions.sleepOthers();
    else if (action === 'open-palette') actions.setModal({ type: 'palette' });
  });

  document.addEventListener('grid:focus-omnibox', focusOmnibox);
}

export function renderToolbar(s) {
  if (!refs) return;
  const active = s.tabs.find((t) => t.id === s.activeTabId);
  const isInternal = !!active?.internal;
  const isSleeping = !!active?.sleeping;
  const isWeb = !!active && !isInternal && !isSleeping;
  const engineName = (SEARCH_ENGINES.find((e) => e.id === s.settings.searchEngine) || SEARCH_ENGINES[0]).name;

  refs.back.disabled = !isWeb;
  refs.forward.disabled = !isWeb;
  refs.reload.disabled = !active || isInternal;
  refs.reload.innerHTML = active?.loading ? '<span class="spinner sm"></span>' : icon('reload', 16);

  const tabChanged = (active?.id || '') !== lastTabId;
  lastTabId = active?.id || '';
  if (document.activeElement !== refs.input || tabChanged) {
    refs.input.value = active ? active.url : '';
    refs.input.placeholder = active?.internal === 'home' || active?.internal === 'blank'
      ? `Search ${engineName} or enter a URL`
      : active?.internal === 'settings' ? 'grid://settings' : 'Search or enter address';
  }
  if (tabChanged && active?.internal === 'home' && document.activeElement === refs.input) refs.input.value = '';

  const level = s.settings.adblockLevel || 0;
  refs.shield.className = `omni-shield level-${level}`;
  refs.shield.title = `Shield level ${level}: ${SHIELD_SHORT[level] || 'Custom'}. Open shield settings.`;
  refs.shieldTxt.textContent = `L${level}`;

  const awake = !!active && !isInternal && isWhitelisted(active.url, s.settings.sleepWhitelist);
  refs.awake.classList.toggle('hidden', !awake);
  refs.tls.classList.toggle('hidden', !(active && active.url.startsWith('https://')));

  const readerOn = !!(s.reader || s.readerLoading);
  refs.reader.classList.toggle('active', readerOn);
  refs.reader.disabled = !isWeb && !readerOn;

  const bookmarked = !!(active && !isInternal && s.bookmarks.some((b) => b.url === active.url));
  refs.bookmark.classList.toggle('active', bookmarked);
  refs.bookmark.disabled = !active || isInternal;

  const kill = s.networkStatus.killSwitchEngaged;
  refs.routeTxt.textContent = kill ? 'Kill switch' : (ROUTE_SHORT[s.settings.vpnLevel] || 'Direct');
  refs.routePill.classList.toggle('danger', kill);

  const split = s.splitTabs.length >= 2;
  refs.single.classList.toggle('active', !split);
  refs.cols.classList.toggle('active', split && s.splitLayout === 'cols');
  refs.rows.classList.toggle('active', split && s.splitLayout === 'rows');
  refs.grid.classList.toggle('active', split && s.splitLayout === 'grid');
  refs.sync.classList.toggle('active', !!s.settings.syncScroll);
}
