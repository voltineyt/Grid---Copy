import { backend, isTauri } from '../lib/bridge.js';
import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { playCue } from '../lib/sounds.js';
import {
  ACCENT_PRESETS, ADBLOCK_LEVELS, FILTER_SUBSCRIPTIONS, NEWS_CHANNELS, SEARCH_ENGINES, SLEEP_OPTIONS, SURFACE_PRESETS, VPN_LEVELS,
} from '../lib/types.js';
import { state, actions, subscribe } from '../store.js';

/* ------------------------------------------------------------------ */
/* Metadata                                                            */
/* ------------------------------------------------------------------ */

const CATEGORIES = [
  { id: 'appearance', num: '01', title: 'Appearance & Branding', short: 'Appearance', blurb: 'Accent colour, surface contrast, titlebar style, corner radius, density, branding override, fonts and UI zoom.' },
  { id: 'busbar', num: '02', title: 'The Busbar (URL Rail)', short: 'Busbar', blurb: 'Rail edge, behaviour, pin open action, saved panel widths, badge scanner, hibernation and module toggles.' },
  { id: 'tabs', num: '03', title: 'Tabs, Islands & Workspaces', short: 'Tabs & Islands', blurb: 'Strip position, island creation, auto-collapse, custom grouping rules, close behaviour, hover previews and new-tab mode.' },
  { id: 'performance', num: '04', title: 'DDR3 Performance & Resource Limiters', short: 'Performance', blurb: 'RAM and CPU caps, enforcement action, process priority, tab limits, auto-sleep, whitelist, GPU compositing and lazy media.' },
  { id: 'shields', num: '05', title: 'Shields, Ad Blocker & Privacy', short: 'Shields & Privacy', blurb: 'Global level, per-site overrides, filter subscriptions, auto-updates, tracking stripper, anti-fingerprinting, HTTPS-only and clear-on-exit.' },
  { id: 'routing', num: '06', title: 'VPN Levels & Network Routing', short: 'Routing & VPN', blurb: 'Routing level, encrypted DNS, proxy endpoint, kill switch, WebRTC leak policy and User-Agent spoofer.' },
  { id: 'mods', num: '07', title: 'Mods & Theme Studio', short: 'Mods & Themes', blurb: 'Hot-reloaded ~/.grid/mods folders, site boosts, userscripts, theme studio presets, CSS/JS editors and sound effects.' },
  { id: 'news', num: '08', title: 'News Engine & Reader', short: 'News & Reader', blurb: 'Starter channels, custom YouTube / Reddit / blog feeds, Reader Mode typography and themes.' },
  { id: 'search', num: '09', title: 'Search, Shortcuts & Downloads', short: 'Search & Shortcuts', blurb: 'Omnibox search engine, keyboard shortcuts reference and download handling.' },
  { id: 'system', num: '10', title: 'System & Storage', short: 'System', blurb: 'Config and workspace paths, startup URL, close confirmation and restart status.' },
];

const CAT_ICONS = {
  appearance: 'palette', busbar: 'panel', tabs: 'layers', performance: 'gauge', shields: 'shield',
  routing: 'route', mods: 'sparkles', news: 'news', search: 'command', system: 'folder',
};

const SECTION_ALIASES = {
  look: 'appearance', appearance: 'appearance', busbar: 'busbar', tabs: 'tabs', performance: 'performance', shields: 'shields',
  routing: 'routing', network: 'routing', vpn: 'routing', mods: 'mods', news: 'news', reader: 'news', search: 'search',
  shortcuts: 'search', system: 'system', about: 'system',
};

const SOUND_EVENTS = [
  { key: 'open', label: 'Tab open', flag: 'soundOnOpen' },
  { key: 'close', label: 'Tab close', flag: 'soundOnClose' },
  { key: 'block', label: 'Shield block', flag: 'soundOnBlock' },
];

const SHORTCUTS = [
  { keys: 'Ctrl + K', action: 'Open the command palette' },
  { keys: 'Ctrl + Tab', action: 'Next sector (Shift reverses)' },
  { keys: 'Ctrl + 1…9', action: 'Jump to a sector' },
  { keys: 'Ctrl + L', action: 'Focus the omnibox' },
  { keys: 'Ctrl + T', action: 'New tab (home, void or custom URL)' },
  { keys: 'Ctrl + W', action: 'Close the active tab' },
  { keys: 'Ctrl + Shift + R', action: 'Toggle Reader Mode on the active page' },
  { keys: 'Ctrl + D', action: 'Bookmark the active page' },
  { keys: 'Ctrl + R / F5', action: 'Reload the active page' },
  { keys: 'Alt + Left / Right', action: 'Back / forward' },
  { keys: 'Ctrl + [ / ]', action: 'Back / forward' },
  { keys: 'Esc', action: 'Close reader, palette, menus or modal' },
];

const MANIFEST_EXAMPLE = `{
  "name": "My Mod",
  "version": "1.0.0",
  "css": "theme.css",
  "js": "mod.js",
  "matches": ["*://*/*"],
  "boosts": [
    { "domain": "youtube.com", "css": "youtube.css" }
  ],
  "userscripts": ["focus.user.js"],
  "sounds": { "open": "click.wav" }
}`;

/* ------------------------------------------------------------------ */
/* Parsing helpers                                                     */
/* ------------------------------------------------------------------ */

function parseAccentInput(raw) {
  const t = String(raw || '').trim();
  const hex = /^#?([0-9a-f]{6})$/i.exec(t);
  if (hex) return `#${hex[1].toUpperCase()}`;
  const short = /^#?([0-9a-f]{3})$/i.exec(t);
  if (short) {
    const [r, g, b] = short[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/i.exec(t);
  if (rgb) {
    const parts = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (parts.some((n) => n < 0 || n > 255)) return null;
    return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  }
  return null;
}

function parseSiteRule(rawHost, level) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].trim();
  if (!host || /\s/.test(host) || !/^[a-z0-9.*-]+$/.test(host)) return null;
  return `${host}=${Math.max(0, Math.min(4, Math.round(level)))}`;
}

function normalizeFeedInput(raw) {
  const t = String(raw || '').trim();
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

function accentHexOf(s) {
  return s.customAccent || ACCENT_PRESETS.find((a) => a.id === s.accent)?.hex || '#00DDF5';
}

/* ------------------------------------------------------------------ */
/* Control builders                                                    */
/* ------------------------------------------------------------------ */

const toggle = (key, label, attrs = '') => `<button type="button" class="toggle" role="switch" aria-checked="false" data-toggle="${esc(key)}" aria-label="${esc(label)}" ${attrs}><span class="toggle-knob"></span></button>`;

const seg = (key, options) => `<div class="seg matrix-seg" role="group" data-seg="${esc(key)}">
  ${options.map((o) => `<button type="button" class="seg-btn matrix-seg-btn" data-seg-value="${esc(String(o.value))}" title="${esc(o.sub || o.label)}">${esc(o.label)}</button>`).join('')}
</div>`;

const pick = (key, options, cols = 3) => `<div class="matrix-cards" style="--cols:${cols}">
  ${options.map((o) => `<button type="button" class="matrix-card" data-pick="${esc(key)}" data-pick-value="${esc(String(o.value))}">
    ${o.icon ? `<span class="matrix-card-icon">${o.icon}</span>` : ''}
    <span class="matrix-card-label">${esc(o.label)}</span>
    ${o.sub ? `<span class="matrix-card-sub">${esc(o.sub)}</span>` : ''}
  </button>`).join('')}
</div>`;

function slider(S, key, { min, max, step = 1, suffix = '', disabledBy = '', label = key }) {
  const val = Number(S.settings[key]) || 0;
  const pct = ((val - min) / Math.max(1, max - min)) * 100;
  return `<div class="matrix-slider">
    <input type="range" class="range" data-range="${esc(key)}" data-suffix="${esc(suffix)}" min="${min}" max="${max}" step="${step}" value="${val}" aria-label="${esc(label)}" style="--fill:${pct}%" ${disabledBy ? `data-disabled-by="${esc(disabledBy)}"` : ''}>
    <span class="mono matrix-slider-val" data-range-val="${esc(key)}">${val}${esc(suffix)}</span>
  </div>`;
}

const textInput = (S, key, placeholder, { mono = true, extra = '' } = {}) =>
  `<input class="input ${mono ? 'mono' : ''}" data-input="${esc(key)}" type="text" value="${esc(S.settings[key] ?? '')}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off" aria-label="${esc(placeholder)}" ${extra}>`;

const selectInput = (S, key, options, label) => `<select class="select" data-select="${esc(key)}" aria-label="${esc(label)}">
  ${options.map((o) => `<option value="${esc(String(o.value))}" ${String(S.settings[key]) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
</select>`;

/* ------------------------------------------------------------------ */
/* Mount                                                               */
/* ------------------------------------------------------------------ */

export function mountSettings(container) {
  let alive = true;
  let activeCat = 'appearance';
  let query = '';
  let accentDraft = '';
  let ruleHost = '';
  let ruleLevel = 0;
  let filterDraft = '';
  let feedDraft = '';
  let whitelistDraft = '';
  let rulesDraft = '';
  let modsEditor = { css: '', js: '' };
  let modsLoaded = false;
  let modsSaving = false;
  let modsBusy = false;
  let configCopied = false;
  let lastSig = '';
  let lastSettingsRef = null;

  function consumeDeepLink() {
    try {
      const raw = sessionStorage.getItem('grid.settings.section');
      if (!raw) return;
      sessionStorage.removeItem('grid.settings.section');
      const mapped = SECTION_ALIASES[String(raw).toLowerCase()] || raw;
      if (CATEGORIES.some((c) => c.id === mapped)) activeCat = mapped;
    } catch { /* ignore */ }
  }

  consumeDeepLink();
  const S0 = state;
  accentDraft = S0.settings.customAccent || '';
  whitelistDraft = (S0.settings.sleepWhitelist || []).join('\n');
  rulesDraft = (S0.settings.groupRules || []).join('\n');
  lastSettingsRef = S0.settings;

  container.innerHTML = `<div class="matrix-page">
    <aside class="matrix-nav">
      <div class="matrix-nav-head">
        <div class="kicker">${icon('settings', 12)} Settings</div>
        <h2>Control Room</h2>
        <p>Ten categories, stored in <span class="mono">~/.grid/config.toml</span>.</p>
      </div>
      <div class="matrix-search">
        ${icon('search', 14)}
        <input id="matrix-search-input" type="text" placeholder="Search all settings…" spellcheck="false" autocomplete="off" aria-label="Search settings">
        <button type="button" class="matrix-search-clear hidden" id="matrix-search-clear" title="Clear search" aria-label="Clear search">${icon('x', 13)}</button>
      </div>
      <nav class="matrix-cats" id="matrix-cats" aria-label="Settings categories"></nav>
      <div class="matrix-nav-foot"><span id="matrix-nav-total">66 settings · 10 categories</span><span class="matrix-restart-flag hidden" id="matrix-nav-restart">${icon('alert', 11)} Restart needed</span></div>
    </aside>
    <div class="matrix-main" id="matrix-main"></div>
  </div>`;

  const mainEl = container.querySelector('#matrix-main');
  const catsEl = container.querySelector('#matrix-cats');
  const searchInput = container.querySelector('#matrix-search-input');
  const searchClear = container.querySelector('#matrix-search-clear');
  const scrollEl = container.closest('.internal-scroll');

  /* ---------------- Row definitions ---------------- */

  function buildRows(S) {
    const rows = [];
    const add = (cat, id, n, title, desc, html, extra = {}) => {
      rows.push({ cat, id, n, title, desc, html, wide: !!extra.wide, search: `${n ?? ''} ${id} ${title} ${desc} ${extra.keywords || ''}`.toLowerCase() });
    };
    const adblockMeta = (id) => (S.adblockStatus?.lists || []).find((l) => l.id === id);

    /* 01 · Appearance */
    const accent = accentHexOf(S.settings);
    add('appearance', 'accent', 1, 'Accent Color Picker',
      'Presets: Arc Cyan, Volt Amber, Surge Red, Plasma Violet, Matrix Green — or pick any HEX / RGB colour with the wheel.',
      `<div class="matrix-accent">
        <div class="matrix-accent-presets">
          ${ACCENT_PRESETS.map((a) => `<button type="button" class="matrix-accent-btn" data-accent-id="${a.id}" data-click="pick-accent" data-value="${a.id}">
            <span class="matrix-accent-dot" style="background:${a.hex}"></span>
            <span class="matrix-accent-name">${esc(a.name)}</span>
            <span class="mono matrix-accent-hex">${a.hex}</span>
          </button>`).join('')}
        </div>
        <div class="matrix-accent-custom">
          <input type="color" class="matrix-color-wheel" id="accent-wheel" value="${esc(accent)}" aria-label="Custom accent color wheel">
          <input class="input mono" id="accent-draft" data-draft="accent" value="${esc(accentDraft)}" placeholder="#RRGGBB or rgb(r, g, b)" spellcheck="false" autocomplete="off" aria-label="Custom accent HEX or RGB">
          <button type="button" class="btn sm" data-click="apply-accent">Apply</button>
          <button type="button" class="btn sm" id="accent-reset" data-click="reset-accent">${icon('refresh', 12)} Preset</button>
        </div>
      </div>`, { wide: true, keywords: 'color colour theme hex rgb wheel arc cyan volt amber surge red plasma violet matrix green' });

    add('appearance', 'surface', 2, 'Surface Contrast Level',
      'Choose the base palette. OLED is pure black; Daylight is a full light mode.',
      pick('surface', SURFACE_PRESETS.map((x) => ({ value: x.id, label: x.name, sub: x.note, icon: `<span class="matrix-surface-dot" style="background:${x.swatch}"></span>` })), 4),
      { wide: true, keywords: 'oled pure black grid slate steel gray daylight light mode contrast #000000 #0D0F14 #171B25' });

    add('appearance', 'titlebar', 3, 'Window Titlebar Style',
      'Integrated Tabs in Titlebar saves vertical space. Native OS Titlebar returns the system frame. Auto-Hide Header reveals on hover at the top edge (Zen).',
      pick('titlebarStyle', [
        { value: 'integrated', label: 'Integrated Tabs', sub: 'Custom chrome · more content' },
        { value: 'native', label: 'Native OS Titlebar', sub: 'Windows frame from the OS' },
        { value: 'zen', label: 'Auto-Hide Header', sub: 'Zen hover · hidden until top edge' },
      ], 3), { wide: true, keywords: 'title bar integrated native os auto hide zen hover' });

    add('appearance', 'radius', 4, 'Corner Radius', '0px Razor Sharp → 6px Grid Default → 14px Soft Pill.',
      slider(S, 'cornerRadius', { min: 0, max: 14, suffix: 'px', label: 'Corner radius' }), { keywords: 'rounded shape pill sharp radius corners' });

    add('appearance', 'density', 5, 'UI Density', 'Compact saves space on DDR3 laptop screens; Touch adds larger hit targets.',
      seg('density', [{ value: 'compact', label: 'Compact', sub: 'DDR3 / laptop' }, { value: 'standard', label: 'Standard' }, { value: 'spacious', label: 'Touch' }]),
      { keywords: 'compact standard touch spacious spacing' });

    add('appearance', 'branding', 6, 'Custom Branding Override',
      'Rename the window title badge (GRID, GRID // DEV or anything) and toggle the animated voltage pulse on active tabs.',
      `<div class="matrix-field-row">
        <label class="matrix-field"><span class="mono">Brand</span><input class="input" data-input="brandName" type="text" maxlength="24" value="${esc(S.settings.brandName)}" placeholder="GRID" spellcheck="false" autocomplete="off" aria-label="Brand name"></label>
        <label class="matrix-field"><span class="mono">Badge</span>${textInput(S, 'brandBadge', 'PHASE 1', { mono: false, extra: 'maxlength="18"' })}</label>
        <div class="matrix-switch-line"><span>Voltage pulse</span>${toggle('brandPulse', 'Voltage pulse on active tabs')}</div>
      </div>`, { wide: true, keywords: 'brand name badge logo title text pulse voltage animation' });

    add('appearance', 'fonts', 7, 'Font Family & UI Scale',
      'Pick an installed system font for UI and code, and scale the whole interface from 80% to 150%.',
      `<div class="matrix-field-row">
        <label class="matrix-field"><span class="mono">UI font</span>${textInput(S, 'uiFont', 'System UI (default)', { extra: 'maxlength="80" list="grid-ui-fonts"' })}</label>
        <label class="matrix-field"><span class="mono">Mono font</span>${textInput(S, 'monoFont', 'System mono (default)', { extra: 'maxlength="80" list="grid-mono-fonts"' })}</label>
        <datalist id="grid-ui-fonts"><option value="Segoe UI"></option><option value="Inter"></option><option value="Georgia"></option><option value="Verdana"></option><option value="Tahoma"></option></datalist>
        <datalist id="grid-mono-fonts"><option value="Cascadia Code"></option><option value="Consolas"></option><option value="JetBrains Mono"></option><option value="Courier New"></option></datalist>
        <div class="matrix-slider-field"><span class="mono matrix-field-label">UI zoom</span>${slider(S, 'uiZoom', { min: 80, max: 150, step: 5, suffix: '%', label: 'UI zoom' })}</div>
      </div>`, { wide: true, keywords: 'font family typeface zoom scale 80 150 mono monospace typography' });

    add('appearance', 'tabshape', undefined, 'Tab Shape & Glass Surfaces',
      'Theme Studio quick shapes: floating pills, sharp trapezoids or classic tabs, plus translucent glass panels.',
      `<div class="matrix-field-row">
        ${seg('tabShape', [{ value: 'default', label: 'Grid' }, { value: 'pill', label: 'Pill' }, { value: 'trapezoid', label: 'Trapezoid' }])}
        <div class="matrix-switch-line"><span>Glass panels</span>${toggle('glassPanels', 'Glass panels')}</div>
      </div>`, { wide: true, keywords: 'tab shape pills trapezoid glass translucent blur theme studio' });

    add('appearance', 'reducemotion', undefined, 'Reduce Motion', 'Disable animations and transitions across the interface.',
      toggle('reduceMotion', 'Reduce motion'), { keywords: 'animation motion accessibility' });

    /* 02 · Busbar */
    add('busbar', 'railposition', 8, 'Rail Position', 'Dock the Busbar on the Left Edge or the Right Edge of the window.',
      seg('railPosition', [{ value: 'left', label: 'Left Edge' }, { value: 'right', label: 'Right Edge' }]), { keywords: 'left right edge side busbar rail' });

    add('busbar', 'railbehavior', 9, 'Rail Behavior',
      'Always Visible (compact rail, expands on hover), Expanded with Labels (220px), or Auto-Hide on Edge Hover.',
      pick('railBehavior', [
        { value: 'always', label: 'Always Visible', sub: 'Compact · hover expands' },
        { value: 'expanded', label: 'Expanded Labels', sub: '220px pinned wide' },
        { value: 'autohide', label: 'Auto-Hide on Hover', sub: 'Hidden until edge hover' },
      ], 3), { wide: true, keywords: 'always visible expanded labels 220 48 autohide hover' });

    add('busbar', 'pinmode', 10, 'Default Pin Open Action',
      'What a click on a pin does by default: slide out the split WebView panel, or switch to a full tab.',
      seg('defaultPinMode', [{ value: 'panel', label: 'Slide-Out Panel' }, { value: 'tab', label: 'Full Tab' }]),
      { keywords: 'pin open action slide out split webview panel full tab' });

    add('busbar', 'panelwidth', 11, 'Split Panel Width',
      'Default slide-out width (320–800px) and remember a custom width for each pinned site.',
      `<div class="matrix-stack">${slider(S, 'panelWidth', { min: 320, max: 800, step: 10, suffix: 'px', label: 'Default panel width' })}
        <div class="matrix-switch-line"><span>Remember width per pinned site</span>${toggle('rememberPanelWidths', 'Remember custom panel width per site')}</div></div>`,
      { wide: true, keywords: 'split panel width 320 800 remember per pin site' });

    add('busbar', 'badgescanner', 12, 'Unread Badge Scanner',
      'Watch titles of pinned apps (Discord, Gmail, WhatsApp) and show unread badge dots on the rail.',
      toggle('badgeScanner', 'Unread badge scanner'), { keywords: 'unread badge scanner discord gmail whatsapp notifications' });

    add('busbar', 'railhibernate', 13, 'Rail Background Hibernation',
      'Unload slide-out WebViews X seconds after the drawer closes. The next open loads the pin fresh.',
      selectInput(S, 'railHibernateSec', [
        { value: 0, label: 'Immediately' }, { value: 15, label: 'After 15 seconds' }, { value: 30, label: 'After 30 seconds' },
        { value: 60, label: 'After 60 seconds' }, { value: 120, label: 'After 2 minutes' }, { value: 300, label: 'After 5 minutes' },
      ], 'Rail background hibernation delay'), { keywords: 'hibernate panel webview timer unload seconds rail background' });

    add('busbar', 'railmodules', 14, 'Rail Module Toggles',
      'Individually show or hide each Busbar applet. Hidden modules also disappear from the drawer tabs.',
      `<div class="matrix-check-grid">
        ${[['notes', 'Notes'], ['downloads', 'Downloads'], ['telemetry', 'Resource monitor'], ['news', 'News'], ['bookmarks', 'Bookmarks'], ['history', 'History']].map(([key, label]) =>
          `<label class="matrix-check">${toggle(key, `Show ${label} module`, `data-toggle-kind="railmod"`)}<span>${esc(label)}</span></label>`).join('')}
      </div>`, { wide: true, keywords: 'modules notes downloads telemetry news bookmarks history show hide rail' });

    /* 03 · Tabs */
    add('tabs', 'tabstrip', 15, 'Tab Strip Position', 'Top horizontal strip, a bottom bar, or a vertical left tree.',
      pick('tabStripPosition', [
        { value: 'top', label: 'Top Horizontal', sub: 'Classic strip' },
        { value: 'bottom', label: 'Bottom Bar', sub: 'Tabs under content' },
        { value: 'vertical', label: 'Vertical Left Tree', sub: 'Side tabs column' },
      ], 3), { wide: true, keywords: 'tab strip position top bottom vertical left tree sidebar' });

    add('tabs', 'islandsmode', 16, 'Tab Islands Mode',
      'Auto-Create on Link Middle-Click groups spawned tabs with the opener; Manual Drag Only; or Disabled.',
      pick('tabIslandsMode', [
        { value: 'auto', label: 'Auto on Middle-Click', sub: 'Smart islands + grouping' },
        { value: 'manual', label: 'Manual Drag Only', sub: 'You build the islands' },
        { value: 'disabled', label: 'Disabled', sub: 'Plain tab list' },
      ], 3), { wide: true, keywords: 'tab islands mode auto middle click manual drag disabled group workspaces' });

    add('tabs', 'autocollapse', 17, 'Auto-Collapse Inactive Islands',
      'Automatically shrink and sleep an island after it has been inactive for X seconds. 0 turns this off.',
      seg('autoCollapseSec', [{ value: 0, label: 'Off' }, { value: 15, label: '15s' }, { value: 30, label: '30s' }, { value: 60, label: '60s' }]),
      { keywords: 'auto collapse inactive islands timer shrink sleep' });

    add('tabs', 'grouprules', 18, 'Auto Tab Grouping Rules',
      'One rule per line: pattern -> Island name. Patterns match the hostname or full URL; * is a wildcard.',
      `<div class="matrix-stack">
        <textarea class="input mono matrix-textarea" id="rules-draft" data-draft="rules" rows="4" spellcheck="false" aria-label="Auto tab grouping rules" placeholder="*.github.com -> Dev&#10;*youtube.com* -> Media">${esc(rulesDraft)}</textarea>
        <span class="matrix-hint mono">Example: *.github.com -&gt; Dev · *youtube.com* -&gt; Media · *.reddit.com* -&gt; Reddit</span>
      </div>`, { wide: true, keywords: 'auto tab grouping rules regex domain github dev youtube media' });

    add('tabs', 'closebehavior', 19, 'Tab Close Behavior', 'Which tab gets focus after you close the active tab.',
      seg('tabCloseBehavior', [{ value: 'next', label: 'Next Tab' }, { value: 'prev', label: 'Previous Tab' }, { value: 'last', label: 'Last Active' }]),
      { keywords: 'tab close behavior next previous last active focus' });

    add('tabs', 'hoverpreview', 20, 'Tab Hover Preview',
      'Show a page preview card with a RAM usage badge when hovering over any tab for a moment.',
      toggle('tabHoverPreview', 'Tab hover preview'), { keywords: 'tab hover preview thumbnail ram usage badge tooltip' });

    add('tabs', 'newtabmode', 21, 'New Tab Page Mode',
      'Grid Dashboard (greeting + quick links + headlines), Blank Void, or redirect to a Custom URL.',
      `<div class="matrix-stack">
        ${seg('newTabMode', [{ value: 'dashboard', label: 'Grid Dashboard' }, { value: 'blank', label: 'Blank Void' }, { value: 'custom', label: 'Custom URL' }])}
        ${S.settings.newTabMode === 'custom' ? textInput(S, 'newTabUrl', 'https://example.com', { extra: 'aria-label="Custom new tab URL"' }) : ''}
      </div>`, { wide: true, keywords: 'new tab page mode dashboard blank void custom url' });

    add('tabs', 'duplicateguard', 22, 'Duplicate Tab Guard',
      'Jump to the already-open tab instead of opening a second copy of the same URL.',
      toggle('duplicateGuard', 'Duplicate tab guard'), { keywords: 'duplicate tab guard same url jump highlight' });

    add('tabs', 'syncscroll', undefined, 'Synced Scrolling in Split View', 'Mirror scroll position across every pane in Split View.',
      toggle('syncScroll', 'Synced scrolling'), { keywords: 'sync scroll split view panes' });

    /* 04 · Performance */
    add('performance', 'ram', 23, 'RAM Limiter Enable + Max MB Slider',
      'Cap Grid process-tree memory from 512 MB to 16384 MB. Telemetry shows usage against this cap.',
      `<div class="matrix-stack">
        <div class="matrix-switch-line"><span>Enable RAM limiter</span>${toggle('ramLimitEnabled', 'Enable RAM limiter')}</div>
        ${slider(S, 'ramCapMb', { min: 512, max: 16384, step: 256, suffix: ' MB', disabledBy: 'ramLimitEnabled', label: 'Maximum RAM in megabytes' })}
      </div>`, { wide: true, keywords: 'ram limiter max mb 512 16384 memory slider ddr3' });

    add('performance', 'ramaction', 24, 'RAM Enforcement Action',
      'What happens when the RAM cap is crossed. Hibernate sleeps background tabs; Throttle Media pauses video/audio in background tabs; Strict Cap acts earlier and sleeps more aggressively.',
      pick('ramAction', [
        { value: 'hibernate', label: 'Hibernate Background Tabs', sub: 'Soft 80% · hard 95%' },
        { value: 'throttleMedia', label: 'Throttle Media', sub: 'Pause background audio/video' },
        { value: 'strict', label: 'Strict Cap', sub: 'Act at 70% · trim at 85%' },
      ], 3), { wide: true, keywords: 'ram enforcement action hibernate background tabs throttle media strict cap' });

    add('performance', 'cpu', 25, 'CPU Limiter Enable + Max % Slider',
      'Lower Grid process priority when its CPU usage crosses the ceiling. Applied live on every telemetry sample.',
      `<div class="matrix-stack">
        <div class="matrix-switch-line"><span>Enable CPU governor</span>${toggle('cpuLimitEnabled', 'Enable CPU limiter')}</div>
        ${slider(S, 'cpuCapPct', { min: 10, max: 100, step: 5, suffix: '%', disabledBy: 'cpuLimitEnabled', label: 'CPU ceiling percentage' })}
      </div>`, { wide: true, keywords: 'cpu limiter max percent 10 100 governor priority' });

    add('performance', 'priority', 26, 'Background Process Priority',
      'Baseline Windows priority class for Grid and its WebView2 child processes: Normal, Below Normal, or Low / Eco.',
      seg('backgroundPriority', [{ value: 'normal', label: 'Normal' }, { value: 'belowNormal', label: 'Below Normal' }, { value: 'low', label: 'Low / Eco' }]),
      { keywords: 'background process priority normal below normal low eco' });

    add('performance', 'maxtabs', 27, 'Max Open Tabs Limiter', 'Hard ceiling between 5 and 100 tabs plus what happens when you hit it.',
      `<div class="matrix-stack">
        ${slider(S, 'maxTabs', { min: 5, max: 100, suffix: ' tabs', label: 'Maximum open tabs' })}
        <label class="matrix-field"><span class="mono">Overflow behavior</span>${selectInput(S, 'tabOverflow', [
          { value: 'hibernate', label: 'Hibernate least-recently-used tab' },
          { value: 'pocket', label: 'Save new tab into Reading Pocket' },
          { value: 'block', label: 'Block new tabs' },
        ], 'Tab overflow behavior')}</label>
      </div>`, { wide: true, keywords: 'max open tabs limiter 5 100 overflow hibernate pocket block' });

    add('performance', 'sleepafter', 28, 'Inactive Tab Auto-Sleep Timer', 'Send idle background tabs to sleep after this delay.',
      selectInput(S, 'sleepAfterSec', SLEEP_OPTIONS.map((o) => ({ value: o.value, label: o.label })), 'Inactive tab auto-sleep timer'),
      { keywords: 'inactive tab auto sleep timer 30s 1m 5m 15m 30m 1h never' });

    add('performance', 'whitelist', 29, 'Never-Sleep Domain Whitelist',
      'Domains kept alive permanently: comma- or newline-separated. Subdomains are included.',
      `<div class="matrix-stack">
        <textarea class="input mono matrix-textarea" id="whitelist-draft" data-draft="whitelist" rows="3" spellcheck="false" aria-label="Never-sleep domain whitelist" placeholder="youtube.com, discord.com, localhost">${esc(whitelistDraft)}</textarea>
        <span class="matrix-hint mono" id="wl-count">${(S.settings.sleepWhitelist || []).length} domain${(S.settings.sleepWhitelist || []).length === 1 ? '' : 's'} whitelisted</span>
      </div>`, { wide: true, keywords: 'never sleep domain whitelist keep alive youtube discord localhost' });

    add('performance', 'hwaccel', 30, 'Hardware Acceleration',
      'Enable GPU compositing. Disable it if an older DDR3 integrated GPU glitches. Needs a restart (adds --disable-gpu at launch).',
      toggle('hardwareAcceleration', 'Hardware acceleration'), { keywords: 'hardware acceleration gpu compositing disable-gpu restart' });

    add('performance', 'lazymedia', 31, 'Image & Media Lazy Loading',
      'Defer off-screen images and block video autoplay globally with the Shield page policy.',
      toggle('lazyLoadMedia', 'Lazy loading and autoplay block'), { keywords: 'image media lazy loading video autoplay defer' });

    /* 05 · Shields */
    add('shields', 'shieldlevel', 32, 'Global Shield Level',
      'Level 0 (Off) through Level 4 (Faraday Cage). The active level also feeds the omnibox shield button and status bar.',
      `<div class="matrix-levels">
        ${ADBLOCK_LEVELS.map((l) => `<button type="button" class="matrix-level" data-click="set-shield" data-value="${l.level}">
          <span class="mono matrix-level-num">L${l.level}</span>
          <span class="matrix-level-body"><span class="matrix-level-name">${esc(l.name)} <em class="mono">${esc(l.tag)}</em></span><span class="matrix-level-blurb">${esc(l.blurb)}</span></span>
          <span class="matrix-level-check">${icon('check', 14)}</span>
        </button>`).join('')}
        <div class="matrix-hint mono" id="adblock-hint"></div>
      </div>`, { wide: true, keywords: 'global shield level 0 1 2 3 4 off essential standard strict faraday cage ad block' });

    add('shields', 'siterules', 33, 'Per-Site Shield Overrides',
      'Site rules override the global level (for example example.com -> Level 0). Hostnames match subdomains; *.example.com matches subdomains only.',
      `<div class="matrix-stack">
        <div class="matrix-inline-form">
          <input class="input mono" id="rule-host" data-draft="rule-host" value="${esc(ruleHost)}" placeholder="example.com" spellcheck="false" autocomplete="off" aria-label="Site for shield override">
          <select class="select" id="rule-level" aria-label="Shield level for this site">${[0, 1, 2, 3, 4].map((n) => `<option value="${n}" ${ruleLevel === n ? 'selected' : ''}>Level ${n}</option>`).join('')}</select>
          <button type="button" class="btn primary sm" data-click="add-rule">${icon('plus', 12)} Add rule</button>
        </div>
        ${(S.settings.siteShieldRules || []).length === 0 ? '<span class="matrix-hint mono">No per-site overrides yet</span>' : `<div class="matrix-chips">${S.settings.siteShieldRules.map((r) => {
          const [host, lvl] = String(r).split('=');
          return `<span class="matrix-chip mono">${esc(host)} <strong>→ L${esc(lvl)}</strong><button type="button" data-click="remove-rule" data-value="${esc(r)}" title="Remove rule" aria-label="Remove rule">${icon('x', 11)}</button></span>`;
        }).join('')}</div>`}
      </div>`, { wide: true, keywords: 'per site shield overrides rules example.com level 0 exceptions allowlist' });

    add('shields', 'filters', 34, 'Filter List Subscriptions',
      'Toggle rule lists or paste custom filter list URLs. EasyList, EasyPrivacy, uBlock Annoyances, Peter Lowe’s Ad Server List and URLhaus Malware.',
      `<div class="matrix-stack">
        <div class="matrix-sublist">
          ${FILTER_SUBSCRIPTIONS.map((f) => {
            const meta = adblockMeta(f.id);
            const on = (S.settings.filterSubscriptions || []).includes(f.id);
            return `<div class="matrix-subrow ${on ? 'on' : ''}" data-filter-row="${f.id}">
              ${toggle(f.id, `Subscribe to ${f.name}`, 'data-toggle-kind="filter"')}
              <div class="matrix-subrow-text"><span class="matrix-subrow-name">${esc(f.name)}</span><span class="matrix-subrow-note">${esc(f.note)} · <span class="mono">${esc(f.url.replace(/^https?:\/\//, '').slice(0, 44))}</span></span></div>
              <span class="mono matrix-subrow-status ${meta?.loaded ? 'ok' : ''}">${meta?.loaded ? `${Number(meta.rules).toLocaleString()} rules` : on ? 'Fetching…' : 'Off'}</span>
            </div>`;
          }).join('')}
        </div>
        <div class="matrix-inline-form">
          <input class="input mono" id="filter-draft" data-draft="filter" value="${esc(filterDraft)}" placeholder="https://example.com/filters.txt" spellcheck="false" autocomplete="off" aria-label="Custom filter list URL">
          <button type="button" class="btn sm" data-click="add-filter">${icon('plus', 12)} Add custom list</button>
        </div>
        ${(S.settings.customFilterUrls || []).length > 0 ? `<div class="matrix-chips">${S.settings.customFilterUrls.map((u) => `<span class="matrix-chip mono">${esc(String(u).replace(/^https?:\/\//, '').slice(0, 48))}<button type="button" data-click="remove-filter" data-value="${esc(u)}" title="Remove filter list" aria-label="Remove filter list">${icon('x', 11)}</button></span>`).join('')}</div>` : ''}
      </div>`, { wide: true, keywords: 'filter list subscriptions easylist easyprivacy ublock annoyances peter lowe urlhaus malware custom urls' });

    add('shields', 'filterupdate', 35, 'Filter Auto-Update Frequency',
      'How often the enabled lists refresh in the background. Manual Only refreshes on app start and when you toggle a subscription.',
      seg('filterUpdateHours', [{ value: 24, label: 'Every 24 Hours' }, { value: 168, label: 'Weekly' }, { value: 0, label: 'Manual Only' }]),
      { keywords: 'filter auto update frequency 24 hours weekly manual' });

    add('shields', 'striptracking', 36, 'Tracking Parameter Stripper',
      'Strip utm_*, fbclid, gclid, mc_eid and ref from navigations and link clicks.',
      toggle('stripTracking', 'Tracking parameter stripper'), { keywords: 'tracking parameter stripper utm fbclid gclid mc_eid ref url clean' });

    add('shields', 'fingerprint', 37, 'Anti-Fingerprinting Suite',
      'Independent toggles: Canvas noise, WebGL vendor spoofing, AudioContext randomization and Battery API blocking. Levels 3–4 enable all four.',
      `<div class="matrix-check-grid">
        ${[['fpCanvas', 'Canvas noise'], ['fpWebgl', 'WebGL vendor spoofing'], ['fpAudio', 'AudioContext randomization'], ['fpBattery', 'Battery API block']].map(([key, label]) =>
          `<label class="matrix-check">${toggle(key, label)}<span>${esc(label)}</span></label>`).join('')}
      </div>`, { wide: true, keywords: 'anti fingerprinting canvas noise webgl vendor audio context battery api' });

    add('shields', 'httpsonly', 38, 'HTTPS-Only Mode',
      'Upgrade http:// navigations to https:// before the WebView loads them. If a site has no HTTPS listener, the page shows a connection error so you can choose.',
      toggle('httpsOnly', 'HTTPS-only mode'), { keywords: 'https only mode upgrade http secure request' });

    add('shields', 'clearonexit', 39, 'Clear Data on Exit',
      'Pick what Grid wipes when it closes. Cookies, cache and website localStorage are deleted at the next launch before WebView2 starts; history and the download list clear immediately.',
      `<div class="matrix-check-grid">
        ${[['clearOnExitCookies', 'Cookies'], ['clearOnExitCache', 'Cache'], ['clearOnExitHistory', 'History'], ['clearOnExitLocalstorage', 'LocalStorage'], ['clearOnExitDownloads', 'Download List']].map(([key, label]) =>
          `<label class="matrix-check">${toggle(key, `Clear ${label} on exit`)}<span>${esc(label)}</span></label>`).join('')}
      </div>`, { wide: true, keywords: 'clear data on exit cookies cache history localstorage download list wipe' });

    /* 06 · Routing */
    add('routing', 'vpnlevel', 40, 'Active VPN Level',
      'Level 0 Direct → Level 4 Tor / multi-hop. Routing flags are passed to WebView2 at launch; the app checks the endpoint and can engage the kill switch while running.',
      `<div class="matrix-levels">
        ${VPN_LEVELS.map((l) => `<button type="button" class="matrix-level" data-click="set-vpn" data-value="${l.level}">
          <span class="mono matrix-level-num">L${l.level}</span>
          <span class="matrix-level-body"><span class="matrix-level-name">${esc(l.name)} <em class="mono">${esc(l.tag)}</em></span><span class="matrix-level-blurb">${esc(l.blurb)}</span></span>
          <span class="matrix-level-check">${icon('check', 14)}</span>
        </button>`).join('')}
        <div class="matrix-net-status mono" id="net-status"></div>
      </div>`, { wide: true, keywords: 'active vpn level direct tor multi hop routing proxy encrypted dns' });

    add('routing', 'dns', 41, 'Encrypted DNS Provider',
      'DoH resolver used at Level 1+. System disables custom DoH; Mullvad uses dns.mullvad.net; Custom needs an https:// DoH URL.',
      `<div class="matrix-stack">
        ${selectInput(S, 'dnsProvider', [
          { value: 'system', label: 'System DNS' }, { value: 'cloudflare', label: 'Cloudflare (1.1.1.1)' }, { value: 'quad9', label: 'Quad9 (9.9.9.9)' },
          { value: 'mullvad', label: 'Mullvad DoH' }, { value: 'nextdns', label: 'NextDNS' }, { value: 'custom', label: 'Custom DoH URL' },
        ], 'Encrypted DNS provider')}
        ${S.settings.dnsProvider === 'nextdns' ? textInput(S, 'nextDnsId', 'NextDNS profile ID (optional)', { extra: 'aria-label="NextDNS profile ID"' }) : ''}
        ${S.settings.dnsProvider === 'custom' ? textInput(S, 'customDohUrl', 'https://doh.example.com/dns-query', { extra: 'aria-label="Custom DoH URL"' }) : ''}
      </div>`, { wide: true, keywords: 'encrypted dns provider system cloudflare quad9 mullvad nextdns custom doh url' });

    add('routing', 'proxy', 42, 'Proxy / WireGuard Endpoint Config',
      'Protocol, host, port, username and password. Used at Levels 2–4 when a host is set. The legacy single-string URL is the fallback when host is empty.',
      `<div class="matrix-proxy-grid">
        <label class="matrix-field"><span class="mono">Protocol</span>${selectInput(S, 'proxyProtocol', [{ value: 'socks5', label: 'SOCKS5' }, { value: 'http', label: 'HTTP' }, { value: 'https', label: 'HTTPS' }], 'Proxy protocol')}</label>
        <label class="matrix-field matrix-span-2"><span class="mono">Host</span>${textInput(S, 'proxyHost', '127.0.0.1', { extra: 'aria-label="Proxy host"' })}</label>
        <label class="matrix-field"><span class="mono">Port</span><input class="input mono" data-input="proxyPort" type="number" min="1" max="65535" value="${esc(S.settings.proxyPort)}" aria-label="Proxy port" spellcheck="false"></label>
        <label class="matrix-field"><span class="mono">Username</span>${textInput(S, 'proxyUser', 'Username', { extra: 'aria-label="Proxy username" autocomplete="off"' })}</label>
        <label class="matrix-field"><span class="mono">Password</span><input class="input mono" data-input="proxyPass" type="password" value="${esc(S.settings.proxyPass)}" autocomplete="off" aria-label="Proxy password"></label>
        <label class="matrix-field matrix-span-2"><span class="mono">Legacy proxy URL (fallback)</span>${textInput(S, 'proxyUrl', 'socks5://127.0.0.1:9050', { extra: 'aria-label="Legacy proxy URL"' })}</label>
      </div>`, { wide: true, keywords: 'proxy endpoint config protocol socks5 http https host port username password tor 9050' });

    add('routing', 'killswitch', 43, 'VPN Kill Switch',
      'Block new remote navigation and WebView creation while the proxy or tunnel is unreachable. Off lets pages fail normally with a warning.',
      `<div class="matrix-switch-line">${toggle('killSwitchEnabled', 'VPN kill switch')}<span class="mono" id="kill-state"></span></div>`,
      { keywords: 'vpn kill switch hard block network traffic proxy disconnect' });

    add('routing', 'webrtc', 44, 'WebRTC Leak Policy',
      'Default leaves WebRTC untouched. Disable Non-Proxied UDP forces relay-only ICE. Disable WebRTC Completely removes RTCPeerConnection in pages.',
      pick('webrtcPolicy', [
        { value: 'default', label: 'Default', sub: 'No WebRTC changes' },
        { value: 'disableUdp', label: 'Disable Non-Proxied UDP', sub: 'Relay-only ICE' },
        { value: 'disableAll', label: 'Disable Completely', sub: 'No RTCPeerConnection' },
      ], 3), { wide: true, keywords: 'webrtc leak policy default disable non-proxied udp disable webrtc completely' });

    add('routing', 'useragent', 45, 'User-Agent Spoofer',
      'Override the browser User-Agent for new WebViews: Native Grid, Chrome on Windows, Firefox on Linux, Mobile iOS/Android, or a custom string.',
      `<div class="matrix-stack">
        ${selectInput(S, 'userAgentPreset', [
          { value: 'native', label: 'Native Grid' }, { value: 'chromeWin', label: 'Chrome on Windows' }, { value: 'firefoxLinux', label: 'Firefox on Linux' },
          { value: 'ios', label: 'Mobile Safari (iOS)' }, { value: 'android', label: 'Mobile Chrome (Android)' }, { value: 'custom', label: 'Custom string' },
        ], 'User-Agent preset')}
        ${S.settings.userAgentPreset === 'custom' ? textInput(S, 'customUserAgent', 'Mozilla/5.0 (compatible; MyAgent/1.0)', { extra: 'aria-label="Custom User-Agent string"' }) : ''}
        ${S.settings.userAgentPreset !== 'native' ? '<span class="matrix-hint mono">Applies to new WebViews / after reload</span>' : ''}
      </div>`, { wide: true, keywords: 'user agent spoofer native grid chrome windows firefox linux mobile ios android custom string' });

    /* 07 · Mods */
    const catalog = S.modCatalog || { dir: '~/.grid/mods', mods: [] };
    add('mods', 'folderMods', undefined, 'Grid Mods Engine (~/.grid/mods/)',
      'Drop any folder with a manifest.json into ~/.grid/mods/. Grid rescans every 1.5 seconds, hot-reloads CSS into open pages and never recompiles Rust.',
      `<div class="matrix-stack">
        <div class="matrix-switch-line"><span>Enable folder mods</span>${toggle('folderModsEnabled', 'Enable folder mods')}</div>
        <div class="matrix-mod-path"><span class="mono">${esc(catalog.dir || '~/.grid/mods')}</span>
          <button type="button" class="btn primary sm" id="mods-rescan" data-click="reload-mods" ${modsBusy ? 'disabled' : ''}>${icon('refresh', 12)} Rescan &amp; hot-reload</button>
        </div>
        <span class="matrix-hint mono">${isTauri ? `${catalog.mods.length} folder${catalog.mods.length === 1 ? '' : 's'} found · CSS hot-reloads · JS & userscripts run on next page load` : 'Preview shows a sample catalog. The desktop app scans the real folder.'}</span>
      </div>`, { wide: true, keywords: 'mods engine folder manifest.json hot reload css js userscripts site boosts sounds ~/.grid/mods' });

    add('mods', 'modCatalog', undefined, 'Installed Mods',
      'Enable or disable each folder. CSS themes can override background and accent tokens and tab shapes; boosts inject per-domain CSS/JS; userscripts are Tampermonkey compatible.',
      `<div class="matrix-mods">
        ${catalog.mods.length === 0 ? `<div class="matrix-mods-empty">${icon('folder', 22)}<strong>No mod folders yet</strong><p>Create <span class="mono">~/.grid/mods/my-mod/manifest.json</span> and Grid will pick it up automatically.</p></div>` : ''}
        ${catalog.mods.map((m) => `<div class="matrix-mod ${m.enabled ? 'on' : ''} ${m.error ? 'invalid' : ''}" data-mod="${esc(m.id)}">
          <div class="matrix-mod-head">
            <span class="matrix-mod-icon">${icon('sparkles', 15)}</span>
            <div class="matrix-mod-title"><span class="matrix-mod-name">${esc(m.name)}</span><span class="matrix-mod-id mono">${esc(m.folder)}${m.version ? ` · v${esc(m.version)}` : ''}${m.author ? ` · ${esc(m.author)}` : ''}</span></div>
            ${m.error ? `<span class="mono matrix-mod-error">${icon('alert', 12)} Invalid</span>` : toggle(m.id, `Enable ${m.name}`, 'data-toggle-kind="mod"')}
          </div>
          ${m.description ? `<p class="matrix-mod-desc">${esc(m.description)}</p>` : ''}
          ${m.error ? `<div class="matrix-mod-err-text mono">${icon('alert', 12)} ${esc(m.error)}</div>` : ''}
          <div class="matrix-mod-tags mono">
            ${m.hasCss ? `<span class="matrix-tag">CSS ${Math.max(1, Math.round(m.cssBytes / 102.4) / 10)} KB</span>` : ''}
            ${m.hasJs ? `<span class="matrix-tag">JS ${Math.max(1, Math.round(m.jsBytes / 102.4) / 10)} KB</span>` : ''}
            ${(m.matches || []).map((p) => `<span class="matrix-tag dim">@match ${esc(p)}</span>`).join('')}
            ${(m.boosts || []).map((b) => `<span class="matrix-tag boost">Boost ${esc(b.domain)}${b.hasCss ? ' · CSS' : ''}${b.hasJs ? ' · JS' : ''}</span>`).join('')}
            ${(m.sounds || []).map((ev) => `<span class="matrix-tag sound">Sound ${esc(String(ev).toUpperCase())}</span>`).join('')}
          </div>
          ${(m.userscripts || []).length > 0 ? `<div class="matrix-mod-scripts">${m.userscripts.map((u) => `<div class="matrix-script" key="${esc(u.sourceFile)}">
            <span class="mono matrix-script-name">${esc(u.name)}</span>
            <span class="matrix-script-meta mono">${esc(u.sourceFile)} · ${esc(u.runAt)} · ${esc((u.matches || []).slice(0, 2).join(' '))}${(u.matches || []).length > 2 ? ` +${u.matches.length - 2}` : ''}</span>
            ${u.description ? `<span class="matrix-script-desc">${esc(u.description)}</span>` : ''}
          </div>`).join('')}</div>` : ''}
        </div>`).join('')}
      </div>`, { wide: true, keywords: 'installed mods enable disable manifest userscripts boosts sounds catalog' });

    add('mods', 'manifestHelp', undefined, 'Manifest Reference',
      'Every key is optional. Omit css/js and Grid auto-detects theme.css, style.css, mod.css and mod.js, script.js, main.js. Any *.user.js in the folder is picked up automatically.',
      `<pre class="matrix-code mono">${esc(MANIFEST_EXAMPLE)}</pre>`, { wide: true, keywords: 'manifest json reference example schema site boosts userscripts sounds' });

    add('mods', 'themeStudio', undefined, 'Theme Studio Presets',
      'One-click looks. CSS themes in ~/.grid/mods can override any background or accent token, tab shapes and glass effects.',
      `<div class="matrix-preset-row">
        <button type="button" class="matrix-preset" data-click="theme-preset" data-preset="default">${icon('sparkles', 13)}<strong>Grid Default</strong><span class="mono">tabs · solid</span></button>
        <button type="button" class="matrix-preset" data-click="theme-preset" data-preset="pill">${icon('sparkles', 13)}<strong>Floating Pills</strong><span class="mono">pill · glass</span></button>
        <button type="button" class="matrix-preset" data-click="theme-preset" data-preset="trapezoid">${icon('sparkles', 13)}<strong>Sharp Trapezoid</strong><span class="mono">trapezoid tabs</span></button>
        <button type="button" class="matrix-preset" data-click="theme-preset" data-preset="vertical">${icon('sparkles', 13)}<strong>Vertical Sidebar</strong><span class="mono">left tab tree</span></button>
      </div>`, { wide: true, keywords: 'theme studio presets floating pills trapezoid glass vertical sidebar tabs' });

    add('mods', 'legacyMods', undefined, 'Global CSS & JS Editors',
      'Legacy single-file mods stored in ~/.grid/mods.css and ~/.grid/mods.js. Save applies CSS live to every open page; JS runs on the next load.',
      `<div class="matrix-stack">
        <label class="matrix-field"><span class="mono">~/.grid/mods.css</span><textarea class="input mono matrix-textarea code" id="mods-css" data-draft="mods-css" rows="5" spellcheck="false" placeholder=":root { --accent-primary: #ff7a00; }">${esc(modsEditor.css)}</textarea></label>
        <label class="matrix-field"><span class="mono">~/.grid/mods.js</span><textarea class="input mono matrix-textarea code" id="mods-js" data-draft="mods-js" rows="4" spellcheck="false" placeholder="document.documentElement.dataset.modded = 'true';">${esc(modsEditor.js)}</textarea></label>
        <div class="matrix-mod-actions">
          <button type="button" class="btn primary sm" id="mods-save" data-click="save-mods" ${modsSaving || !modsLoaded ? 'disabled' : ''}>${icon('check', 12)} ${modsSaving ? 'Saving…' : 'Save & inject'}</button>
          ${!isTauri ? '<span class="matrix-hint mono">Preview saves to localStorage</span>' : ''}
        </div>
      </div>`, { wide: true, keywords: 'custom css js editor mods.css mods.js global inject' });

    add('mods', 'sounds', undefined, 'Custom Sound Effects',
      'Subtle mechanical switch clicks on tab open/close and a low buzz on shield block. Mods can replace cues with their own WAV/MP3/OGG files; otherwise Grid synthesizes them. Master mute is the toggle.',
      `<div class="matrix-stack">
        <div class="matrix-switch-line"><span>Sound effects (master)</span>${toggle('soundEffects', 'Sound effects master switch')}</div>
        ${slider(S, 'soundVolume', { min: 0, max: 100, step: 5, suffix: '%', disabledBy: 'soundEffects', label: 'Sound volume' })}
        <div class="matrix-sound-events">
          ${SOUND_EVENTS.map((ev) => `<div class="matrix-sound-row">
            <label class="matrix-check">${toggle(ev.key, ev.label, `data-toggle-kind="sound"`)}<span>${esc(ev.label)}</span></label>
            <button type="button" class="btn sm" data-click="test-sound" data-sound="${ev.key}" data-sound-flag="${ev.flag}">${icon('play', 11)} Test</button>
          </div>`).join('')}
        </div>
      </div>`, { wide: true, keywords: 'sound effects mechanical clicks hum tab open close block master mute volume' });

    /* 08 · News */
    add('news', 'starterChannels', undefined, 'Starter Channels',
      'Pre-loaded channels in News. Toggle a channel off to hide it from the applet; re-enable it any time.',
      `<div class="matrix-channel-list">
        ${['Systems & Rust', 'Tech & Security'].map((group) => `<div class="matrix-channel-group">
          <div class="mono matrix-channel-group-label">${esc(group)}</div>
          ${NEWS_CHANNELS.filter((c) => c.group === group).map((c) => `<div class="matrix-channel-row">
            ${toggle(c.id, `Show ${c.name}`, 'data-toggle-kind="news"')}
            <div class="matrix-channel-text"><span>${esc(c.name)}</span><span class="mono">${esc(c.detail)} · ${esc(c.url.replace(/^https?:\/\//, ''))}</span></div>
          </div>`).join('')}
        </div>`).join('')}
      </div>`, { wide: true, keywords: 'starter channels systems rust this week lobsters hacker news tech security ars technica bleepingcomputer verge' });

    add('news', 'customFeeds', undefined, 'Custom Feeds',
      'Paste any YouTube channel URL, Subreddit (https://reddit.com/r/…) or blog URL. Rust resolves channel IDs, .rss endpoints, HTML feed autodiscovery and JSON Feed directly.',
      `<div class="matrix-stack">
        <div class="matrix-inline-form">
          <input class="input mono" id="feed-draft" data-draft="feed" value="${esc(feedDraft)}" placeholder="https://www.youtube.com/@rustlang · https://reddit.com/r/rust · https://blog.example.com" spellcheck="false" autocomplete="off" aria-label="Custom feed URL">
          <button type="button" class="btn primary sm" data-click="add-feed">${icon('plus', 12)} Follow feed</button>
        </div>
        ${(S.settings.customFeeds || []).length === 0 ? '<span class="matrix-hint mono">No custom feeds yet · parsed as RSS, Atom or JSON feed</span>' : `<div class="matrix-chips">${S.settings.customFeeds.map((f) => `<span class="matrix-chip mono">${esc(String(f).replace(/^https?:\/\//, '').slice(0, 58))}<button type="button" data-click="remove-feed" data-value="${esc(f)}" title="Remove feed" aria-label="Remove feed">${icon('x', 11)}</button></span>`).join('')}</div>`}
      </div>`, { wide: true, keywords: 'custom feeds youtube channel subreddit reddit blog rss atom json feed follow' });

    add('news', 'readerDefaults', undefined, 'Reader Mode Typography',
      'Default font size and theme for Reader Mode. Each article has its own size and theme controls in the reader bar; Esc closes it.',
      `<div class="matrix-stack">
        ${slider(S, 'readerFontSize', { min: 14, max: 24, suffix: 'px', label: 'Reader font size' })}
        ${pick('readerTheme', [
          { value: 'dark', label: 'Dark', sub: 'Low-light reading' },
          { value: 'sepia', label: 'Sepia', sub: 'Warm paper' },
          { value: 'light', label: 'Light', sub: 'Clean white' },
        ], 3)}
        <div class="reader-theme-sample reader-${esc(S.settings.readerTheme)}" style="font-size:${Math.max(12, Number(S.settings.readerFontSize) - 3)}px"><strong>Reader preview.</strong> Ads, scripts and sidebars are stripped in Rust. Set the size and theme here or adjust them on any article.</div>
      </div>`, { wide: true, keywords: 'reader mode font size sepia dark light theme typography article' });

    add('news', 'newsPipeline', undefined, 'Zero-Tracking Pipeline',
      'Feeds are fetched directly by the Rust backend with reqwest, parsed with quick-xml / serde_json and cached only in memory for the session. No Grid accounts, no middleman servers, no tracking profiles.',
      `<div class="matrix-info">${icon('book-open', 15)}<span>Open <strong>News</strong> from the Busbar to read channels, or press Reader Mode on any headline.</span><button type="button" class="btn sm" data-click="open-news">Open News</button></div>`,
      { wide: true, keywords: 'zero tracking rss news wire rust reqwest quick-xml privacy no ads' });

    /* 09 · Search */
    add('search', 'searchengine', undefined, 'Omnibox Search Engine',
      'Search queries typed in the address bar use this engine. URLs still open directly.',
      pick('searchEngine', SEARCH_ENGINES.map((e) => ({ value: e.id, label: e.name, sub: e.url.replace(/^https?:\/\//, '').replace(/\/.*/, '') })), 3),
      { wide: true, keywords: 'search engine omnibox duckduckgo google bing brave startpage' });

    add('search', 'shortcuts', undefined, 'Keyboard Shortcuts', 'Global shortcuts available from anywhere in Grid.',
      `<div class="matrix-shortcuts">
        ${SHORTCUTS.map((k) => `<div class="matrix-shortcut"><kbd class="mono">${esc(k.keys)}</kbd><span>${esc(k.action)}</span></div>`).join('')}
        <div class="matrix-hint mono">${icon('command', 12)} Shortcuts also appear in the command palette (Ctrl+K) where relevant.</div>
      </div>`, { wide: true, keywords: 'keyboard shortcuts hotkeys ctrl k l t w reader bookmark sectors ctrl tab' });

    add('search', 'downloads', undefined, 'Downloads',
      'Files stream directly with reqwest into ~/.grid/downloads/ and are hashed with SHA-256 as they arrive.',
      `<div class="matrix-info">${icon('download', 15)}<span><strong>${S.downloads.length}</strong> download${S.downloads.length === 1 ? '' : 's'} in this session · <span class="mono">~/.grid/downloads/</span></span><button type="button" class="btn sm" data-click="open-downloads">Open Downloads</button></div>`,
      { wide: true, keywords: 'downloads folder path sha256 hash ~/.grid/downloads' });

    /* 10 · System */
    add('system', 'configpath', undefined, 'Configuration File',
      'Every setting on this page is stored in ~/.grid/config.toml as camelCase keys. Edit it in Notepad or VS Code; Grid reloads changes from disk within 2 seconds.',
      `<div class="matrix-mod-path"><span class="mono">C:\\Users\\&lt;you&gt;\\.grid\\config.toml</span><button type="button" class="btn sm" data-click="copy-config">${icon(configCopied ? 'check' : 'copy', 12)} ${configCopied ? 'Copied' : 'Copy path'}</button></div>`,
      { wide: true, keywords: 'config toml file path ~/.grid/config.toml storage' });

    add('system', 'starturl', undefined, 'Startup / Home URL',
      'Address opened for the Home button and as the default dashboard target (grid://home by default).',
      textInput(S, 'startUrl', 'grid://home', { extra: 'aria-label="Startup URL"' }), { keywords: 'startup start url home page address' });

    add('system', 'confirmclose', undefined, 'Confirm Before Closing',
      'Ask for confirmation before closing the window while two or more tabs are open.',
      toggle('confirmCloseAll', 'Confirm before closing'), { keywords: 'confirm close exit dialog warning' });

    add('system', 'restartstatus', undefined, 'Restart Status',
      'Startup routing flags (DNS, proxy, hardware acceleration, WebRTC policy) are passed to WebView2 before launch and apply on the next start.',
      `<div class="matrix-restart ${S.restartRequired ? 'needed' : ''}">${icon(S.restartRequired ? 'alert' : 'check', 14)}<span>${S.restartRequired ? 'Restart Grid to apply launch flags' : 'No restart required'}</span></div>`,
      { wide: true, keywords: 'restart required launch flags webview2 dns proxy gpu' });

    add('system', 'about', undefined, 'About Grid',
      'Grid browser · Tauri v2 + Rust + vanilla JS. Settings matrix, Mods Engine, News Engine, Reader Mode and Grid Sectors in this build.',
      `<div class="matrix-about mono"><span>GRID 0.2.0 · ${isTauri ? 'DESKTOP (TAURI)' : 'UI PREVIEW ADAPTER'}</span><span>~/.grid/workspace.json · ~/.grid/workspaces.json · ~/.grid/notes.md · ~/.grid/mods/</span></div>`,
      { wide: true, keywords: 'about version build tauri rust grid phase sectors' });

    return rows;
  }

  function tokensOf() {
    return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function renderNav(rows, tokens, rowsByCat) {
    const total = rows.length;
    container.querySelector('#matrix-nav-total').textContent = `${total} settings · 10 categories`;
    container.querySelector('#matrix-nav-restart').classList.toggle('hidden', !state.restartRequired);
    catsEl.innerHTML = CATEGORIES.map((cat) => {
      const count = tokens.length > 0 ? (rowsByCat[cat.id] || []).length : (rowsByCat[cat.id] || []).length;
      return `<button type="button" class="matrix-cat ${activeCat === cat.id && tokens.length === 0 ? 'active' : ''} ${tokens.length > 0 && count === 0 ? 'dim' : ''}" data-click="select-cat" data-cat="${cat.id}">
        <span class="matrix-cat-icon">${icon(CAT_ICONS[cat.id], 15)}</span>
        <span class="matrix-cat-num mono">${cat.num}</span>
        <span class="matrix-cat-name">${esc(cat.short)}</span>
        <span class="matrix-cat-count mono">${count}</span>
      </button>`;
    }).join('');
  }

  function rowHtml(r) {
    return `<div class="matrix-row ${r.wide ? 'wide' : ''}" data-setting="${r.id}">
      <div class="matrix-row-text">
        <div class="matrix-row-title">${r.n !== undefined ? `<span class="matrix-num mono">#${r.n}</span>` : ''}<span>${esc(r.title)}</span></div>
        <div class="matrix-row-desc">${esc(r.desc)}</div>
      </div>
      <div class="matrix-row-control">${r.html}</div>
    </div>`;
  }

  function renderMain() {
    const S = state;
    const rows = buildRows(S);
    const tokens = tokensOf();
    const rowsByCat = {};
    for (const r of rows) (rowsByCat[r.cat] = rowsByCat[r.cat] || []).push(r);
    const visibleByCat = {};
    for (const cat of CATEGORIES) {
      const list = rowsByCat[cat.id] || [];
      visibleByCat[cat.id] = tokens.length === 0 ? list : list.filter((r) => tokens.every((t) => r.search.includes(t)));
    }
    const matchCount = tokens.length === 0 ? 0 : Object.values(visibleByCat).reduce((sum, list) => sum + list.length, 0);
    const activeMeta = CATEGORIES.find((c) => c.id === activeCat) || CATEGORIES[0];
    renderNav(rows, tokens, visibleByCat);

    let html = '';
    if (S.restartRequired) {
      html += `<div class="matrix-banner warn">${icon('alert', 14)}<span>Some changes (hardware acceleration, DNS, proxy, WebRTC policy) need a Grid restart to reach WebView2.</span></div>`;
    }
    if (tokens.length > 0) {
      html += `<header class="matrix-head"><div class="kicker">${icon('search', 12)} Search results</div><h1>${matchCount} setting${matchCount === 1 ? '' : 's'} for “${esc(query.trim())}”</h1><p>Searching titles, descriptions, option names and category numbers across all 10 categories.</p></header>`;
      if (matchCount === 0) {
        html += `<div class="matrix-empty">${icon('search', 26)}<strong>No settings match that search</strong><p>Try terms like “accent”, “islands”, “sleep”, “kill switch”, “userscript”, “sepia” or a setting number such as “24”.</p><button type="button" class="btn sm" data-click="clear-search">Clear search</button></div>`;
      }
      for (const cat of CATEGORIES) {
        const list = visibleByCat[cat.id] || [];
        if (!list.length) continue;
        html += `<section class="matrix-section" data-category="${cat.id}">
          <div class="matrix-section-head"><span class="matrix-section-num mono">${cat.num}</span><div><h2>${esc(cat.title)}</h2></div></div>
          <div class="matrix-rows">${list.map(rowHtml).join('')}</div>
        </section>`;
      }
    } else {
      html += `<header class="matrix-head"><div class="kicker">${icon(CAT_ICONS[activeMeta.id], 12)} Category ${activeMeta.num} / 10</div><h1>${esc(activeMeta.title)}</h1><p>${esc(activeMeta.blurb)}</p></header>
        <section class="matrix-section matrix-section-single" data-category="${activeMeta.id}">
          <div class="matrix-rows">${(rowsByCat[activeMeta.id] || []).map(rowHtml).join('')}</div>
        </section>`;
      if (activeMeta.id === 'mods') {
        html += `<div class="matrix-tip">${icon('sparkles', 14)}<span>Theme Studio tip: a mod folder can ship <span class="mono">theme.css</span> with <span class="mono">:root{--bg-base:#000;--accent-primary:#39ff14;}</span> and a <span class="mono">manifest.json</span> pointing at it. Save the file and open pages restyle within two seconds.</span></div>`;
      }
    }
    mainEl.innerHTML = html;
    syncMain(S, true);
  }

  /* ---------------- Value sync ---------------- */

  function toggleOn(el, S) {
    const key = el.dataset.toggle;
    const kind = el.dataset.toggleKind || 'setting';
    if (kind === 'setting') return !!S.settings[key];
    if (kind === 'railmod') return !!(S.settings.railModules || {})[key];
    if (kind === 'filter') return (S.settings.filterSubscriptions || []).includes(key);
    if (kind === 'news') return !(S.settings.hiddenNewsFeeds || []).includes(key);
    if (kind === 'sound') return !!(SOUND_EVENTS.find((e) => e.key === key) && S.settings[SOUND_EVENTS.find((e) => e.key === key).flag]);
    if (kind === 'mod') {
      const mod = (S.modCatalog?.mods || []).find((m) => m.id === key);
      return !!mod?.enabled;
    }
    return false;
  }

  function syncMain(S, force = false) {
    mainEl.querySelectorAll('.toggle[data-toggle]').forEach((el) => {
      const on = toggleOn(el, S);
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', String(on));
    });
    mainEl.querySelectorAll('[data-seg]').forEach((group) => {
      const key = group.dataset.seg;
      const cur = String(S.settings[key] ?? '');
      group.querySelectorAll('[data-seg-value]').forEach((b) => b.classList.toggle('active', b.dataset.segValue === cur));
    });
    mainEl.querySelectorAll('[data-pick]').forEach((card) => {
      const key = card.dataset.pick;
      card.classList.toggle('active', String(S.settings[key] ?? '') === card.dataset.pickValue);
    });
    mainEl.querySelectorAll('.matrix-level[data-click="set-shield"]').forEach((b) => b.classList.toggle('active', Number(b.dataset.value) === S.settings.adblockLevel));
    mainEl.querySelectorAll('.matrix-level[data-click="set-vpn"]').forEach((b) => b.classList.toggle('active', Number(b.dataset.value) === S.settings.vpnLevel));

    mainEl.querySelectorAll('input[type="range"][data-range]').forEach((el) => {
      const key = el.dataset.range;
      const val = Number(S.settings[key]) || 0;
      const min = Number(el.min);
      const max = Number(el.max);
      el.style.setProperty('--fill', `${((val - min) / Math.max(1, max - min)) * 100}%`);
      if (el.dataset.disabledBy) el.disabled = !S.settings[el.dataset.disabledBy];
      if (force || document.activeElement !== el) el.value = String(val);
      const out = mainEl.querySelector(`[data-range-val="${key}"]`);
      if (out) out.textContent = `${val}${el.dataset.suffix || ''}`;
    });

    mainEl.querySelectorAll('[data-select]').forEach((el) => {
      if (force || document.activeElement !== el) el.value = String(S.settings[el.dataset.select] ?? '');
    });
    mainEl.querySelectorAll('[data-input]').forEach((el) => {
      if (document.activeElement === el) return;
      const key = el.dataset.input;
      const next = String(S.settings[key] ?? '');
      if (el.value !== next) el.value = next;
    });

    // Accent controls
    const accent = accentHexOf(S.settings);
    mainEl.querySelectorAll('.matrix-accent-btn').forEach((b) => b.classList.toggle('active', !S.settings.customAccent && b.dataset.accentId === S.settings.accent));
    const wheel = mainEl.querySelector('#accent-wheel');
    if (wheel && document.activeElement !== wheel) wheel.value = accent;
    const reset = mainEl.querySelector('#accent-reset');
    if (reset) reset.classList.toggle('hidden', !S.settings.customAccent);
    const draft = mainEl.querySelector('#accent-draft');
    if (draft && document.activeElement !== draft && draft.value !== accentDraft) draft.value = accentDraft;

    // Adblock + network + kill switch
    const abHint = mainEl.querySelector('#adblock-hint');
    if (abHint) {
      const ab = S.adblockStatus || {};
      abHint.textContent = `Engine: ${ab.ready ? 'ready' : 'starting'} · ${Number(ab.totalRules || 0).toLocaleString()} rules · ${ab.navBlocks || 0} nav blocks this session`;
    }
    const netEl = mainEl.querySelector('#net-status');
    if (netEl) {
      const n = S.networkStatus;
      netEl.classList.toggle('danger', !!n.killSwitchEngaged);
      netEl.innerHTML = `<span>${n.killSwitchEngaged ? 'Kill switch engaged' : n.reachable ? 'Tunnel OK' : 'No tunnel'} · ${esc(n.nextHop)}</span><span>${esc(n.message)}</span>`;
    }
    const killEl = mainEl.querySelector('#kill-state');
    if (killEl) {
      const on = !!S.networkStatus.killSwitchEngaged;
      killEl.textContent = on ? 'Engaged' : 'Armed';
      killEl.classList.toggle('matrix-danger', on);
    }

    // Sound test buttons
    mainEl.querySelectorAll('[data-click="test-sound"]').forEach((b) => {
      b.disabled = !S.settings.soundEffects || !S.settings[b.dataset.soundFlag];
    });

    // Reader preview
    const sample = mainEl.querySelector('.reader-theme-sample');
    if (sample) {
      sample.className = `reader-theme-sample reader-${S.settings.readerTheme}`;
      sample.style.fontSize = `${Math.max(12, Number(S.settings.readerFontSize) - 3)}px`;
    }

    // Filter subrow active classes + statuses (structure-safe)
    mainEl.querySelectorAll('[data-filter-row]').forEach((row) => {
      const id = row.dataset.filterRow;
      const on = (S.settings.filterSubscriptions || []).includes(id);
      row.classList.toggle('on', on);
      const meta = (S.adblockStatus?.lists || []).find((l) => l.id === id);
      const status = row.querySelector('.matrix-subrow-status');
      if (status) {
        status.classList.toggle('ok', !!meta?.loaded);
        status.textContent = meta?.loaded ? `${Number(meta.rules).toLocaleString()} rules` : on ? 'Fetching…' : 'Off';
      }
    });

    // Whitelist counter
    const wl = mainEl.querySelector('#wl-count');
    if (wl) {
      const n = (S.settings.sleepWhitelist || []).length;
      wl.textContent = `${n} domain${n === 1 ? '' : 's'} whitelisted`;
    }
  }

  function structureSig(S) {
    // Key on primitives only: saveSettings() refreshes status/catalog objects after every save,
    // and object identities here would rebuild the page and drop focus mid-typing.
    const ab = S.adblockStatus || {};
    const net = S.networkStatus || {};
    return JSON.stringify([
      activeCat, query,
      S.settings.newTabMode, S.settings.dnsProvider, S.settings.userAgentPreset,
      S.settings.siteShieldRules, S.settings.customFilterUrls, S.settings.customFeeds, S.settings.hiddenNewsFeeds,
      S.settings.filterSubscriptions, S.settings.disabledMods, S.settings.folderModsEnabled,
      S.settings.tabShape, S.settings.glassPanels,
      ab.ready ? 1 : 0, ab.level ?? '', ab.totalRules || 0, ab.navBlocks || 0,
      (ab.lists || []).map((l) => `${l.id}:${l.loaded ? 1 : 0}:${l.rules || 0}`).join(','),
      net.killSwitchEngaged ? 1 : 0, net.reachable ? 1 : 0, net.nextHop || '', net.message || '',
      (S.modCatalog?.mods || []).map((m) => `${m.id}:${m.enabled ? 1 : 0}:${m.invalid ? 1 : 0}`).join(','),
      S.modCatalog?.error || '', S.restartRequired ? 1 : 0, S.downloads.length, configCopied,
    ]);
  }

  function update(S) {
    if (!alive) return;
    // Refresh drafts if settings changed from disk (not from our own edits) and not focused.
    if (S.settings !== lastSettingsRef) {
      const prev = lastSettingsRef || S.settings;
      lastSettingsRef = S.settings;
      const wlEl = mainEl.querySelector('#whitelist-draft');
      if (S.settings.sleepWhitelist !== prev.sleepWhitelist && wlEl && document.activeElement !== wlEl) {
        whitelistDraft = (S.settings.sleepWhitelist || []).join('\n');
        wlEl.value = whitelistDraft;
      }
      const rulesEl = mainEl.querySelector('#rules-draft');
      if (S.settings.groupRules !== prev.groupRules && rulesEl && document.activeElement !== rulesEl) {
        rulesDraft = (S.settings.groupRules || []).join('\n');
        rulesEl.value = rulesDraft;
      }
      if (S.settings.customAccent !== prev.customAccent) {
        accentDraft = S.settings.customAccent || '';
        const draft = mainEl.querySelector('#accent-draft');
        if (draft && document.activeElement !== draft) draft.value = accentDraft;
      }
    }
    const sig = structureSig(S);
    if (sig !== lastSig) {
      lastSig = sig;
      renderMain();
    } else {
      syncMain(S);
    }
  }

  /* ---------------- Actions ---------------- */

  function selectCat(id) {
    activeCat = id;
    query = '';
    searchInput.value = '';
    searchClear.classList.add('hidden');
    lastSig = '';
    update(state);
    scrollEl?.scrollTo({ top: 0 });
  }

  function applyAccentDraft() {
    const parsed = parseAccentInput(accentDraft);
    if (!parsed) { actions.showToast('Enter a HEX (#RRGGBB) or RGB (rgb(r, g, b)) colour.', 'warn'); return; }
    accentDraft = parsed;
    const draft = mainEl.querySelector('#accent-draft');
    if (draft) draft.value = parsed;
    actions.updateSettings({ customAccent: parsed });
  }

  function addSiteRule() {
    const rule = parseSiteRule(ruleHost, ruleLevel);
    if (!rule) { actions.showToast('Enter a domain like example.com or *.example.com.', 'warn'); return; }
    const host = rule.split('=')[0];
    actions.updateSettings({ siteShieldRules: [...state.settings.siteShieldRules.filter((r) => !String(r).startsWith(`${host}=`)), rule] });
    ruleHost = '';
    const inp = mainEl.querySelector('#rule-host');
    if (inp) inp.value = '';
  }

  function addFilterUrl() {
    const url = normalizeFeedInput(filterDraft);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) { actions.showToast('Paste a filter list URL starting with https://', 'warn'); return; }
    if (state.settings.customFilterUrls.includes(url)) { actions.showToast('That filter list is already added.', 'info'); return; }
    actions.updateSettings({ customFilterUrls: [...state.settings.customFilterUrls, url] });
    filterDraft = '';
    const inp = mainEl.querySelector('#filter-draft');
    if (inp) inp.value = '';
  }

  function addCustomFeed() {
    const url = normalizeFeedInput(feedDraft);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) { actions.showToast('Paste a feed, YouTube channel, subreddit or blog URL.', 'warn'); return; }
    if (state.settings.customFeeds.includes(url)) { actions.showToast('That feed is already followed.', 'info'); return; }
    actions.updateSettings({ customFeeds: [...state.settings.customFeeds, url] });
    feedDraft = '';
    const inp = mainEl.querySelector('#feed-draft');
    if (inp) inp.value = '';
    actions.showToast('Custom feed added. Open News to read it.', 'success');
  }

  function toggleSubscription(id) {
    const has = state.settings.filterSubscriptions.includes(id);
    actions.updateSettings({ filterSubscriptions: has ? state.settings.filterSubscriptions.filter((x) => x !== id) : [...state.settings.filterSubscriptions, id] });
  }

  async function reloadCatalog() {
    modsBusy = true;
    const btn = mainEl.querySelector('#mods-rescan');
    if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner sm"></span> Rescanning…`; }
    try {
      const cat = await backend.reloadMods();
      actions.setModCatalog(cat);
      actions.showToast(`Mods rescanned: ${cat.mods.length} folder${cat.mods.length === 1 ? '' : 's'} in ${cat.dir}.`, 'success');
    } catch (e) {
      actions.showToast(String(e), 'danger');
    } finally {
      modsBusy = false;
      lastSig = '';
      update(state);
    }
  }

  async function toggleMod(id) {
    const s = state.settings;
    const wasDisabled = s.disabledMods.includes(id);
    actions.updateSettings({ disabledMods: wasDisabled ? s.disabledMods.filter((x) => x !== id) : [...s.disabledMods, id] });
    try {
      const cat = await backend.listMods();
      const next = cat.mods.map((m) => ({ ...m, enabled: !m.error && (id === m.id ? wasDisabled : !s.disabledMods.includes(m.id)) }));
      actions.setModCatalog({ ...cat, mods: next });
    } catch { /* the saved settings event will update it */ }
  }

  async function saveLegacyMods() {
    modsSaving = true;
    const btn = mainEl.querySelector('#mods-save');
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon('check', 12)} Saving…`; }
    try {
      await backend.saveMods(modsEditor);
      await backend.webviewInjectMods(modsEditor.css, modsEditor.js);
      actions.showToast('mods.css and mods.js saved. CSS applied to open pages; JS runs on next load.', 'success');
    } catch (e) {
      actions.showToast(String(e), 'danger');
    } finally {
      modsSaving = false;
      const b = mainEl.querySelector('#mods-save');
      if (b) { b.disabled = !modsLoaded; b.innerHTML = `${icon('check', 12)} Save & inject`; }
    }
  }

  function applyThemePreset(preset) {
    const p = (patch) => actions.updateSettings(patch);
    if (preset === 'default') p({ tabShape: 'default', glassPanels: false });
    else if (preset === 'pill') p({ tabShape: 'pill', glassPanels: true });
    else if (preset === 'trapezoid') p({ tabShape: 'trapezoid', glassPanels: false });
    else p({ tabStripPosition: 'vertical' });
  }

  async function copyConfigPath() {
    try {
      await navigator.clipboard.writeText('~/.grid/config.toml');
      configCopied = true;
      lastSig = '';
      update(state);
      window.setTimeout(() => { if (alive) { configCopied = false; lastSig = ''; update(state); } }, 1600);
    } catch {
      actions.showToast('Copy failed. The path is ~/.grid/config.toml.', 'info');
    }
  }

  /* ---------------- Event wiring ---------------- */

  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    searchClear.classList.toggle('hidden', !query);
    lastSig = '';
    update(state);
  });
  searchClear.addEventListener('click', () => {
    query = '';
    searchInput.value = '';
    searchClear.classList.add('hidden');
    searchInput.focus();
    lastSig = '';
    update(state);
  });

  container.addEventListener('click', (e) => {
    const clickEl = e.target.closest('[data-click]');
    if (clickEl) {
      const act = clickEl.dataset.click;
      if (act === 'select-cat') { selectCat(clickEl.dataset.cat); return; }
      if (act === 'clear-search') { query = ''; searchInput.value = ''; searchClear.classList.add('hidden'); lastSig = ''; update(state); return; }
      if (act === 'pick-accent') { accentDraft = ''; actions.updateSettings({ accent: clickEl.dataset.value, customAccent: '' }); return; }
      if (act === 'apply-accent') { applyAccentDraft(); return; }
      if (act === 'reset-accent') { accentDraft = ''; const d = mainEl.querySelector('#accent-draft'); if (d) d.value = ''; actions.updateSettings({ customAccent: '' }); return; }
      if (act === 'set-shield') { actions.updateSettings({ adblockLevel: Number(clickEl.dataset.value) }); return; }
      if (act === 'set-vpn') { actions.updateSettings({ vpnLevel: Number(clickEl.dataset.value) }); return; }
      if (act === 'add-rule') { addSiteRule(); return; }
      if (act === 'remove-rule') { actions.updateSettings({ siteShieldRules: state.settings.siteShieldRules.filter((x) => x !== clickEl.dataset.value) }); return; }
      if (act === 'add-filter') { addFilterUrl(); return; }
      if (act === 'remove-filter') { actions.updateSettings({ customFilterUrls: state.settings.customFilterUrls.filter((x) => x !== clickEl.dataset.value) }); return; }
      if (act === 'add-feed') { addCustomFeed(); return; }
      if (act === 'remove-feed') { actions.updateSettings({ customFeeds: state.settings.customFeeds.filter((x) => x !== clickEl.dataset.value) }); return; }
      if (act === 'open-news') { actions.setDrawer('news'); return; }
      if (act === 'open-downloads') { actions.setDrawer('downloads'); return; }
      if (act === 'reload-mods') { void reloadCatalog(); return; }
      if (act === 'theme-preset') { applyThemePreset(clickEl.dataset.preset); return; }
      if (act === 'save-mods') { if (modsLoaded && !modsSaving) void saveLegacyMods(); return; }
      if (act === 'test-sound') { playCue(clickEl.dataset.sound, state.settings, state.modCatalog); return; }
      if (act === 'copy-config') { void copyConfigPath(); return; }
      return;
    }
    const tg = e.target.closest('.toggle[data-toggle]');
    if (tg) {
      const S = state;
      const key = tg.dataset.toggle;
      const kind = tg.dataset.toggleKind || 'setting';
      if (kind === 'setting') actions.updateSettings({ [key]: !S.settings[key] });
      else if (kind === 'railmod') actions.updateSettings({ railModules: { ...S.settings.railModules, [key]: !S.settings.railModules[key] } });
      else if (kind === 'filter') toggleSubscription(key);
      else if (kind === 'mod') void toggleMod(key);
      else if (kind === 'news') {
        const visible = !(S.settings.hiddenNewsFeeds || []).includes(key);
        actions.updateSettings({ hiddenNewsFeeds: visible ? S.settings.hiddenNewsFeeds.filter((x) => x !== key) : [...(S.settings.hiddenNewsFeeds || []), key] });
      } else if (kind === 'sound') {
        const ev = SOUND_EVENTS.find((x) => x.key === key);
        if (ev) actions.updateSettings({ [ev.flag]: !S.settings[ev.flag] });
      }
      return;
    }
    const segBtn = e.target.closest('[data-seg-value]');
    if (segBtn) {
      const group = segBtn.closest('[data-seg]');
      if (!group) return;
      const key = group.dataset.seg;
      const raw = segBtn.dataset.segValue;
      const numeric = key === 'autoCollapseSec' || key === 'filterUpdateHours';
      actions.updateSettings({ [key]: numeric ? Number(raw) : raw });
      return;
    }
    const pickCard = e.target.closest('[data-pick-value]');
    if (pickCard) {
      const key = pickCard.dataset.pick;
      actions.updateSettings({ [key]: pickCard.dataset.pickValue });
    }
  });

  container.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('input[type="range"][data-range]')) {
      const key = t.dataset.range;
      const val = Number(t.value);
      if (!Number.isFinite(val)) return;
      actions.updateSettings({ [key]: val });
      const min = Number(t.min);
      const max = Number(t.max);
      t.style.setProperty('--fill', `${((val - min) / Math.max(1, max - min)) * 100}%`);
      const out = mainEl.querySelector(`[data-range-val="${key}"]`);
      if (out) out.textContent = `${val}${t.dataset.suffix || ''}`;
      return;
    }
    if (t.dataset.input) {
      const key = t.dataset.input;
      const raw = t.value;
      if (key === 'proxyPort') {
        const n = Number(raw);
        if (!Number.isFinite(n)) return;
        actions.updateSettings({ proxyPort: Math.max(1, Math.min(65535, Math.round(n) || 1080)) });
      } else actions.updateSettings({ [key]: raw });
      return;
    }
    if (t.dataset.draft) {
      const kind = t.dataset.draft;
      if (kind === 'accent') accentDraft = t.value;
      else if (kind === 'rule-host') ruleHost = t.value;
      else if (kind === 'filter') filterDraft = t.value;
      else if (kind === 'feed') feedDraft = t.value;
      else if (kind === 'whitelist') whitelistDraft = t.value;
      else if (kind === 'rules') rulesDraft = t.value;
      else if (kind === 'mods-css') modsEditor = { ...modsEditor, css: t.value };
      else if (kind === 'mods-js') modsEditor = { ...modsEditor, js: t.value };
    }
  });

  container.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'accent-wheel') { accentDraft = ''; actions.updateSettings({ customAccent: String(t.value).toUpperCase() }); return; }
    if (t.id === 'rule-level') { ruleLevel = Number(t.value); return; }
    if (t.dataset.select) {
      const key = t.dataset.select;
      const numeric = key === 'railHibernateSec' || key === 'sleepAfterSec';
      const raw = t.value;
      actions.updateSettings({ [key]: numeric ? Number(raw) : raw });
    }
  });

  container.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t.id === 'accent-draft') applyAccentDraft();
    else if (t.id === 'whitelist-draft') {
      actions.updateSettings({ sleepWhitelist: whitelistDraft.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean) });
    } else if (t.id === 'rules-draft') {
      actions.updateSettings({ groupRules: rulesDraft.split('\n').map((l) => l.trim()).filter(Boolean) });
    }
  });

  container.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const id = e.target.id;
    if (id === 'accent-draft') { e.preventDefault(); applyAccentDraft(); }
    else if (id === 'rule-host') { e.preventDefault(); addSiteRule(); }
    else if (id === 'filter-draft') { e.preventDefault(); addFilterUrl(); }
    else if (id === 'feed-draft') { e.preventDefault(); addCustomFeed(); }
    else if (id === 'matrix-search-input') { e.preventDefault(); e.target.blur(); }
  });

  const onDeepLink = (e) => {
    const mapped = SECTION_ALIASES[String(e.detail || '').toLowerCase()] || e.detail;
    if (CATEGORIES.some((c) => c.id === mapped)) selectCat(mapped);
  };
  window.addEventListener('grid:settings-section', onDeepLink);
  const unsub = subscribe(update);

  // Load mods data for the editors + catalog.
  backend.loadMods().then((m) => {
    if (!alive) return;
    modsEditor = { css: m?.css || '', js: m?.js || '' };
    modsLoaded = true;
    const css = mainEl.querySelector('#mods-css');
    const js = mainEl.querySelector('#mods-js');
    if (css) css.value = modsEditor.css;
    if (js) js.value = modsEditor.js;
    const btn = mainEl.querySelector('#mods-save');
    if (btn) btn.disabled = false;
  }).catch(() => { if (alive) { modsLoaded = true; const btn = mainEl.querySelector('#mods-save'); if (btn) btn.disabled = false; } });
  backend.listMods().then((cat) => { if (alive) actions.setModCatalog(cat); }).catch(() => {});

  lastSig = '';
  update(state);

  return () => {
    alive = false;
    unsub();
    window.removeEventListener('grid:settings-section', onDeepLink);
  };
}
