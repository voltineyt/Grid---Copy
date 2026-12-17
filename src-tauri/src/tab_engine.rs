use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabInput {
    pub id: String,
    pub title: String,
    pub url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoGroupSuggestion {
    pub key: String,
    pub name: String,
    pub color: String,
    pub tab_ids: Vec<String>,
}

struct Rule {
    key: &'static str,
    name: &'static str,
    color: &'static str,
    hosts: &'static [&'static str],
    keywords: &'static [&'static str],
}

/// Rule-based auto-grouping. Order matters: the first matching rule wins.
const RULES: &[Rule] = &[
    Rule {
        key: "local",
        name: "Local Dev",
        color: "amber",
        hosts: &["localhost", "127.0.0.1", "0.0.0.0", "::1"],
        keywords: &["localhost", "vite", "webpack", "dev server"],
    },
    Rule {
        key: "code",
        name: "Code",
        color: "violet",
        hosts: &[
            "github.com", "gitlab.com", "bitbucket.org", "stackoverflow.com", "docs.rs", "crates.io",
            "npmjs.com", "developer.mozilla.org", "vercel.com", "railway.app", "linear.app",
        ],
        keywords: &["pull request", "commit", "repository", "stack overflow", "docs.rs", "crates.io"],
    },
    Rule {
        key: "media",
        name: "Media",
        color: "rose",
        hosts: &["youtube.com", "youtu.be", "twitch.tv", "spotify.com", "netflix.com", "soundcloud.com", "vimeo.com"],
        keywords: &["youtube", "playlist", "watch", "twitch", "spotify"],
    },
    Rule {
        key: "chat",
        name: "Chat",
        color: "emerald",
        hosts: &["discord.com", "web.whatsapp.com", "whatsapp.com", "telegram.org", "web.telegram.org", "slack.com", "teams.microsoft.com"],
        keywords: &["discord", "whatsapp", "telegram", "slack"],
    },
    Rule {
        key: "rust",
        name: "Rust",
        color: "cyan",
        hosts: &["rust-lang.org", "blog.rust-lang.org", "this-week-in-rust.org", "users.rust-lang.org", "lib.rs"],
        keywords: &["rust", "cargo", "borrow checker", "crate"],
    },
    Rule {
        key: "research",
        name: "Research",
        color: "cyan",
        hosts: &["wikipedia.org", "arxiv.org", "scholar.google.com", "news.ycombinator.com", "reddit.com", "arstechnica.com"],
        keywords: &["wikipedia", "arxiv", "paper", "hacker news", "rss", "feed"],
    },
    Rule {
        key: "shopping",
        name: "Shopping",
        color: "amber",
        hosts: &["amazon.com", "ebay.com", "aliexpress.com", "etsy.com", "flipkart.com", "walmart.com"],
        keywords: &["cart", "checkout", "buy", "price", "order"],
    },
];

fn normalize_host(url: &str) -> String {
    let candidate = if url.contains("://") { url.to_string() } else { format!("https://{url}") };
    match url::Url::parse(&candidate) {
        Ok(u) => u.host_str().unwrap_or("").trim_start_matches("www.").to_lowercase(),
        Err(_) => String::new(),
    }
}

fn host_matches(host: &str, rule_hosts: &[&str]) -> bool {
    rule_hosts.iter().any(|h| host == *h || host.ends_with(&format!(".{h}")))
}

fn classify(host: &str, blob: &str) -> Option<&'static Rule> {
    for rule in RULES {
        if host_matches(host, rule.hosts) {
            return Some(rule);
        }
    }
    for rule in RULES {
        if rule.keywords.iter().any(|k| blob.contains(k)) {
            return Some(rule);
        }
    }
    None
}

/// Group tabs by host family, keyword or workspace rule.
/// Tabs that do not match a rule stay ungrouped unless the same domain has 2+ tabs.
pub fn auto_group_tabs(tabs: &[TabInput]) -> Vec<AutoGroupSuggestion> {
    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, AutoGroupSuggestion> = HashMap::new();
    let mut domain_buckets: HashMap<String, Vec<String>> = HashMap::new();
    let mut unmatched: Vec<TabInput> = Vec::new();

    for tab in tabs {
        let host = normalize_host(&tab.url);
        let blob = format!("{} {}", tab.title, tab.url).to_lowercase();
        if let Some(rule) = classify(&host, &blob) {
            let key = rule.key.to_string();
            if !groups.contains_key(&key) {
                order.push(key.clone());
                groups.insert(
                    key.clone(),
                    AutoGroupSuggestion {
                        key: key.clone(),
                        name: rule.name.to_string(),
                        color: rule.color.to_string(),
                        tab_ids: Vec::new(),
                    },
                );
            }
            if let Some(g) = groups.get_mut(&key) {
                if !g.tab_ids.contains(&tab.id) {
                    g.tab_ids.push(tab.id.clone());
                }
            }
        } else if !host.is_empty() {
            domain_buckets.entry(host).or_default().push(tab.id.clone());
            unmatched.push(tab.clone());
        } else {
            unmatched.push(tab.clone());
        }
    }

    // Domains with at least two tabs get their own reading island named after the host.
    let mut grouped: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut domain_keys: Vec<(String, Vec<String>)> = domain_buckets
        .into_iter()
        .filter(|(_, ids)| ids.len() >= 2)
        .collect();
    domain_keys.sort_by(|a, b| a.0.cmp(&b.0));
    for (host, ids) in domain_keys {
        let key = format!("domain:{host}");
        for id in &ids {
            grouped.insert(id.clone());
        }
        order.push(key.clone());
        let name = host
            .split('.')
            .rev()
            .nth(1)
            .map(|s| {
                let mut chars = s.chars();
                match chars.next() {
                    Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
                    None => host.clone(),
                }
            })
            .unwrap_or_else(|| host.clone());
        groups.insert(
            key.clone(),
            AutoGroupSuggestion {
                key,
                name,
                color: "cyan".into(),
                tab_ids: ids,
            },
        );
    }

    let _ = unmatched;

    let mut result: Vec<AutoGroupSuggestion> = order
        .into_iter()
        .filter_map(|k| groups.remove(&k))
        .filter(|g| !g.tab_ids.is_empty())
        .collect();
    // Only suggest groups that actually gather something: 2+ tabs in a rule, or a named rule match.
    result.retain(|g| g.tab_ids.len() >= 2 || !g.key.starts_with("domain:"));
    result.sort_by(|a, b| b.tab_ids.len().cmp(&a.tab_ids.len()).then_with(|| a.name.cmp(&b.name)));
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(id: &str, title: &str, url: &str) -> TabInput {
        TabInput { id: id.into(), title: title.into(), url: url.into() }
    }

    #[test]
    fn groups_by_rules_and_domains() {
        let tabs = vec![
            t("1", "rust-lang/rust: Issues", "https://github.com/rust-lang/rust"),
            t("2", "Pull requests", "https://github.com/rust-lang/cargo"),
            t("3", "Rust Blog", "https://blog.rust-lang.org/"),
            t("4", "Vite dev", "http://localhost:5173/"),
            t("5", "Example A", "https://example.com/a"),
            t("6", "Example B", "https://www.example.com/b"),
            t("7", "Other", "https://other.org/"),
        ];
        let groups = auto_group_tabs(&tabs);
        let by_key: HashMap<_, _> = groups.iter().map(|g| (g.key.as_str(), g)).collect();
        assert_eq!(by_key["code"].tab_ids, vec!["1", "2"]);
        assert_eq!(by_key["rust"].tab_ids, vec!["3"]);
        assert_eq!(by_key["local"].tab_ids, vec!["4"]);
        assert_eq!(by_key["domain:example.com"].tab_ids, vec!["5", "6"]);
        assert!(!by_key.contains_key("domain:other.org"));
    }
}
