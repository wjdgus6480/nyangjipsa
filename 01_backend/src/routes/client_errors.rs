//! 화면 오류 모음 API
//!
//! - `POST /api/client-errors` 사용자 화면이 오류를 보냄 (로그인 필요 없음, IP 별 1분 20건, 저장 시 IP 는 남기지 않음) → 204
//! - `GET /api/admin/client-errors?status=open|resolved|all&page=1` 관리자 목록 (+ 미해결·최근 24시간 수)
//! - `PATCH /api/admin/client-errors/{id}` `{resolved: bool}` 해결로 표시·다시 열기 → `{ok: true}`

use std::sync::OnceLock;

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
};
use serde::{Deserialize, Serialize};

use crate::{
    AppState,
    auth::extract::AdminUser,
    chat::limiter::RateLimiter,
    client_errors::{self, ClientErrorReport, ClientErrorRow},
    error::{ApiJson, AppError},
    routes::chat::ClientIp,
};

/// IP 별 1분 상한 (오류가 반복되는 화면이 서버를 두드리지 않게)
pub const REPORTS_PER_MINUTE: usize = 20;
const PAGE_SIZE: i64 = 30;

fn limiter() -> &'static RateLimiter {
    static L: OnceLock<RateLimiter> = OnceLock::new();
    L.get_or_init(|| RateLimiter::new(REPORTS_PER_MINUTE))
}

pub async fn report(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    ApiJson(r): ApiJson<ClientErrorReport>,
) -> Result<StatusCode, AppError> {
    if !limiter().allow(&ip) {
        return Err(AppError::TooManyRequests);
    }
    if let Some(clean) = client_errors::clean(&r) {
        let ua = headers
            .get(header::USER_AGENT)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if let Err(e) =
            client_errors::record(&state.pool, &clean, &client_errors::browser_family(ua)).await
        {
            // 오류 기록이 실패해도 사용자 화면에는 영향 없게 (서버 로그만)
            tracing::warn!("화면 오류 저장 실패: {e}");
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct ListResponse {
    pub items: Vec<ClientErrorRow>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
    /// 해결 안 된 오류 종류 수
    pub open: i64,
    /// 최근 24시간에 난 오류 종류 수
    pub last_24h: i64,
    /// 보관 기간 (일) — 이 기간 동안 다시 안 난 오류는 자동으로 지움
    pub keep_days: i32,
}

pub async fn admin_list(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Query(q): Query<ListQuery>,
) -> Result<Json<ListResponse>, AppError> {
    let status = q.status.as_deref().unwrap_or("open");
    if !matches!(status, "open" | "resolved" | "all") {
        return Err(AppError::Validation(
            "status 는 open·resolved·all 중 하나예요".into(),
        ));
    }
    // $1: open(미해결) | resolved(해결) | all — 고정 문장이라 SQL 에 값을 이어 붙이지 않음
    macro_rules! filter {
        () => {
            "($1 = 'all' OR ($1 = 'open' AND resolved_at IS NULL)
              OR ($1 = 'resolved' AND resolved_at IS NOT NULL))"
        };
    }
    let page = q.page.unwrap_or(1).max(1);
    let total: i64 = sqlx::query_scalar(concat!(
        "SELECT count(*) FROM client_errors WHERE ",
        filter!()
    ))
    .bind(status)
    .fetch_one(&state.pool)
    .await?;
    let items: Vec<ClientErrorRow> = sqlx::query_as(concat!(
        "SELECT id, kind, message, source, stack, last_path, last_browser, release, count,
                first_seen, last_seen, resolved_at
           FROM client_errors WHERE ",
        filter!(),
        " ORDER BY last_seen DESC, id DESC LIMIT $2 OFFSET $3"
    ))
    .bind(status)
    .bind(PAGE_SIZE)
    .bind((page - 1) * PAGE_SIZE)
    .fetch_all(&state.pool)
    .await?;
    let (open, last_24h): (i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE resolved_at IS NULL),
                count(*) FILTER (WHERE last_seen > now() - interval '24 hours')
           FROM client_errors",
    )
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(ListResponse {
        items,
        total,
        page,
        page_size: PAGE_SIZE,
        open,
        last_24h,
        keep_days: client_errors::KEEP_DAYS,
    }))
}

#[derive(Debug, Deserialize)]
pub struct UpdateBody {
    pub resolved: bool,
}

pub async fn admin_update(
    State(state): State<AppState>,
    AdminUser(_admin): AdminUser,
    Path(id): Path<i64>,
    ApiJson(b): ApiJson<UpdateBody>,
) -> Result<Json<serde_json::Value>, AppError> {
    let done = sqlx::query(
        "UPDATE client_errors SET resolved_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1",
    )
    .bind(id)
    .bind(b.resolved)
    .execute(&state.pool)
    .await?
    .rows_affected();
    if done == 0 {
        return Err(AppError::NotFound("오류 기록을 찾을 수 없습니다".into()));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}
