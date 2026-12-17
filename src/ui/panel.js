import { backend, isTauri } from '../lib/bridge.js';
import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { prettyUrl } from '../lib/url.js';
import { state, actions } from '../store.js';
import { pinGlyphHtml } from './glyph.js';
import { previewSurface } from './content.js';

let lastSig = '';
let dragging = false;

export function renderPanel(s) {
  const el = document.getElementById('rail-panel');
  if (!el) return;
  const pin = s.panelPinId ? s.pins.find((p) => p.id === s.panelPinId) : null;
  if (!pin || !s.panelPinId) {
    if (!el.classList.contains('hidden')) { el.classList.add('hidden'); el.innerHTML = ''; lastSig = ''; }
    return;
  }
  el.classList.remove('hidden');
  el.style.width = `${s.panelWidth}px`;
  const sig = JSON.stringify([pin.id, pin.name, pin.url, pin.icon || '', pin.color, s.panelUrl, s.panelLoading]);
  if (sig === lastSig) return;
  lastSig = sig;
  const label = `panel-${pin.id}`;
  el.innerHTML = `
    <div class="panel-resize" role="separator" aria-orientation="vertical" aria-label="Resize panel" title="Drag to resize (320–800px)">
      <span class="panel-resize-grip"></span>
    </div>
    <header class="panel-head">
      ${pinGlyphHtml(pin, 15)}
      <div class="panel-title-wrap">
        <div class="panel-title">${esc(pin.name)}</div>
        <div class="panel-url" title="${esc(s.panelUrl)}">${esc(prettyUrl(s.panelUrl))}</div>
      </div>
      ${s.panelLoading ? '<span class="spinner sm"></span>' : ''}
      <button type="button" class="icon-btn" data-action="panel-reload" title="Reload panel" aria-label="Reload panel">${icon('refresh', 14)}</button>
      <button type="button" class="icon-btn" data-action="panel-expand" title="Open in a tab" aria-label="Open in a tab">${icon('arrow-up-right', 14)}</button>
      <button type="button" class="icon-btn" data-action="panel-close" title="Close panel" aria-label="Close panel">${icon('x', 15)}</button>
    </header>
    <div class="panel-body">
      <div class="webview-slot panel-slot" data-webview-slot="${esc(label)}">
        ${!isTauri ? previewSurface(s.panelUrl, true) : `<div class="slot-backdrop"><div class="slot-backdrop-inner"><span class="spinner"></span><span>Loading ${esc(prettyUrl(s.panelUrl))}</span></div></div>`}
      </div>
    </div>`;
}

export function initPanel() {
  const el = document.getElementById('rail-panel');
  if (!el) return;

  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const pin = state.pins.find((p) => p.id === state.panelPinId);
    if (!pin) return;
    if (action === 'panel-close') actions.closePanel();
    else if (action === 'panel-expand') actions.openExternalTab(state.panelUrl, { title: pin.name, pinId: pin.id });
    else if (action === 'panel-reload') {
      if (!isTauri) { actions.showToast('Reloading panels needs the desktop app.', 'info'); return; }
      actions.setPanelState({ loading: true });
      backend.webviewAction(`panel-${pin.id}`, 'reload').catch((err) => {
        actions.setPanelState({ loading: false });
        actions.showToast(String(err), 'warn');
      });
    }
  });

  el.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.panel-resize')) return;
    e.preventDefault();
    dragging = true;
    document.body.classList.add('is-resizing');
    const row = document.getElementById('content-row');
    const onMove = (ev) => {
      if (!dragging || !row) return;
      const right = row.getBoundingClientRect().right;
      actions.setPanelWidth(right - ev.clientX);
    };
    const onUp = () => {
      dragging = false;
      document.body.classList.remove('is-resizing');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
}
