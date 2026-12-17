# GRID — Phase 1 + Sections 6–8

A high-voltage, low-bloat browser built on **Tauri v2 + Rust + vanilla HTML/CSS/ES modules** for Windows.
The UI is premium and minimal: a dark slate palette with restrained cyan accents, a **Busbar** rail, color-coded **Tab Islands**, native multi-WebViews, 2/3/4-pane Split View, a Command Palette, shield levels, routing levels with a kill switch, RAM/CPU limiters, a folder-based **Mods Engine**, a zero-tracking **News Engine** with Reader Mode, a searchable **10-category Settings Matrix** stored in `~/.grid/config.toml`, and **Grid Sectors** (isolated workspaces with their own tabs, pins, accent and defaults saved to `~/.grid/workspaces.json`). No UI framework, web fonts or icon packages are loaded at runtime.

This build covers Phase 1 plus blueprint sections 6 (Mods, Theme Studio), 7 (News Engine & Reader) and 8 (Settings Matrix items 1–45). Phase 2 items (WireGuard config, per-app split routing, DNS leak history, multi-hop chains) are still open.

---

## Quick start

Requirements on Windows 10/11:

- **Rust** (stable, MSVC toolchain recommended): https://rustup.rs
- **Visual Studio Build Tools** with the "Desktop development with C++" workload (MSVC + Windows SDK)
- **Node.js 20+**
- **WebView2 Runtime** (pre-installed on Windows 11 and current Windows 10)

```powershell
npm install
npm run tauri dev      # dev app with hot reload
npm run tauri build    # release build + NSIS installer in src-tauri/target/release/bundle
```

Browser-only UI preview (no native webviews, mock backend):

```powershell
npm run dev            # http://127.0.0.1:1420
```

In the browser preview the native page areas show a labelled "UI PREVIEW" surface. Pins, tabs, islands, palette, settings, notes, etc. all work and persist in `localStorage`.

---

## What is in Phase 1

### Shell and Busbar
- Frameless custom title bar (drag, double-click maximize, minimize / maximize / close).
- **Busbar** rail: 48–56px compact, 220px labels; left or right edge; Always Visible, Expanded Labels or Auto-Hide on edge hover (with hotspot); pinned sites with favicon/monogram, unread badge scanner, right-click edit, stay-awake toggles.
- Per-pin mode: **Slide-out panel** (default 320–800px, optional per-pin remembered width, unloads after the hibernation delay) or **Full tab**; default action selectable.
- Utility applets in the drawer (each can be hidden in settings): **Notes**, **Downloads**, **Telemetry**, **News (The Wire)**, **Bookmarks**, **History**, **Pocket**.
- **Grid Sectors** (workspaces): the switcher pill sits in the top-left titlebar. Each sector owns its tabs, islands, split layout, pinned sites, panel widths and Pocket; bookmarks and history are global. A sector can override icon, accent colour (preset or custom HEX), default shield level, default routing level and inactive hibernation delay (30s–10m). Inactive sectors hibernate their web tabs after the delay and keep their state in `~/.grid/workspaces.json`.

### Tabs, Islands, Split View
- Color-coded collapsible **Tab Islands**; collapsing an island sleeps its tabs. Drag tabs onto an island header (or into another island's drop zone) to fuse them. Right-click a tab for the contextual Tab Action Bar: split, move to island, solo, duplicate, sleep, pin, close.
- **Auto-group** button / palette action calls Rust rule-based grouping (domain, keyword, workspace rules) and merges matching tabs into islands.
- **2/3/4-pane Split View**: columns, rows, or a 2×2 grid. Optional **synced scrolling** (polls each pane's scroll ratio and mirrors the pane that moved).
- **Tab limiter** with overflow modes: `hibernate` (sleep the oldest background tab), `pocket` (save to Pocket), `block`.
- **Auto-sleep timer** (30s / 1m / 5m / 15m / 30m / 1h / Never) with a domain whitelist. Sleeping tabs close their native webview and reload fresh on wake (no scroll/history restore).
- **Tab strip positions**: top, bottom bar, or vertical left tree. **Tab islands modes**: auto on middle-click, manual drag only, disabled; auto-collapse inactive islands after 15/30/60s; custom grouping rules (`*.github.com -> Dev`); close behavior next / previous / last active.
- **Tab hover preview** card with RAM usage estimate (not a live screenshot), **New Tab mode** (Grid Dashboard, Blank Void `#0F1117`, Custom URL) and **Duplicate Tab Guard**.
- **Command Palette** on `Ctrl+K` or `Ctrl+Space` (fuzzy search over tabs, pins, actions, settings sections). `Ctrl+L` focuses the Busbar address bar.

### Browser webviews
- Real native child WebViews created by Rust on the `main` window, positioned from DOM slot rectangles (`getBoundingClientRect` logical px). Each tab is `tab-{id}`; each slide-out panel is `panel-{id}`.
- Toolbar: back / forward / reload, address label, shield status, split controls, layout.
- New-window requests (`window.open`, `target=_blank`) are denied in the child webview and opened as a Grid tab (fused into the parent's island).
- Downloads triggered by pages are taken over by Grid's own reqwest downloader (`~/.grid/downloads/`).
- **Remote pages get no Tauri IPC capability.** Child webviews are not matched by the `main` capability.

### Grid Shield (ad-block levels 0–4)
| Level | Name | What it does |
|---|---|---|
| 0 | Off | Passthrough |
| 1 | Essential Shield | Built-in rules: malware hosts, cryptominers, pop-under ad networks |
| 2 | Standard Grid | Enabled subscription lists (EasyList, EasyPrivacy, uBlock Annoyances, Peter Lowe's, URLhaus + custom URLs), cached in `~/.grid/lists/` |
| 3 | High-Voltage Strict | Level 2 + anti-fingerprinting suite, tracking parameter stripping (`utm_*`, `fbclid`, `gclid`, `mc_eid`, `ref`), no-referrer, same-host ad-path blocking |
| 4 | Faraday Cage | Level 3 + third-party subresource blocking (scripts, XHR, beacons, frames, fonts, media, CSS) |

- Per-site shield overrides (`example.com = 0`) are matched against the current URL in Rust and injected per webview.
- **Filter subscriptions** are toggled individually; auto-update runs every 24h, weekly or manually. **HTTPS-only** upgrades `http://` navigations; optional **Canvas / WebGL / AudioContext / Battery** anti-fingerprinting, **WebRTC** policy and **lazy media / autoplay block** are injected at document start.
- **Clear on exit** writes `~/.grid/exit-cleanup.toml` for cookies/cache/localStorage (applied at next startup before WebView2 profile use) and clears history/download list in the workspace. Both the custom titlebar Close button and the Rust `CloseRequested` window hook (native titlebar, Alt+F4, taskbar close) handle this.

How it is enforced (honest version):
- **Top-level navigations** are checked in Rust by `adblock-rust` (essential engine for level 1, full engine for levels 2–4) in `on_navigation` and before `navigate`. Blocked navigations are cancelled with a toast/error.
- **Subresources** are filtered by a document-start shim injected into every browser webview: it wraps `fetch`, `XMLHttpRequest`, `sendBeacon` and `WebSocket` and tests against (a) curated host rules (all `||domain^` rules parsed from the loaded lists, capped at 12,000 hosts), URL ad-path patterns, and (c) at level 4, every third-party request. It also adds cosmetic hiding for common ad containers and sends no telemetry.
- This is **not** full network-layer interception: WebView2 does not expose wry-level blocking of every image/script request. Requests made by mechanisms the shim does not wrap (for example CSS `url()` loads, `<img>`/`<iframe>` element loads, media elements) are not universally blocked at levels 2–3; level 4 covers third-party scripts/frames/fonts/media inside the shim's reach. Rust-side list matching is used for navigations and for preflight checks.
- The filter lists are downloaded at startup (and hot-swapped when ready) into `~/.grid/lists/`. Works offline from cache; built-in rules always apply.

### Routing levels (0–4) and kill switch
| Level | Name | Phase 1 behaviour |
|---|---|---|
| 0 | Direct Grid | No flags. System DNS/network. |
| 1 | Encrypted DNS | WebView2 launch flags enable DoH: System, Cloudflare, Quad9, Mullvad or Custom DoH URL |
| 2 | App Proxy | Structured protocol (SOCKS5 / HTTP / HTTPS) + host, port, optional username/password, or legacy proxy URL |
| 3 | Full Tunnel | Same proxy + **kill switch**: if the endpoint is missing or stops answering, browser webviews close and create/navigate calls are blocked until it returns |
| 4 | Tor / Multi-hop | SOCKS5 endpoint (defaults to `socks5://127.0.0.1:9050` when empty) + kill switch |

- WebView2 proxy/DNS flags are read from `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` **before Tauri starts**. Changing routing levels or endpoints requires a **restart**; the UI shows a restart-required banner until then.
- The network monitor probes the endpoint over TCP every ~4s and emits `network-status`. The kill-switch overlay offers **Retry tunnel** and **Set routing to Direct Grid** (which still requires a restart to clear the startup flag, stated in the overlay).
- The structured username/password fields are stored in `config.toml` and embedded as `user:pass@host:port` in the WebView2 proxy flag, but Chromium/WebView2's `--proxy-server` ignores inline credentials; use a proxy that allows local authenticated sessions or handles auth at the system level. Linux routing is Phase 2 (the flags are WebView2-only).

### Resource governor
- **Telemetry** sampled every 2s over Grid's process tree (main process + WebView2 children) using `sysinfo`.
- **RAM limiter** (512–16384 MB): measures GRID's tree against the cap. At **80%** soft throttle: sleeps idle background tabs and sets process priority Below Normal + trims working sets. At **95%** hard guard: priority Idle, trims all tree processes' working sets (`K32EmptyWorkingSet`), and sleeps idle tabs. Manual "Compact memory" button.
- **CPU governor** (10–100%): a priority governor — when tree CPU exceeds the ceiling, sets Grid's processes to Below Normal (or Idle at ≤30%). It is not a hard CPU quota.
- **Tab limiter** as above. All limiter changes apply live (no restart needed).

### Grid Mods Engine (`~/.grid/mods/`)
Drop a folder with `manifest.json` into `~/.grid/mods/`. Rust scans the folder every 1.5s and writes a README scaffold on first run. No recompile needed.

```json
{
  "name": "CRT Amber Terminal",
  "version": "1.0.0",
  "description": "Warm amber theme + YouTube boost",
  "css": "theme.css",
  "js": "mod.js",
  "matches": ["*://*/*"],
  "boosts": [{ "domain": "youtube.com", "css": "youtube.css", "js": "youtube.js" }],
  "userscripts": ["youtube.user.js"],
  "sounds": { "open": "click.wav", "close": "click.wav", "block": "hum.ogg" }
}
```

- **CSS themes** override `--bg-*`, `--accent-*`, tab shapes (pills, trapezoids) or glass panels. Runtime hot-reload refreshes CSS in open webviews.
- **Site boosts** (`boosts` or alias `siteBoosts`) inject per-domain CSS/JS; `matches` limits global CSS/JS/userscripts.
- **Tampermonkey-style userscripts**: listed in the manifest or auto-discovered `*.user.js` files. `@name`, `@description`, `@version`, `@match`/`@include`, `@run-at` are parsed into the catalog; scripts run at document start in matching webviews.
- **Sounds**: `open` / `close` / `block` cues in WAV, MP3, OGG or M4A up to 512 KB each. Built-in WebAudio synthesis is the fallback; master mute and per-event toggles live in the Mods tab.
- Manifest errors (bad JSON, missing files) are shown per mod in **Mods & Theme Studio** without breaking other mods.
- **Honest limit**: JS and userscripts run when a page loads; the 1.5s hot-reload only refreshes CSS on pages that are already open. Reload the page for updated scripts.
- Legacy single-file `mods.css` / `mods.js` editors are kept in the Mods tab.

### Grid News Engine & Reader Mode
- Pure Rust fetches RSS, Atom and JSON feeds directly (`reqwest` + `quick-xml`) — no middleman, cookies or tracking.
- **Starter channels** (hide/show in Settings, or add a replacement as a custom feed): Systems & Rust — This Week in Rust, Lobste.rs, Hacker News, Rust Blog; Tech & Security — Ars Technica, BleepingComputer, The Verge.
- **Custom feeds**: paste a YouTube channel URL/handle/ID, a `reddit.com/r/...` link or any blog URL; Rust resolves the feed (HTML scan/probe, `/rss`, `.rss`, autodiscovery).
- **Reader Mode** (`Ctrl+Shift+R` or the toolbar/headline button): Rust fetches the page, strips scripts/navigation, keeps sanitized headings, paragraphs, links, images, quotes and code blocks, and renders an allowlisted article view with 14–24px text and Dark / Sepia / Light themes saved to `config.toml`.

### Settings Matrix (10 categories, 66 rows)
Opened from the rail gear, toolbar shield/network chips, home stat cards or palette. Search runs across all categories and shows matching rows grouped by category. Everything is stored in `~/.grid/config.toml` (watched and reloaded) and applies live where possible.

1. **Appearance & Branding** — accent presets + HEX/RGB wheel (→ `customAccent`), surface (OLED / Grid Slate / Steel Gray / Daylight), titlebar (integrated / native OS / Zen hover), corner radius 0–14px, density, brand name/badge + voltage pulse, fonts + UI zoom 80–150%, tab shape & glass surfaces, reduce motion.
2. **The Busbar** — left/right, behavior, default pin mode, panel width + per-pin widths, badge scanner, rail hibernation delay, module toggles.
3. **Tabs, Islands & Workspaces** — strip position top/bottom/vertical, islands mode, auto-collapse, grouping rules, close behavior, hover preview, new-tab mode (Dashboard / Blank Void / Custom URL), duplicate guard, synced scroll.
4. **DDR3 Performance** — RAM limiter 512–16384 MB + action (hibernate / throttle media / strict), CPU governor 10–100%, process priority, max tabs 5–100 + overflow, auto-sleep, whitelist, hardware acceleration, lazy images + autoplay block.
5. **Shields & Privacy** — levels 0–4, per-site overrides, five filter subscriptions + custom URLs, auto-update frequency, tracking stripper, anti-fingerprinting toggles, HTTPS-only, clear-on-exit checkboxes.
6. **VPN & Routing** — routing levels 0–4, DNS provider (incl. Mullvad DoH), proxy endpoint fields, kill switch, WebRTC policy, User-Agent preset/custom string. Phase 2 placeholder card.
7. **Mods & Theme Studio** — folder mods catalog, enable/disable, rescan, Theme Studio presets, CSS/JS editors, sound cues.
8. **News & Reader** — starter channel visibility, custom feed list, Reader Mode font size/theme preview.
9. **Search, Shortcuts & Downloads** — default search engine, shortcuts reference, download settings.
10. **System & Storage** — config path, startup URL, close confirmation, restart status, about.

### Other applets
- **Scratchpad**: `~/.grid/notes.md`, plain Markdown with a safe preview renderer.
- **Bookmarks & History**: saved in the workspace (`Ctrl+D` bookmarks the active page); applets with open/remove controls.
- **Downloads**: Rust downloads to `~/.grid/downloads/` with streaming progress, speed, and SHA-256 computed while streaming. "Verify" recomputes SHA-256 and compares. Browser downloads from pages are routed through this downloader.
- **Pocket**: read-later list saved in `workspace.json`; overflow tabs can be sent there.
- **Command palette** sections: tabs, pins, actions, settings.

---

## File map

```
src/                         vanilla JS ES modules + CSS (no framework)
  main.js                    boot, render pipeline, Tauri events, keyboard shortcuts, timers, persistence
  store.js                   single state + actions (tabs, pins, islands, split, sectors, limiter, pocket, downloads, bookmarks, history, reader, settings)
  lib/bridge.js              Tauri invoke/event bridge + browser preview adapter
  lib/types.js               Settings schema, catalogs (accents, surfaces, channels, filters), defaults, sector options
  lib/sounds.js              WebAudio cue synth + mod sound playback
  lib/webviews.js            webview manager that creates/closes/positions native webviews from DOM slots
  lib/url.js, fuzzy.js, markdown.js, icons.js, dom.js, glyph.js   URL helpers, fuzzy filter, safe Markdown, inline SVG icons
  ui/                        titlebar, tabs, toolbar, rail, content, panel, home, settings, overlays, reader, drawer, applets, appearance
  styles/                    base.css tokens, shell.css layout, overlays.css popovers/modals, pages.css home/settings/drawer/reader

src-tauri/
  Cargo.toml, build.rs, tauri.conf.json
  capabilities/default.json  core window permissions for "main" only
  icons/                     generated app icons + grid.svg source
  src/
    main.rs                  entry
    lib.rs                   setup, workspace/notes/mods/news commands, config + network monitors
    state.rs                 AppState (settings, launch snapshot, adblock, network, limiter, scroll)
    config.rs                Settings (TOML camelCase, sanitized), paths, proxy/DoH flag builders, exit cleanup
    webview_manager.rs       webview lifecycle + layout + shield/mods injection + downloads + commands
    adblock.rs               single-thread actor around adblock-rust, subscription lists, custom lists, JS shim
    network_proxy.rs         routing status, proxy probe, kill-switch state
    resource_limiter.rs      telemetry + RAM/CPU governor + EmptyWorkingSet trimming
    tab_engine.rs            rule-based auto-grouping
    mods_engine.rs           folder mod manifest scanner/catalog, theme/boost/userscript injection, sounds
    news_fetcher.rs          RSS/Atom/JSON fetch + parser, YouTube/Reddit/blog resolution, Reader extractor
```

Data directory: `~/.grid/` (`config.toml`, `workspace.json`, `workspaces.json`, `notes.md`, `mods/` + `mods/README.md`, `lists/`, `downloads/`, `exit-cleanup.toml`).

---

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` / `Ctrl+Space` | Command Palette |
| `Ctrl+L` | Focus Busbar address bar |
| `Ctrl+T` | New tab (Dashboard, Blank Void or Custom URL per settings) |
| `Ctrl+W` | Close active tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Cycle Grid Sectors forward / backward |
| `Ctrl+1` … `Ctrl+9` | Jump straight to Sector 1–9 |
| `Ctrl+Shift+R` | Toggle Reader Mode on the active page |
| `Ctrl+D` | Bookmark the active page |
| `Alt+←` / `Alt+→` (or `Ctrl+[` / `Ctrl+]`) | Back / Forward |
| `F5` / `Ctrl+R` | Reload |
| `Esc` | Close Reader Mode / modal / Tab Action Bar |

**Focus limit:** browser shortcuts are handled by the Grid chrome window. When a native page webview has keyboard focus, its key events do not reach the chrome; click the rail, tab strip or toolbar to use shortcuts again. Remote pages deliberately cannot call Tauri commands.

---

## Verification status

Checked in this environment (Windows, no MSVC Build Tools, GNU Rust toolchain via WinLibs):

- `npm run build` — passes (Vite production bundle).
- `cargo +stable-x86_64-pc-windows-gnu check --tests` — passes (unit test modules compile; they were not executed — see below).
- Headless Edge against the browser preview (`npm run dev`): 60+ checks pass covering the 10-category / 66-row settings matrix and search, live appearance controls (accent, custom HEX, surface, Zen titlebar, density, radius, branding), shield levels and site rules, mods catalog/toggle, Grid Sectors (isolation, CRUD, custom icon/accent/shield/hibernate, `Ctrl+1…9`, `Ctrl+Tab`), omnibox navigation, tabs (sleep/wake, duplicate, close, islands), Split View layouts + synced scroll, Reader Mode, slide-out panel, pin add/edit/delete, Command Palette, all drawer applets, persistence across reload, responsive widths, and zero console errors.

**Not verified here:**
- Native `cargo test` and `npm run tauri build` did not complete: the MSVC toolchain is absent and the GNU linker stalled while producing a test binary. Run `cargo test` and `npm run tauri build` on a machine with Visual Studio Build Tools.
- Native runtime behaviour (real WebView2 injection, folder-mod loading on disk, OS titlebar `set_decorations`, WebView2 launch flags, exit cleanup) is implemented in Rust and type-checked, but was not executed.
- Preview screenshots were reviewed for the matrix, mods panel, news drawer, Reader Mode (sepia), hover card, bookmarks and Blank Void; those checks use the preview adapter's sample data, not live WebView2 pages.

## Known limits / Phase 2 list

- **Shield depth**: native top-level navigation blocking + injected subresource shim (see above). Full network-layer filtering of every subresource needs a WebView2 WebResourceRequested hook (Phase 2).
- **Routing**: WebView2 flags only (Windows). Kill switch blocks Grid-managed webviews/navigation and create/navigate commands; it cannot sever WebView2's own in-page socket traffic mid-flight. WireGuard tunnel config, per-app split routing, DNS leak history and multi-hop chains are Phase 2. Changing DNS/proxy/WebRTC/hardware-acceleration options needs a restart (banner shown).
- **CPU governor**: priority-class governor, not a hard CPU quota.
- **Keyboard shortcuts inside page content**: not forwarded from remote webviews (IPC restriction).
- **Auto-sleep**: sleeping closes the webview; wake reloads the URL (no back/forward stack or scroll restore).
- **Mods hot-reload**: CSS refreshes in open pages within ~1.5s; JS and userscripts run on the next page load. Userscripts use a Grid manifest/catalog and an allowlist-friendly injection path, not full Tampermonkey `GM_*` APIs. A mod folder's ID is its folder name.
- **News starter channels** can be hidden/shown but their built-in feed URLs are fixed; add replacement or extra sources as custom feeds. Filter auto-update set to Manual Only uses cached lists at startup and only fetches when you change/toggle subscriptions.
- **HTTPS-only** upgrades URLs that pass through Grid's create/navigate commands; in-page link clicks to `http://` are not rewritten mid-navigation, and there is no interstitial warning fallback yet.
- **Tab hover preview** is a styled preview card with a RAM estimate, not a live page thumbnail.
- **Reader Mode** keeps a sanitized allowlist of article elements; pages rendered entirely by client-side JS or behind paywalls may not extract cleanly. Links inside articles open as external tabs.
- **Portable builds / browser preview**: folder mods, OS titlebar switching, native sounds files and exit cleanup are desktop-only. The preview adapter shows a sample mod catalog and sample news/reader content.
- **Downloads**: no cancel/pause/resume (Rust streams to completion into `~/.grid/downloads/`); file name comes from the URL/final URL (Content-Disposition is not parsed). "Verify" recomputes SHA-256 on disk through `sha256_file` and compares with the hash you paste.
- **Sync scroll** uses 550ms polling and only active split panes; horizontally scrolling pages take the vertical ratio.
- **PDF viewer**: uses WebView2's built-in PDF handling; no custom PDF UI.
- **Search**: engine is selectable in Settings (Google default; DuckDuckGo is still available); `grid://home`, `grid://settings`, `grid://blank` are internal.
