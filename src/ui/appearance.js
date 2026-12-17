import { ACCENT_PRESETS } from '../lib/types.js';
import { clamp } from '../lib/dom.js';

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function safeFont(name) {
  return String(name || '').replace(/["'\\;{}<>]/g, '').trim().slice(0, 80);
}

/** Resolve the accent hex for a sector override (empty string means "use the global setting"). */
export function sectorAccentHex(sector) {
  if (!sector || !sector.accent) return '';
  if (sector.accent.startsWith('#')) return /^#[0-9a-f]{6}$/i.test(sector.accent) ? sector.accent : '';
  const preset = ACCENT_PRESETS.find((a) => a.id === sector.accent);
  return preset ? preset.hex : '';
}

export function activeSectorOf(state) {
  return state.sectors.find((s) => s.id === state.activeSectorId) || state.sectors[0] || null;
}

/** Apply appearance settings and sector branding as data attributes and CSS variables. */
export function applyAppearance(state) {
  const s = state.settings;
  const root = document.documentElement;
  root.dataset.accent = s.accent;
  root.dataset.surface = s.surface;
  root.dataset.density = s.density;
  root.dataset.titlebar = s.titlebarStyle;
  root.dataset.tabShape = s.tabShape;
  root.dataset.glass = String(!!s.glassPanels);
  root.dataset.railPos = s.railPosition;
  root.dataset.tabstrip = s.tabStripPosition;
  root.dataset.pulse = String(!!s.brandPulse);
  root.dataset.reduceMotion = String(!!s.reduceMotion);

  const radius = clamp(Number(s.cornerRadius) || 0, 0, 14);
  root.style.setProperty('--radius', `${radius}px`);
  root.style.setProperty('--radius-sm', `${Math.max(0, radius - 3)}px`);
  const zoom = clamp(Number(s.uiZoom) || 100, 80, 150) / 100;
  root.style.setProperty('--ui-zoom', String(zoom));

  const sector = activeSectorOf(state);
  const override = sectorAccentHex(sector);
  const custom = /^#[0-9a-f]{6}$/i.test(s.customAccent || '') ? s.customAccent : '';
  const hex = override || custom;
  if (hex) {
    const rgb = hexToRgb(hex);
    if (rgb) {
      root.style.setProperty('--accent-primary', hex);
      root.style.setProperty('--accent-primary-rgb', `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`);
      root.style.setProperty('--accent-primary-hex', hex);
    }
  } else {
    root.style.removeProperty('--accent-primary');
    root.style.removeProperty('--accent-primary-rgb');
    root.style.removeProperty('--accent-primary-hex');
  }

  const uiFont = safeFont(s.uiFont);
  if (uiFont) root.style.setProperty('--font-ui', `'${uiFont}', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif`);
  else root.style.removeProperty('--font-ui');
  const monoFont = safeFont(s.monoFont);
  if (monoFont) root.style.setProperty('--font-mono', `'${monoFont}', 'Cascadia Mono', Consolas, monospace`);
  else root.style.removeProperty('--font-mono');
}

export function hexToRgbString(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? `${rgb[0]}, ${rgb[1]}, ${rgb[2]}` : '0, 221, 245';
}
