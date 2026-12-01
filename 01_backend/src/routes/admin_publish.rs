//! 콘텐츠 발행 기록·성과 (관리자) + 추적 링크
//!
//! 관리자 (`/api/admin/content/*`, `AdminUser` + CSRF):
//! - `GET    /publications` 발행 기록 전체 + 채널 프로필 링크 (성과 수치·링크 클릭 포함, 최신 발행순)
//! - `POST   /publications` `{published_on, channel, format, keyword, content_row?, post_url?, landing_path?, memo?}`
//! - `PATCH  /publications/{id}` 같은 칸 전체를 다시 보내 고치기 (빈 문자열 = 지우기). 추적 코드는 그대로
//! - `DELETE /publications/{id}` 잘못 적은 기록 지우기 (성과·클릭도 함께). 프로필 링크는 못 지움
//! - `PUT    /publications/{id}/metrics` `{measured_on, views?, reach?, likes?, comments?, saves?, shares?, profile_visits?}`
//!   그날까지의 누적값. 같은 날 다시 보내면 덮어씀
//!
//! 채널과 형식은 짝이 맞아야 합니다: 인스타그램 = 카드뉴스·릴스, 네이버 블로그 = 블로그 포스팅, 홈페이지 = FAQ, 기타 = 아무 형식.
//! 같은 초안(콘텐츠 행)을 같은 채널에 두 번 기록할 수 없습니다 (409).
//!
//! 공개:
//! - `GET /go/{code}?s=story|ad|post` 추적 링크. 클릭을 기록하고(미리보기 로봇 제외, IP 등 개인정보 저장 안 함)
//!   냥집사 화면으로 302 이동하면서 `utm_source / utm_medium / utm_campaign / utm_content(=자리)` 를 붙입니다.
//!   `s` 는 링크를 건 자리: story = 스토리 링크 스티커, ad = 광고 버튼, post = 글 본문 (프로필 링크는 자동으로 profile)
//! - 인스타그램 프로필 링크는 하나뿐이라 게시물마다 바꾸면 클릭이 엉뚱한 게시물에 잡힙니다.
//!   그래서 채널마다 "프로필 링크"(kind=profile)를 하나 두고 따로 집계하고, 게시물 링크는 스토리 링크 스티커·광고 버튼·블로그 본문에 씁니다.

use argon2::password_hash::rand_core::{OsRng, RngCore};
use axum::{
    Json,
    extract::{Path, Query, State},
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
/// 프로필 링크를 두는 채널
pub const PROFILE_CHANNELS: [&str; 1] = ["instagram"];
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
    /// 추적 링크 (`{프론트 주소}/go/{code}`, 자리는 `?s=story|ad|post`)
    #[sqlx(skip)]
    pub tracking_url: String,
    /// 자리별 클릭 (story·ad·post, 자리 표시 없는 옛 링크는 none)
    #[sqlx(skip)]
    pub clicks_by: std::collections::BTreeMap<String, i64>,
    #[sqlx(skip)]
    pub metrics: Vec<Metric>,
}

/// 채널 프로필에 상시로 거는 링크
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ProfileLink {
    pub id: i64,
    pub channel: String,
    pub code: String,
    pub landing_path: String,
    pub clicks_total: i64,
    #[sqlx(skip)]
    pub tracking_url: String,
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
    /// 채널 프로필 링크 (인스타그램)
    pub profile_links: Vec<ProfileLink>,
    /// 최근 `CLICK_DAYS` 일 클릭 (발행 기록·프로필 링크별, 날짜별)
    pub clicks_daily: Vec<DailyClicks>,
}

/// 새 기록·고치기 공통 입력
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationInput {
    pub published_on: NaiveDate,
    pub channel: String,
    pub format: String,
    pub keyword: String,
    pub content_row: Option<i32>,
    pub post_url: Option<String>,
    pub landing_path: Option<String>,
    pub memo: Option<String>,
}

/// 검사를 통과한 값
struct Clean {
    published_on: NaiveDate,
    channel: String,
    format: String,
    keyword: String,
    content_row: Option<i32>,
    post_url: Option<String>,
    landing_path: String,
    memo: Option<String>,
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

/// 채널에 올릴 수 있는 형식
pub fn format_fits(channel: &str, format: &str) -> bool {
    match channel {
        "instagram" => matches!(format, "카드뉴스" | "릴스"),
        "blog" => format == "블로그",
        "homepage" => format == "FAQ",
        _ => true,
    }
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

fn validate(n: &PublicationInput) -> Result<Clean, AppError> {
    if !CHANNELS.contains(&n.channel.as_str()) {
        return Err(AppError::Validation("채널을 골라 주세요".into()));
    }
    if !FORMATS.contains(&n.format.as_str()) {
        return Err(AppError::Validation("형식을 골라 주세요".into()));
    }
    if !format_fits(&n.channel, &n.format) {
        return Err(AppError::Validation(
            "채널과 형식이 맞지 않아요 (인스타그램 = 카드뉴스·릴스, 네이버 블로그 = 블로그 포스팅, 홈페이지 = FAQ)".into(),
        ));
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
    Ok(Clean {
        published_on: n.published_on,
        channel: n.channel.clone(),
        format: n.format.clone(),
        keyword: keyword.to_string(),
        content_row: n.content_row,
        post_url: clean_url(n.post_url.as_deref())?,
        landing_path: clean_landing(n.landing_path.as_deref())?,
        memo: clean_memo(n.memo.as_deref())?,
    })
}

/// 이미 같은 콘텐츠를 기록했는지 (자기 자신 `except` 는 빼고) → 409 문구
async fn check_duplicate(state: &AppState, c: &Clean, except: Option<i64>) -> Result<(), AppError> {
    let dup: Option<(NaiveDate, String)> = sqlx::query_as(
        "SELECT published_on, keyword FROM content_publications
         WHERE kind = 'post' AND channel = $1 AND ($5::bigint IS NULL OR id <> $5)
           AND (($2::int IS NOT NULL AND content_row = $2)
                OR (keyword = $3 AND format = $4 AND published_on = $6))
         LIMIT 1",
    )
    .bind(&c.channel)
    .bind(c.content_row)
    .bind(&c.keyword)
    .bind(&c.format)
    .bind(except)
    .bind(c.published_on)
    .fetch_optional(&state.pool)
    .await?;
    match dup {
        Some((d, k)) => Err(AppError::Conflict(format!(
            "이미 같은 콘텐츠의 발행 기록이 있어요 ({d} {k}). 기존 기록을 [수정]해 주세요"
        ))),
        None => Ok(()),
    }
}

fn new_code() -> String {
    let mut bytes = [0u8; 8];
    OsRng.fill_bytes(&mut bytes);
    const ABC: &[u8] = b"abcdefghijkmnpqrstuvwxyz23456789";
    bytes
        .iter()
        .map(|b| ABC[(*b as usize) % ABC.len()] as char)
        .collect()
}

/// 채널 프로필 링크가 없으면 만듦 (지도 화면으로 보냄)
async fn ensure_profile_links(state: &AppState) -> Result<(), AppError> {
    for ch in PROFILE_CHANNELS {
        sqlx::query(
            "INSERT INTO content_publications (code, kind, published_on, channel, format, keyword, landing_path)
             VALUES ($1, 'profile', $2, $3, '기타', '프로필 링크', '/map')
             ON CONFLICT (channel) WHERE kind = 'profile' DO NOTHING",
        )
        .bind(new_code())
        .bind(today_kst())
        .bind(ch)
        .execute(&state.pool)
        .await?;
    }
    Ok(())
}

async fn load_all(state: &AppState) -> Result<PublicationList, AppError> {
    ensure_profile_links(state).await?;
    let mut items: Vec<Publication> = sqlx::query_as(
        "SELECT p.id, p.code, p.published_on, p.channel, p.format, p.keyword, p.content_row,
                p.post_url, p.landing_path, p.memo, p.created_at,
                (SELECT count(*) FROM content_link_clicks c WHERE c.publication_id = p.id) AS clicks_total
         FROM content_publications p WHERE p.kind = 'post'
         ORDER BY p.published_on DESC, p.id DESC",
    )
    .fetch_all(&state.pool)
    .await?;
    let mut profile_links: Vec<ProfileLink> = sqlx::query_as(
        "SELECT p.id, p.channel, p.code, p.landing_path,
                (SELECT count(*) FROM content_link_clicks c WHERE c.publication_id = p.id) AS clicks_total
         FROM content_publications p WHERE p.kind = 'profile' ORDER BY p.channel",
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

    let by_place: Vec<(i64, Option<String>, i64)> = sqlx::query_as(
        "SELECT publication_id, placement, count(*) FROM content_link_clicks GROUP BY 1, 2",
    )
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
        for (id, place, n) in &by_place {
            if *id == p.id {
                p.clicks_by
                    .insert(place.clone().unwrap_or_else(|| "none".into()), *n);
            }
        }
    }
    for l in &mut profile_links {
        l.tracking_url = format!("{base}/go/{}", l.code);
    }
    Ok(PublicationList {
        today,
        items,
        profile_links,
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

/// 고유 인덱스(같은 초안·같은 채널)에 걸리면 409
fn conflict_or(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::Database(d)
            if d.constraint() == Some("content_publications_row_channel_uniq") =>
        {
            AppError::Conflict(
                "이미 같은 초안의 발행 기록이 있어요. 기존 기록을 [수정]해 주세요".into(),
            )
        }
        _ => e.into(),
    }
}

/// `POST /api/admin/content/publications` → 201 `{id, code, tracking_url}`
pub async fn create(
    State(state): State<AppState>,
    admin: AdminUser,
    ApiJson(n): ApiJson<PublicationInput>,
) -> Result<Response, AppError> {
    let c = validate(&n)?;
    check_duplicate(&state, &c, None).await?;

    // 짧은 코드 (겹치면 다시 만듦)
    for _ in 0..5 {
        let code = new_code();
        let res: Result<i64, sqlx::Error> = sqlx::query_scalar(
            "INSERT INTO content_publications
                 (code, published_on, channel, format, keyword, content_row, post_url, landing_path, memo, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
        )
        .bind(&code)
        .bind(c.published_on)
        .bind(&c.channel)
        .bind(&c.format)
        .bind(&c.keyword)
        .bind(c.content_row)
        .bind(&c.post_url)
        .bind(&c.landing_path)
        .bind(&c.memo)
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
            Err(sqlx::Error::Database(e))
                if e.is_unique_violation()
                    && e.constraint() != Some("content_publications_row_channel_uniq") =>
            {
                continue;
            }
            Err(e) => return Err(conflict_or(e)),
        }
    }
    Err(AppError::Conflict(
        "추적 코드를 만들지 못했어요. 다시 시도해 주세요".into(),
    ))
}

/// `PATCH /api/admin/content/publications/{id}` — 발행 기록 고치기 (추적 코드·클릭·성과는 그대로)
pub async fn update(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<i64>,
    ApiJson(n): ApiJson<PublicationInput>,
) -> Result<Json<serde_json::Value>, AppError> {
    let kind: Option<String> =
        sqlx::query_scalar("SELECT kind FROM content_publications WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?;
    match kind.as_deref() {
        None => return Err(AppError::NotFound("발행 기록".into())),
        Some("profile") => {
            return Err(AppError::Validation("프로필 링크는 고칠 수 없어요".into()));
        }
        _ => {}
    }
    let c = validate(&n)?;
    // 이미 적은 성과보다 발행일을 늦출 수 없음
    let first_metric: Option<NaiveDate> = sqlx::query_scalar(
        "SELECT min(measured_on) FROM content_metrics WHERE publication_id = $1",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await?;
    if matches!(first_metric, Some(m) if m < c.published_on) {
        return Err(AppError::Validation(
            "이미 입력한 성과의 측정일보다 발행일을 늦출 수 없어요".into(),
        ));
    }
    check_duplicate(&state, &c, Some(id)).await?;
    sqlx::query(
        "UPDATE content_publications SET
             published_on = $2, channel = $3, format = $4, keyword = $5, content_row = $6,
             post_url = $7, landing_path = $8, memo = $9, updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(c.published_on)
    .bind(&c.channel)
    .bind(&c.format)
    .bind(&c.keyword)
    .bind(c.content_row)
    .bind(&c.post_url)
    .bind(&c.landing_path)
    .bind(&c.memo)
    .execute(&state.pool)
    .await
    .map_err(conflict_or)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// `DELETE /api/admin/content/publications/{id}` (프로필 링크는 지우지 않음)
pub async fn remove(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, AppError> {
    let done = sqlx::query("DELETE FROM content_publications WHERE id = $1 AND kind = 'post'")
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
    let published: Option<NaiveDate> = sqlx::query_scalar(
        "SELECT published_on FROM content_publications WHERE id = $1 AND kind = 'post'",
    )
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

/// 링크 미리보기 로봇·크롤러 (클릭으로 세지 않음).
/// 인스타그램·네이버·카카오톡 앱 안 브라우저(사람)는 셈 — "NAVER(inapp" 은 사람, "Yeti" 는 네이버 검색 로봇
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
            "meta-externalagent",
            "preview",
            "slurp",
            "yeti",
            "daumoa",
            "kakaotalk-scrap",
            "headless",
            "whatsapp",
            "curl",
            "wget",
            "python-requests",
        ]
        .iter()
        .any(|w| ua.contains(w))
}

fn utm_medium(kind: &str, format: &str) -> &'static str {
    if kind == "profile" {
        return "profile";
    }
    match format {
        "카드뉴스" => "cardnews",
        "릴스" => "reels",
        "FAQ" => "faq",
        "블로그" => "blog",
        _ => "etc",
    }
}

#[derive(Debug, Deserialize)]
pub struct GoQuery {
    /// 링크를 건 자리 (story·ad·post). 모르는 값은 무시
    pub s: Option<String>,
}

/// `GET /go/{code}` — 클릭 기록 후 냥집사로 이동 (없는 코드는 홈으로)
pub async fn open_link(
    State(state): State<AppState>,
    Path(code): Path<String>,
    Query(q): Query<GoQuery>,
    headers: HeaderMap,
) -> Response {
    let base = frontend(&state);
    let valid = (6..=16).contains(&code.len())
        && code
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    let found: Option<(i64, String, String, String, String)> = if valid {
        sqlx::query_as(
            "SELECT id, kind, channel, format, landing_path FROM content_publications WHERE code = $1",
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
        Some((id, kind, channel, format, landing)) => {
            let placement: Option<&str> = if kind == "profile" {
                Some("profile")
            } else {
                match q.s.as_deref() {
                    Some(p @ ("story" | "ad" | "post")) => Some(p),
                    _ => None,
                }
            };
            if !is_bot(&headers)
                && let Err(e) = sqlx::query(
                    "INSERT INTO content_link_clicks (publication_id, placement) VALUES ($1, $2)",
                )
                .bind(id)
                .bind(placement)
                .execute(&state.pool)
                .await
            {
                tracing::warn!("추적 링크 클릭 기록 실패: {e}");
            }
            let sep = if landing.contains('?') { '&' } else { '?' };
            let campaign = if kind == "profile" {
                format!("{channel}_profile")
            } else {
                format!("pub_{code}")
            };
            let content = placement
                .map(|p| format!("&utm_content={p}"))
                .unwrap_or_default();
            format!(
                "{base}{landing}{sep}utm_source={channel}&utm_medium={}&utm_campaign={campaign}{content}",
                utm_medium(&kind, &format)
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
    fn channel_and_format_pairs() {
        assert!(format_fits("instagram", "릴스") && format_fits("instagram", "카드뉴스"));
        assert!(!format_fits("instagram", "블로그"));
        assert!(format_fits("blog", "블로그") && !format_fits("blog", "릴스"));
        assert!(format_fits("homepage", "FAQ") && format_fits("etc", "기타"));
    }

    #[test]
    fn preview_bots_are_not_clicks() {
        let ua = |s: &str| {
            let mut h = HeaderMap::new();
            h.insert(header::USER_AGENT, s.parse().unwrap());
            is_bot(&h)
        };
        assert!(ua("facebookexternalhit/1.1"));
        assert!(ua(
            "Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)"
        ));
        assert!(ua("Mozilla/5.0 (compatible; Daumoa/4.0)"));
        assert!(!ua("Mozilla/5.0 (iPhone) Instagram 300.0"));
        assert!(!ua(
            "Mozilla/5.0 (Linux; Android 14) NAVER(inapp; search; 2000; 12.5.3)"
        ));
    }
}
