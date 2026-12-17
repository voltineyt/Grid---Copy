import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { state, actions } from '../store.js';

const THEMES = [
  { id: 'dark', label: 'Dark' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'light', label: 'Light' },
];

let lastKey = '';

function prettyDate(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 24);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function renderReader(s) {
  const el = document.getElementById('reader');
  if (!el) return;
  const open = !!(s.reader || s.readerLoading || s.readerError);
  if (!open) {
    if (lastKey) { el.className = 'reader-stage hidden'; el.innerHTML = ''; lastKey = ''; }
    return;
  }
  el.className = `reader-stage reader-${s.settings.readerTheme}`;
  const key = `${s.readerLoading ? 1 : 0}:${s.readerError}:${s.reader?.url || ''}`;
  if (key !== lastKey) {
    lastKey = key;
    const reader = s.reader;
    el.innerHTML = `<header class="reader-bar">
        <div class="reader-bar-left">
          <span class="reader-badge">Reader</span>
          ${reader ? `<span class="reader-meta">${esc(reader.site)} · ${reader.readingMinutes} min read · ${reader.wordCount} words</span>` : ''}
          ${s.readerLoading ? '<span class="reader-meta">Extracting article…</span>' : ''}
        </div>
        <div class="reader-controls">
          <div class="reader-type" role="group" aria-label="Reader text size">
            <button type="button" data-action="reader-font-dec" title="Smaller text" aria-label="Smaller text">${icon('minus', 14)}</button>
            <span class="reader-font-val">${s.settings.readerFontSize}px</span>
            <button type="button" data-action="reader-font-inc" title="Larger text" aria-label="Larger text">${icon('plus', 14)}</button>
          </div>
          <div class="reader-themes" role="group" aria-label="Reader theme">
            ${THEMES.map((t) => `<button type="button" data-action="reader-theme" data-theme="${t.id}" class="${s.settings.readerTheme === t.id ? 'active' : ''}">${t.label}</button>`).join('')}
          </div>
          ${reader ? `<button type="button" class="icon-btn" data-action="reader-bookmark" title="Bookmark this article" aria-label="Bookmark this article">${icon('bookmark', 15)}</button>
            <button type="button" class="btn sm" data-action="reader-original">Original ${icon('arrow-up-right', 12)}</button>` : ''}
          <button type="button" class="icon-btn" data-action="reader-close" title="Close Reader (Esc)" aria-label="Close Reader">${icon('x', 16)}</button>
        </div>
      </header>
      <div class="reader-scroll">
        ${s.readerLoading ? `<div class="reader-state"><span class="spinner lg"></span><strong>Extracting the article…</strong><p>Grid is fetching the page, removing ads and scripts, and rebuilding a clean document.</p></div>` : ''}
        ${s.readerError && !s.readerLoading ? `<div class="reader-state"><div class="reader-state-icon">${icon('refresh', 22)}</div><strong>Reader Mode could not read this page</strong><p>${esc(s.readerError)}</p><div class="reader-state-actions"><button type="button" class="btn primary sm" data-action="reader-retry">Try again</button><button type="button" class="btn sm" data-action="reader-close">Back to the page</button></div></div>` : ''}
        ${reader && !s.readerLoading ? `<article class="reader-article" style="font-size:${s.settings.readerFontSize}px">
            <div class="reader-article-head">
              <div class="reader-kicker">${esc(reader.site)}${reader.byline ? ` · ${esc(reader.byline)}` : ''}${reader.published ? ` · ${esc(prettyDate(reader.published))}` : ''}</div>
              <h1>${esc(reader.title)}</h1>
              ${reader.excerpt ? `<p class="reader-excerpt">${esc(reader.excerpt)}</p>` : ''}
            </div>
            <div class="reader-content">${reader.contentHtml || ''}</div>
            <footer class="reader-foot"><span>End · ${reader.wordCount} words</span><button type="button" data-action="reader-original">Open original ${icon('arrow-up-right', 11)}</button></footer>
          </article>` : ''}
      </div>`;
  }
  const article = el.querySelector('.reader-article');
  if (article) {
    article.style.fontSize = `${s.settings.readerFontSize}px`;
    // Some extractors (and the preview adapter) repeat the headline inside the article body.
    const first = article.querySelector('.reader-content > h1:first-child');
    const title = s.reader?.title || '';
    if (first && title && first.textContent.trim().toLowerCase() === title.trim().toLowerCase()) first.remove();
  }
  const fontVal = el.querySelector('.reader-font-val');
  if (fontVal) fontVal.textContent = `${s.settings.readerFontSize}px`;
  el.querySelectorAll('.reader-themes button').forEach((b) => b.classList.toggle('active', b.dataset.theme === s.settings.readerTheme));
}

export function initReader() {
  const el = document.getElementById('reader');
  if (!el) return;

  el.addEventListener('click', (e) => {
    const articleLink = e.target.closest('.reader-content a[href]');
    if (articleLink && el.contains(articleLink)) {
      const href = articleLink.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        const tabId = actions.openExternalTab(href);
        if (tabId) actions.closeReader();
      }
      return;
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'reader-close') actions.closeReader();
    else if (action === 'reader-font-dec') actions.updateSettings({ readerFontSize: Math.max(14, state.settings.readerFontSize - 1) });
    else if (action === 'reader-font-inc') actions.updateSettings({ readerFontSize: Math.min(24, state.settings.readerFontSize + 1) });
    else if (action === 'reader-theme') actions.updateSettings({ readerTheme: btn.dataset.theme });
    else if (action === 'reader-bookmark') {
      const r = state.reader;
      if (r) actions.addBookmark(r.resolvedUrl || r.url, r.title);
    } else if (action === 'reader-original') {
      const r = state.reader;
      if (!r) return;
      actions.openExternalTab(r.resolvedUrl || r.url, { title: r.title });
      actions.closeReader();
    } else if (action === 'reader-retry') {
      const active = state.tabs.find((t) => t.id === state.activeTabId);
      const url = state.reader?.url || (active && !active.internal ? active.url : '');
      if (url) void actions.openReader(url);
    }
  });
}
