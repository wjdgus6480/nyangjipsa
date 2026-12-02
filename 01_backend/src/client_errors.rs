//! 사용자 화면(브라우저) 오류 모음.
//!
//! - 화면이 `POST /api/client-errors` 로 보낸 오류를 `client_errors` 에 묶어서 저장 (같은 오류는 횟수만 +1)
//! - 관리자는 "설정 및 관리"에서 목록을 보고 해결로 표시 (해결 후 같은 오류가 다시 나면 자동으로 다시 열림)
//!
//! 개인정보: IP·위치·회원 정보는 저장하지 않습니다. 주소의 `?쿼리`·`#해시`는 지우고,
//! 메시지·스택의 이메일과 긴 숫자(전화번호·좌표 등)는 가립니다. 브라우저는 "Chrome · Windows" 정도로만 줄여 저장합니다.

use serde::{Deserialize, Serialize};
use sqlx::PgPool;

pub const MAX_MESSAGE: usize = 300;
pub const MAX_SOURCE: usize = 200;
pub const MAX_STACK: usize = 3_000;
pub const MAX_PATH: usize = 120;
pub const MAX_RELEASE: usize = 40;
/// 서로 다른 오류를 이 개수까지만 모음 (넘으면 새 종류는 버리고, 이미 있는 오류의 횟수만 셈)
pub const MAX_DISTINCT: i64 = 2_000;
/// 이 기간 동안 다시 나지 않은 오류는 정리 작업이 지움 (일)
pub const KEEP_DAYS: i32 = 30;

/// 화면이 보내는 오류 하나
#[derive(Debug, Deserialize)]
pub struct ClientErrorReport {
    /// error(일반 오류) | promise(처리 안 된 비동기 오류) | chunk(화면 파일 불러오기 실패)
    pub kind: String,
    pub message: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub stack: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub release: Option<String>,
}

/// 저장 직전의 정리된 오류
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleanReport {
    pub kind: &'static str,
    pub message: String,
    pub source: Option<String>,
    pub stack: Option<String>,
    pub path: Option<String>,
    pub release: Option<String>,
    pub fingerprint: String,
}

/// 받은 오류를 정리. 의미 없는 오류(빈 메시지, 브라우저 확장 프로그램 등)는 None
pub fn clean(r: &ClientErrorReport) -> Option<CleanReport> {
    let kind = match r.kind.as_str() {
        "error" => "error",
        "promise" => "promise",
        "chunk" => "chunk",
        _ => return None,
    };
    let message = cut(&scrub(r.message.trim()), MAX_MESSAGE);
    if message.is_empty() || is_noise(&message, r.source.as_deref(), r.stack.as_deref()) {
        return None;
    }
    let source = r
        .source
        .as_deref()
        .map(|s| cut(&strip_query(s.trim()), MAX_SOURCE))
        .filter(|s| !s.is_empty());
    let stack = r
        .stack
        .as_deref()
        .map(|s| cut(&scrub(&strip_query_all(s.trim())), MAX_STACK))
        .filter(|s| !s.is_empty());
    let path = r
        .path
        .as_deref()
        .map(|p| cut(&strip_query(p.trim()), MAX_PATH))
        .filter(|p| p.starts_with('/'));
    let release = r
        .release
        .as_deref()
        .map(|v| cut(v.trim(), MAX_RELEASE))
        .filter(|v| !v.is_empty());
    let fingerprint = fingerprint(kind, &message, source.as_deref());
    Some(CleanReport {
        kind,
        message,
        source,
        stack,
        path,
        release,
        fingerprint,
    })
}

/// 같은 오류를 묶는 기준: 종류 + 메시지(숫자는 #) + 위치(파일 이름의 해시·줄 번호 제외)
pub fn fingerprint(kind: &str, message: &str, source: Option<&str>) -> String {
    let msg: String = message
        .chars()
        .map(|c| if c.is_ascii_digit() { '#' } else { c })
        .collect();
    let src = source.map(normalize_source).unwrap_or_default();
    let raw = format!("{kind}|{msg}|{src}");
    // 짧고 안정적인 해시 (FNV-1a 64비트)
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in raw.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// "https://site/assets/MapPage-Ab12Cd.js:3:1234" → "MapPage.js" (배포마다 바뀌는 해시·줄 번호 제외)
fn normalize_source(s: &str) -> String {
    let file = s.rsplit('/').next().unwrap_or(s);
    let file = file.split(':').next().unwrap_or(file);
    match (file.rfind('-'), file.rfind('.')) {
        (Some(d), Some(e)) if d < e => format!("{}{}", &file[..d], &file[e..]),
        _ => file.to_owned(),
    }
}

/// 확장 프로그램·브라우저 내부·의미 없는 오류
fn is_noise(message: &str, source: Option<&str>, stack: Option<&str>) -> bool {
    let joined = format!("{message} {} {}", source.unwrap_or(""), stack.unwrap_or(""));
    const NOISE: [&str; 7] = [
        "chrome-extension://",
        "moz-extension://",
        "safari-extension://",
        "safari-web-extension://",
        "ResizeObserver loop",
        "Script error.",
        "Non-Error promise rejection captured",
    ];
    NOISE.iter().any(|n| joined.contains(n))
}

/// 주소의 ?쿼리·#해시 제거 (한 개)
pub fn strip_query(s: &str) -> String {
    let end = s.find(['?', '#']).unwrap_or(s.len());
    s[..end].to_owned()
}

/// 글 안의 모든 주소에서 ?쿼리·#해시 제거 (공백·괄호·줄바꿈 전까지)
fn strip_query_all(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut skipping = false;
    for c in s.chars() {
        if skipping {
            if c.is_whitespace() || c == ')' || c == '(' {
                skipping = false;
                out.push(c);
            }
            continue;
        }
        if c == '?' || c == '#' {
            skipping = true;
            continue;
        }
        out.push(c);
    }
    out
}

/// 이메일 → [이메일], 6자리 이상 숫자 → [숫자] (전화번호·좌표·id 가림)
pub fn scrub(s: &str) -> String {
    let words: Vec<String> = s
        .split_inclusive(|c: char| c.is_whitespace())
        .map(|w| {
            let (core, tail) = match w.char_indices().last() {
                Some((i, c)) if c.is_whitespace() => (&w[..i], &w[i..]),
                _ => (w, ""),
            };
            let masked = if is_email(core) {
                "[이메일]".to_owned()
            } else {
                mask_long_digits(core)
            };
            format!("{masked}{tail}")
        })
        .collect();
    words.concat()
}

fn is_email(w: &str) -> bool {
    let w = w.trim_matches(|c: char| !c.is_alphanumeric());
    match w.split_once('@') {
        Some((a, b)) => !a.is_empty() && b.contains('.') && !b.starts_with('.'),
        None => false,
    }
}

fn mask_long_digits(w: &str) -> String {
    let mut out = String::new();
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut String| {
        if run.chars().filter(char::is_ascii_digit).count() >= 6 {
            out.push_str("[숫자]");
        } else {
            out.push_str(run);
        }
        run.clear();
    };
    for c in w.chars() {
        // 숫자 사이의 - . 는 같은 덩어리로 봄 (010-1234-5678, 37.512345)
        if c.is_ascii_digit() || (!run.is_empty() && (c == '-' || c == '.')) {
            run.push(c);
        } else {
            flush(&mut run, &mut out);
            out.push(c);
        }
    }
    flush(&mut run, &mut out);
    out
}

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// User-Agent → "Chrome · Windows" 정도로만 (버전·기기 정보 없이)
pub fn browser_family(ua: &str) -> String {
    let b = if ua.contains("Edg/") {
        "Edge"
    } else if ua.contains("SamsungBrowser") {
        "삼성 인터넷"
    } else if ua.contains("KAKAOTALK") {
        "카카오톡"
    } else if ua.contains("NAVER") {
        "네이버 앱"
    } else if ua.contains("Firefox/") {
        "Firefox"
    } else if ua.contains("Chrome/") || ua.contains("CriOS") {
        "Chrome"
    } else if ua.contains("Safari/") {
        "Safari"
    } else {
        "기타"
    };
    let os = if ua.contains("Android") {
        "Android"
    } else if ua.contains("iPhone") || ua.contains("iPad") {
        "iOS"
    } else if ua.contains("Windows") {
        "Windows"
    } else if ua.contains("Mac OS") {
        "macOS"
    } else if ua.contains("Linux") {
        "Linux"
    } else {
        "기타"
    };
    format!("{b} · {os}")
}

/// 저장 (같은 오류면 횟수 +1, 해결로 표시했던 오류가 다시 나면 다시 열림). 저장했으면 true
pub async fn record(pool: &PgPool, r: &CleanReport, browser: &str) -> Result<bool, sqlx::Error> {
    // 이미 있는 오류는 언제나 셈
    let updated = sqlx::query(
        "UPDATE client_errors
            SET count = count + 1, last_seen = now(), last_path = COALESCE($2, last_path),
                last_browser = $3, release = COALESCE($4, release), resolved_at = NULL,
                stack = COALESCE($5, stack)
          WHERE fingerprint = $1",
    )
    .bind(&r.fingerprint)
    .bind(&r.path)
    .bind(browser)
    .bind(&r.release)
    .bind(&r.stack)
    .execute(pool)
    .await?
    .rows_affected();
    if updated > 0 {
        return Ok(true);
    }
    // 새 종류는 상한 안에서만
    let distinct: i64 = sqlx::query_scalar("SELECT count(*) FROM client_errors")
        .fetch_one(pool)
        .await?;
    if distinct >= MAX_DISTINCT {
        return Ok(false);
    }
    let inserted = sqlx::query(
        "INSERT INTO client_errors (fingerprint, kind, message, source, stack, last_path, last_browser, release)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (fingerprint) DO UPDATE
            SET count = client_errors.count + 1, last_seen = now(), resolved_at = NULL",
    )
    .bind(&r.fingerprint)
    .bind(r.kind)
    .bind(&r.message)
    .bind(&r.source)
    .bind(&r.stack)
    .bind(&r.path)
    .bind(browser)
    .bind(&r.release)
    .execute(pool)
    .await?
    .rows_affected();
    Ok(inserted > 0)
}

/// 관리자 목록의 한 행
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ClientErrorRow {
    pub id: i64,
    pub kind: String,
    pub message: String,
    pub source: Option<String>,
    pub stack: Option<String>,
    pub last_path: Option<String>,
    pub last_browser: Option<String>,
    pub release: Option<String>,
    pub count: i32,
    pub first_seen: chrono::DateTime<chrono::Utc>,
    pub last_seen: chrono::DateTime<chrono::Utc>,
    pub resolved_at: Option<chrono::DateTime<chrono::Utc>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rep(kind: &str, message: &str) -> ClientErrorReport {
        ClientErrorReport {
            kind: kind.into(),
            message: message.into(),
            source: Some("https://nyangjipsa.vercel.app/assets/MapPage-Ab12Cd.js?v=1:3:1234".into()),
            stack: Some("TypeError: x\n    at f (https://nyangjipsa.vercel.app/assets/MapPage-Ab12Cd.js?token=abc:3:1234)".into()),
            path: Some("/map?focus=37.51,127.02&name=병원#top".into()),
            release: Some("abc123".into()),
        }
    }

    #[test]
    fn cleans_query_strings_and_personal_data() {
        let c = clean(&rep(
            "error",
            "요청 실패: hello@example.com 010-1234-5678 위치 37.512345",
        ))
        .unwrap();
        assert_eq!(c.path.as_deref(), Some("/map"));
        assert!(!c.source.as_deref().unwrap().contains('?'));
        assert!(!c.stack.as_deref().unwrap().contains("token"));
        assert!(c.message.contains("[이메일]"));
        assert!(!c.message.contains("example.com"));
        assert!(!c.message.contains("1234-5678"));
        assert!(!c.message.contains("512345"));
        assert!(c.message.starts_with("요청 실패:"));
    }

    #[test]
    fn short_numbers_stay() {
        assert_eq!(scrub("404 오류 3번"), "404 오류 3번");
    }

    #[test]
    fn drops_noise_and_unknown_kinds() {
        assert!(clean(&rep("error", "")).is_none());
        assert!(
            clean(&rep(
                "error",
                "ResizeObserver loop completed with undelivered notifications."
            ))
            .is_none()
        );
        assert!(clean(&rep("weird", "x")).is_none());
        let mut ext = rep("error", "boom");
        ext.source = Some("chrome-extension://abc/content.js".into());
        assert!(clean(&ext).is_none());
    }

    #[test]
    fn same_error_from_different_builds_groups_together() {
        let a = fingerprint(
            "error",
            "x is undefined at 12",
            Some("https://s/assets/MapPage-AAA.js:3:10"),
        );
        let b = fingerprint(
            "error",
            "x is undefined at 34",
            Some("https://s/assets/MapPage-BBB.js:9:99"),
        );
        let c = fingerprint(
            "error",
            "x is undefined at 12",
            Some("https://s/assets/HomePage-AAA.js:3:10"),
        );
        assert_eq!(a, b);
        assert_ne!(a, c);
    }

    #[test]
    fn browser_family_is_coarse() {
        assert_eq!(
            browser_family(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0"
            ),
            "Edge · Windows"
        );
        assert_eq!(
            browser_family(
                "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"
            ),
            "Safari · iOS"
        );
    }
}
