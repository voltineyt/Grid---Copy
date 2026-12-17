import { SEARCH_ENGINES, DEFAULT_SEARCH_ENGINE } from './types.js';

const TRACKING_PARAMS = [
  /^utm_/i, /^fbclid$/i, /^gclid$/i, /^dclid$/i, /^msclkid$/i, /^mc_eid$/i, /^igshid$/i, /^yclid$/i,
  /^_hsenc$/i, /^_hsmi$/i, /^vero_id$/i, /^wickedid$/i, /^oly_anon_id$/i, /^oly_enc_id$/i,
];

export function isLocalHost(host) {
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '[::1]' || host.endsWith('.local') ||
    /^192\.168\.\d+\.\d+$/.test(host) || /^10\.\d+\.\d+\.\d+$/.test(host);
}

export function searchUrlFor(engineId) {
  return (SEARCH_ENGINES.find((e) => e.id === engineId) || SEARCH_ENGINES[0]).url;
}

/** Turns typed text into a safe http(s) URL or a search with the selected engine. */
export function normalizeUrl(input, searchEngine = DEFAULT_SEARCH_ENGINE) {
  const raw = String(input || '').trim();
  const search = (q) => `${searchUrlFor(searchEngine)}${encodeURIComponent(q)}`;
  if (!raw) return 'grid://home';
  if (raw === 'grid://home' || raw === 'grid://settings' || raw === 'grid://blank') return raw;
  if (/^https?:\/\//i.test(raw)) {
    try { return new URL(raw).toString(); } catch { /* fall through */ }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^:]+:\d+/.test(raw)) return search(raw);
  if (raw.startsWith('localhost') || raw.startsWith('127.0.0.1') || raw.startsWith('192.168.') || raw.startsWith('10.')) return `http://${raw}`;
  const looksLikeHost = /^[^\s/]+\.[a-z]{2,}(\/.*)?$/i.test(raw) || /^[^\s/]+:\d+(\/.*)?$/.test(raw);
  if (looksLikeHost) return `https://${raw}`;
  return search(raw);
}

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function prettyUrl(url) {
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname;
    return `${u.hostname.replace(/^www\./, '')}${path}${u.search}`;
  } catch { return url || ''; }
}

export function faviconFor(url) {
  const host = hostOf(url);
  if (!host) return '';
  return `https://icons.duckduckgo.com/ip3/${host}.ico`;
}

export function stripTrackingParams(url) {
  try {
    const u = new URL(url);
    let changed = false;
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.some((re) => re.test(key))) { u.searchParams.delete(key); changed = true; }
    }
    return changed ? u.toString() : url;
  } catch { return url; }
}

export function isWhitelisted(url, whitelist) {
  const host = hostOf(url);
  if (!host) return false;
  return (whitelist || []).some((raw) => {
    const rule = String(raw).trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    if (!rule) return false;
    return host === rule || host.endsWith(`.${rule}`);
  });
}

export function titleFromUrl(url) {
  if (url === 'grid://home') return 'New Tab';
  if (url === 'grid://settings') return 'Settings';
  if (url === 'grid://blank') return 'New Tab';
  return hostOf(url) || 'New Tab';
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatSpeed(bps) {
  if (!Number.isFinite(bps) || bps <= 0) return '—';
  return `${formatBytes(bps)}/s`;
}

export function relativeTime(iso) {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
