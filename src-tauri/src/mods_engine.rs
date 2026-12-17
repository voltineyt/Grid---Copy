use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::config::{self, Settings};

pub const MAX_CSS_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_JS_BYTES: usize = 1024 * 1024;
const MAX_MOD_CSS_BYTES: usize = 1024 * 1024;
const MAX_MOD_JS_BYTES: usize = 512 * 1024;
const MAX_MANIFEST_BYTES: usize = 64 * 1024;
const MAX_SOUND_BYTES: u64 = 512 * 1024;
const MAX_MODS: usize = 64;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Mods {
    pub css: String,
    pub js: String,
}

/* ------------------------------------------------------------------ */
/* Folder mods: ~/.grid/mods/<folder>/manifest.json                    */
/* ------------------------------------------------------------------ */

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoostEntry {
    pub domain: String,
    pub has_css: bool,
    pub has_js: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserScriptEntry {
    pub name: String,
    pub description: String,
    pub version: String,
    pub matches: Vec<String>,
    pub run_at: String,
    pub source_file: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub enabled: bool,
    pub has_css: bool,
    pub has_js: bool,
    pub css_bytes: usize,
    pub js_bytes: usize,
    pub matches: Vec<String>,
    pub boosts: Vec<BoostEntry>,
    pub userscripts: Vec<UserScriptEntry>,
    pub sounds: Vec<String>,
    pub folder: String,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModCatalog {
    pub dir: String,
    pub mods: Vec<ModEntry>,
    pub updated_at: u64,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Manifest {
    name: Option<String>,
    version: Option<String>,
    description: Option<String>,
    author: Option<String>,
    css: Option<String>,
    js: Option<String>,
    matches: Vec<String>,
    #[serde(alias = "siteBoosts")]
    boosts: Vec<ManifestBoost>,
    #[serde(alias = "userscript")]
    userscript: Option<String>,
    userscripts: Vec<String>,
    sounds: HashMap<String, String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManifestBoost {
    domain: String,
    #[serde(default)]
    css: Option<String>,
    #[serde(default)]
    js: Option<String>,
}

#[derive(Clone, Debug, Default)]
struct LoadedBoost {
    domain: String,
    css: String,
    js: String,
}

#[derive(Clone, Debug, Default)]
struct LoadedUserScript {
    name: String,
    description: String,
    version: String,
    matches: Vec<String>,
    run_at: String,
    source_file: String,
    code: String,
}

#[derive(Clone, Debug, Default)]
struct LoadedMod {
    id: String,
    name: String,
    version: String,
    description: String,
    author: String,
    folder: String,
    matches: Vec<String>,
    css: String,
    js: String,
    boosts: Vec<LoadedBoost>,
    userscripts: Vec<LoadedUserScript>,
    sounds: HashMap<String, PathBuf>,
    error: Option<String>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn clamp_bytes(mut s: String, max: usize) -> String {
    if s.len() > max {
        let mut end = max;
        while !s.is_char_boundary(end) && end > 0 {
            end -= 1;
        }
        s.truncate(end);
    }
    s
}

pub fn load_mods() -> Mods {
    let css = fs::read_to_string(config::mods_css_path()).unwrap_or_default();
    let js = fs::read_to_string(config::mods_js_path()).unwrap_or_default();
    Mods {
        css: clamp_bytes(css, MAX_CSS_BYTES),
        js: clamp_bytes(js, MAX_JS_BYTES),
    }
}

pub fn save_mods(mods: &Mods) -> Result<Mods, String> {
    if mods.css.len() > MAX_CSS_BYTES {
        return Err(format!("mods.css is too large (limit {} KB).", MAX_CSS_BYTES / 1024));
    }
    if mods.js.len() > MAX_JS_BYTES {
        return Err(format!("mods.js is too large (limit {} KB).", MAX_JS_BYTES / 1024));
    }
    fs::create_dir_all(config::grid_dir()).map_err(|e| format!("Cannot create ~/.grid: {e}"))?;
    fs::write(config::mods_css_path(), &mods.css).map_err(|e| format!("Could not write mods.css: {e}"))?;
    fs::write(config::mods_js_path(), &mods.js).map_err(|e| format!("Could not write mods.js: {e}"))?;
    Ok(mods.clone())
}

fn safe_id(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .take(48)
        .collect();
    let trimmed = clean.trim_matches('-').to_string();
    if trimmed.is_empty() { "mod".into() } else { trimmed }
}

/// Resolve a relative file inside a mod folder; rejects absolute paths, `..` and symlink escapes.
fn resolve_inside(dir: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.trim();
    if rel.is_empty() || rel.starts_with('/') || rel.starts_with('\\') || rel.contains(':') {
        return None;
    }
    let candidate = dir.join(rel);
    let base = fs::canonicalize(dir).ok()?;
    let full = fs::canonicalize(&candidate).ok()?;
    if !full.starts_with(&base) || !full.is_file() {
        return None;
    }
    Some(full)
}

fn read_rel_text(dir: &Path, rel: &str, max: usize) -> Result<String, String> {
    let path = resolve_inside(dir, rel).ok_or_else(|| format!("Missing or unsafe file: {rel}"))?;
    let meta = fs::metadata(&path).map_err(|e| format!("{rel}: {e}"))?;
    if meta.len() as usize > max {
        return Err(format!("{rel} is too large (limit {} KB)", max / 1024));
    }
    fs::read_to_string(&path).map_err(|e| format!("{rel}: {e}"))
}

fn find_existing(dir: &Path, names: &[&str]) -> Option<String> {
    for name in names {
        if resolve_inside(dir, name).is_some() {
            return Some((*name).to_string());
        }
    }
    None
}

fn valid_match_pattern(pattern: &str) -> bool {
    let p = pattern.trim();
    if p == "<all_urls>" {
        return true;
    }
    let rest = match p.split_once("://") {
        Some((scheme, rest)) => {
            if !matches!(scheme, "*" | "http" | "https") {
                return false;
            }
            rest
        }
        None => {
            // Bare host patterns are accepted for manifest convenience, e.g. "youtube.com".
            if !p.contains('/') {
                p
            } else {
                return false;
            }
        }
    };
    !rest.is_empty() && rest.chars().all(|c| !c.is_whitespace() && !c.is_control())
}

fn match_to_regex(pattern: &str) -> Option<String> {
    let p = pattern.trim();
    if p == "<all_urls>" {
        return Some("^https?://.*$".into());
    }
    if !valid_match_pattern(p) {
        return None;
    }
    let (scheme, rest) = match p.split_once("://") {
        Some((scheme, rest)) => (scheme, rest),
        None => ("*", p),
    };
    let scheme_re = match scheme {
        "http" => "http",
        "https" => "https",
        _ => "https?",
    };
    let mut body = String::new();
    for ch in rest.chars() {
        if ch == '*' {
            body.push_str(".*");
        } else if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            body.push(ch);
        } else {
            body.push('\\');
            body.push(ch);
        }
    }
    Some(format!("^{scheme_re}://{body}$"))
}

fn clean_matches(list: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in list {
        let p = raw.trim();
        if valid_match_pattern(p) && !out.iter().any(|x| x == p) {
            out.push(p.to_string());
        }
        if out.len() >= 64 {
            break;
        }
    }
    out
}

fn clean_domain(raw: &str) -> Option<String> {
    let d = raw
        .trim()
        .to_lowercase()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_start_matches("*.")
        .trim_start_matches("www.")
        .split('/')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if d.is_empty()
        || d.len() > 120
        || d.contains(char::is_whitespace)
        || !d.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '*')
    {
        None
    } else {
        Some(d)
    }
}

/// Parse a Tampermonkey-style metadata block: `// @name`, `// @match`, `// @run-at`, ...
fn parse_userscript_meta(code: &str) -> (String, String, String, Vec<String>, String) {
    let mut name = String::new();
    let mut description = String::new();
    let mut version = String::new();
    let mut matches: Vec<String> = Vec::new();
    let mut run_at = "document-idle".to_string();
    let mut inside = false;
    for line in code.lines().take(120) {
        let trimmed = line.trim().trim_start_matches("//").trim();
        if trimmed.starts_with("==UserScript==") {
            inside = true;
            continue;
        }
        if trimmed.starts_with("==/UserScript==") {
            break;
        }
        if !inside {
            continue;
        }
        let Some(rest) = trimmed.strip_prefix('@') else {
            continue;
        };
        let mut parts = rest.splitn(2, char::is_whitespace);
        let key = parts.next().unwrap_or("").trim().to_lowercase();
        let value = parts.next().unwrap_or("").trim().to_string();
        match key.as_str() {
            "name" if name.is_empty() => name = value.chars().take(60).collect(),
            "description" if description.is_empty() => description = value.chars().take(160).collect(),
            "version" if version.is_empty() => version = value.chars().take(20).collect(),
            "run-at" => run_at = if value == "document-start" { "document-start".into() } else { "document-idle".into() },
            "match" | "include" => {
                if valid_match_pattern(&value) && matches.len() < 32 {
                    matches.push(value);
                }
            }
            _ => {}
        }
    }
    (name, description, version, matches, run_at)
}

fn load_user_script(dir: &Path, rel: &str) -> Result<LoadedUserScript, String> {
    let code = read_rel_text(dir, rel, MAX_MOD_JS_BYTES)?;
    let (name, description, version, mut matches, run_at) = parse_userscript_meta(&code);
    if matches.is_empty() {
        matches.push("*://*/*".into());
    }
    let fallback = Path::new(rel).file_stem().and_then(|s| s.to_str()).unwrap_or("UserScript").to_string();
    Ok(LoadedUserScript {
        name: if name.is_empty() { fallback } else { name },
        description,
        version,
        matches: clean_matches(&matches),
        run_at,
        source_file: rel.to_string(),
        code,
    })
}

fn load_folder(dir: &Path, folder_name: &str, _disabled: &[String]) -> Result<LoadedMod, String> {
    let manifest_path = resolve_inside(dir, "manifest.json").ok_or_else(|| "manifest.json is missing".to_string())?;
    let meta = fs::metadata(&manifest_path).map_err(|e| format!("manifest.json: {e}"))?;
    if meta.len() as usize > MAX_MANIFEST_BYTES {
        return Err("manifest.json is too large (limit 64 KB)".into());
    }
    let text = fs::read_to_string(&manifest_path).map_err(|e| format!("manifest.json: {e}"))?;
    let manifest: Manifest = serde_json::from_str(&text).map_err(|e| format!("manifest.json is not valid JSON: {e}"))?;

    let folder_id = safe_id(folder_name);
    let id = folder_id.clone();
    let mut errors: Vec<String> = Vec::new();
    let mut css = String::new();
    let mut js = String::new();

    let css_rel = manifest
        .css
        .clone()
        .or_else(|| find_existing(dir, &["theme.css", "style.css", "mod.css"]));
    if let Some(rel) = css_rel {
        match read_rel_text(dir, &rel, MAX_MOD_CSS_BYTES) {
            Ok(text) => css = text,
            Err(e) => errors.push(e),
        }
    }
    let js_rel = manifest
        .js
        .clone()
        .or_else(|| find_existing(dir, &["mod.js", "script.js", "main.js"]));
    if let Some(rel) = js_rel {
        match read_rel_text(dir, &rel, MAX_MOD_JS_BYTES) {
            Ok(text) => js = text,
            Err(e) => errors.push(e),
        }
    }

    let mut matches = clean_matches(&manifest.matches);
    if matches.is_empty() {
        matches.push("*://*/*".into());
    }

    let mut boosts: Vec<LoadedBoost> = Vec::new();
    for (idx, b) in manifest.boosts.iter().take(40).enumerate() {
        let Some(domain) = clean_domain(&b.domain) else {
            errors.push(format!("siteBoosts[{idx}]: invalid domain"));
            continue;
        };
        let mut boost = LoadedBoost {
            domain,
            css: String::new(),
            js: String::new(),
        };
        if let Some(rel) = b.css.as_deref() {
            match read_rel_text(dir, rel, MAX_MOD_CSS_BYTES) {
                Ok(text) => boost.css = text,
                Err(e) => errors.push(format!("boost {}: {e}", boost.domain)),
            }
        }
        if let Some(rel) = b.js.as_deref() {
            match read_rel_text(dir, rel, MAX_MOD_JS_BYTES) {
                Ok(text) => boost.js = text,
                Err(e) => errors.push(format!("boost {}: {e}", boost.domain)),
            }
        }
        if !boost.css.is_empty() || !boost.js.is_empty() {
            boosts.push(boost);
        }
    }

    let mut userscripts: Vec<LoadedUserScript> = Vec::new();
    let mut script_files: Vec<String> = Vec::new();
    if let Some(rel) = manifest.userscript.as_ref() {
        script_files.push(rel.clone());
    }
    script_files.extend(manifest.userscripts.iter().cloned());
    // Auto-discover *.user.js files in the mod folder even without a manifest entry.
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let fname = entry.file_name().to_string_lossy().to_string();
            if fname.to_lowercase().ends_with(".user.js") && !script_files.iter().any(|s| s == &fname) {
                script_files.push(fname);
            }
        }
    }
    script_files.truncate(24);
    for rel in script_files {
        match load_user_script(dir, &rel) {
            Ok(script) => userscripts.push(script),
            Err(e) => errors.push(format!("userscript {rel}: {e}")),
        }
    }

    let mut sounds: HashMap<String, PathBuf> = HashMap::new();
    for (event, rel) in manifest.sounds.iter() {
        let key = event.trim().to_lowercase();
        if !matches!(key.as_str(), "open" | "close" | "block") {
            errors.push(format!("sounds.{event}: use open, close or block"));
            continue;
        }
        let Some(path) = resolve_inside(dir, rel) else {
            errors.push(format!("sound {rel}: missing or unsafe path"));
            continue;
        };
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        if !matches!(ext.as_str(), "wav" | "mp3" | "ogg" | "m4a") {
            errors.push(format!("sound {rel}: use .wav, .mp3, .ogg or .m4a"));
            continue;
        }
        if fs::metadata(&path).map(|m| m.len()).unwrap_or(u64::MAX) > MAX_SOUND_BYTES {
            errors.push(format!("sound {rel}: over 512 KB"));
            continue;
        }
        sounds.insert(key, path);
    }

    Ok(LoadedMod {
        id,
        name: manifest.name.unwrap_or_else(|| folder_name.to_string()),
        version: manifest.version.unwrap_or_else(|| "1.0.0".into()),
        description: manifest.description.unwrap_or_default(),
        author: manifest.author.unwrap_or_default(),
        folder: folder_name.to_string(),
        matches,
        css,
        js,
        boosts,
        userscripts,
        sounds,
        error: if errors.is_empty() { None } else { Some(errors.join("; ")) },
    })
}

fn to_entry(m: &LoadedMod, disabled: &[String], fatal: Option<String>) -> ModEntry {
    ModEntry {
        id: m.id.clone(),
        name: m.name.clone(),
        version: m.version.clone(),
        description: m.description.clone(),
        author: m.author.clone(),
        enabled: !disabled.iter().any(|d| d == &m.id) && fatal.is_none(),
        has_css: !m.css.is_empty(),
        has_js: !m.js.is_empty(),
        css_bytes: m.css.len(),
        js_bytes: m.js.len(),
        matches: m.matches.clone(),
        boosts: m
            .boosts
            .iter()
            .map(|b| BoostEntry {
                domain: b.domain.clone(),
                has_css: !b.css.is_empty(),
                has_js: !b.js.is_empty(),
            })
            .collect(),
        userscripts: m
            .userscripts
            .iter()
            .map(|u| UserScriptEntry {
                name: u.name.clone(),
                description: u.description.clone(),
                version: u.version.clone(),
                matches: u.matches.clone(),
                run_at: u.run_at.clone(),
                source_file: u.source_file.clone(),
            })
            .collect(),
        sounds: {
            let mut keys: Vec<String> = m.sounds.keys().cloned().collect();
            keys.sort();
            keys
        },
        folder: m.folder.clone(),
        error: fatal.or_else(|| m.error.clone()),
    }
}

struct Scanned {
    mods: Vec<LoadedMod>,
    #[allow(dead_code)]
    entries: Vec<ModEntry>,
}

fn scan(settings: &Settings) -> Scanned {
    let root = config::mods_dir();
    ensure_mods_scaffold(&root);
    let disabled = &settings.disabled_mods;
    let mut mods: Vec<LoadedMod> = Vec::new();
    let mut entries: Vec<ModEntry> = Vec::new();
    let Ok(read) = fs::read_dir(&root) else {
        return Scanned { mods, entries };
    };
    let mut dirs: Vec<(String, PathBuf)> = Vec::new();
    for entry in read.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        dirs.push((name, path));
    }
    dirs.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    dirs.truncate(MAX_MODS);
    for (folder, path) in dirs {
        match load_folder(&path, &folder, disabled) {
            Ok(loaded) => {
                let entry = to_entry(&loaded, disabled, None);
                entries.push(entry);
                mods.push(loaded);
            }
            Err(err) => {
                let id = safe_id(&folder);
                entries.push(ModEntry {
                    id: id.clone(),
                    name: folder.clone(),
                    version: String::new(),
                    description: String::new(),
                    author: String::new(),
                    enabled: false,
                    has_css: false,
                    has_js: false,
                    css_bytes: 0,
                    js_bytes: 0,
                    matches: Vec::new(),
                    boosts: Vec::new(),
                    userscripts: Vec::new(),
                    sounds: Vec::new(),
                    folder,
                    error: Some(err),
                });
            }
        }
    }
    Scanned { mods, entries }
}

fn ensure_mods_scaffold(root: &Path) {
    let _ = fs::create_dir_all(root);
    let readme = root.join("README.md");
    if !readme.exists() {
        let text = r#"# GRID Mods

Drop a folder here with a `manifest.json`. Grid rescans this folder every 1.5 seconds
and hot-reloads CSS into open pages without restarting.

```
~/.grid/mods/
  my-mod/
    manifest.json
    theme.css
    mod.js
    youtube.css
    focus.user.js
    click.wav
```

## manifest.json

```json
{
  "name": "My Mod",
  "version": "1.0.0",
  "description": "What it does",
  "author": "you",
  "css": "theme.css",
  "js": "mod.js",
  "matches": ["*://*/*"],
  "boosts": [
    { "domain": "youtube.com", "css": "youtube.css", "js": "youtube.js" }
  ],
  "userscripts": ["focus.user.js"],
  "sounds": { "open": "click.wav", "close": "close.wav", "block": "deny.wav" }
}
```

- `css` + `js` run on pages matching `matches` (default: every http/https page).
  Omit `css` / `js` and Grid will look for `theme.css`, `style.css`, `mod.css`; `mod.js`, `script.js`, `main.js`.
- `boosts` inject per-domain CSS/JS. `*.youtube.com` style wildcards work in `domain`.
- `userscripts` are Tampermonkey-style files with `// ==UserScript==` metadata.
  `@match`, `@include`, `@name`, `@description`, `@version` and `@run-at` are read.
  Every `*.user.js` in the folder is picked up automatically, even when not listed.
- `sounds` are optional cues for tab `open`, `close` and shield `block` (WAV, MP3, OGG or M4A, max 512 KB).
- CSS themes can override `--bg-*`, `--accent-*` tokens and tab shapes.
- Turn a mod off in Grid Settings -> Mods & Theme Studio, or list its folder id in
  `disabledMods` inside `~/.grid/config.toml`.
"#;
        let _ = fs::write(readme, text);
    }
    let _ = fs::create_dir_all(config::lists_dir());
}

fn read_catalog_entries(settings: &Settings) -> Vec<ModEntry> {
    let root = config::mods_dir();
    ensure_mods_scaffold(&root);
    let disabled = &settings.disabled_mods;
    let mut entries: Vec<ModEntry> = Vec::new();
    let Ok(read) = fs::read_dir(&root) else {
        return entries;
    };
    let mut dirs: Vec<(String, PathBuf)> = Vec::new();
    for entry in read.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        dirs.push((name, path));
    }
    dirs.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    dirs.truncate(MAX_MODS);

    for (folder, path) in dirs {
        let manifest_path = resolve_inside(&path, "manifest.json");
        let Some(manifest_path) = manifest_path else {
            entries.push(ModEntry {
                id: safe_id(&folder),
                name: folder.clone(),
                version: String::new(),
                description: "Add manifest.json to this folder to activate it.".into(),
                author: String::new(),
                enabled: false,
                has_css: false,
                has_js: false,
                css_bytes: 0,
                js_bytes: 0,
                matches: Vec::new(),
                boosts: Vec::new(),
                userscripts: Vec::new(),
                sounds: Vec::new(),
                folder,
                error: Some("manifest.json is missing".into()),
            });
            continue;
        };
        let meta_ok = fs::metadata(&manifest_path).map(|m| m.len() as usize <= MAX_MANIFEST_BYTES).unwrap_or(false);
        if !meta_ok {
            entries.push(ModEntry {
                id: safe_id(&folder),
                name: folder.clone(),
                version: String::new(),
                description: String::new(),
                author: String::new(),
                enabled: false,
                has_css: false,
                has_js: false,
                css_bytes: 0,
                js_bytes: 0,
                matches: Vec::new(),
                boosts: Vec::new(),
                userscripts: Vec::new(),
                sounds: Vec::new(),
                folder,
                error: Some("manifest.json is missing or larger than 64 KB".into()),
            });
            continue;
        }
        let text = match fs::read_to_string(&manifest_path) {
            Ok(t) => t,
            Err(e) => {
                entries.push(ModEntry {
                    id: safe_id(&folder),
                    name: folder.clone(),
                    version: String::new(),
                    description: String::new(),
                    author: String::new(),
                    enabled: false,
                    has_css: false,
                    has_js: false,
                    css_bytes: 0,
                    js_bytes: 0,
                    matches: Vec::new(),
                    boosts: Vec::new(),
                    userscripts: Vec::new(),
                    sounds: Vec::new(),
                    folder,
                    error: Some(format!("manifest.json: {e}")),
                });
                continue;
            }
        };
        let manifest: Manifest = match serde_json::from_str(&text) {
            Ok(m) => m,
            Err(e) => {
                entries.push(ModEntry {
                    id: safe_id(&folder),
                    name: folder.clone(),
                    version: String::new(),
                    description: String::new(),
                    author: String::new(),
                    enabled: false,
                    has_css: false,
                    has_js: false,
                    css_bytes: 0,
                    js_bytes: 0,
                    matches: Vec::new(),
                    boosts: Vec::new(),
                    userscripts: Vec::new(),
                    sounds: Vec::new(),
                    folder,
                    error: Some(format!("manifest.json is not valid JSON: {e}")),
                });
                continue;
            }
        };
        let id = safe_id(&folder);
        let enabled = !disabled.iter().any(|d| d == &id);
        let matches = clean_matches(&manifest.matches);
        let mut errors: Vec<String> = Vec::new();
        let size_of = |rel: &Option<String>, defaults: &[&str], max: usize| -> (bool, usize, Option<String>) {
            let target = rel.clone().or_else(|| find_existing(&path, defaults));
            match target {
                Some(r) => match resolve_inside(&path, &r) {
                    Some(full) => {
                        let len = fs::metadata(&full).map(|m| m.len() as usize).unwrap_or(0);
                        if len > max {
                            (false, 0, Some(format!("{r} is too large (limit {} KB)", max / 1024)))
                        } else {
                            (len > 0, len, None)
                        }
                    }
                    None => (false, 0, Some(format!("{r}: missing or unsafe path"))),
                },
                None => (false, 0, None),
            }
        };
        let (has_css, css_bytes, css_err) = size_of(&manifest.css, &["theme.css", "style.css", "mod.css"], MAX_MOD_CSS_BYTES);
        if let Some(e) = css_err {
            errors.push(e);
        }
        let (has_js, js_bytes, js_err) = size_of(&manifest.js, &["mod.js", "script.js", "main.js"], MAX_MOD_JS_BYTES);
        if let Some(e) = js_err {
            errors.push(e);
        }
        let mut boosts: Vec<BoostEntry> = Vec::new();
        for (idx, b) in manifest.boosts.iter().take(40).enumerate() {
            let Some(domain) = clean_domain(&b.domain) else {
                errors.push(format!("siteBoosts[{idx}]: invalid domain"));
                continue;
            };
            let boost_css = b.css.as_deref().map(|r| resolve_inside(&path, r).is_some()).unwrap_or(false);
            let boost_js = b.js.as_deref().map(|r| resolve_inside(&path, r).is_some()).unwrap_or(false);
            if let Some(r) = b.css.as_deref() {
                if !boost_css {
                    errors.push(format!("boost {domain}: missing CSS file {r}"));
                }
            }
            if let Some(r) = b.js.as_deref() {
                if !boost_js {
                    errors.push(format!("boost {domain}: missing JS file {r}"));
                }
            }
            boosts.push(BoostEntry {
                domain,
                has_css: boost_css,
                has_js: boost_js,
            });
        }
        let mut script_files: Vec<String> = Vec::new();
        if let Some(rel) = manifest.userscript.as_ref() {
            script_files.push(rel.clone());
        }
        script_files.extend(manifest.userscripts.iter().cloned());
        if let Ok(files) = fs::read_dir(&path) {
            for f in files.flatten() {
                let fname = f.file_name().to_string_lossy().to_string();
                if fname.to_lowercase().ends_with(".user.js") && !script_files.iter().any(|s| s == &fname) {
                    script_files.push(fname);
                }
            }
        }
        script_files.truncate(24);
        let mut userscripts: Vec<UserScriptEntry> = Vec::new();
        for rel in script_files {
            match read_rel_text(&path, &rel, MAX_MOD_JS_BYTES) {
                Ok(code) => {
                    let (name, description, version, mut m, run_at) = parse_userscript_meta(&code);
                    if m.is_empty() {
                        m.push("*://*/*".into());
                    }
                    let fallback = Path::new(&rel).file_stem().and_then(|s| s.to_str()).unwrap_or("UserScript").to_string();
                    userscripts.push(UserScriptEntry {
                        name: if name.is_empty() { fallback } else { name },
                        description,
                        version,
                        matches: clean_matches(&m),
                        run_at,
                        source_file: rel,
                    });
                }
                Err(e) => errors.push(format!("userscript {rel}: {e}")),
            }
        }
        let mut sounds: Vec<String> = Vec::new();
        for (event, rel) in manifest.sounds.iter() {
            let key = event.trim().to_lowercase();
            if !matches!(key.as_str(), "open" | "close" | "block") {
                errors.push(format!("sounds.{event}: use open, close or block"));
                continue;
            }
            let Some(full) = resolve_inside(&path, rel) else {
                errors.push(format!("sound {rel}: missing or unsafe path"));
                continue;
            };
            let ext = full.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
            if !matches!(ext.as_str(), "wav" | "mp3" | "ogg" | "m4a") {
                errors.push(format!("sound {rel}: use .wav, .mp3, .ogg or .m4a"));
                continue;
            }
            if fs::metadata(&full).map(|m| m.len()).unwrap_or(u64::MAX) > MAX_SOUND_BYTES {
                errors.push(format!("sound {rel}: over 512 KB"));
                continue;
            }
            if !sounds.contains(&key) {
                sounds.push(key);
            }
        }
        sounds.sort();
        entries.push(ModEntry {
            id: id.clone(),
            name: manifest.name.unwrap_or_else(|| folder.clone()),
            version: manifest.version.unwrap_or_else(|| "1.0.0".into()),
            description: manifest.description.unwrap_or_default(),
            author: manifest.author.unwrap_or_default(),
            enabled,
            has_css,
            has_js,
            css_bytes,
            js_bytes,
            matches,
            boosts,
            userscripts,
            sounds,
            folder,
            error: if errors.is_empty() { None } else { Some(errors.join("; ")) },
        });
    }
    entries
}

/// Public catalog for the Settings UI. Does not load full file contents.
pub fn catalog(settings: &Settings) -> ModCatalog {
    ModCatalog {
        dir: config::mods_dir().to_string_lossy().to_string(),
        mods: read_catalog_entries(settings),
        updated_at: now_secs(),
    }
}

/// Read one sound from an enabled mod as a data URL for the UI audio player.
pub fn mod_sound_data_url(settings: &Settings, mod_id: &str, event: &str) -> Result<String, String> {
    let key = event.trim().to_lowercase();
    if !matches!(key.as_str(), "open" | "close" | "block") {
        return Err("Unknown sound event.".into());
    }
    let wanted = safe_id(mod_id);
    if settings.disabled_mods.iter().any(|d| d == &wanted) {
        return Err("That mod is disabled.".into());
    }
    let root = config::mods_dir();
    let dirs = fs::read_dir(&root).map_err(|e| format!("Cannot read mods folder: {e}"))?;
    for entry in dirs.flatten() {
        let path = entry.path();
        let folder = entry.file_name().to_string_lossy().to_string();
        if !path.is_dir() || folder.starts_with('.') {
            continue;
        }
        if safe_id(&folder) != wanted {
            continue;
        }
        let manifest_path = resolve_inside(&path, "manifest.json").ok_or_else(|| "manifest.json is missing".to_string())?;
        let text = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
        let manifest: Manifest = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let rel = manifest.sounds.get(&key).ok_or_else(|| "No sound for that event.".to_string())?;
        let full = resolve_inside(&path, rel).ok_or_else(|| "Sound file is missing.".to_string())?;
        let size = fs::metadata(&full).map_err(|e| e.to_string())?.len();
        if size > MAX_SOUND_BYTES {
            return Err("Sound file is too large.".into());
        }
        let ext = full.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        let mime = match ext.as_str() {
            "wav" => "audio/wav",
            "mp3" => "audio/mpeg",
            "ogg" => "audio/ogg",
            "m4a" => "audio/mp4",
            _ => return Err("Unsupported sound format.".into()),
        };
        let bytes = fs::read(&full).map_err(|e| e.to_string())?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Ok(format!("data:{mime};base64,{encoded}"));
    }
    Err("Mod not found.".into())
}

fn esc_js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string())
}

#[allow(dead_code)]
fn json_array(items: &[String]) -> String {
    serde_json::to_string(items).unwrap_or_else(|_| "[]".to_string())
}

fn script_guard(code: &str, label: &str) -> String {
    let trimmed = code.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    format!("try {{\n{trimmed}\n}} catch (e) {{ console.error('[grid-mods] {label}', e); }}")
}

/// Build the document-start script for folder mods enabled for a specific page URL.
pub fn build_folder_mod_script(settings: &Settings, _page_url: &str) -> String {
    if !settings.folder_mods_enabled {
        return String::new();
    }
    let scanned = scan(settings);
    let mut payload_parts: Vec<String> = Vec::new();
    let mut match_vars = String::new();
    let mut js_parts = String::new();
    let mut boost_parts = String::new();
    let mut user_parts = String::new();

    for (idx, m) in scanned.mods.iter().enumerate() {
        let label = esc_js(&m.name);
        let regex_list: Vec<String> = m
            .matches
            .iter()
            .filter_map(|p| match_to_regex(p))
            .flat_map(|r| vec![esc_js(&r)])
            .collect();
        let boosts_json: Vec<String> = m
            .boosts
            .iter()
            .map(|b| {
                format!(
                    "{{\"domain\":{},\"css\":{},\"js\":{}}}",
                    esc_js(&b.domain),
                    esc_js(&b.css),
                    esc_js(&b.js)
                )
            })
            .collect();
        payload_parts.push(format!(
            "{{\"id\":{},\"name\":{},\"matches\":[{}],\"css\":{},\"boosts\":[{}]}}",
            esc_js(&m.id),
            label,
            regex_list.join(","),
            esc_js(&m.css),
            boosts_json.join(",")
        ));
        match_vars.push_str(&format!(
            "var mod{idx} = MODS[{idx}];\n  if (matchAny(mod{idx}.matches)) {{\n"
        ));
        if !m.css.is_empty() {
            match_vars.push_str(&format!(
                "    addCss({}, mod{idx}.id + '-css', mod{idx}.css);\n",
                esc_js(&m.id)
            ));
        }
        match_vars.push_str("  }\n");
        // Site boosts are domain-scoped regardless of `matches`.
        for b in &m.boosts {
            let dom = esc_js(&b.domain);
            if !b.css.is_empty() {
                boost_parts.push_str(&format!(
                    "if (domainMatch({dom})) addCss({}, {}-boost-{}, {});\n",
                    esc_js(&m.id),
                    esc_js(&m.id),
                    esc_js(&b.domain),
                    esc_js(&b.css)
                ));
            }
            if !b.js.is_empty() {
                boost_parts.push_str(&format!(
                    "if (domainMatch({dom})) {{\n{}\n}}\n",
                    script_guard(&b.js, &format!("{} boost {}", m.name, b.domain))
                ));
            }
        }
        if !m.js.is_empty() {
            js_parts.push_str(&format!(
                "if (matchAny(mod{idx}.matches)) {{\n  var m = mod{idx};\n{}\n}}\n",
                script_guard(&m.js, &m.name)
            ));
        }
        for u in &m.userscripts {
            let umatches: Vec<String> = u
                .matches
                .iter()
                .filter_map(|p| match_to_regex(p))
                .map(|r| esc_js(&r))
                .collect();
            let runner = format!(
                "if (matchAny([{}])) {{\n{}\n}}",
                umatches.join(","),
                script_guard(&u.code, &u.name)
            );
            if u.run_at == "document-start" {
                user_parts.push_str(&format!("{runner}\n"));
            } else {
                user_parts.push_str(&format!(
                    "(function(){{ var run = function(){{ {runner} }}; if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, {{ once: true }}); else run(); }})();\n"
                ));
            }
        }
    }

    if payload_parts.is_empty() {
        return String::new();
    }

    format!(
        r#"(function(){{
  if (window.__gridFolderModsInstalled) return;
  window.__gridFolderModsInstalled = true;
  var PAGE_URL = location.href;
  var PAGE_HOST = String(location.hostname || '').toLowerCase();
  var MODS = [{payloads}];
  function matchAny(list) {{
    for (var i = 0; i < list.length; i++) {{
      try {{ if (new RegExp(list[i]).test(PAGE_URL)) return true; }} catch (e) {{}}
    }}
    return false;
  }}
  function domainMatch(domain) {{
    var d = String(domain || '').toLowerCase().replace(/^\*\./, '');
    if (!d) return false;
    if (d.indexOf('*') >= 0) {{
      var re = new RegExp('^' + d.split('*').map(function(p){{ return p.replace(/[.*+?^${{}}()|[\]\\]/g, '\\$&'); }}).join('.*') + '$');
      return re.test(PAGE_HOST);
    }}
    return PAGE_HOST === d || PAGE_HOST.slice(-d.length - 1) === '.' + d;
  }}
  function addCss(modId, key, css) {{
    if (!css) return;
    try {{
      var el = document.getElementById('grid-mod-' + key);
      if (!el) {{
        el = document.createElement('style');
        el.id = 'grid-mod-' + key;
        el.setAttribute('data-grid-mod', modId);
        (document.head || document.documentElement).appendChild(el);
      }}
      el.textContent = css;
    }} catch (e) {{}}
  }}
  {match_vars}
  {boost_parts}
  {js_parts}
  {user_parts}
}})();"#,
        payloads = payload_parts.join(",")
    )
}

/// Runtime script for open webviews: refreshes folder-mod CSS styles and legacy mods CSS/JS.
/// JS mods and userscripts run on the next document load so they do not double-execute mid-session.
pub fn build_runtime_script(settings: &Settings, legacy: &Mods) -> String {
    let legacy_script = build_runtime_mods_script(legacy);
    if !settings.folder_mods_enabled {
        return format!(
            "{legacy_script}\n(function(){{ try {{ document.querySelectorAll('[data-grid-mod]').forEach(function(n){{ n.remove(); }}); }} catch (e) {{}} }})();"
        );
    }
    let mut css_inject = String::new();
    let scanned = scan(settings);
    for m in &scanned.mods {
        let id = esc_js(&m.id);
        let label = esc_js(&m.name);
        let regexes: Vec<String> = m
            .matches
            .iter()
            .filter_map(|p| match_to_regex(p))
            .map(|r| esc_js(&r))
            .collect();
        let boosts: Vec<String> = m
            .boosts
            .iter()
            .filter(|b| !b.css.is_empty())
            .map(|b| format!("{{\"domain\":{},\"css\":{}}}", esc_js(&b.domain), esc_js(&b.css)))
            .collect();
        css_inject.push_str(&format!(
            "({{id:{id},name:{label},matches:[{}],css:{},boosts:[{}]}}),",
            regexes.join(","),
            esc_js(&m.css),
            boosts.join(",")
        ));
    }
    format!(
        r#"{legacy_script}
(function(){{
  var PAGE_URL = location.href;
  var PAGE_HOST = String(location.hostname || '').toLowerCase();
  var MODS = [{css_inject}];
  function matchAny(list) {{ for (var i = 0; i < list.length; i++) {{ try {{ if (new RegExp(list[i]).test(PAGE_URL)) return true; }} catch (e) {{}} }} return false; }}
  function domainMatch(domain) {{
    var d = String(domain || '').toLowerCase().replace(/^\*\./, '');
    return d && (PAGE_HOST === d || PAGE_HOST.slice(-d.length - 1) === '.' + d);
  }}
  try {{ document.querySelectorAll('[data-grid-mod]').forEach(function(n){{ n.remove(); }}); }} catch (e) {{}}
  function put(key, modId, css) {{
    if (!css) return;
    var el = document.createElement('style');
    el.id = 'grid-mod-' + key;
    el.setAttribute('data-grid-mod', modId);
    el.textContent = css;
    (document.head || document.documentElement).appendChild(el);
  }}
  for (var i = 0; i < MODS.length; i++) {{
    var m = MODS[i];
    if (matchAny(m.matches)) put(m.id + '-css', m.id, m.css);
    for (var j = 0; j < m.boosts.length; j++) {{
      if (domainMatch(m.boosts[j].domain)) put(m.id + '-boost-' + m.boosts[j].domain, m.id, m.boosts[j].css);
    }}
  }}
}})();"#
    )
}

/// Combined document-start mods script: legacy ~/.grid/mods.css + mods.js plus folder mods for this URL.
pub fn build_init_mods_script_for(settings: &Settings, mods: &Mods, page_url: &str) -> String {
    let mut out = build_init_mods_script(mods);
    let folder = build_folder_mod_script(settings, page_url);
    if !folder.is_empty() {
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(&folder);
    }
    out
}

/// Hash over mod files and manifests used by the hot-reload watcher.
pub fn mods_fingerprint() -> u64 {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    let stamp = |path: &Path, h: &mut DefaultHasher| {
        if let Ok(meta) = fs::metadata(path) {
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            path.to_string_lossy().hash(h);
            meta.len().hash(h);
            modified.hash(h);
        }
    };
    stamp(&config::mods_css_path(), &mut h);
    stamp(&config::mods_js_path(), &mut h);
    let root = config::mods_dir();
    walk_stamp(&root, &mut h, 0);
    h.finish()
}

fn walk_stamp(dir: &Path, h: &mut std::collections::hash_map::DefaultHasher, depth: usize) {
    use std::hash::Hash;
    if depth > 3 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            path.to_string_lossy().hash(h);
            walk_stamp(&path, h, depth + 1);
        } else if let Ok(meta) = fs::metadata(&path) {
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            path.to_string_lossy().hash(h);
            meta.len().hash(h);
            modified.hash(h);
        }
    }
}

/* ------------------------------------------------------------------ */
/* Legacy editors: ~/.grid/mods.css + mods.js                          */
/* ------------------------------------------------------------------ */

/// Script evaluated into existing webviews when the legacy mods editors change.
pub fn build_runtime_mods_script(mods: &Mods) -> String {
    let css_json = serde_json::to_string(&mods.css).unwrap_or_else(|_| "\"\"".to_string());
    let js = mods.js.trim();
    let js_wrapped = if js.is_empty() {
        String::new()
    } else {
        format!("try {{ {js}\n }} catch (e) {{ console.error('[grid-mods]', e); }}")
    };
    format!(
        r#"(function(){{
  try {{
    var style = document.getElementById('grid-mods-css');
    if (!style) {{ style = document.createElement('style'); style.id = 'grid-mods-css'; (document.head || document.documentElement).appendChild(style); }}
    style.textContent = {css_json};
  }} catch (e) {{}}
}})();
{js_wrapped}"#
    )
}

/// Init script pieces for legacy CSS + JS mods applied to new documents.
pub fn build_init_mods_script(mods: &Mods) -> String {
    let css_json = serde_json::to_string(&mods.css).unwrap_or_else(|_| "\"\"".to_string());
    let js = mods.js.trim();
    if mods.css.is_empty() && js.is_empty() {
        return String::new();
    }
    format!(
        r#"(function(){{
  var css = {css_json};
  if (css) {{
    var inject = function() {{
      try {{
        var style = document.createElement('style');
        style.id = 'grid-mods-css';
        style.textContent = css;
        (document.head || document.documentElement).appendChild(style);
      }} catch (e) {{}}
    }};
    if (document.head) inject(); else {{
      var tries = 0;
      var timer = setInterval(function() {{ tries++; if (document.head || tries > 400) {{ clearInterval(timer); inject(); }} }}, 10);
    }}
  }}
}})();
try {{
{js}
}} catch (e) {{ console.error('[grid-mods]', e); }}
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_css_for_runtime_injection() {
        let mods = Mods { css: "body{background:\"red\"}".into(), js: String::new() };
        let script = build_runtime_mods_script(&mods);
        assert!(script.contains(r#"style.textContent = "body{background:\"red\"}";"#));
    }

    #[test]
    fn converts_match_patterns_to_regex() {
        assert_eq!(match_to_regex("https://*about:sanitized*").as_deref(), Some("^https://.*about:sanitized.*$"));
        assert_eq!(match_to_regex("*://*.example.com/*").as_deref(), Some("^https?://.*\\.example\\.com/.*$"));
        assert_eq!(match_to_regex("<all_urls>").as_deref(), Some("^https?://.*$"));
        assert_eq!(match_to_regex("youtube.com").as_deref(), Some("^https?://youtube\\.com$"));
        assert!(match_to_regex("ftp://example.com/*").is_none());
    }

    #[test]
    fn parses_userscript_metadata() {
        let code = "// ==UserScript==\n// @name Focus Mode\n// @version 1.2\n// @match https://example.com/*\n// @run-at document-start\n// ==/UserScript==\nconsole.log('hi');";
        let (name, _desc, version, matches, run_at) = parse_userscript_meta(code);
        assert_eq!(name, "Focus Mode");
        assert_eq!(version, "1.2");
        assert_eq!(matches, vec!["https://example.com/*"]);
        assert_eq!(run_at, "document-start");
    }

    #[test]
    fn rejects_unsafe_relative_paths() {
        let dir = std::env::temp_dir().join("grid-mods-test-dir");
        let _ = fs::create_dir_all(&dir);
        let _ = fs::write(dir.join("ok.css"), "body{}");
        assert!(resolve_inside(&dir, "ok.css").is_some());
        assert!(resolve_inside(&dir, "../Cargo.toml").is_none());
        assert!(resolve_inside(&dir, "C:/Windows/win.ini").is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn folder_mod_script_includes_css_boost_and_userscript() {
        let root = config::mods_dir();
        let folder = root.join("unit-test-mod");
        let _ = fs::create_dir_all(&folder);
        let _ = fs::write(
            folder.join("manifest.json"),
            r#"{
              "name": "Unit Test Mod",
              "css": "theme.css",
              "matches": ["https://example.com/*"],
              "boosts": [{"domain": "youtube.com", "css": "yt.css"}],
              "userscripts": ["focus.user.js"],
              "sounds": {"open": "click.wav"}
            }"#,
        );
        let _ = fs::write(folder.join("theme.css"), ":root{--bg-base:#000}");
        let _ = fs::write(folder.join("yt.css"), "#shorts{display:none!important}");
        let _ = fs::write(
            folder.join("focus.user.js"),
            "// ==UserScript==\n// @name Focus\n// @match https://example.com/*\n// ==/UserScript==\nwindow.__focus = true;",
        );
        let _ = fs::write(folder.join("click.wav"), b"RIFF0000WAVEfmt ");
        let settings = Settings { folder_mods_enabled: true, ..Settings::default() };
        let script = build_folder_mod_script(&settings, "https://example.com/article");
        assert!(script.contains("--bg-base:#000"));
        assert!(script.contains("yt.css") || script.contains("#shorts{display:none"));
        assert!(script.contains("window.__focus = true"));
        assert!(script.contains("\"open\""));

        let cat = catalog(&settings);
        let entry = cat.mods.iter().find(|m| m.id == "unit-test-mod").expect("mod listed");
        assert_eq!(entry.name, "Unit Test Mod");
        assert!(entry.has_css);
        assert_eq!(entry.boosts.len(), 1);
        assert_eq!(entry.userscripts.len(), 1);
        assert_eq!(entry.sounds, vec!["open"]);
        assert!(entry.error.is_none());
        assert!(mod_sound_data_url(&settings, "unit-test-mod", "open").unwrap().starts_with("data:audio/wav;base64,"));

        let disabled = Settings { folder_mods_enabled: true, disabled_mods: vec!["unit-test-mod".into()], ..Settings::default() };
        assert!(build_folder_mod_script(&disabled, "https://example.com/").is_empty());
        let off = Settings { folder_mods_enabled: false, ..Settings::default() };
        assert!(build_folder_mod_script(&off, "https://example.com/").is_empty());
        let _ = fs::remove_dir_all(&folder);
    }
}
