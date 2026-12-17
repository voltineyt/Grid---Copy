/* Defaults, presets and settings helpers shared by the UI and the preview adapter. */

export const ACCENT_PRESETS = [
  { id: 'cyan', name: 'Arc Cyan', hex: '#00DDF5' },
  { id: 'amber', name: 'Volt Amber', hex: '#FACC15' },
  { id: 'rose', name: 'Surge Red', hex: '#FF4D6A' },
  { id: 'violet', name: 'Plasma Violet', hex: '#A78BFA' },
  { id: 'emerald', name: 'Matrix Green', hex: '#32D6A0' },
];

export const SURFACE_PRESETS = [
  { id: 'oled', name: 'OLED Black', swatch: '#000000', note: 'Pure black' },
  { id: 'slate', name: 'Grid Slate', swatch: '#0D0F14', note: 'Default' },
  { id: 'steel', name: 'Steel Gray', swatch: '#171B25', note: 'Lifted' },
  { id: 'light', name: 'Daylight', swatch: '#F4F6FA', note: 'Light' },
];

export const ADBLOCK_LEVELS = [
  { level: 0, name: 'Off', tag: 'Passthrough', blurb: 'No filtering.' },
  { level: 1, name: 'Essential Shield', tag: 'Malware + miners', blurb: 'Malware hosts, cryptominers and pop-under networks only.' },
  { level: 2, name: 'Standard Grid', tag: 'Recommended', blurb: 'Ads, trackers, analytics and video ad endpoints plus your filter lists.' },
  { level: 3, name: 'High-Voltage Strict', tag: 'Strict', blurb: 'Adds filter subscriptions, tracking stripping, fingerprint noise and no-referrer.' },
  { level: 4, name: 'Faraday Cage', tag: 'Lockdown', blurb: 'Blocks third-party requests, scripts, frames, fonts and media.' },
];

export const VPN_LEVELS = [
  { level: 0, name: 'Direct Grid', tag: 'ISP + system DNS', blurb: 'Normal connection. No proxy, no DNS changes.' },
  { level: 1, name: 'Encrypted DNS', tag: 'DoH', blurb: 'DNS over HTTPS through Cloudflare, Quad9, Mullvad, NextDNS or a custom URL.' },
  { level: 2, name: 'Split-Tunnel App Proxy', tag: 'SOCKS5 / HTTP', blurb: 'Only Grid traffic uses your proxy endpoint.' },
  { level: 3, name: 'Full Tunnel + Kill Switch', tag: 'Hard stop', blurb: 'All Grid traffic goes through the proxy. A drop blocks remote navigation.' },
  { level: 4, name: 'Multi-Hop / Tor', tag: 'SOCKS5 :9050', blurb: 'Routes through a local Tor SOCKS5 daemon or your proxy endpoint.' },
];

export const FILTER_SUBSCRIPTIONS = [
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt', note: 'General ad blocking' },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt', note: 'Trackers and analytics' },
  { id: 'annoyances', name: 'uBlock Annoyances', url: 'https://ublockorigin.github.io/uAssets/filters/annoyances.txt', note: 'Cookie banners, popups, widgets' },
  { id: 'peterlowe', name: "Peter Lowe's Ad Server List", url: 'https://pgl.yoyo.org/adservers/', note: 'Ad and tracking hosts' },
  { id: 'urlhaus', name: 'URLhaus Malware', url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt', note: 'Known malware hosts' },
];

export const DEFAULT_SEARCH_ENGINE = 'google';

export const SEARCH_ENGINES = [
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=' },
  { id: 'brave', name: 'Brave Search', url: 'https://search.brave.com/search?q=' },
  { id: 'startpage', name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=' },
];

export const NEWS_CHANNELS = [
  { id: 'twir', name: 'This Week in Rust', detail: 'Weekly digest · RSS', group: 'Systems & Rust', url: 'https://this-week-in-rust.org/rss.xml' },
  { id: 'lobsters', name: 'Lobste.rs', detail: 'Community link log · RSS', group: 'Systems & Rust', url: 'https://lobste.rs/rss' },
  { id: 'hn', name: 'Hacker News', detail: 'Front page · RSS', group: 'Systems & Rust', url: 'https://hnrss.org/frontpage' },
  { id: 'rust', name: 'Rust Blog', detail: 'Official · Atom', group: 'Systems & Rust', url: 'https://blog.rust-lang.org/feed.xml' },
  { id: 'ars', name: 'Ars Technica', detail: 'Technology Lab · RSS', group: 'Tech & Security', url: 'https://feeds.arstechnica.com/arstechnica/index' },
  { id: 'bleeping', name: 'BleepingComputer', detail: 'Security & malware · RSS', group: 'Tech & Security', url: 'https://www.bleepingcomputer.com/feed/' },
  { id: 'verge', name: 'The Verge', detail: 'Tech culture · Atom', group: 'Tech & Security', url: 'https://www.theverge.com/rss/index.xml' },
];

export const NEWS_FEEDS = NEWS_CHANNELS;

export const DEFAULT_PINS = [
  { id: 'pin-github', name: 'GitHub', url: 'https://github.com', icon: 'si:github', color: '#e6edf3', mode: 'tab', sleep: false },
  { id: 'pin-youtube', name: 'YouTube', url: 'https://www.youtube.com', icon: 'si:youtube', color: '#ff4d6a', mode: 'tab', sleep: false },
  { id: 'pin-discord', name: 'Discord', url: 'https://discord.com/app', icon: 'si:discord', color: '#8b95f6', mode: 'panel', sleep: false },
  { id: 'pin-spotify', name: 'Spotify', url: 'https://open.spotify.com', icon: 'si:spotify', color: '#32d6a0', mode: 'panel', sleep: false },
  { id: 'pin-chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com', icon: 'spark', color: '#32d6a0', mode: 'panel', sleep: true },
  { id: 'pin-local', name: 'Localhost', url: 'http://localhost:3000', icon: 'local', color: '#facc15', mode: 'panel', sleep: true },
  { id: 'pin-hn', name: 'Hacker News', url: 'https://news.ycombinator.com', icon: 'hn', color: '#ff7a45', mode: 'tab', sleep: true },
];

export const SLEEP_OPTIONS = [
  { value: 30, label: '30 seconds' },
  { value: 60, label: '1 minute' },
  { value: 300, label: '5 minutes' },
  { value: 900, label: '15 minutes' },
  { value: 1800, label: '30 minutes' },
  { value: 3600, label: '1 hour' },
  { value: 0, label: 'Never' },
];

export const DEFAULT_SETTINGS = {
  accent: 'cyan', customAccent: '', surface: 'slate', titlebarStyle: 'integrated', cornerRadius: 8, density: 'standard',
  brandName: 'GRID', brandBadge: '', brandPulse: true, uiFont: '', monoFont: '', uiZoom: 100, reduceMotion: false, tabShape: 'default', glassPanels: false,
  railPosition: 'left', railBehavior: 'always', defaultPinMode: 'panel', panelWidth: 400, rememberPanelWidths: true, badgeScanner: true, railHibernateSec: 60,
  railModules: { notes: true, downloads: true, telemetry: true, news: true, bookmarks: true, history: true },
  tabStripPosition: 'top', tabIslandsMode: 'auto', autoCollapseSec: 0,
  groupRules: ['*.github.com -> Dev', '*youtube.com* -> Media', '*.reddit.com* -> Reddit'],
  tabCloseBehavior: 'next', tabHoverPreview: true, newTabMode: 'dashboard', newTabUrl: '', duplicateGuard: true, autoGroup: true, syncScroll: false,
  ramCapMb: 2048, ramLimitEnabled: true, ramAction: 'hibernate', cpuCapPct: 60, cpuLimitEnabled: false, backgroundPriority: 'belowNormal',
  maxTabs: 12, tabOverflow: 'hibernate', sleepAfterSec: 900, sleepWhitelist: ['youtube.com', 'discord.com', 'localhost', '127.0.0.1'],
  hardwareAcceleration: true, lazyLoadMedia: true,
  adblockLevel: 2, siteShieldRules: [], filterSubscriptions: ['easylist', 'easyprivacy', 'annoyances'], customFilterUrls: [], filterUpdateHours: 24,
  stripTracking: true, fpCanvas: false, fpWebgl: false, fpAudio: false, fpBattery: false, httpsOnly: false,
  clearOnExitCookies: false, clearOnExitCache: false, clearOnExitHistory: false, clearOnExitLocalstorage: false, clearOnExitDownloads: false,
  vpnLevel: 0, dnsProvider: 'cloudflare', nextDnsId: '', customDohUrl: '', proxyProtocol: 'socks5', proxyHost: '', proxyPort: 1080,
  proxyUser: '', proxyPass: '', proxyUrl: '', killSwitchEnabled: true, webrtcPolicy: 'default', userAgentPreset: 'native', customUserAgent: '',
  folderModsEnabled: true, disabledMods: [], soundEffects: true, soundVolume: 35, soundOnOpen: true, soundOnClose: true, soundOnBlock: true,
  customFeeds: [], hiddenNewsFeeds: [], readerFontSize: 17, readerTheme: 'dark',
  searchEngine: DEFAULT_SEARCH_ENGINE, startUrl: 'grid://home', confirmCloseAll: false,
};

export const DEFAULT_RAIL_MODULES = { ...DEFAULT_SETTINGS.railModules };

export function settingsFromPartial(p) {
  const merged = { ...DEFAULT_SETTINGS, ...(p && typeof p === 'object' ? p : {}) };
  merged.railModules = { ...DEFAULT_SETTINGS.railModules, ...((p && p.railModules) || {}) };
  merged.groupRules = Array.isArray(merged.groupRules) ? merged.groupRules : [...DEFAULT_SETTINGS.groupRules];
  merged.sleepWhitelist = Array.isArray(merged.sleepWhitelist) ? merged.sleepWhitelist : [...DEFAULT_SETTINGS.sleepWhitelist];
  merged.filterSubscriptions = Array.isArray(merged.filterSubscriptions) ? merged.filterSubscriptions : [...DEFAULT_SETTINGS.filterSubscriptions];
  merged.customFilterUrls = Array.isArray(merged.customFilterUrls) ? merged.customFilterUrls : [];
  merged.siteShieldRules = Array.isArray(merged.siteShieldRules) ? merged.siteShieldRules : [];
  merged.disabledMods = Array.isArray(merged.disabledMods) ? merged.disabledMods : [];
  merged.customFeeds = Array.isArray(merged.customFeeds) ? merged.customFeeds : [];
  merged.hiddenNewsFeeds = Array.isArray(merged.hiddenNewsFeeds) ? merged.hiddenNewsFeeds : [];
  return merged;
}

export function sleepLabel(sec) {
  if (!sec) return 'Never';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  return `${Math.round(sec / 3600)} h`;
}

export const SECTOR_HIBERNATE_OPTIONS = [
  { value: 30, label: '30 seconds' },
  { value: 60, label: '1 minute' },
  { value: 120, label: '2 minutes' },
  { value: 300, label: '5 minutes' },
  { value: 600, label: '10 minutes' },
  { value: 0, label: 'Never' },
];

export const SECTOR_ICONS = ['⚡', '💻', '🎮', '📚', '🎨', '🧪', '💼', '🌐', '🎧', '📈'];
