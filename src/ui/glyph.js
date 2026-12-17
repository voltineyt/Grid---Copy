import { icon } from '../lib/icons.js';
import { esc } from '../lib/dom.js';
import { faviconFor } from '../lib/url.js';

/** Shared favicon/letter glyph for pins (Busbar, home shortcuts, panel header, pin modal). */
export function pinGlyphHtml(pin, size = 18) {
  const color = pin.color || '#00DDF5';
  const letter = esc((pin.name || '?').trim().slice(0, 1).toUpperCase());
  const style = `--pin-color:${esc(color)};width:${size + 14}px;height:${size + 14}px;font-size:${Math.round(size * 0.66)}px`;
  if (pin.icon === 'spark') return `<span class="pin-glyph special" style="${style}">${icon('sparkles', size - 2)}</span>`;
  if (pin.icon === 'local') return `<span class="pin-glyph special" style="${style}">${icon('code', size - 2)}</span>`;
  if (pin.icon === 'hn') return `<span class="pin-glyph special letter-only" style="${style};font-size:${Math.round(size * 0.82)}px">Y</span>`;
  if (pin.icon === 'news') return `<span class="pin-glyph special" style="${style}">${icon('news', size - 2)}</span>`;
  const fav = faviconFor(pin.url);
  if (!fav) return `<span class="pin-glyph no-img" style="${style}"><span class="glyph-letter">${letter}</span></span>`;
  return `<span class="pin-glyph" style="${style}"><img src="${esc(fav)}" alt="" width="${size}" height="${size}" draggable="false"><span class="glyph-letter">${letter}</span></span>`;
}
