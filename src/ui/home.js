import { backend } from '../lib/bridge.js';
import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { SEARCH_ENGINES } from '../lib/types.js';
import { hostOf, prettyUrl, relativeTime, faviconFor } from '../lib/url.js';
import { subscribe, state as storeState, actions } from '../store.js';
import { pinGlyphHtml } from './glyph.js';
import { openSettingsSection } from './nav.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function mountHome(container) {
  let alive = true;
  let newsItems = [];
  let newsState = 'loading';
  let lastPinsRef = null;
  let lastHistoryRef = null;
  const engineName = (SEARCH_ENGINES.find((e) => e.id === storeState.settings.searchEngine) || SEARCH_ENGINES[0]).name;
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  container.innerHTML = `<div class="home">
    <div class="home-inner">
      <header class="home-greet">
        <h1>${greeting()}.</h1>
        <p>${esc(dateLabel)}</p>
      </header>
      <form class="home-search" id="home-search-form" autocomplete="off">
        ${icon('search', 19)}
        <input id="home-search-input" type="text" placeholder="Search ${esc(engineName)} or enter an address" spellcheck="false" autocomplete="off" aria-label="Search or enter an address">
        <span class="home-kbd">Enter</span>
      </form>
      <section class="home-section">
        <div class="home-label"><span>Favourites</span></div>
        <div class="home-favs" id="home-favs"></div>
      </section>
      <section class="home-section hidden" id="home-recent-sec">
        <div class="home-label"><span>Recent</span><button type="button" data-action="home-open-history">History</button></div>
        <div class="home-recent" id="home-recent"></div>
      </section>
      <section class="home-section" id="home-news-sec">
        <div class="home-label"><span>Headlines</span><span class="home-label-actions">
          <button type="button" data-action="home-refresh-news" aria-label="Refresh headlines">${icon('refresh', 12)} Refresh</button>
          <button type="button" data-action="home-open-news">Open News</button>
        </span></div>
        <div class="home-news" id="home-news"></div>
      </section>
    </div>
    <footer class="home-status">
      <button type="button" data-action="home-status-shields" id="home-st-shield"></button>
      <button type="button" data-action="home-status-routing" id="home-st-route"></button>
      <button type="button" data-action="home-status-memory" id="home-st-mem"></button>
    </footer>
  </div>`;

  const $ = (sel) => container.querySelector(sel);
  const favsEl = $('#home-favs');
  const recentSec = $('#home-recent-sec');
  const recentEl = $('#home-recent');
  const newsEl = $('#home-news');
  const stShield = $('#home-st-shield');
  const stRoute = $('#home-st-route');
  const stMem = $('#home-st-mem');

  function renderFavs(s) {
    favsEl.innerHTML = s.pins.map((pin) => `<button type="button" class="fav-tile" data-action="home-open-pin" data-id="${esc(pin.id)}" title="${esc(pin.name)}">
        ${pinGlyphHtml(pin, 18)}
        <span class="fav-name">${esc(pin.name)}</span>
      </button>`).join('') +
      `<button type="button" class="fav-tile fav-add" data-action="home-add-pin" title="Pin a site">
        <span class="fav-add-icon">${icon('plus', 18)}</span><span class="fav-name">Add site</span>
      </button>`;
  }

  function renderRecent(s) {
    const rows = s.history.filter((h) => /^https?:/i.test(h.url)).slice(0, 6);
    recentSec.classList.toggle('hidden', rows.length === 0);
    recentEl.innerHTML = rows.map((h) => {
      const fav = faviconFor(h.url);
      return `<button type="button" class="recent-item" data-action="home-open-url" data-url="${esc(h.url)}" title="${esc(h.url)}">
        <span class="recent-fav"><img src="${esc(fav)}" alt="" width="14" height="14"><span class="fav-fallback">${icon('globe', 12)}</span></span>
        <span class="recent-title">${esc(h.title)}</span>
        <span class="recent-host">${esc(hostOf(h.url))}</span>
        <span class="recent-time">${esc(relativeTime(h.visitedAt))}</span>
      </button>`;
    }).join('');
  }

  function renderNews() {
    if (newsState === 'loading') {
      newsEl.innerHTML = '<div class="home-news-state"><span class="spinner sm"></span> Loading headlines…</div>';
    } else if (newsState === 'error') {
      newsEl.innerHTML = `<div class="home-news-state">Headlines are not available right now. <button type="button" data-action="home-refresh-news">Try again</button></div>`;
    } else if (!newsItems.length) {
      newsEl.innerHTML = '<div class="home-news-state">No headlines right now.</div>';
    } else {
      newsEl.innerHTML = newsItems.map((item, i) => `<button type="button" class="home-news-item" data-action="home-open-news-item" data-index="${i}" title="${esc(item.title)}">
          <span class="home-news-index">${i + 1}</span>
          <span class="home-news-title">${esc(item.title)}</span>
          <span class="home-news-meta">${esc(item.source)}${item.published ? ` · ${esc(relativeTime(item.published))}` : ''}</span>
        </button>`).join('');
    }
  }

  function update(s) {
    if (!alive) return;
    if (s.pins !== lastPinsRef) { lastPinsRef = s.pins; renderFavs(s); }
    if (s.history !== lastHistoryRef) { lastHistoryRef = s.history; renderRecent(s); }
    const net = s.networkStatus;
    const shieldNames = ['Shield off', 'Essential shield', 'Standard shield', 'Strict shield', 'Faraday cage'];
    stShield.innerHTML = `${icon('shield', 13)}<span>${shieldNames[s.settings.adblockLevel] || `Shield L${s.settings.adblockLevel}`}</span>`;
    const route = net.killSwitchEngaged ? 'Kill switch active' : ['Direct', 'Encrypted DNS', 'App proxy', 'Full tunnel', 'Tor circuit'][s.settings.vpnLevel] || 'Direct';
    stRoute.innerHTML = `${icon('globe', 13)}<span>${route}</span>`;
    stMem.innerHTML = `${icon('gauge', 13)}<span>${s.telemetry.ramUsedMb || 0} MB of ${s.settings.ramCapMb} MB</span>`;
  }

  async function loadNews() {
    newsState = 'loading';
    renderNews();
    try {
      const items = await backend.fetchNews('hn');
      if (!alive) return;
      newsItems = (items || []).slice(0, 4);
      newsState = 'ready';
    } catch {
      if (!alive) return;
      newsState = 'error';
    }
    renderNews();
  }

  container.addEventListener('submit', (e) => {
    if (e.target.id !== 'home-search-form') return;
    e.preventDefault();
    const input = $('#home-search-input');
    const value = input.value.trim();
    if (!value) return;
    input.value = '';
    void actions.navigateActive(value);
  });

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'home-open-pin') actions.openPin(btn.dataset.id);
    else if (action === 'home-add-pin') actions.setModal({ type: 'addPin' });
    else if (action === 'home-open-url') actions.openExternalTab(btn.dataset.url);
    else if (action === 'home-open-history') actions.setDrawer('history');
    else if (action === 'home-refresh-news') void loadNews();
    else if (action === 'home-open-news') actions.setDrawer('news');
    else if (action === 'home-open-news-item') {
      const item = newsItems[Number(btn.dataset.index)];
      if (item) actions.openExternalTab(item.link, { title: item.title });
    } else if (action === 'home-status-shields') openSettingsSection('shields');
    else if (action === 'home-status-routing') openSettingsSection('routing');
    else if (action === 'home-status-memory') actions.toggleDrawer('telemetry');
  });

  container.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.parentElement?.classList.contains('recent-fav')) img.parentElement.classList.add('img-failed');
  }, true);

  update(storeState);
  renderNews();
  void loadNews();
  const unsub = subscribe(update);
  return () => {
    alive = false;
    unsub();
  };
}
