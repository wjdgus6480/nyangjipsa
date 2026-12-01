//! 콘텐츠 초안 만들기·삭제 (관리자, `/api/admin/content/*`) — GAS 웹앱이 5_냥집사콘텐츠 탭에 씁니다.
//!
//! - `POST /content/generate` `{keywords: [1~5개], formats?: [카드뉴스|릴스|FAQ|블로그], force?: bool}`
//!   [콘텐츠 제작하기]. AI 호출이라 몇 분 걸려 202 로 바로 답하고 뒤에서 실행
//! - `GET  /content/generate` 만들기 진행 상태 (화면이 몇 초마다 확인)
//! - `POST /content/drafts/status` `{row, keyword, status: "삭제"|"검수 대기"}` 초안 삭제(숨김)·되살리기.
//!   시트 행을 지우지 않아 발행 기록의 콘텐츠 행 번호가 그대로 유지됩니다. 행의 키워드가 다르면 409
//!
//! 키워드는 GAS 가 '2_관심도분석' 선정(콘텐츠 후보) 안에서만 만들고, C등급·근거자료 없는 B등급은 건너뜁니다 (안전 규칙 유지).

use std::sync::Mutex;

use axum::{Json, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::{
    AppState,
    auth::extract::AdminUser,
    error::{ApiJson, AppError},
    gas::{GasClient, GasError},
};

pub const CONTENT_FORMATS: [&str; 4] = ["카드뉴스", "릴스", "FAQ", "블로그"];
pub const MAX_KEYWORDS: usize = 5;

/// 만들기 진행 상태 (서버 메모리, 재시작하면 처음 상태)
#[derive(Debug, Clone, Default, Serialize)]
pub struct GenerateJob {
    pub running: bool,
    pub keywords: Vec<String>,
    pub started_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
    pub ok: Option<bool>,
    pub message: Option<String>,
    /// 추가한 초안 수
    pub made: Option<u64>,
    /// 건너뛴 것 ("키워드(이유)")
    pub skipped: Vec<String>,
}

static JOB: Mutex<Option<GenerateJob>> = Mutex::new(None);

fn job() -> GenerateJob {
    JOB.lock()
        .map(|j| j.clone().unwrap_or_default())
        .unwrap_or_default()
}

fn gas(state: &AppState) -> Result<std::sync::Arc<GasClient>, AppError> {
    state.gas.clone().ok_or_else(|| {
        AppError::Unavailable(
            "Google Sheets 연결이 설정되지 않았습니다 (서버 GAS_WEBAPP_URL·GAS_WEBAPP_SECRET)"
                .into(),
        )
    })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GenerateInput {
    pub keywords: Vec<String>,
    pub formats: Option<Vec<String>>,
    pub force: Option<bool>,
}

/// `GET /api/admin/content/generate`
pub async fn status(_admin: AdminUser) -> Json<GenerateJob> {
    Json(job())
}

/// `POST /api/admin/content/generate` — 202 + 상태. 이미 만들고 있으면 409
pub async fn start(
    State(state): State<AppState>,
    _admin: AdminUser,
    ApiJson(n): ApiJson<GenerateInput>,
) -> Result<(StatusCode, Json<GenerateJob>), AppError> {
    let mut keywords: Vec<String> = Vec::new();
    for k in n.keywords.iter().map(|k| k.trim()) {
        if k.is_empty() || k.chars().count() > 100 {
            return Err(AppError::Validation("키워드가 올바르지 않아요".into()));
        }
        if !keywords.iter().any(|x| x == k) {
            keywords.push(k.to_string());
        }
    }
    if keywords.is_empty() || keywords.len() > MAX_KEYWORDS {
        return Err(AppError::Validation(format!(
            "키워드를 1~{MAX_KEYWORDS}개 골라 주세요"
        )));
    }
    let formats = n.formats.unwrap_or_default();
    if formats
        .iter()
        .any(|f| !CONTENT_FORMATS.contains(&f.as_str()))
    {
        return Err(AppError::Validation(
            "형식은 카드뉴스·릴스·FAQ·블로그 중에서 골라 주세요".into(),
        ));
    }
    let gas = gas(&state)?;
    {
        let mut g = JOB
            .lock()
            .map_err(|_| AppError::Internal("만들기 상태 잠금 실패".into()))?;
        let j = g.get_or_insert_with(GenerateJob::default);
        if j.running {
            return Err(AppError::Conflict(
                "이미 콘텐츠를 만들고 있어요. 끝나면 화면이 자동으로 바뀌어요".into(),
            ));
        }
        *j = GenerateJob {
            running: true,
            keywords: keywords.clone(),
            started_at: Some(Utc::now()),
            ..GenerateJob::default()
        };
    }
    let force = n.force.unwrap_or(false);
    tokio::spawn(async move {
        let res = gas.generate_content(&keywords, &formats, force).await;
        let (ok, message, made, skipped) = match res {
            Ok(r) => {
                let msg = if r.made > 0 {
                    format!("초안 {}건을 만들었어요 ({}초)", r.made, r.seconds)
                } else {
                    "새로 만든 초안이 없어요 (건너뛴 이유를 확인해 주세요)".to_string()
                };
                (true, msg, Some(r.made), r.skipped)
            }
            Err(e) => {
                tracing::warn!(error = %e, "콘텐츠 만들기 실패");
                let msg = match &e {
                    GasError::Remote(c) if c == "busy" => {
                        "다른 작업(분석·자동 실행)이 돌고 있어요. 잠시 후 다시 눌러 주세요"
                    }
                    GasError::Network(_) => {
                        "응답이 늦어요. 몇 분 뒤 [새로고침]으로 결과를 확인해 주세요"
                    }
                    _ => "콘텐츠를 만들지 못했어요 (Apps Script 실행 기록 확인)",
                };
                (false, msg.to_string(), None, Vec::new())
            }
        };
        if let Ok(mut g) = JOB.lock() {
            let j = g.get_or_insert_with(GenerateJob::default);
            j.running = false;
            j.finished_at = Some(Utc::now());
            j.ok = Some(ok);
            j.message = Some(message);
            j.made = made;
            j.skipped = skipped;
        }
    });
    Ok((StatusCode::ACCEPTED, Json(job())))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StatusInput {
    pub row: u32,
    pub keyword: String,
    pub status: String,
}

/// `POST /api/admin/content/drafts/status` — 초안 삭제(숨김)·되살리기
pub async fn set_status(
    State(state): State<AppState>,
    _admin: AdminUser,
    ApiJson(n): ApiJson<StatusInput>,
) -> Result<Json<serde_json::Value>, AppError> {
    if n.row < 2 || !matches!(n.status.as_str(), "삭제" | "검수 대기") {
        return Err(AppError::Validation("바꿀 수 없는 상태예요".into()));
    }
    let keyword = n.keyword.trim();
    if keyword.is_empty() || keyword.chars().count() > 100 {
        return Err(AppError::Validation("키워드가 올바르지 않아요".into()));
    }
    let gas = gas(&state)?;
    gas.set_content_status(n.row, keyword, &n.status)
        .await
        .map_err(|e| {
            tracing::warn!(error = %e, "초안 상태 바꾸기 실패");
            match e {
                GasError::Remote(c) if c == "row_mismatch" => AppError::Conflict(
                    "그 사이 시트가 바뀌었어요. [새로고침] 후 다시 해 주세요".into(),
                ),
                GasError::Remote(c) if c == "busy" => {
                    AppError::Conflict("다른 작업이 돌고 있어요. 잠시 후 다시 해 주세요".into())
                }
                _ => AppError::Unavailable(
                    "Google Sheets 에 반영하지 못했어요. 잠시 후 다시 해 주세요".into(),
                ),
            }
        })?;
    Ok(Json(
        serde_json::json!({ "ok": true, "row": n.row, "status": n.status }),
    ))
}
