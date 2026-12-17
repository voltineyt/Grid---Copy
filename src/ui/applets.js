import { backend, isTauri } from '../lib/bridge.js';
import { icon } from '../lib/icons.js';
import { esc, clamp } from '../lib/dom.js';
import { formatBytes, formatSpeed, hostOf, normalizeUrl, prettyUrl, relativeTime } from '../lib/url.js';
import { renderMarkdown } from '../lib/markdown.js';
import { NEWS_CHANNELS, sleepLabel } from '../lib/types.js';
import { state, actions } from '../store.js';

export function mountApplet(name, container) {
  switch (name) {
    case 'notes': return mountNotes(container);
    case 'downloads': return mountDownloads(container);
    case 'telemetry': return mountTelemetry(container);
    case 'news': return mountNews(container);
    case 'pocket': return mountPocket(container);
    case 'bookmarks': return mountBookmarks(container);
    case 'history': return mountHistory(container);
    default: container.innerHTML = '<div class="applet-empty">This panel is not available.</div>'; return {};
  }
}

function emptyState(iconName, title, copy) {
  return `<div class="applet-empty"><span class="applet-empty-icon">${icon(iconName, 22)}</span><strong>${esc(title)}</strong><p>${esc(copy)}</p></div>`;
}

function nowTime() {
  return new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/* ------------------------------------------------------------------ */
/* Notes                                                               */
/* ------------------------------------------------------------------ */

function mountNotes(container) {
  const root = document.createElement('div');
  root.className = 'applet notes-applet';
  root.innerHTML = `<div class="applet-bar">
      <span class="applet-chip">${icon('file', 12)} ~/.grid/notes.md</span>
      <div class="seg" role="group" aria-label="Notes view">
        <button type="button" class="seg-btn active" data-note-mode="write" title="Write">${icon('edit', 12)} Write</button>
        <button type="button" class="seg-btn" data-note-mode="split" title="Split">${icon('columns', 12)} Split</button>
        <button type="button" class="seg-btn" data-note-mode="preview" title="Preview">${icon('eye', 12)} Preview</button>
      </div>
    </div>
    <div class="notes-body mode-write">
      <textarea class="note-editor" spellcheck="false" placeholder="Write in Markdown. Saved locally to ~/.grid/notes.md." aria-label="Notes editor"></textarea>
      <div class="note-preview hidden" aria-live="polite"></div>
    </div>
    <div class="applet-foot"><span class="note-count">0 words</span><span class="note-save">Loading…</span></div>`;
  container.appendChild(root);
  const $ = (sel) => root.querySelector(sel);
  const body = $('.notes-body');
  const ta = $('.note-editor');
  const preview = $('.note-preview');
  const countEl = $('.note-count');
  const saveEl = $('.note-save');
  let mode = 'write';
  let loaded = false;
  let alive = true;
  let lastSaved = '';
  let saveTimer = 0;

  function updateCount() {
    const text = ta.value.trim();
    countEl.textContent = `${text ? text.split(/\s+/).length : 0} words`;
  }

  function renderPreview() {
    if (mode === 'write') return;
    const src = ta.value;
    preview.innerHTML = src.trim() ? renderMarkdown(src) : '<p class="muted">Nothing to preview yet.</p>';
  }

  async function flush() {
    if (!loaded) return;
    if (ta.value === lastSaved) { saveEl.textContent = `Saved ${nowTime()}`; return; }
    saveEl.textContent = 'Saving…';
    try {
      await backend.saveNotes(ta.value);
      lastSaved = ta.value;
      if (alive) saveEl.textContent = `Saved ${nowTime()}`;
    } catch (e) {
      saveEl.textContent = 'Save failed';
      actions.showToast(`Could not save notes: ${e}`, 'danger');
    }
  }

  function scheduleSave() {
    window.clearTimeout(saveTimer);
    saveEl.textContent = 'Editing…';
    saveTimer = window.setTimeout(() => { void flush(); }, 650);
  }

  ta.addEventListener('input', () => {
    updateCount();
    renderPreview();
    scheduleSave();
  });

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-note-mode]');
    if (!b) return;
    mode = b.dataset.noteMode;
    root.querySelectorAll('[data-note-mode]').forEach((x) => x.classList.toggle('active', x === b));
    body.classList.toggle('mode-write', mode === 'write');
    body.classList.toggle('mode-split', mode === 'split');
    body.classList.toggle('mode-preview', mode === 'preview');
    preview.classList.toggle('hidden', mode === 'write');
    renderPreview();
  });

  preview.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) actions.openExternalTab(href);
  });

  backend.loadNotes().then((text) => {
    if (!alive) return;
    ta.value = text || '';
    lastSaved = ta.value;
    loaded = true;
    saveEl.textContent = 'Loaded';
    updateCount();
    renderPreview();
  }).catch((e) => {
    if (!alive) return;
    saveEl.textContent = 'Could not load notes';
    actions.showToast(`Could not load notes: ${e}`, 'danger');
  });

  return {
    destroy() {
      alive = false;
      window.clearTimeout(saveTimer);
      if (loaded && ta.value !== lastSaved) backend.saveNotes(ta.value).catch(() => {});
      root.remove();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Downloads                                                           */
/* ------------------------------------------------------------------ */

function mountDownloads(container) {
  const root = document.createElement('div');
  root.className = 'applet downloads-applet';
  root.innerHTML = `<form class="dl-form" id="dl-form" autocomplete="off">
      <div class="dl-input-wrap">${icon('download', 14)}<input type="text" id="dl-url" placeholder="https://example.com/archive.zip" spellcheck="false" aria-label="Download URL"></div>
      <button type="submit" class="btn primary sm">Download</button>
    </form>
    <div class="applet-bar dl-bar">
      <span class="applet-chip" id="dl-summary">No downloads yet</span>
      <button type="button" class="link-btn" data-dl="clear-finished">Clear finished</button>
    </div>
    <div class="dl-list" id="dl-list"></div>
    <p class="applet-note">${icon('info', 12)} Rust streams downloads into <code>~/.grid/downloads/</code> with progress, speed and SHA-256 computed while streaming. Verify recomputes the SHA-256 from disk.</p>`;
  container.appendChild(root);
  const $ = (sel) => root.querySelector(sel);
  const list = $('#dl-list');
  const bar = root.querySelector('.dl-bar');
  const summary = $('#dl-summary');
  const clearBtn = root.querySelector('[data-dl="clear-finished"]');
  const verifyInputs = {};
  const verifyResults = {};
  let lastDownloads = null;
  let alive = true;

  root.querySelector('#dl-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#dl-url');
    const raw = input.value.trim();
    if (!raw) return;
    const normalized = normalizeUrl(raw, state.settings.searchEngine);
    if (!/^https?:\/\//i.test(normalized)) { actions.showToast('Enter an http(s) file URL.', 'warn'); return; }
    try {
      await backend.startDownload(normalized);
      input.value = '';
      actions.showToast('Download started.', 'success');
    } catch (err) {
      actions.showToast(String(err), 'danger');
    }
  });

  root.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-verify-input]');
    if (!inp) return;
    verifyInputs[inp.dataset.verifyInput] = inp.value;
    delete verifyResults[inp.dataset.verifyInput];
  });

  root.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-dl]');
    if (!btn) return;
    const act = btn.dataset.dl;
    const id = btn.dataset.id;
    if (act === 'clear-finished') { actions.clearFinishedDownloads(); return; }
    if (!id) return;
    try {
      if (act === 'copy') {
        const item = (lastDownloads || []).find((d) => d.id === id);
        const hash = item?.sha256 || '';
        if (hash && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(hash);
          actions.showToast('SHA-256 copied.', 'success');
        }
      } else if (act === 'verify') {
        const item = (lastDownloads || []).find((d) => d.id === id);
        const expected = (verifyInputs[id] || '').trim().replace(/^sha256[:=\s]*/i, '');
        const out = [...list.querySelectorAll('.dl-verify-result')].find((n) => n.dataset.for === id);
        let result;
        if (!expected) {
          result = { ok: false, text: 'Enter the expected SHA-256 hash first.' };
        } else if (!item?.path) {
          result = { ok: false, text: 'No saved file path recorded for this download.' };
        } else {
          try {
            // Rust recomputes SHA-256 from the file inside ~/.grid/downloads/ and returns the lowercase hex digest.
            const actual = String(await backend.sha256File(item.path)).trim().replace(/^sha256[:=\s]*/i, '');
            const ok = actual.toLowerCase() === expected.toLowerCase();
            result = { ok, text: ok ? 'Match: the file on disk matches the expected SHA-256.' : `Mismatch: file hash is ${actual.slice(0, 16)}…` };
          } catch (err) {
            result = { ok: false, text: String(err) };
          }
        }
        verifyResults[id] = result;
        if (out) {
          out.textContent = result.text;
          out.className = `dl-verify-result ${result.ok ? 'ok' : 'bad'}`;
          out.dataset.for = id;
        }
      }
    } catch (err) {
      actions.showToast(String(err), 'danger');
    }
  });

  function render(s) {
    if (s.downloads === lastDownloads) return;
    lastDownloads = s.downloads;
    const items = s.downloads;
    const activeCount = items.filter((d) => d.status === 'active').length;
    summary.textContent = items.length ? `${items.length} total · ${activeCount} active` : '';
    bar.classList.toggle('hidden', !items.length);
    clearBtn.classList.toggle('hidden', !items.some((d) => d.status !== 'active'));
    if (!items.length) {
      list.innerHTML = emptyState('download', 'No downloads yet', 'Paste a direct file URL above. Progress, speed and SHA-256 appear here.');
      return;
    }
    list.innerHTML = items.map((d) => {
      const received = Number(d.received ?? 0);
      const total = Number(d.total ?? 0);
      const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : d.status === 'done' ? 100 : 0;
      const statusLabel = d.status === 'active'
        ? `${pct}% · ${formatBytes(received)} / ${total > 0 ? formatBytes(total) : 'unknown size'} · ${formatSpeed(d.speedBps)}`
        : d.status === 'done' ? `Completed · ${formatBytes(received || total)}`
        : d.status === 'error' ? `Failed: ${d.error || 'network error'}`
        : `Stopped${received ? ` at ${pct}%` : ''}`;
      const vIn = verifyInputs[d.id] ?? '';
      const vRes = verifyResults[d.id];
      return `<article class="dl-item status-${esc(d.status)}">
        <div class="dl-item-head">
          <div class="dl-item-text"><strong title="${esc(d.filename)}">${esc(d.filename)}</strong><span class="dl-status">${esc(statusLabel)}</span></div>
          <div class="dl-controls">${d.sha256 ? `<button type="button" class="btn sm" data-dl="copy" data-id="${esc(d.id)}">${icon('copy', 12)} Copy SHA-256</button>` : ''}</div>
        </div>
        <div class="dl-progress"><span class="dl-progress-fill ${d.status === 'active' ? 'active' : ''}" style="width:${pct}%"></span></div>
        <div class="dl-hash"><code title="SHA-256">${d.sha256 ? esc(d.sha256) : 'SHA-256 is computed while the file streams'}</code></div>
        ${d.status === 'done' ? `<div class="dl-verify"><input type="text" class="input sm" data-verify-input="${esc(d.id)}" value="${esc(vIn)}" placeholder="Paste expected SHA-256 hash" spellcheck="false" aria-label="Expected SHA-256"><button type="button" class="btn sm" data-dl="verify" data-id="${esc(d.id)}">Verify</button></div>
        <div class="dl-verify-result ${vRes ? (vRes.ok ? 'ok' : 'bad') : ''}" data-for="${esc(d.id)}">${vRes ? esc(vRes.text) : ''}</div>` : ''}
      </article>`;
    }).join('');
  }

  return {
    update(s) { if (alive) render(s); },
    destroy() { alive = false; root.remove(); },
  };
}

/* ------------------------------------------------------------------ */
/* Telemetry / Resource monitor                                        */
/* ------------------------------------------------------------------ */

function mountTelemetry(container) {
  const root = document.createElement('div');
  root.className = 'applet telemetry-applet';
  root.innerHTML = `<div class="tm-gauges">
      <div class="tm-gauge">
        <svg viewBox="0 0 100 100" class="tm-ring" aria-hidden="true"><circle cx="50" cy="50" r="40" class="tm-ring-bg"/><circle cx="50" cy="50" r="40" class="tm-ring-fg tm-ram-ring" id="tm-ram-ring" pathLength="100"/></svg>
        <div class="tm-gauge-copy"><span class="tm-gauge-label">RAM</span><strong id="tm-ram-big">0 MB</strong><span class="tm-gauge-sub" id="tm-ram-sub">of cap</span></div>
      </div>
      <div class="tm-gauge">
        <svg viewBox="0 0 100 100" class="tm-ring" aria-hidden="true"><circle cx="50" cy="50" r="40" class="tm-ring-bg"/><circle cx="50" cy="50" r="40" class="tm-ring-fg tm-cpu-ring" id="tm-cpu-ring" pathLength="100"/></svg>
        <div class="tm-gauge-copy"><span class="tm-gauge-label">CPU</span><strong id="tm-cpu-big">0%</strong><span class="tm-gauge-sub">cap <span id="tm-cpu-cap">60%</span></span></div>
      </div>
    </div>
    <div class="tm-grid">
      <div class="tm-stat"><span>Awake tabs</span><strong id="tm-awake">0</strong></div>
      <div class="tm-stat"><span>Sleeping</span><strong id="tm-asleep">0</strong></div>
      <div class="tm-stat"><span>WebViews</span><strong id="tm-views">0</strong></div>
      <div class="tm-stat"><span>Trim passes</span><strong id="tm-compact">0</strong></div>
    </div>
    <p class="applet-note">${icon('info', 12)} Grid estimates RAM per web view (reported total ÷ awake views). CPU comes from the live window snapshot, and the governor slows background windows when it reads above your cap.</p>

    <section class="tm-section">
      <div class="tm-row"><div><strong>RAM limiter</strong><span>Hibernate the heaviest eligible tab</span></div><button type="button" class="toggle" role="switch" aria-label="RAM limiter" data-tele-toggle="ramLimitEnabled"><span class="toggle-knob"></span></button></div>
      <div class="tm-row tm-slider-row"><span>Memory cap</span><input type="range" id="tm-ram-range" data-tele-range="ramCapMb" min="512" max="16384" step="256" aria-label="Memory cap"><output id="tm-ram-val">2048 MB</output></div>
    </section>

    <section class="tm-section">
      <div class="tm-row"><div><strong>CPU governor</strong><span>Lower background priority and throttle</span></div><button type="button" class="toggle" role="switch" aria-label="CPU governor" data-tele-toggle="cpuLimitEnabled"><span class="toggle-knob"></span></button></div>
      <div class="tm-row tm-slider-row"><span>CPU cap</span><input type="range" id="tm-cpu-range" data-tele-range="cpuCapPct" min="10" max="100" step="5" aria-label="CPU cap"><output id="tm-cpu-val">60%</output></div>
    </section>

    <section class="tm-section">
      <div class="tm-row tm-slider-row"><span>Max open tabs</span><input type="range" id="tm-tabs-range" data-tele-range="maxTabs" min="5" max="100" step="1" aria-label="Max open tabs"><output id="tm-tabs-val">12</output></div>
      <p class="tm-hint" id="tm-tabs-hint"></p>
    </section>

    <div class="tm-actions">
      <button type="button" class="btn sm" data-tele-action="sleep">${icon('moon', 13)} Hibernate background tabs</button>
      <button type="button" class="btn sm" data-tele-action="trim">${icon('sparkles', 13)} Compact memory now</button>
    </div>
    <div class="tm-runtime" id="tm-runtime"></div>`;
  container.appendChild(root);
  const $ = (sel) => root.querySelector(sel);
  const ramRing = $('#tm-ram-ring');
  const cpuRing = $('#tm-cpu-ring');
  let alive = true;

  const setRing = (el, pct) => {
    const p = clamp(Number(pct) || 0, 0, 100);
    el.setAttribute('stroke-dasharray', `${p.toFixed(1)} ${(100 - p).toFixed(1)}`);
  };

  root.addEventListener('click', async (e) => {
    const tg = e.target.closest('[data-tele-toggle]');
    if (tg) {
      const key = tg.dataset.teleToggle;
      const cur = tg.getAttribute('aria-checked') === 'true';
      actions.updateSettings({ [key]: !cur });
      return;
    }
    const btn = e.target.closest('[data-tele-action]');
    if (!btn) return;
    if (btn.dataset.teleAction === 'sleep') {
      actions.sleepOthers();
    } else if (btn.dataset.teleAction === 'trim') {
      if (!isTauri) { actions.showToast('Memory compaction needs the desktop app.', 'info'); return; }
      try {
        const res = await backend.trimMemoryNow();
        const mb = res?.trimmedMb ?? res?.freedMb ?? res?.freed_mb;
        actions.showToast(typeof mb === 'number' ? `Compacted working set: ${mb} MB trimmed.` : 'Memory compaction requested.', 'success');
      } catch (err) { actions.showToast(String(err), 'danger'); }
    }
  });

  root.addEventListener('input', (e) => {
    const r = e.target.closest('[data-tele-range]');
    if (!r) return;
    const key = r.dataset.teleRange;
    const val = Number(r.value);
    if (!Number.isFinite(val)) return;
    actions.updateSettings({ [key]: val });
    if (key === 'ramCapMb') $('#tm-ram-val').textContent = `${val} MB`;
    if (key === 'cpuCapPct') $('#tm-cpu-val').textContent = `${val}%`;
    if (key === 'maxTabs') $('#tm-tabs-val').textContent = `${val}`;
  });

  function update(s) {
    if (!alive) return;
    const t = s.telemetry;
    const ram = Number(t.ramUsedMb) || 0;
    const cap = Number(s.settings.ramCapMb) || 2048;
    const ramPct = clamp((ram / cap) * 100, 0, 100);
    setRing(ramRing, ramPct);
    ramRing.dataset.tone = ramPct >= 90 ? 'danger' : ramPct >= 70 ? 'warn' : 'ok';
    $('#tm-ram-big').textContent = `${ram} MB`;
    $('#tm-ram-sub').textContent = `of ${cap} MB cap`;
    const cpu = Number(t.cpuPercent) || 0;
    const cpuCap = Number(s.settings.cpuCapPct) || 60;
    setRing(cpuRing, cpu);
    cpuRing.dataset.tone = cpu >= 85 ? 'danger' : cpu >= cpuCap ? 'warn' : 'ok';
    $('#tm-cpu-big').textContent = `${cpu}%`;
    $('#tm-cpu-cap').textContent = `${cpuCap}%`;

    const webTabs = s.tabs.filter((x) => !x.internal);
    $('#tm-awake').textContent = `${webTabs.filter((x) => !x.sleeping).length}`;
    $('#tm-asleep').textContent = `${webTabs.filter((x) => x.sleeping).length}`;
    $('#tm-views').textContent = `${t.webviews ?? 0}`;
    $('#tm-compact').textContent = `${t.trimmedCount ?? 0}`;

    root.querySelectorAll('[data-tele-toggle]').forEach((el) => {
      const on = !!s.settings[el.dataset.teleToggle];
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', String(on));
    });
    const syncRange = (sel, key) => {
      const el = $(sel);
      if (document.activeElement !== el) el.value = String(s.settings[key]);
    };
    syncRange('#tm-ram-range', 'ramCapMb');
    syncRange('#tm-cpu-range', 'cpuCapPct');
    syncRange('#tm-tabs-range', 'maxTabs');
    $('#tm-ram-val').textContent = `${s.settings.ramCapMb} MB`;
    $('#tm-cpu-val').textContent = `${s.settings.cpuCapPct}%`;
    $('#tm-tabs-val').textContent = `${s.settings.maxTabs}`;
    const overflow = s.settings.tabOverflow === 'block' ? 'New tabs are blocked at the limit.' : 'New tabs above the limit send the oldest background tab to sleep.';
    $('#tm-tabs-hint').textContent = `Tabs idle longer than ${sleepLabel(s.settings.sleepAfterSec)} sleep automatically. ${overflow}`;

    $('#tm-runtime').innerHTML = `<div class="tm-runtime-title">System snapshot</div>
      <div class="tm-runtime-grid">
        <div><span>System RAM</span><strong>${esc(String(t.systemRamUsedMb ?? 0))} MB of ${esc(String(t.systemRamTotalMb ?? 0))} MB</strong></div>
        <div><span>Logical CPUs</span><strong>${esc(String(t.logicalCpus ?? 0))}</strong></div>
        <div><span>Grid processes</span><strong>${esc(String(t.childProcesses ?? 0))}</strong></div>
        <div><span>Trim passes</span><strong>${esc(String(t.trimmedCount ?? 0))}</strong></div>
      </div>`;
  }

  return { update, destroy() { alive = false; root.remove(); } };
}

/* ------------------------------------------------------------------ */
/* News                                                                */
/* ------------------------------------------------------------------ */

function mountNews(container) {
  const root = document.createElement('div');
  root.className = 'applet news-applet';
  root.innerHTML = `<div class="news-groups" id="news-groups"></div>
    <div class="applet-bar news-bar">
      <span class="applet-chip" id="news-active-label">Hacker News</span>
      <button type="button" class="btn sm" data-news="refresh">${icon('refresh', 12)} Refresh</button>
    </div>
    <div class="news-list" id="news-list"></div>`;
  container.appendChild(root);
  const $ = (sel) => root.querySelector(sel);
  const groupsEl = $('#news-groups');
  const listEl = $('#news-list');
  const labelEl = $('#news-active-label');
  let feed = 'hn';
  let items = [];
  let status = 'loading';
  let error = '';
  let lastCustom = null;
  let lastHidden = null;
  let lastRead = null;
  let alive = true;

  const labelFor = (id) => {
    const ch = NEWS_CHANNELS.find((c) => c.id === id);
    if (ch) return ch.name;
    return hostOf(id) || 'Feed';
  };

  function renderGroups(s) {
    lastCustom = s.settings.customFeeds || [];
    lastHidden = s.settings.hiddenNewsFeeds || [];
    const hidden = new Set(lastHidden);
    const visible = NEWS_CHANNELS.filter((c) => !hidden.has(c.id));
    const groups = [...new Set(visible.map((c) => c.group))];
    groupsEl.innerHTML = groups.map((g) => `<div class="news-group">
        <div class="news-group-title">${esc(g)}</div>
        <div class="news-pills">${visible.filter((c) => c.group === g).map((c) => `<button type="button" class="news-pill ${feed === c.id ? 'active' : ''}" data-news="feed" data-feed="${c.id}" title="${esc(c.detail)}">${esc(c.name)}</button>`).join('')}</div>
      </div>`).join('') +
      `<div class="news-group">
        <div class="news-group-title">Custom feeds</div>
        <div class="news-pills">
          ${lastCustom.map((url) => `<span class="news-pill custom ${feed === url ? 'active' : ''}"><button type="button" data-news="feed" data-feed="${esc(url)}" title="${esc(url)}">${esc(hostOf(url) || url)}</button><button type="button" class="news-pill-x" data-news="remove-custom" data-url="${esc(url)}" aria-label="Remove ${esc(hostOf(url) || url)}">${icon('x', 11)}</button></span>`).join('')}
        </div>
        <form class="news-add" id="news-add-form" autocomplete="off">
          <input type="text" id="news-add-url" placeholder="RSS, Atom or JSON feed URL" spellcheck="false" aria-label="Custom feed URL">
          <button type="submit" class="btn sm">${icon('plus', 12)} Add</button>
        </form>
      </div>`;
    labelEl.textContent = labelFor(feed);
  }

  function renderList() {
    labelEl.textContent = labelFor(feed);
    if (status === 'loading') {
      listEl.innerHTML = '<div class="applet-loading"><span class="spinner"></span><span>Fetching headlines…</span></div>';
    } else if (status === 'error') {
      listEl.innerHTML = `<div class="applet-empty"><span class="applet-empty-icon">${icon('alert', 22)}</span><strong>Feed unavailable</strong><p>${esc(error)}</p><button type="button" class="btn sm" data-news="refresh">Try again</button></div>`;
    } else if (!items.length) {
      listEl.innerHTML = emptyState('news', 'No items in this feed', 'The feed returned no entries right now.');
    } else {
      const readSet = new Set((lastRead || []).map((r) => r.url));
      listEl.innerHTML = items.map((item, i) => `<article class="news-item ${readSet.has(item.link) ? 'read' : ''}">
          <button type="button" class="news-item-main" data-news="reader" data-index="${i}">
            <span class="news-item-title">${esc(item.title)}</span>
            <span class="news-item-meta">${esc(item.source || labelFor(feed))}${item.published ? ` · ${esc(relativeTime(item.published))}` : ''}${item.summary ? ` · ${esc(String(item.summary).slice(0, 120))}` : ''}</span>
          </button>
          <button type="button" class="news-item-open" data-news="open" data-index="${i}" title="Open in tab">${icon('arrow-up-right', 14)}</button>
        </article>`).join('');
    }
  }

  async function load() {
    status = 'loading';
    renderList();
    try {
      const res = await backend.fetchNews(feed);
      if (!alive) return;
      items = Array.isArray(res) ? res : [];
      status = 'ready';
    } catch (e) {
      if (!alive) return;
      error = String(e || 'Network error');
      items = [];
      status = 'error';
    }
    renderList();
  }

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-news]');
    if (!el) return;
    const act = el.dataset.news;
    if (act === 'feed') { feed = el.dataset.feed; renderGroups(state); void load(); return; }
    if (act === 'refresh') { void load(); return; }
    if (act === 'remove-custom') {
      const url = el.dataset.url;
      actions.updateSettings({ customFeeds: (state.settings.customFeeds || []).filter((x) => x !== url) });
      if (feed === url) { feed = 'hn'; void load(); }
      return;
    }
    if (act === 'reader' || act === 'open') {
      const item = items[Number(el.dataset.index)];
      if (!item) return;
      actions.openExternalTab(item.link, { title: item.title });
      if (act === 'reader') actions.openReader(item.link);
    }
  });

  root.addEventListener('submit', (e) => {
    if (e.target.id !== 'news-add-form') return;
    e.preventDefault();
    const input = $('#news-add-url');
    const raw = input.value.trim();
    if (!raw) return;
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try { new URL(url); } catch { actions.showToast('Enter a valid feed URL.', 'warn'); return; }
    const list = state.settings.customFeeds || [];
    if (list.includes(url)) { actions.showToast('That feed is already added.', 'info'); return; }
    actions.updateSettings({ customFeeds: [...list, url] });
    feed = url;
    void load();
  });

  function update(s) {
    if (!alive) return;
    const hidden = s.settings.hiddenNewsFeeds || [];
    const custom = s.settings.customFeeds || [];
    if (custom !== lastCustom || hidden !== lastHidden) renderGroups(s);
    if (s.recentTabs !== lastRead) { lastRead = s.recentTabs; if (status === 'ready') renderList(); }
    const selectable = [
      ...NEWS_CHANNELS.filter((c) => !hidden.includes(c.id)).map((c) => c.id),
      ...custom,
    ];
    if (!selectable.includes(feed) && selectable.length) { feed = selectable[0]; renderGroups(s); void load(); }
    else if (!selectable.length) { labelEl.textContent = labelFor(feed); }
  }

  renderGroups(state);
  renderList();
  void load();

  return { update, destroy() { alive = false; root.remove(); } };
}

/* ------------------------------------------------------------------ */
/* Pocket, Bookmarks, History                                          */
/* ------------------------------------------------------------------ */

function mountPocket(container) {
  const root = document.createElement('div');
  root.className = 'applet list-applet';
  root.innerHTML = `<div class="applet-bar"><span class="applet-chip" id="pk-summary">Overflow queue</span></div><div class="applet-list" id="pk-list"></div>`;
  container.appendChild(root);
  const list = root.querySelector('#pk-list');
  const summary = root.querySelector('#pk-summary');
  let last = null;
  let alive = true;

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pk]');
    if (!btn) return;
    if (btn.dataset.pk === 'open') actions.openExternalTab(btn.dataset.url, { title: btn.dataset.title || '' });
    else if (btn.dataset.pk === 'remove') actions.removePocket(btn.dataset.id);
  });

  return {
    update(s) {
      if (!alive || s.pocket === last) return;
      last = s.pocket;
      summary.textContent = s.pocket.length ? `${s.pocket.length} saved ${s.pocket.length === 1 ? 'item' : 'items'}` : 'Overflow queue';
      if (!s.pocket.length) {
        list.innerHTML = emptyState('inbox', 'Pocket is empty', 'Send a tab here from the Busbar footer when you run past your tab limit and still want to come back to it.');
        return;
      }
      list.innerHTML = s.pocket.map((p) => `<article class="list-row">
          <button type="button" class="list-main" data-pk="open" data-url="${esc(p.url)}" data-title="${esc(p.title)}">
            <span class="list-fav">${icon('inbox', 14)}</span>
            <span class="list-text"><strong>${esc(p.title)}</strong><span>${esc(prettyUrl(p.url))}</span></span>
          </button>
          <div class="list-actions"><button type="button" class="icon-btn sm" data-pk="remove" data-id="${esc(p.id)}" title="Remove from Pocket">${icon('trash', 13)}</button></div>
        </article>`).join('');
    },
    destroy() { alive = false; root.remove(); },
  };
}

function mountBookmarks(container) {
  const root = document.createElement('div');
  root.className = 'applet list-applet';
  root.innerHTML = `<div class="applet-bar"><span class="applet-chip" id="bm-summary">Saved pages</span><button type="button" class="link-btn" id="bm-add">${icon('plus', 12)} Add current page</button></div><div class="applet-list" id="bm-list"></div>`;
  container.appendChild(root);
  const list = root.querySelector('#bm-list');
  const summary = root.querySelector('#bm-summary');
  let last = null;
  let alive = true;

  root.querySelector('#bm-add').addEventListener('click', () => {
    const active = state.tabs.find((t) => t.id === state.activeTabId);
    if (!active || active.internal) { actions.showToast('Open a web page first, then bookmark it.', 'info'); return; }
    actions.addBookmark(active.url, active.title);
  });

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bm]');
    if (!btn) return;
    if (btn.dataset.bm === 'open') actions.openExternalTab(btn.dataset.url, { title: btn.dataset.title || '' });
    else if (btn.dataset.bm === 'remove') actions.removeBookmark(btn.dataset.id);
  });

  return {
    update(s) {
      if (!alive || s.bookmarks === last) return;
      last = s.bookmarks;
      summary.textContent = s.bookmarks.length ? `${s.bookmarks.length} saved ${s.bookmarks.length === 1 ? 'page' : 'pages'}` : 'Saved pages';
      if (!s.bookmarks.length) {
        list.innerHTML = emptyState('bookmark', 'No bookmarks yet', 'Press Ctrl+D on a page, or add the current page with the button above.');
        return;
      }
      list.innerHTML = s.bookmarks.map((b) => `<article class="list-row">
          <button type="button" class="list-main" data-bm="open" data-url="${esc(b.url)}" data-title="${esc(b.title)}">
            <span class="list-fav">${icon('bookmark', 14)}</span>
            <span class="list-text"><strong>${esc(b.title)}</strong><span>${esc(prettyUrl(b.url))}</span></span>
          </button>
          <div class="list-actions"><button type="button" class="icon-btn sm" data-bm="remove" data-id="${esc(b.id)}" title="Remove bookmark">${icon('trash', 13)}</button></div>
        </article>`).join('');
    },
    destroy() { alive = false; root.remove(); },
  };
}

function mountHistory(container) {
  const root = document.createElement('div');
  root.className = 'applet list-applet';
  root.innerHTML = `<div class="applet-bar"><span class="applet-chip" id="hs-summary">Recent pages</span><button type="button" class="link-btn" id="hs-clear">Clear history</button></div><div class="applet-list" id="hs-list"></div>`;
  container.appendChild(root);
  const list = root.querySelector('#hs-list');
  const summary = root.querySelector('#hs-summary');
  let last = null;
  let alive = true;

  root.querySelector('#hs-clear').addEventListener('click', () => actions.clearHistory());

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hs]');
    if (!btn) return;
    if (btn.dataset.hs === 'open') actions.openExternalTab(btn.dataset.url, { title: btn.dataset.title || '' });
    else if (btn.dataset.hs === 'remove') actions.removeHistory(btn.dataset.id);
  });

  return {
    update(s) {
      if (!alive || s.history === last) return;
      last = s.history;
      summary.textContent = s.history.length ? `${s.history.length} recent ${s.history.length === 1 ? 'page' : 'pages'}` : 'Recent pages';
      if (!s.history.length) {
        list.innerHTML = emptyState('history', 'No history yet', 'Pages you visit appear here. Clear them any time, or turn on Clear on exit in Settings.');
        return;
      }
      list.innerHTML = s.history.map((h) => `<article class="list-row">
          <button type="button" class="list-main" data-hs="open" data-url="${esc(h.url)}" data-title="${esc(h.title)}">
            <span class="list-fav">${icon('history', 14)}</span>
            <span class="list-text"><strong>${esc(h.title)}</strong><span>${esc(prettyUrl(h.url))} · ${esc(relativeTime(h.visitedAt))}</span></span>
          </button>
          <div class="list-actions"><button type="button" class="icon-btn sm" data-hs="remove" data-id="${esc(h.id)}" title="Remove from history">${icon('x', 13)}</button></div>
        </article>`).join('');
    },
    destroy() { alive = false; root.remove(); },
  };
}
