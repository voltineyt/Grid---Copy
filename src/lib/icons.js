/* Small inline icon set. No icon library and no network requests. */

const PATHS = {
  x: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  'chevron-down': 'M6 9l6 6 6-6',
  'chevron-right': 'M9 6l6 6-6 6',
  'arrow-left': 'M19 12H5M11 6l-6 6 6 6',
  'arrow-right': 'M5 12h14M13 6l6 6-6 6',
  'arrow-up-right': 'M7 17L17 7M9 7h8v8',
  reload: 'M20 12a8 8 0 11-2.34-5.66M20 4v5h-5',
  home: 'M3 11l9-8 9 8M5 10v10h14V10',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z',
  'book-open': 'M12 6c-2-1.5-5-1.5-8-1v14c3-.5 6-.5 8 1 2-1.5 5-1.5 8-1V5c-3-.5-6-.5-8 1zM12 6v15',
  bookmark: 'M7 4h10v16l-5-4-5 4V4z',
  globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  columns: 'M4 5h16v14H4zM12 5v14',
  rows: 'M4 5h16v14H4zM4 12h16',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  'up-down': 'M8 4v16M5 7l3-3 3 3M16 20V4M13 17l3 3 3-3',
  moon: 'M20 14.5A8 8 0 119.5 4 6.5 6.5 0 0020 14.5z',
  command: 'M9 6a3 3 0 10-3 3h12a3 3 0 10-3-3v12a3 3 0 103-3H6a3 3 0 103 3V6z',
  settings: 'M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  note: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  gauge: 'M12 13l4-4M4 18a9 9 0 1116 0',
  news: 'M4 5h13v14H4zM17 9h3v8a2 2 0 01-3 2M7 8h7M7 12h7M7 16h4',
  history: 'M3 12a9 9 0 109-9 9 9 0 00-7.5 4M3 4v4h4M12 7v5l3 2',
  inbox: 'M4 5h16v14H4zM4 13h5l2 2h2l2-2h5',
  panel: 'M4 5h16v14H4zM14 5v14',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  check: 'M5 12l5 5 9-10',
  alert: 'M12 4l9 16H3L12 4zM12 10v4M12 17.5v.5',
  info: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7.5v.5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  refresh: 'M20 12a8 8 0 11-2.34-5.66M20 4v5h-5',
  sparkles: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 118 0v3',
  layers: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5',
  play: 'M7 5l12 7-12 7V5z',
  hash: 'M9 4L7 20M17 4l-2 16M4 9h16M3 15h16',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13 5l-2 14',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  palette: 'M12 3a9 9 0 100 18c1.5 0 2-1 2-2s-1-2 0-3 2 0 3 0a4 4 0 004-4c0-5-4-9-9-9z',
  route: 'M4 7h9a4 4 0 010 8H8M4 7l3-3M4 7l3 3M20 17h-5a4 4 0 010-8M20 17l-3-3M20 17l-3 3',
  zap: 'M13 2L4 14h7l-1 8 9-12h-7l1-8z',
  maximize: 'M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4',
  folder: 'M3 6h7l2 2h9v11H3z',
  cpu: 'M8 8h8v8H8zM4 10h4M4 14h4M16 10h4M16 14h4M10 4v4M14 4v4M10 16v4M14 16v4',
  pin: 'M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v7',
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4',
  'wifi-off': 'M3 3l18 18M8 16a5 5 0 017 0M5 12a10 10 0 0111-2M2 8a15 15 0 016-3M14 4a15 15 0 018 4M12 20h.01',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3z',
  briefcase: 'M4 8h16v12H4zM9 8V5h6v3M4 13h16',
  'panel-close': 'M4 5h16v14H4zM14 5v14M11 10l-3 2 3 2',
  'panel-open': 'M4 5h16v14H4zM14 5v14M8 10l3 2-3 2',
  bell: 'M6 16V11a6 6 0 1112 0v5l2 2H4l2-2zM10 21h4',
  'corner-down-left': 'M20 5v8a4 4 0 01-4 4H4M8 13l-4 4 4 4',
  timer: 'M12 7a7 7 0 100 14 7 7 0 000-14zM12 10v4l2 2M9 2h6',
  close: 'M6 6l12 12M18 6L6 18',
  square: 'M5 5h14v14H5z',
};

export function icon(name, size = 16, className = '') {
  const d = PATHS[name] || PATHS.info;
  return `<svg class="ic ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}

export function brandMark(size = 20) {
  return `<svg class="brand-mark" width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <rect x="1.5" y="1.5" width="29" height="29" rx="8" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.2"/>
    <path d="M18.4 5.2L9.8 17.2h5.4l-1.6 9.6 8.6-12.2h-5.3l1.5-9.4z" fill="currentColor"/>
  </svg>`;
}

export function iconButton(name, title, action, attrs = '', size = 16) {
  return `<button type="button" class="icon-btn" title="${title}" aria-label="${title}" data-action="${action}" ${attrs}>${icon(name, size)}</button>`;
}
