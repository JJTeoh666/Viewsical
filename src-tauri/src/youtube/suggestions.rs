use crate::models::{AppError, AppResult};
use reqwest::{redirect::Policy, Client};
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashSet, sync::LazyLock, time::Duration};
use tokio::sync::Semaphore;
use url::Url;

const ENDPOINT: &str = "https://suggestqueries.google.com/complete/search";
const MAX_RESPONSE_BYTES: usize = 32 * 1024;
const MAX_SUGGESTIONS: usize = 10;
static REQUEST_SLOTS: Semaphore = Semaphore::const_new(3);
static CLIENT: LazyLock<Option<Client>> = LazyLock::new(|| {
    Client::builder()
        .https_only(true)
        .redirect(Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .ok()
});

#[derive(Serialize)]
pub(crate) struct SearchSuggestion {
    query: String,
    title: Option<String>,
    subtitle: Option<String>,
    thumbnail: Option<String>,
}

fn unavailable() -> AppError {
    AppError::new("search_suggestions", "Search suggestions are unavailable.")
}

fn is_search_text(query: &str) -> bool {
    let lower = query.to_ascii_lowercase();
    let host = lower.split(['/', ':', '?', '#']).next().unwrap_or_default();
    !query.is_empty()
        && query.chars().count() <= 100
        && !query.chars().any(char::is_control)
        && !query.contains("://")
        && !lower.starts_with("www.")
        && !lower.starts_with("//")
        && !matches!(
            host,
            "youtube.com" | "m.youtube.com" | "music.youtube.com" | "youtu.be"
        )
}

fn text(value: &Value, max: usize) -> Option<&str> {
    value.as_str().map(str::trim).filter(|text| {
        !text.is_empty() && text.chars().count() <= max && !text.chars().any(char::is_control)
    })
}

fn thumbnail(value: &Value) -> Option<String> {
    let url = Url::parse(value.as_str()?).ok()?;
    let shard = url
        .host_str()?
        .strip_prefix("encrypted-tbn")?
        .strip_suffix(".gstatic.com")?;
    (url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && !shard.is_empty()
        && shard.bytes().all(|byte| byte.is_ascii_digit())
        && url.path() == "/images")
        .then(|| url.into())
}

fn parse_suggestions(body: &str, query: &str) -> AppResult<Vec<SearchSuggestion>> {
    // Parse the fixed callback wrapper as data. The response never runs in the webview.
    let body = body.trim().trim_end_matches(';');
    let json = body
        .strip_prefix("viewsical && viewsical(")
        .and_then(|body| body.strip_suffix(')'))
        .unwrap_or(body);
    let payload: Value = serde_json::from_str(json).map_err(|_| unavailable())?;
    let rows = payload[1].as_array().ok_or_else(unavailable)?;
    let mut seen = HashSet::new();
    Ok(rows
        .iter()
        .filter_map(|row| {
            let suggestion = text(row, 100).or_else(|| text(&row[0], 100))?;
            if suggestion.eq_ignore_ascii_case(query)
                || !is_search_text(suggestion)
                || !seen.insert(suggestion.to_lowercase())
            {
                return None;
            }
            let metadata = &row[3];
            Some(SearchSuggestion {
                query: suggestion.into(),
                title: text(&metadata["zao"], 150).map(str::to_owned),
                subtitle: text(&metadata["zaf"], 200).map(str::to_owned),
                thumbnail: thumbnail(&metadata["zai"]),
            })
        })
        .take(MAX_SUGGESTIONS)
        .collect())
}

#[tauri::command]
pub(crate) async fn search_suggestions(query: String) -> AppResult<Vec<SearchSuggestion>> {
    let query = query.trim();
    if !is_search_text(query) {
        return Ok(Vec::new());
    }
    let _slot = REQUEST_SLOTS.try_acquire().map_err(|_| unavailable())?;
    let mut url = Url::parse(ENDPOINT).expect("valid suggestion endpoint");
    url.query_pairs_mut().extend_pairs([
        ("client", "youtube"),
        ("ds", "yt"),
        ("oe", "utf-8"),
        ("callback", "viewsical"),
        ("q", query),
    ]);
    let mut response = CLIENT
        .as_ref()
        .ok_or_else(unavailable)?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| unavailable())?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(unavailable());
        }
        body.extend_from_slice(&chunk);
    }
    parse_suggestions(
        std::str::from_utf8(&body).map_err(|_| unavailable())?,
        query,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_deduplicates_plain_and_entity_suggestions() {
        let data = r#"viewsical && viewsical(["the",[["the",0],["the weeknd",0,[],{"zao":"The Weeknd","zaf":"Singer","zai":"https://encrypted-tbn2.gstatic.com/images?q=example"}],"the cure",["THE CURE",0],null,["音楽",0]]]);"#;
        let results = parse_suggestions(data, "the").unwrap();
        assert_eq!(
            results
                .iter()
                .map(|row| row.query.as_str())
                .collect::<Vec<_>>(),
            ["the weeknd", "the cure", "音楽"]
        );
        assert_eq!(results[0].title.as_deref(), Some("The Weeknd"));
        assert_eq!(results[0].subtitle.as_deref(), Some("Singer"));
        assert!(results[0].thumbnail.is_some());
        assert!(parse_suggestions("unexpected([])", "the").is_err());
    }

    #[test]
    fn skips_urls_and_disallows_unexpected_thumbnail_hosts() {
        for query in [
            "https://youtu.be/abc",
            "YOUTUBE.com/watch?v=abc",
            "www.example.com",
            "//example.com",
        ] {
            assert!(!is_search_text(query));
        }
        assert!(is_search_text("音楽"));
        for url in [
            "https://encrypted-tbn0.gstatic.com.example.org/images",
            "http://encrypted-tbn0.gstatic.com/images",
        ] {
            assert!(thumbnail(&Value::String(url.into())).is_none());
        }
    }
}
