use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsItem {
    pub id: String,
    pub title: String,
    pub link: String,
    pub source: String,
    pub published: String,
    pub summary: String,
    pub feed: String,
}

struct FeedDef {
    key: &'static str,
    name: &'static str,
    url: &'static str,
}

/// Starter channels (editable from Settings -> News & Reader).
const FEEDS: [FeedDef; 7] = [
    FeedDef { key: "twir", name: "This Week in Rust", url: "https://this-week-in-rust.org/rss.xml" },
    FeedDef { key: "lobsters", name: "Lobste.rs", url: "https://lobste.rs/rss" },
    FeedDef { key: "hn", name: "Hacker News", url: "https://hnrss.org/frontpage" },
    FeedDef { key: "rust", name: "Rust Blog", url: "https://blog.rust-lang.org/feed.xml" },
    FeedDef { key: "ars", name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index" },
    FeedDef { key: "bleeping", name: "BleepingComputer", url: "https://www.bleepingcomputer.com/feed/" },
    FeedDef { key: "verge", name: "The Verge", url: "https://www.theverge.com/rss/index.xml" },
];

#[allow(dead_code)]
pub fn feed_catalog() -> Vec<(String, String, String)> {
    FEEDS
        .iter()
        .map(|f| (f.key.to_string(), f.name.to_string(), f.url.to_string()))
        .collect()
}

fn find_builtin(key: &str) -> Option<&'static FeedDef> {
    FEEDS.iter().find(|f| f.key == key)
}

#[derive(Default)]
struct Partial {
    title: String,
    link: String,
    id: String,
    summary: String,
    published: String,
}

fn attr(e: &BytesStart, key: &[u8]) -> Option<String> {
    e.attributes().flatten().find_map(|a| {
        if a.key.local_name().as_ref() == key {
            Some(String::from_utf8_lossy(a.value.as_ref()).to_string())
        } else {
            None
        }
    })
}

fn rel_is_alternate(e: &BytesStart) -> bool {
    match attr(e, b"rel") {
        Some(r) => r.eq_ignore_ascii_case("alternate") || r.is_empty(),
        None => true,
    }
}

fn decode_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        rest = &rest[pos..];
        let Some(end) = rest.find(';') else {
            out.push_str(rest);
            return out;
        };
        let entity = &rest[1..end];
        let decoded: Option<String> = match entity {
            "amp" => Some("&".into()),
            "lt" => Some("<".into()),
            "gt" => Some(">".into()),
            "quot" => Some("\"".into()),
            "apos" => Some("'".into()),
            "nbsp" => Some(" ".into()),
            "mdash" => Some("—".into()),
            "ndash" => Some("–".into()),
            "hellip" => Some("…".into()),
            "rsquo" => Some("’".into()),
            "lsquo" => Some("‘".into()),
            "ldquo" => Some("“".into()),
            "rdquo" => Some("”".into()),
            e if e.starts_with("#x") || e.starts_with("#X") => u32::from_str_radix(&e[2..], 16)
                .ok()
                .and_then(char::from_u32)
                .map(|c| c.to_string()),
            e if e.starts_with('#') => e[1..].parse::<u32>().ok().and_then(char::from_u32).map(|c| c.to_string()),
            _ => None,
        };
        if let Some(d) = decoded {
            out.push_str(&d);
        } else {
            out.push('&');
            out.push_str(entity);
            out.push(';');
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

fn strip_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len().min(320));
    let mut in_tag = false;
    let mut last_space = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if in_tag => {}
            c if c.is_whitespace() => {
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            c => {
                out.push(c);
                last_space = false;
            }
        }
    }
    let decoded = decode_entities(&out);
    let trimmed = decoded.trim();
    if trimmed.chars().count() > 280 {
        let mut short: String = trimmed.chars().take(277).collect();
        short.push_str("...");
        short
    } else {
        trimmed.to_string()
    }
}

fn clean_url(raw: &str) -> String {
    let t = raw.trim();
    if t.starts_with("https://") || t.starts_with("http://") {
        t.to_string()
    } else {
        String::new()
    }
}

/// Parse an RSS 2.0, RSS 1.0 (RDF) or Atom feed with quick-xml.
pub fn parse_feed(xml: &str, feed_key: &str, source: &str) -> Vec<NewsItem> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut items: Vec<NewsItem> = Vec::new();
    let mut in_item = false;
    let mut is_atom = false;
    let mut current_tag: Option<Vec<u8>> = None;
    let mut text_buf = String::new();
    let mut cur = Partial::default();

    let finish = |cur: &mut Partial, items: &mut Vec<NewsItem>, index: usize, is_atom: bool| {
        let link = if !cur.link.is_empty() {
            clean_url(&cur.link)
        } else if is_atom && !cur.id.is_empty() {
            clean_url(&cur.id)
        } else {
            String::new()
        };
        let title = strip_html(&cur.title);
        if title.is_empty() || link.is_empty() {
            *cur = Partial::default();
            return;
        }
        let published = cur.published.trim().to_string();
        let summary = strip_html(&cur.summary);
        items.push(NewsItem {
            id: format!("{feed_key}-{}", items.len().max(index)),
            title,
            link,
            source: source.to_string(),
            published,
            summary,
            feed: feed_key.to_string(),
        });
        *cur = Partial::default();
    };

    let mut index = 0usize;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name().as_ref().to_vec();
                if name == b"item" {
                    in_item = true;
                    is_atom = false;
                    cur = Partial::default();
                } else if name == b"entry" {
                    in_item = true;
                    is_atom = true;
                    cur = Partial::default();
                } else if in_item {
                    if name == b"link" && is_atom {
                        if rel_is_alternate(&e) {
                            if let Some(href) = attr(&e, b"href") {
                                if cur.link.is_empty() {
                                    cur.link = href;
                                }
                            }
                        }
                    } else if matches!(
                        name.as_slice(),
                        b"title"
                            | b"link"
                            | b"id"
                            | b"description"
                            | b"content"
                            | b"encoded"
                            | b"summary"
                            | b"pubDate"
                            | b"published"
                            | b"updated"
                            | b"guid"
                            | b"date"
                    ) {
                        current_tag = Some(name);
                        text_buf.clear();
                    } else if name == b"link" {
                        current_tag = Some(name);
                        text_buf.clear();
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                if in_item && e.local_name().as_ref() == b"link" {
                    if let Some(href) = attr(&e, b"href") {
                        if cur.link.is_empty() && (is_atom == rel_is_alternate(&e) || !is_atom) {
                            cur.link = href;
                        }
                    }
                } else if in_item && e.local_name().as_ref() == b"enclosure" {
                    // Ignore podcast/media enclosures: they are not article links.
                }
            }
            Ok(Event::Text(e)) => {
                if in_item && current_tag.is_some() {
                    match e.unescape() {
                        Ok(t) => text_buf.push_str(&t),
                        Err(_) => text_buf.push_str(&String::from_utf8_lossy(e.as_ref())),
                    }
                }
            }
            Ok(Event::CData(e)) => {
                if in_item && current_tag.is_some() {
                    text_buf.push_str(&String::from_utf8_lossy(e.as_ref()));
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name().as_ref().to_vec();
                if name == b"item" || name == b"entry" {
                    if in_item {
                        finish(&mut cur, &mut items, index, is_atom);
                        index += 1;
                    }
                    in_item = false;
                    current_tag = None;
                    text_buf.clear();
                } else if in_item {
                    if let Some(tag) = current_tag.clone() {
                        let local = tag.rsplit(|b| *b == b':').next().unwrap_or(&tag).to_vec();
                        if name == local || name == tag {
                            let text = text_buf.trim().to_string();
                            match local.as_slice() {
                                b"title" => {
                                    if cur.title.is_empty() {
                                        cur.title = text;
                                    }
                                }
                                b"link" => {
                                    if cur.link.is_empty() {
                                        cur.link = text;
                                    }
                                }
                                b"id" | b"guid" => {
                                    if cur.id.is_empty() {
                                        cur.id = text;
                                    }
                                }
                                b"description" | b"content" | b"encoded" | b"summary" => {
                                    if cur.summary.is_empty() {
                                        cur.summary = text;
                                    }
                                }
                                b"pubDate" | b"published" | b"updated" | b"date" => {
                                    if cur.published.is_empty() {
                                        cur.published = text;
                                    }
                                }
                                _ => {}
                            }
                            current_tag = None;
                            text_buf.clear();
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        if items.len() >= 40 {
            break;
        }
    }
    // RSS 1.0/RDF uses item outside channel with a `link` element; the loop above covers it.
    // De-duplicate URLs while keeping order.
    let mut seen = std::collections::HashSet::new();
    items.retain(|i| seen.insert(i.link.clone()));
    items
}

/// Parse a JSON Feed 1.0/1.1 document.
pub fn parse_json_feed(text: &str, feed_key: &str, source: &str) -> Result<Vec<NewsItem>, String> {
    let v: serde_json::Value = serde_json::from_str(text).map_err(|e| format!("Invalid JSON feed: {e}"))?;
    let title = v.get("title").and_then(|t| t.as_str()).unwrap_or(source).to_string();
    let items = v
        .get("items")
        .and_then(|i| i.as_array())
        .ok_or_else(|| "JSON feed has no items array.".to_string())?;
    let mut out = Vec::new();
    for (idx, item) in items.iter().enumerate().take(40) {
        let link = item
            .get("url")
            .or_else(|| item.get("external_url"))
            .and_then(|u| u.as_str())
            .map(clean_url)
            .unwrap_or_default();
        if link.is_empty() {
            continue;
        }
        let item_title = item.get("title").and_then(|t| t.as_str()).unwrap_or("Untitled").trim().to_string();
        let summary = item
            .get("summary")
            .and_then(|s| s.as_str())
            .or_else(|| item.get("content_text").and_then(|s| s.as_str()))
            .or_else(|| item.get("content_html").and_then(|s| s.as_str()))
            .map(strip_html)
            .unwrap_or_default();
        let published = item
            .get("date_published")
            .or_else(|| item.get("date_modified"))
            .and_then(|d| d.as_str())
            .unwrap_or("")
            .to_string();
        out.push(NewsItem {
            id: format!("{feed_key}-{idx}"),
            title: item_title,
            link,
            source: title.clone(),
            published,
            summary,
            feed: feed_key.to_string(),
        });
    }
    if out.is_empty() {
        return Err(format!("{title} returned no readable items."));
    }
    Ok(out)
}

fn parse_feed_document(text: &str, feed_key: &str, source: &str) -> Result<Vec<NewsItem>, String> {
    let trimmed = text.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with('{') {
        return parse_json_feed(trimmed, feed_key, source);
    }
    let lower_head: String = trimmed.chars().take(800).collect::<String>().to_lowercase();
    if !(lower_head.contains("<rss") || lower_head.contains("<feed") || lower_head.contains("<rdf:rdf")) {
        return Err("The address did not return an RSS, Atom or JSON feed.".into());
    }
    let items = parse_feed(text, feed_key, source);
    if items.is_empty() {
        return Err(format!("{source} returned no readable items."));
    }
    Ok(items)
}

/* ------------------------------------------------------------------ */
/* Custom feed URL resolution                                          */
/* ------------------------------------------------------------------ */

fn host_of(url: &url::Url) -> String {
    url.host_str().unwrap_or("").trim_start_matches("www.").to_lowercase()
}

fn short_feed_key(raw: &str) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    raw.hash(&mut h);
    format!("custom-{:x}", h.finish() & 0xffff_ffff)
}

/// Convert a YouTube channel URL (or feed URL) to its videos.xml feed URL.
pub fn youtube_feed_url(url: &url::Url) -> Option<String> {
    let host = host_of(url);
    if host.contains("youtube.com") && url.path().starts_with("/feeds/videos.xml") {
        return Some(url.to_string());
    }
    if host != "youtube.com" && host != "m.youtube.com" && host != "youtu.be" {
        return None;
    }
    let owned_segments: Vec<String> = url
        .path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).map(|p| p.to_string()).collect())
        .unwrap_or_default();
    let segments: Vec<&str> = owned_segments.iter().map(|s| s.as_str()).collect();
    if segments.is_empty() {
        return None;
    }
    match segments[0] {
        "channel" if segments.len() >= 2 => Some(format!(
            "https://www.youtube.com/feeds/videos.xml?channel_id={}",
            segments[1]
        )),
        // @handle, /c/name, /user/name need the channel page to read the channel id.
        _ => None,
    }
}

/// Convert a reddit.com URL to a .rss feed URL.
pub fn reddit_feed_url(url: &url::Url) -> Option<String> {
    let host = host_of(url);
    if host != "reddit.com" && !host.ends_with(".reddit.com") && host != "redd.it" {
        return None;
    }
    let path = url.path().trim_end_matches('/');
    if path.is_empty() || path == "/" {
        return Some("https://www.reddit.com/.rss".into());
    }
    let clean = path.trim_end_matches(".rss");
    let segments: Vec<&str> = clean.split('/').filter(|s| !s.is_empty()).collect();
    match segments.as_slice() {
        ["r", sub] | ["r", sub, _] if sub.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') => {
            Some(format!("https://www.reddit.com/r/{sub}/.rss"))
        }
        ["u", user] | ["user", user] if user.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') => {
            Some(format!("https://www.reddit.com/user/{user}/.rss"))
        }
        ["r", sub] if sub.is_empty() => None,
        _ => None,
    }
}

fn looks_like_feed(text: &str) -> bool {
    let head: String = text.trim_start_matches('\u{feff}').trim_start().chars().take(600).collect::<String>().to_lowercase();
    head.starts_with("<?xml") && (head.contains("<rss") || head.contains("<feed") || head.contains("<rdf:rdf"))
        || head.starts_with("<rss")
        || head.starts_with("<feed")
        || head.starts_with("<rdf:rdf")
        || (head.starts_with('{') && (head.contains("\"version\"") && head.contains("jsonfeed") || head.contains("\"items\"")))
}

fn parse_tag_attrs(tag: &str) -> Vec<(String, String)> {
    let mut attrs = Vec::new();
    let bytes = tag.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && !bytes[i].is_ascii_alphabetic() {
            i += 1;
        }
        let key_start = i;
        while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'-' || bytes[i] == b':') {
            i += 1;
        }
        if i == key_start {
            break;
        }
        let key = tag[key_start..i].to_lowercase();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            continue;
        }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let quote = bytes[i];
        if quote == b'"' || quote == b'\'' {
            i += 1;
            let val_start = i;
            while i < bytes.len() && bytes[i] != quote {
                i += 1;
            }
            attrs.push((key, decode_entities(&tag[val_start..i.min(tag.len())])));
            i += 1;
        }
    }
    attrs
}

/// Find a feed `<link rel="alternate" ...>` in an HTML document and resolve it against `base`.
pub fn discover_feed_link(html: &str, base: &url::Url) -> Option<String> {
    let lower = html.to_lowercase();
    let mut search_from = 0usize;
    let mut checked = 0usize;
    while let Some(rel_pos) = lower[search_from..].find("<link") {
        let start = search_from + rel_pos;
        let Some(end_rel) = lower[start..].find('>') else {
            break;
        };
        let end = start + end_rel;
        let tag = &html[start..end];
        let attrs = parse_tag_attrs(tag);
        let get = |name: &str| attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone());
        let ty = get("type").unwrap_or_default().to_lowercase();
        let rel = get("rel").unwrap_or_default().to_lowercase();
        let is_alt = rel.split_whitespace().any(|r| r == "alternate" || r == "feed");
        let is_feed_type = ty.contains("rss")
            || ty.contains("atom")
            || ty.contains("feed+json")
            || ty.contains("application/json");
        if let Some(href) = get("href") {
            let h = href.trim();
            if (is_alt && is_feed_type) || h.to_lowercase().ends_with(".rss") || h.to_lowercase().ends_with("/rss.xml") {
                if let Ok(resolved) = base.join(h) {
                    if matches!(resolved.scheme(), "http" | "https") {
                        return Some(resolved.to_string());
                    }
                }
            }
        }
        search_from = end + 1;
        checked += 1;
        if checked > 80 {
            break;
        }
    }
    None
}

/// Extract a YouTube channel id from channel page HTML.
pub fn youtube_channel_id_from_html(html: &str) -> Option<String> {
    for needle in ["\"channelId\":\"", "\"externalId\":\"", "channel_id=", "\"browseId\":\"UC"] {
        if let Some(pos) = html.find(needle) {
            let rest = &html[pos + needle.len()..];
            let id: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
            if id.starts_with("UC") && id.len() >= 20 {
                return Some(id.chars().take(24).collect());
            }
        }
    }
    None
}

fn source_for_custom(url: &url::Url) -> String {
    let host = host_of(url);
    let path = url.path();
    if host.ends_with("reddit.com") {
        let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
        if segs.len() >= 2 && (segs[0] == "r" || segs[0] == "u" || segs[0] == "user") {
            return format!("reddit.com/{}", segs[1]);
        }
        return "Reddit".into();
    }
    if host.contains("youtube.com") {
        return "YouTube".into();
    }
    host
}

fn feed_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(18))
        .redirect(reqwest::redirect::Policy::limited(8))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Grid/0.1")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))
}

async fn get_text(client: &reqwest::Client, url: &str, accept: &str) -> Result<String, String> {
    let resp = client
        .get(url)
        .header("Accept", accept)
        .send()
        .await
        .map_err(|e| format!("Could not load {url}: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("{url} returned HTTP {}", resp.status().as_u16()));
    }
    if let Some(len) = resp.content_length() {
        if len > 8 * 1024 * 1024 {
            return Err("Feed is larger than 8 MB.".into());
        }
    }
    let text = resp.text().await.map_err(|e| format!("Could not read feed: {e}"))?;
    if text.len() > 8 * 1024 * 1024 {
        return Err("Feed is larger than 8 MB.".into());
    }
    Ok(text)
}

/// Resolve any user-pasted URL: YouTube channel, subreddit, blog, direct feed or JSON feed.
pub async fn resolve_custom_feed(raw: &str) -> Result<(String, String, String, String), String> {
    let client = feed_client()?;
    let raw_trim = raw.trim();
    let with_scheme = if raw_trim.contains("://") {
        raw_trim.to_string()
    } else {
        format!("https://{raw_trim}")
    };
    let parsed = url::Url::parse(&with_scheme).map_err(|_| "That feed address is not a valid URL.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only http and https feed addresses are supported.".into());
    }
    let feed_key = short_feed_key(parsed.as_str());
    let feed_accept = "application/rss+xml, application/atom+xml, application/feed+json, application/json, application/xml, text/xml, */*";

    // 1. Direct feed URLs (including YouTube videos.xml).
    let lower_path = parsed.path().to_lowercase();
    let direct_guess = lower_path.ends_with(".xml")
        || lower_path.ends_with(".rss")
        || lower_path.ends_with(".atom")
        || lower_path.ends_with("/feed")
        || lower_path.ends_with("/feed/")
        || lower_path.ends_with("/rss")
        || lower_path.ends_with(".json")
        || lower_path.contains("/feeds/");
    if direct_guess {
        let text = get_text(&client, parsed.as_str(), feed_accept).await?;
        if looks_like_feed(&text) {
            let source = source_for_custom(&parsed);
            let items = parse_feed_document(&text, &feed_key, &source)?;
            return Ok((feed_key, source, parsed.to_string(), serde_json::to_string(&items).unwrap_or_default()));
        }
    }

    // 2. Reddit URLs map directly to .rss.
    if let Some(rss) = reddit_feed_url(&parsed) {
        let text = get_text(&client, &rss, feed_accept).await?;
        let source = source_for_custom(&parsed);
        let items = parse_feed_document(&text, &feed_key, &source)?;
        return Ok((feed_key, source, rss, serde_json::to_string(&items).unwrap_or_default()));
    }

    let host = host_of(&parsed);

    // 3. YouTube: /channel/ID maps directly; @handle and /c//user need one page fetch.
    if host.contains("youtube.com") || host == "youtu.be" {
        if let Some(feed_url) = youtube_feed_url(&parsed) {
            let text = get_text(&client, &feed_url, feed_accept).await?;
            let items = parse_feed_document(&text, &feed_key, "YouTube")?;
            return Ok((feed_key, "YouTube".into(), feed_url, serde_json::to_string(&items).unwrap_or_default()));
        }
        let page = get_text(&client, parsed.as_str(), "text/html,application/xhtml+xml").await?;
        let channel_id = youtube_channel_id_from_html(&page).ok_or_else(|| {
            "Could not find a YouTube channel id on that page. Use a /channel/UC… URL or the channel's videos.xml feed.".to_string()
        })?;
        let feed_url = format!("https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}");
        let text = get_text(&client, &feed_url, feed_accept).await?;
        let items = parse_feed_document(&text, &feed_key, "YouTube")?;
        return Ok((feed_key, "YouTube".into(), feed_url, serde_json::to_string(&items).unwrap_or_default()));
    }

    // 4. Try the URL directly as a feed first.
    let head = get_text(&client, parsed.as_str(), feed_accept).await?;
    if looks_like_feed(&head) {
        let source = source_for_custom(&parsed);
        let items = parse_feed_document(&head, &feed_key, &source)?;
        return Ok((feed_key, source, parsed.to_string(), serde_json::to_string(&items).unwrap_or_default()));
    }

    // 5. HTML blog: autodiscover the feed, then probe common feed paths.
    let mut candidates: Vec<String> = Vec::new();
    if let Some(link) = discover_feed_link(&head, &parsed) {
        candidates.push(link);
    }
    let origin = format!("{}://{}", parsed.scheme(), parsed.host_str().unwrap_or(""));
    for path in ["/feed", "/feed.xml", "/rss.xml", "/atom.xml", "/index.xml", "/rss", "/feed.json", "/rss/"] {
        let candidate = format!("{origin}{path}");
        if !candidates.contains(&candidate) {
            candidates.push(candidate);
        }
    }
    let mut last_err = String::new();
    for candidate in candidates {
        if candidate == parsed.to_string() {
            continue;
        }
        match get_text(&client, &candidate, feed_accept).await {
            Ok(text) if looks_like_feed(&text) => {
                let source = source_for_custom(&parsed);
                let key = short_feed_key(parsed.as_str());
                match parse_feed_document(&text, &key, &source) {
                    Ok(items) => {
                        return Ok((key, source, candidate, serde_json::to_string(&items).unwrap_or_default()));
                    }
                    Err(e) => last_err = e,
                }
            }
            Ok(_) => {}
            Err(e) => last_err = e,
        }
    }
    Err(format!(
        "No RSS, Atom or JSON feed found at {}. Try the direct feed URL. {}",
        parsed,
        if last_err.is_empty() { String::new() } else { format!("({last_err})") }
    ))
}

/// Resolve a custom URL and return the JSON-serialized items for the frontend.
/// `feed` may be a builtin key ("hn", "twir", ...) or any custom URL/channel/subreddit.
pub async fn fetch_news(feed: &str) -> Result<Vec<NewsItem>, String> {
    let key = feed.trim();
    if let Some(def) = find_builtin(key) {
        let client = feed_client()?;
        let text = get_text(
            &client,
            def.url,
            "application/rss+xml, application/atom+xml, application/feed+json, application/json, application/xml, text/xml, */*",
        )
        .await
        .map_err(|e| format!("Could not load {}: {e}", def.name))?;
        return parse_feed_document(&text, def.key, def.name);
    }
    let (_, _, _, items_json) = resolve_custom_feed(key).await?;
    serde_json::from_str(&items_json).map_err(|e| format!("Could not decode feed items: {e}"))
}

/* ------------------------------------------------------------------ */
/* Reader Mode                                                         */
/* ------------------------------------------------------------------ */

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderArticle {
    pub url: String,
    pub resolved_url: String,
    pub title: String,
    pub site: String,
    pub byline: String,
    pub published: String,
    pub excerpt: String,
    pub content_html: String,
    pub word_count: usize,
    pub reading_minutes: usize,
}

fn find_tag_end(html: &str, start: usize) -> Option<usize> {
    let bytes = html.as_bytes();
    let mut i = start;
    let mut quote: u8 = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if quote != 0 {
            if b == quote {
                quote = 0;
            }
        } else if b == b'"' || b == b'\'' {
            quote = b;
        } else if b == b'>' {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn meta_content(html: &str, key: &str, value: &str) -> String {
    let lower = html.to_lowercase();
    let mut from = 0usize;
    while let Some(pos) = lower[from..].find("<meta") {
        let start = from + pos;
        let Some(end) = find_tag_end(html, start) else {
            break;
        };
        let tag = &html[start..end + 1];
        let attrs = parse_tag_attrs(tag);
        let get = |name: &str| attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone()).unwrap_or_default();
        let k = get("name") + &get("property") + &get("itemprop");
        if k.to_lowercase().contains(key) && get("content").to_lowercase().contains(value) || (k.to_lowercase().split_whitespace().any(|x| x == key) && !get("content").is_empty()) {
            return get("content");
        }
        from = end + 1;
    }
    String::new()
}

fn extract_between<'a>(html: &'a str, tag: &str) -> Option<&'a str> {
    let lower = html.to_lowercase();
    let open_needle = format!("<{tag}");
    let open_pos = lower.find(&open_needle)?;
    let open_end = find_tag_end(html, open_pos)?;
    let close_needle = format!("</{tag}");
    let close_rel = lower[open_end..].find(&close_needle)?;
    Some(&html[open_end + 1..open_end + close_rel])
}

fn text_of(html: &str) -> String {
    strip_html_long(html)
}

fn strip_html_long(input: &str) -> String {
    let mut out = String::with_capacity(input.len().min(4096));
    let mut in_tag = false;
    let mut last_space = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if in_tag => {}
            c if c.is_whitespace() => {
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            c => {
                out.push(c);
                last_space = false;
            }
        }
    }
    decode_entities(&out).trim().to_string()
}

/// Choose the most likely article container: the longest <article>, articleBody itemprop, <main>, or <body>.
fn pick_article_container(html: &str) -> String {
    let lower = html.to_lowercase();
    let mut best: String = String::new();
    let mut from = 0usize;
    while let Some(pos) = lower[from..].find("<article") {
        let start = from + pos;
        let Some(open_end) = find_tag_end(html, start) else {
            break;
        };
        let mut depth = 1usize;
        let mut cursor = open_end + 1;
        let mut end_pos: Option<usize> = None;
        while depth > 0 {
            let next_open = lower[cursor..].find("<article").map(|p| cursor + p);
            let next_close = lower[cursor..].find("</article").map(|p| cursor + p);
            match (next_open, next_close) {
                (Some(o), Some(c)) if o < c => {
                    depth += 1;
                    cursor = o + 8;
                }
                (_, Some(c)) => {
                    depth -= 1;
                    if depth == 0 {
                        end_pos = Some(c);
                        break;
                    }
                    cursor = c + 9;
                }
                _ => break,
            }
        }
        if let Some(end) = end_pos {
            let candidate = &html[open_end + 1..end];
            if text_of(candidate).len() > text_of(&best).len() {
                best = candidate.to_string();
            }
        }
        from = open_end + 1;
    }
    if text_of(&best).chars().count() > 500 {
        return best;
    }
    // itemprop="articleBody" container (div/section).
    for tag in ["div", "section"] {
        let needle = format!("itemprop=\"articlebody\"");
        if let Some(p) = lower.find(&needle) {
            // Walk back to the enclosing opening tag.
            let start = lower[..p].rfind(&format!("<{tag}")).unwrap_or(p);
            if let Some(open_end) = find_tag_end(html, start) {
                let close = format!("</{tag}>");
                if let Some(close_pos) = lower[open_end..].find(&close) {
                    let candidate = &html[open_end + 1..open_end + close_pos];
                    if !candidate.is_empty() {
                        return candidate.to_string();
                    }
                }
            }
        }
    }
    if let Some(main) = extract_between(html, "main") {
        if text_of(main).chars().count() > 300 {
            return main.to_string();
        }
    }
    extract_between(html, "body").unwrap_or(html).to_string()
}

fn sanitize_href(raw: &str, base: &url::Url) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.starts_with('#') {
        return None;
    }
    let resolved = base.join(raw).ok()?;
    if matches!(resolved.scheme(), "http" | "https") {
        Some(resolved.to_string())
    } else {
        None
    }
}

fn sanitize_img_src(raw: &str, base: &url::Url) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.starts_with("data:") {
        return None;
    }
    let resolved = base.join(raw).ok()?;
    if matches!(resolved.scheme(), "http" | "https") {
        Some(resolved.to_string())
    } else {
        None
    }
}

fn esc_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Convert raw article HTML into a small, safe set of tags for Reader Mode.
pub fn sanitize_reader_html(raw: &str, base: &url::Url) -> String {
    const DROP_WITH_CONTENT: [&str; 21] = [
        "script", "style", "noscript", "svg", "canvas", "template", "iframe", "object", "embed", "video", "audio",
        "form", "button", "select", "textarea", "nav", "aside", "footer", "header", "dialog", "math",
    ];
    const VOID_TAGS: [&str; 8] = ["br", "img", "hr", "input", "meta", "link", "source", "wbr"];
    const ALLOWED: [&str; 29] = [
        "h1", "h2", "h3", "h4", "h5", "h6", "p", "a", "ul", "ol", "li", "blockquote", "pre", "code", "img", "figure",
        "figcaption", "strong", "em", "b", "i", "hr", "br", "table", "thead", "tbody", "tr", "th", "td",
    ];

    let mut out = String::with_capacity(raw.len().min(64 * 1024));
    let mut anchor_stack: Vec<&'static str> = Vec::new();
    let bytes = raw.as_bytes();
    let mut i = 0usize;
    let lower = raw.to_lowercase();
    while i < bytes.len() {
        if bytes[i] != b'<' {
            let next = raw[i..].find('<').map(|p| i + p).unwrap_or(raw.len());
            out.push_str(&raw[i..next]);
            i = next;
            continue;
        }
        if raw[i..].starts_with("<!--") {
            if let Some(end) = raw[i + 4..].find("-->") {
                i = i + 4 + end + 3;
                continue;
            }
            break;
        }
        if raw[i..].starts_with("<!") {
            if let Some(end) = raw[i..].find('>') {
                i += end + 1;
                continue;
            }
            break;
        }
        let closing = i + 1 < bytes.len() && bytes[i + 1] == b'/';
        let name_start = i + if closing { 2 } else { 1 };
        let mut name_end = name_start;
        while name_end < bytes.len() && (bytes[name_end].is_ascii_alphanumeric() || bytes[name_end] == b'-') {
            name_end += 1;
        }
        let tag = lower[name_start..name_end.min(lower.len())].to_string();
        let Some(tag_end_rel) = find_tag_end(raw, i) else {
            break;
        };
        let tag_end = tag_end_rel;
        let self_closing = raw[i..=tag_end].trim_end().ends_with("/>");
        if DROP_WITH_CONTENT.contains(&tag.as_str()) {
            if closing || self_closing {
                i = tag_end + 1;
                continue;
            }
            // Skip until the matching closing tag, accounting for nesting.
            let open_needle = format!("<{tag}");
            let close_needle = format!("</{tag}");
            let mut depth = 1usize;
            let mut cursor = tag_end + 1;
            while depth > 0 {
                let next_open = lower[cursor..].find(&open_needle).map(|p| cursor + p);
                let next_close = lower[cursor..].find(&close_needle).map(|p| cursor + p);
                match (next_open, next_close) {
                    (Some(o), Some(c)) if o < c => {
                        // Ignore self-closing or attributes that merely start with the same name.
                        let after = lower.as_bytes().get(o + open_needle.len()).copied().unwrap_or(b' ');
                        if after.is_ascii_alphanumeric() || after == b'-' {
                            cursor = o + open_needle.len();
                        } else {
                            depth += 1;
                            cursor = o + open_needle.len();
                        }
                    }
                    (_, Some(c)) => {
                        depth -= 1;
                        cursor = c + close_needle.len();
                    }
                    _ => {
                        cursor = bytes.len();
                        break;
                    }
                }
            }
            i = cursor.min(bytes.len());
            continue;
        }
        if !ALLOWED.contains(&tag.as_str()) {
            i = tag_end + 1;
            continue;
        }
        if closing {
            if tag == "a" {
                // Close each anchor with the tag that actually opened it (per-anchor stack).
                let kind = anchor_stack.pop().unwrap_or("a");
                out.push_str(if kind == "span" { "</span>" } else { "</a>" });
            } else if !VOID_TAGS.contains(&tag.as_str()) {
                out.push_str(&format!("</{tag}>"));
            }
            i = tag_end + 1;
            continue;
        }
        let tag_text = &raw[i..=tag_end];
        let attrs = parse_tag_attrs(tag_text);
        let get = |name: &str| attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone());
        match tag.as_str() {
            "a" => {
                if let Some(href) = get("href").and_then(|h| sanitize_href(&h, base)) {
                    out.push_str(&format!("<a href=\"{}\" rel=\"noopener noreferrer nofollow\" target=\"_blank\">", esc_attr(&href)));
                    if !self_closing {
                        anchor_stack.push("a");
                    }
                } else {
                    out.push_str("<span>");
                    if !self_closing {
                        anchor_stack.push("span");
                    }
                }
            }
            "img" => {
                if let Some(src) = get("src").and_then(|s| sanitize_img_src(&s, base)) {
                    let alt = get("alt").unwrap_or_default();
                    out.push_str(&format!("<img src=\"{}\" alt=\"{}\" loading=\"lazy\" referrerpolicy=\"no-referrer\" />", esc_attr(&src), esc_attr(&alt.chars().take(180).collect::<String>())));
                }
            }
            "br" | "hr" => out.push_str(&format!("<{tag} />")),
            _ => out.push_str(&format!("<{tag}>")),
        }
        i = tag_end + 1;
    }
    // Close any anchors left open by malformed input so the document cannot leak markup.
    while let Some(kind) = anchor_stack.pop() {
        out.push_str(if kind == "span" { "</span>" } else { "</a>" });
    }
    out
}

/// Fetch a news article and extract a clean Reader Mode document.
pub async fn fetch_reader(url: &str, user_agent: Option<String>) -> Result<ReaderArticle, String> {
    let raw = url.trim();
    let with_scheme = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    let parsed = url::Url::parse(&with_scheme).map_err(|_| "That article address is not a valid URL.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Reader Mode supports http and https articles only.".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::limited(8))
        .user_agent(user_agent.unwrap_or_else(|| "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Grid/0.1".into()))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;
    let resp = client
        .get(parsed.as_str())
        .header("Accept", "text/html,application/xhtml+xml")
        .send()
        .await
        .map_err(|e| format!("Could not load article: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Article returned HTTP {}", resp.status().as_u16()));
    }
    let final_url = resp.url().clone();
    let html = resp.text().await.map_err(|e| format!("Could not read article: {e}"))?;
    if html.len() > 12 * 1024 * 1024 {
        return Err("Article is too large for Reader Mode.".into());
    }
    let lower = html.to_lowercase();
    let content_type = lower.chars().take(400).collect::<String>();
    if content_type.contains("<html") == false && !content_type.contains("<!doctype html") && !content_type.contains("<article") && !content_type.contains("<body") {
        return Err("That page is not an HTML article.".into());
    }

    let container = pick_article_container(&html);
    let mut content_html = sanitize_reader_html(&container, &final_url);
    // If the picked container came out tiny, fall back to the whole body.
    let plain_for_check = strip_html_long(&content_html);
    if plain_for_check.chars().count() < 200 {
        if let Some(body) = extract_between(&html, "body") {
            let alt = sanitize_reader_html(body, &final_url);
            if strip_html_long(&alt).chars().count() > plain_for_check.chars().count() {
                content_html = alt;
            }
        }
    }

    let doc_title = extract_between(&html, "title").map(|t| decode_entities(&strip_html(t))).unwrap_or_default();
    let og_title = meta_content(&html, "og:title", "");
    let h1 = extract_between(&container, "h1").map(|h| decode_entities(&strip_html(h))).unwrap_or_default();
    let title = [og_title, h1, doc_title]
        .into_iter()
        .map(|t| t.trim().to_string())
        .find(|t| !t.is_empty())
        .unwrap_or_else(|| final_url.host_str().unwrap_or("Article").to_string());
    let site = {
        let s = meta_content(&html, "og:site_name", "");
        if s.is_empty() {
            final_url.host_str().unwrap_or("").trim_start_matches("www.").to_string()
        } else {
            s
        }
    };
    let byline = {
        let a = meta_content(&html, "author", "");
        if a.is_empty() { meta_content(&html, "article:author", "") } else { a }
    };
    let published = {
        let p = meta_content(&html, "article:published_time", "");
        if p.is_empty() { meta_content(&html, "date", "") } else { p }
    };
    let excerpt = meta_content(&html, "og:description", "");
    let plain = strip_html_long(&content_html);
    let word_count = plain.split_whitespace().count();
    let reading_minutes = ((word_count as f64) / 220.0).ceil().max(1.0) as usize;
    if word_count < 20 {
        return Err("Reader Mode could not find readable article text on that page.".into());
    }
    Ok(ReaderArticle {
        url: parsed.to_string(),
        resolved_url: final_url.to_string(),
        title,
        site,
        byline,
        published,
        excerpt,
        content_html,
        word_count,
        reading_minutes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rss_items() {
        let xml = r#"<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title>
        <item><title>Hello &amp; welcome</title><link>https://example.com/a</link><description>&lt;p&gt;Summary &lt;b&gt;here&lt;/b&gt;&lt;/p&gt;</description><pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate></item>
        </channel></rss>"#;
        let items = parse_feed(xml, "hn", "Hacker News");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Hello & welcome");
        assert_eq!(items[0].link, "https://example.com/a");
        assert_eq!(items[0].summary, "Summary here");
        assert_eq!(items[0].feed, "hn");
        assert_eq!(items[0].published, "Mon, 01 Jan 2024 10:00:00 GMT");
    }

    #[test]
    fn parses_atom_entries() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">
        <title>Feed</title>
        <entry><id>https://blog.rust-lang.org/2024/01/01/post.html</id><title>Rust post</title><link rel="alternate" href="https://blog.rust-lang.org/2024/01/01/post.html"/><updated>2024-01-01T12:00:00Z</updated><summary type="html">A &lt;em&gt;new&lt;/em&gt; release</summary></entry>
        </feed>"#;
        let items = parse_feed(xml, "rust", "Rust Blog");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "Rust post");
        assert_eq!(items[0].link, "https://blog.rust-lang.org/2024/01/01/post.html");
        assert_eq!(items[0].summary, "A new release");
        assert_eq!(items[0].published, "2024-01-01T12:00:00Z");
    }

    #[test]
    fn starter_catalog_has_both_channel_groups() {
        let cat = feed_catalog();
        let keys: Vec<&str> = cat.iter().map(|c| c.0.as_str()).collect();
        for key in ["twir", "lobsters", "hn", "ars", "bleeping", "verge"] {
            assert!(keys.contains(&key), "missing starter feed {key}");
        }
    }

    #[test]
    fn resolves_youtube_and_reddit_urls() {
        let yt = url::Url::parse("https://www.youtube.com/channel/UC1234567890abcdefghijkl").unwrap();
        assert_eq!(
            youtube_feed_url(&yt).as_deref(),
            Some("https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890abcdefghijkl")
        );
        let yt_handle = url::Url::parse("https://www.youtube.com/@rustlang").unwrap();
        assert!(youtube_feed_url(&yt_handle).is_none());
        let reddit = url::Url::parse("https://www.reddit.com/r/rust/").unwrap();
        assert_eq!(reddit_feed_url(&reddit).as_deref(), Some("https://www.reddit.com/r/rust/.rss"));
        let reddit_short = url::Url::parse("https://reddit.com/r/programming").unwrap();
        assert_eq!(reddit_feed_url(&reddit_short).as_deref(), Some("https://www.reddit.com/r/programming/.rss"));
        let user = url::Url::parse("https://reddit.com/user/spez").unwrap();
        assert_eq!(reddit_feed_url(&user).as_deref(), Some("https://www.reddit.com/user/spez/.rss"));
        let root = url::Url::parse("https://reddit.com").unwrap();
        assert_eq!(reddit_feed_url(&root).as_deref(), Some("https://www.reddit.com/.rss"));
    }

    #[test]
    fn discovers_feed_links_in_html() {
        let html = r#"<html><head><link rel="stylesheet" href="/a.css"><link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml"></head></html>"#;
        let base = url::Url::parse("https://blog.example.com/posts/1").unwrap();
        assert_eq!(discover_feed_link(html, &base).as_deref(), Some("https://blog.example.com/feed.xml"));
        let json_feed = r#"<link rel="alternate" type="application/feed+json" href="https://example.com/feed.json">"#;
        assert_eq!(discover_feed_link(json_feed, &base).as_deref(), Some("https://example.com/feed.json"));
        let none = r#"<html><head><link rel="stylesheet" href="/a.css"></head></html>"#;
        assert!(discover_feed_link(none, &base).is_none());
    }

    #[test]
    fn finds_youtube_channel_id_in_page() {
        let html = r#"<script>window.__data = {"metadata":{"channelId":"UCabcdefghijklmnopqrstuv"}};</script>"#;
        assert_eq!(youtube_channel_id_from_html(html).as_deref(), Some("UCabcdefghijklmnopqrstuv"));
        assert!(youtube_channel_id_from_html("<html>nothing</html>").is_none());
    }

    #[test]
    fn parses_json_feed() {
        let text = r#"{"version":"https://jsonfeed.org/version/1.1","title":"Example Feed","items":[{"id":"1","url":"https://example.com/1","title":"First","content_html":"<p>Hello <b>world</b></p>","date_published":"2024-02-03T10:00:00Z"},{"id":"2","url":"https://example.com/2","title":"Second","summary":"Plain"}]}"#;
        let items = parse_json_feed(text, "custom-1", "Example").unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "First");
        assert_eq!(items[0].summary, "Hello world");
        assert_eq!(items[0].source, "Example Feed");
        assert_eq!(items[0].published, "2024-02-03T10:00:00Z");
        assert_eq!(items[1].link, "https://example.com/2");
    }

    #[test]
    fn sanitizes_reader_html() {
        let base = url::Url::parse("https://news.example.com/post/1").unwrap();
        let raw = r#"<h1>Title</h1><script>alert('x')</script><p onclick="evil()">Hello <a href="javascript:alert(1)">bad</a> <a href="/next">next</a> <a href="/next2">next</a></p><iframe src="https://ads.example"></iframe><img src="/pic.png" onerror="bad()" alt="Pic"><style>.x{}</style><div>kept text</div>"#;
        let clean = sanitize_reader_html(raw, &base);
        assert!(clean.contains("<h1>Title</h1>"));
        assert!(clean.contains("kept text"));
        assert!(!clean.contains("script"));
        assert!(!clean.contains("alert"));
        assert!(!clean.contains("onclick"));
        assert!(!clean.contains("onerror"));
        assert!(!clean.contains("iframe"));
        assert!(!clean.contains("javascript:"));
        assert!(clean.contains("href=\"https://news.example.com/next\""));
        assert!(clean.contains("src=\"https://news.example.com/pic.png\""));
        // One unsafe link became <span> and must close with </span>; safe links close with </a>.
        assert_eq!(clean.matches("<span>").count(), clean.matches("</span>").count());
        assert_eq!(clean.matches("<a ").count(), clean.matches("</a>").count());
    }

    #[test]
    fn sanitizer_pairs_anchors_per_link() {
        let base = url::Url::parse("https://news.example.com/post/1").unwrap();
        let raw = r#"<p><a href="/safe">safe</a><a href="javascript:alert(1)">bad</a></p>"#;
        let clean = sanitize_reader_html(raw, &base);
        assert!(clean.contains("<a href=\"https://news.example.com/safe\" rel=\"noopener noreferrer nofollow\" target=\"_blank\">safe</a><span>bad</span>"));
        assert!(!clean.contains("javascript:"));
    }

    #[test]
    fn parses_rss_content_encoded_and_dc_date() {
        let xml = r#"<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T</title><item><title>Post</title><link>https://example.com/p</link><content:encoded><![CDATA[<p>Full body text</p>]]></content:encoded><dc:date>2024-03-04T05:06:07Z</dc:date></item></channel></rss>"#;
        let items = parse_feed(xml, "t", "T");
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].summary, "Full body text");
        assert_eq!(items[0].published, "2024-03-04T05:06:07Z");
    }

    #[test]
    fn picks_longest_article_and_metadata() {
        let html = r#"<html><head><title>Doc Title</title><meta property="og:title" content="OG Title"><meta name="author" content="Ada"><meta property="article:published_time" content="2024-05-01"></head><body><nav>menu menu</nav><article><h1>OG Title</h1><p>This is a short article about systems programming and browsers.</p></article><article><h1>OG Title</h1><p>This is the real, longer article body with enough words to be selected by the extractor. It talks about Rust, webviews, RAM limits, network routing and privacy in detail over several sentences so the character count is comfortably over the threshold for selection.</p><p>Second paragraph adds more substance and detail.</p></article></body></html>"#;
        let container = pick_article_container(html);
        let clean = sanitize_reader_html(&container, &url::Url::parse("https://news.example.com/post/1").unwrap());
        assert!(clean.contains("Second paragraph adds more substance"));
        let plain = strip_html_long(&clean);
        assert!(plain.split_whitespace().count() > 30);
        assert_eq!(extract_between(&html, "title"), Some("Doc Title"));
        assert_eq!(meta_content(html, "author", ""), "Ada");
        assert_eq!(meta_content(html, "og:title", ""), "OG Title");
    }
}
