//! 콘텐츠 발행 기록·성과 (관리자) + 추적 링크
//!
//! 관리자 (`/api/admin/content/*`, `AdminUser` + CSRF):
//! - `GET    /publications` 발행 기록 전체 (성과 수치·링크 클릭 포함, 최신 발행순)
//! - `POST   /publications` `{published_on, channel, format, keyword, content_row?, post_url?, landing_path?, memo?}`
//! - `PATCH  /publications/{id}` `{post_url?, memo?}` 게시물 주소·메모 고치기 (빈 문자열 = 지우기)
//! - `DELETE /publications/{id}` 잘못 적은 기록 지우기 (성과·클릭도 함께)
//! - `PUT    /publications/{id}/metrics` `{measured_on, views?, reach?, likes?, comments?, saves?, shares?, profile_visits?}`
//!   그날까지의 누적값. 같은 날 다시 보내면 덮어씀
//!
//! 공개:
//! - `GET /go/{code}` 추적 링크. 클릭을 기록하고(미리보기 로봇 제외, IP 등 개인정보 저장 안 함)
//!   냥집사 화면으로 302 이동하면서 `utm_source / utm_medium / utm_campaign=pub_{code}` 를 붙입니다.
//!   인스타그램 게시물 본문 링크는 눌리지 않으므로 프로필 링크·스토리 링크 스티커·광고 버튼에 이 링크를 씁니다.

use argon2::password_hash::rand_core::{OsRng, RngCore};
use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use crate::{
    AppState,
    auth::extract::AdminUser,
    error::{ApiJson, AppError},
};

pub const CHANNELS: [&str; 4] = ["instagram", "blog", "homepage", "etc"];
pub const FORMATS: [&str; 5] = ["카드뉴스", "릴스", "FAQ", "블로그", "기타"];
/// 클릭 일별 집계를 돌려주는 기간 (일)
pub const CLICK_DAYS: i64 = 120;
const MAX_COUNT: i64 = 1_000_000_000;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Publication {
    pub id: i64,
    pub code: String,
    pub published_on: NaiveDate,
    pub channel: String,
    pub format: String,
    pub keyword: String,
    pub content_row: Option<i32>,
    pub post_url: Option<String>,
    pub landing_path: String,
    pub memo: Option<String>,
    pub created_at: DateTime<Utc>,
    /// 링크 클릭 누계 (자동)
    pub clicks_total: i64,
    /// 추적 링크 (`{프론트 주소}/go/{code}`)
    #[sqlx(skip)]
    pub tracking_url: String,
    #[sqlx(skip)]
    pub metrics: Vec<Metric>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Metric {
    #[serde(skip)]
    pub publication_id: i64,
    pub measured_on: NaiveDate,
    pub views: Option<i64>,
    pub reach: Option<i64>,
    pub likes: Option<i64>,
    pub comments: Option<i64>,
    pub saves: Option<i64>,
    pub shares: Option<i64>,
    pub profile_visits: Option<i64>,
    pub source: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct DailyClicks {
    pub publication_id: i64,
    /// 한국 날짜
    pub day: NaiveDate,
    pub clicks: i64,
}

#[derive(Debug, Serialize)]
pub struct PublicationList {
    /// 한국 기준 오늘 (화면의 1·7·30일 계산 기준)
    pub today: NaiveDate,
    pub items: Vec<Publication>,
    /// 최근 `CLICK_DAYS` 일 클릭 (발행 기록·날짜별)
    pub clicks_daily: Vec<DailyClicks>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewPublication {
    pub published_on: NaiveDate,
    pub channel: String,
    pub format: String,
    pub keyword: String,
    pub content_row: Option<i32>,
    pub post_url: Option<String>,
    pub landing_path: Option<String>,
    pub memo: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationPatch {
    pub post_url: Option<String>,
    pub memo: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MetricInput {
    pub measured_on: NaiveDate,
    pub views: Option<i64>,
    pub reach: Option<i64>,
    pub likes: Option<i64>,
    pub comments: Option<i64>,
    pub saves: Option<i64>,
    pub shares: Option<i64>,
    pub profile_visits: Option<i64>,
}

/// 한국 기준 오늘
pub fn today_kst() -> NaiveDate {
    (Utc::now() + Duration::hours(9)).date_naive()
}

fn frontend(state: &AppState) -> String {
    state
        .share
        .settings
        .frontend_base_url
        .trim_end_matches('/')
        .to_string()
}

/// 게시물 주소: 빈 값이면 None, 있으면 https 만
fn clean_url(v: Option<&str>) -> Result<Option<String>, AppError> {
    match v.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(u)
            if u.starts_with("https://") && u.len() <= 500 && !u.contains(char::is_whitespace) =>
        {
            Ok(Some(u.to_string()))
        }
        Some(_) => Err(AppError::Validation(
            "게시물 주소는 https:// 로 시작하는 500자 이하 주소로 적어 주세요".into(),
        )),
    }
}

fn clean_memo(v: Option<&str>) -> Result<Option<String>, AppError> {
    match v.map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(m) if m.chars().count() <= 500 => Ok(Some(m.to_string())),
        Some(_) => Err(AppError::Validation(
            "메모는 500자까지 적을 수 있어요".into(),
        )),
    }
}

/// 추적 링크가 보낼 냥집사 경로 — 같은 사이트 안의 경로만 (다른 사이트로 보내는 링크 악용 방지)
fn clean_landing(v: Option<&str>) -> Result<String, AppError> {
    let p = v.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("/");
    let ok = p.starts_with('/')
        && !p.starts_with("//")
        && !p.contains('\\')
        && p.len() <= 200
        && p.chars().all(|c| c.is_ascii_graphic());
    if ok {
        Ok(p.to_string())
    } else {
        Err(AppError::Validation(
            "이동할 화면은 /map 처럼 / 로 시작하는 냥집사 경로로 적어 주세요".into(),
        ))
    }
}

/// 미래 날짜 금지 (한국 기준 오늘까지)
fn not_future(d: NaiveDate, what: &str) -> Result<(), AppError> {
    if d > today_kst() {
        return Err(AppError::Validation(format!(
            "{what}은 오늘 이후로 적을 수 없어요"
        )));
    }
    Ok(())
}

async fn load_all(state: &AppState) -> Result<PublicationList, AppError> {
    let mut items: Vec<Publication> = sqlx::query_as(
        "SELECT p.id, p.code, p.published_on, p.channel, p.format, p.keyword, p.content_row,
                p.post_url, p.landing_path, p.memo, p.created_at,
                (SELECT count(*) FROM content_link_clicks c WHERE c.publication_id = p.id) AS clicks_total
         FROM content_publications p
         ORDER BY p.published_on DESC, p.id DESC",
    )
    .fetch_all(&state.pool)
    .await?;
    let metrics: Vec<Metric> = sqlx::query_as(
        "SELECT publication_id, measured_on, views, reach, likes, comments, saves, shares, profile_visits, source
         FROM content_metrics ORDER BY publication_id, measured_on",
    )
    .fetch_all(&state.pool)
    .await?;
    let today = today_kst();
    let clicks_daily: Vec<DailyClicks> = sqlx::query_as(
        "SELECT publication_id, (clicked_at AT TIME ZONE 'Asia/Seoul')::date AS day, count(*) AS clicks
         FROM content_link_clicks
         WHERE (clicked_at AT TIME ZONE 'Asia/Seoul')::date > $1
         GROUP BY 1, 2 ORDER BY 2, 1",
    )
    .bind(today - Duration::days(CLICK_DAYS))
    .fetch_all(&state.pool)
    .await?;

    let base = frontend(state);
    let mut by_pub: std::collections::HashMap<i64, Vec<Metric>> = std::collections::HashMap::new();
    for m in metrics {
        by_pub.entry(m.publication_id).or_default().push(m);
    }
    for p in &mut items {
        p.tracking_url = format!("{base}/go/{}", p.code);
        p.metrics = by_pub.remove(&p.id).unwrap_or_default();
    }
    Ok(PublicationList {
        today,
        items,
        clicks_daily,
    })
}

/// `GET /api/admin/content/publications`
pub async fn list(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<Json<PublicationList>, AppError> {
    Ok(Json(load_all(&state).await?))
}

/// `POST /api/admin/content/publications` → 201 `{id, code, tracking_url}`
pub async fn create(
    State(state): State<AppState>,
    admin: AdminUser,
    ApiJson(n): ApiJson<NewPublication>,
) -> Result<Response, AppError> {
    if !CHANNELS.contains(&n.channel.as_str()) {
        return Err(AppError::Validation("채널을 골라 주세요".into()));
    }
    if !FORMATS.contains(&n.format.as_str()) {
        return Err(AppError::Validation("형식을 골라 주세요".into()));
    }
    let keyword = n.keyword.trim();
    if keyword.is_empty() || keyword.chars().count() > 100 {
        return Err(AppError::Validation(
            "키워드는 1~100자로 적어 주세요".into(),
        ));
    }
    if matches!(n.content_row, Some(r) if r < 2) {
        return Err(AppError::Validation("콘텐츠 행 번호는 2 이상이에요".into()));
    }
    not_future(n.published_on, "발행일")?;
    let post_url = clean_url(n.post_url.as_deref())?;
    let memo = clean_memo(n.memo.as_deref())?;
    let landing = clean_landing(n.landing_path.as_deref())?;

    // 짧은 코드 (겹치면 다시 만듦)
    for _ in 0..5 {
        let mut bytes = [0u8; 8];
        OsRng.fill_bytes(&mut bytes);
        const ABC: &[u8] = b"abcdefghijkmnpqrstuvwxyz23456789";
        let code: String = bytes
            .iter()
            .map(|b| ABC[(*b as usize) % ABC.len()] as char)
            .collect();
        let res: Result<i64, sqlx::Error> = sqlx::query_scalar(
            "INSERT INTO content_publications
                 (code, published_on, channel, format, keyword, content_row, post_url, landing_path, memo, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
        )
        .bind(&code)
        .bind(n.published_on)
        .bind(&n.channel)
        .bind(&n.format)
        .bind(keyword)
        .bind(n.content_row)
        .bind(&post_url)
        .bind(&landing)
        .bind(&memo)
        .bind(admin.0.user.id)
        .fetch_one(&state.pool)
        .await;
        match res {
            Ok(id) => {
                let tracking_url = format!("{}/go/{code}", frontend(&state));
                return Ok((
                    StatusCode::CREATED,
                    Json(
                        serde_json::json!({ "id": id, "code": code, "tracking_url": tracking_url }),
                    ),
                )
                    .into_response());
            }
            Err(sqlx::Error::Database(e)) if e.is_unique_violation() => continue,
            Err(e) => return Err(e.into()),
        }
    }
    Err(AppError::Conflict(
        "추적 코드를 만들지 못했어요. 다시 시도해 주세요".into(),
    ))
}

/// `PATCH /api/admin/content/publications/{id}`
pub async fn update(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<i64>,
    ApiJson(p): ApiJson<PublicationPatch>,
) -> Result<Json<serde_json::Value>, AppError> {
    if p.post_url.is_none() && p.memo.is_none() {
        return Err(AppError::Validation("바꿀 내용이 없어요".into()));
    }
    let url = clean_url(p.post_url.as_deref())?;
    let memo = clean_memo(p.memo.as_deref())?;
    let done = sqlx::query(
        "UPDATE content_publications SET
             post_url = CASE WHEN $2 THEN $3 ELSE post_url END,
             memo     = CASE WHEN $4 THEN $5 ELSE memo END,
             updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(p.post_url.is_some())
    .bind(&url)
    .bind(p.memo.is_some())
    .bind(&memo)
    .execute(&state.pool)
    .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound("발행 기록".into()));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// `DELETE /api/admin/content/publications/{id}`
pub async fn remove(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, AppError> {
    let done = sqlx::query("DELETE FROM content_publications WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound("발행 기록".into()));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// `PUT /api/admin/content/publications/{id}/metrics` — 그날까지의 누적 성과 (같은 날이면 덮어씀)
pub async fn upsert_metrics(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<i64>,
    ApiJson(m): ApiJson<MetricInput>,
) -> Result<Json<serde_json::Value>, AppError> {
    let values = [
        m.views,
        m.reach,
        m.likes,
        m.comments,
        m.saves,
        m.shares,
        m.profile_visits,
    ];
    if values.iter().all(Option::is_none) {
        return Err(AppError::Validation("숫자를 하나 이상 적어 주세요".into()));
    }
    if values
        .iter()
        .flatten()
        .any(|v| !(0..=MAX_COUNT).contains(v))
    {
        return Err(AppError::Validation(
            "수치는 0 이상 숫자로 적어 주세요".into(),
        ));
    }
    not_future(m.measured_on, "측정일")?;
    let published: Option<NaiveDate> =
        sqlx::query_scalar("SELECT published_on FROM content_publications WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    let published = published.ok_or_else(|| AppError::NotFound("발행 기록".into()))?;
    if m.measured_on < published {
        return Err(AppError::Validation(
            "측정일은 발행일보다 빠를 수 없어요".into(),
        ));
    }
    sqlx::query(
        "INSERT INTO content_metrics
             (publication_id, measured_on, views, reach, likes, comments, saves, shares, profile_visits)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (publication_id, measured_on) DO UPDATE SET
             views = EXCLUDED.views, reach = EXCLUDED.reach, likes = EXCLUDED.likes,
             comments = EXCLUDED.comments, saves = EXCLUDED.saves, shares = EXCLUDED.shares,
             profile_visits = EXCLUDED.profile_visits, source = 'manual', updated_at = now()",
    )
    .bind(id)
    .bind(m.measured_on)
    .bind(m.views)
    .bind(m.reach)
    .bind(m.likes)
    .bind(m.comments)
    .bind(m.saves)
    .bind(m.shares)
    .bind(m.profile_visits)
    .execute(&state.pool)
    .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// 링크 미리보기 로봇·크롤러 (클릭으로 세지 않음). 인스타그램 앱 안 브라우저(사람)는 셈
fn is_bot(headers: &HeaderMap) -> bool {
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    ua.is_empty()
        || [
            "bot",
            "crawler",
            "spider",
            "facebookexternalhit",
            "facebookcatalog",
            "preview",
            "slurp",
            "curl",
            "wget",
            "python-requests",
        ]
        .iter()
        .any(|w| ua.contains(w))
}

fn utm_medium(format: &str) -> &'static str {
    match format {
        "카드뉴스" => "cardnews",
        "릴스" => "reels",
        "FAQ" => "faq",
        "블로그" => "blog",
        _ => "etc",
    }
}

/// `GET /go/{code}` — 클릭 기록 후 냥집사로 이동 (없는 코드는 홈으로)
pub async fn open_link(
    State(state): State<AppState>,
    Path(code): Path<String>,
    headers: HeaderMap,
) -> Response {
    let base = frontend(&state);
    let valid = (6..=16).contains(&code.len())
        && code
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    let found: Option<(i64, String, String, String)> = if valid {
        sqlx::query_as(
            "SELECT id, channel, format, landing_path FROM content_publications WHERE code = $1",
        )
        .bind(&code)
        .fetch_optional(&state.pool)
        .await
        .unwrap_or_else(|e| {
            tracing::warn!("추적 링크 조회 실패: {e}");
            None
        })
    } else {
        None
    };
    let location = match found {
        Some((id, channel, format, landing)) => {
            if !is_bot(&headers)
                && let Err(e) =
                    sqlx::query("INSERT INTO content_link_clicks (publication_id) VALUES ($1)")
                        .bind(id)
                        .execute(&state.pool)
                        .await
            {
                tracing::warn!("추적 링크 클릭 기록 실패: {e}");
            }
            let sep = if landing.contains('?') { '&' } else { '?' };
            format!(
                "{base}{landing}{sep}utm_source={channel}&utm_medium={}&utm_campaign=pub_{code}",
                utm_medium(&format)
            )
        }
        None => format!("{base}/"),
    };
    (
        StatusCode::FOUND,
        [
            (header::LOCATION, location),
            (header::CACHE_CONTROL, "no-store".to_string()),
        ],
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn landing_must_stay_on_site() {
        assert_eq!(clean_landing(None).unwrap(), "/");
        assert_eq!(
            clean_landing(Some("/map?tab=price")).unwrap(),
            "/map?tab=price"
        );
        for bad in ["//evil.com", "https://evil.com", "map", "/\\evil", "/한글"] {
            assert!(clean_landing(Some(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn post_url_https_only() {
        assert_eq!(clean_url(Some("  ")).unwrap(), None);
        assert!(
            clean_url(Some("https://www.instagram.com/p/abc/"))
                .unwrap()
                .is_some()
        );
        assert!(clean_url(Some("http://x.com")).is_err());
        assert!(clean_url(Some("javascript:alert(1)")).is_err());
    }

    #[test]
    fn preview_bots_are_not_clicks() {
        let mut h = HeaderMap::new();
        h.insert(
            header::USER_AGENT,
            "facebookexternalhit/1.1".parse().unwrap(),
        );
        assert!(is_bot(&h));
        h.insert(
            header::USER_AGENT,
            "Mozilla/5.0 (iPhone) Instagram 300.0".parse().unwrap(),
        );
        assert!(!is_bot(&h));
    }
}
