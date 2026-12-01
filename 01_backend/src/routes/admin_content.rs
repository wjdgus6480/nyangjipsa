//! 콘텐츠 스튜디오 관리자 API (`/api/admin/content/*`) — 냥집사 마케팅 자동화 Google Sheets 를 GAS 웹앱으로 **읽기만** 합니다.
//!
//! - `GET /content/sheets` 조회 가능한 탭 목록 (탭 이름·행·열 수)
//! - `GET /content/sheet?name=2_관심도분석` 탭 내용 (최대 500행 × 30열). 분석 탭(1~4)은 읽을 때 이력도 저장
//! - `GET /content/snapshots?name=2_관심도분석` 그 탭의 분석 이력 (날짜 목록, 최신순)
//! - `GET /content/snapshots/{id}` 이력 하나의 표 (`/content/sheet` 와 같은 모양)
//! - `POST /content/analysis` 지금 분석하기 (GAS runAll: 키워드 조사 → 관심도 → 연관 → 트렌드). 202 로 바로 답하고 뒤에서 실행
//! - `GET  /content/analysis` 분석 진행 상태 (화면이 몇 초마다 확인). 끝나면 바뀐 탭을 이력으로 저장
//!
//! 모든 핸들러는 `AdminUser` 로 매 요청 관리자 권한을 확인합니다. GAS 주소·비밀값은 응답·로그에 넣지 않습니다.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use std::sync::Mutex;

use axum::http::StatusCode;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::{
    AppState,
    auth::extract::AdminUser,
    content_history::{self, SnapshotMeta},
    error::AppError,
    gas::{ALLOWED_SHEETS, GasClient, GasError, SheetInfo, SheetTable},
};

#[derive(Debug, Serialize)]
pub struct SheetListResponse {
    pub sheets: Vec<SheetInfo>,
    /// 서버가 GAS 에서 받아 온 시각 (UTC). 화면의 "마지막 조회 시간"
    pub fetched_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct SheetResponse {
    pub sheet: SheetTable,
    pub fetched_at: DateTime<Utc>,
    /// 분석 탭이면 이 내용이 저장된 이력 (같은 내용이면 기존 이력). 저장 실패·이력 대상 아님이면 null
    pub snapshot: Option<SnapshotMeta>,
}

#[derive(Debug, Serialize)]
pub struct SnapshotListResponse {
    pub items: Vec<SnapshotMeta>,
}

/// 이력 목록 최대 개수 (주 1회 분석이면 1년 이상)
const MAX_SNAPSHOTS: i64 = 60;

#[derive(Debug, Deserialize)]
pub struct SheetQuery {
    pub name: Option<String>,
}

fn client(state: &AppState) -> Result<&GasClient, AppError> {
    state.gas.as_deref().ok_or_else(|| {
        AppError::Unavailable(
            "Google Sheets 연결이 설정되지 않았습니다 (서버 GAS_WEBAPP_URL·GAS_WEBAPP_SECRET)"
                .into(),
        )
    })
}

/// GAS 오류 → 화면 문구. 상세 원인은 서버 로그에만 남깁니다 (주소·비밀값은 오류에 들어 있지 않음).
fn map_err(e: GasError, sheet: Option<&str>) -> AppError {
    tracing::warn!(error = %e, "콘텐츠 스튜디오 GAS 조회 실패");
    match e {
        GasError::Network(_) => AppError::Unavailable(
            "Google Sheets 에서 응답이 없습니다. 잠시 후 다시 시도해 주세요".into(),
        ),
        GasError::Http(_) | GasError::Format => AppError::Unavailable(
            "Google Sheets 연결 설정을 확인해 주세요 (GAS 웹앱 배포·접근 권한)".into(),
        ),
        GasError::Remote(code) => match code.as_str() {
            "unauthorized" => AppError::Unavailable(
                "Google Sheets 연결 비밀값이 맞지 않습니다 (서버와 GAS 스크립트 속성 확인)".into(),
            ),
            "sheet_not_found" => {
                AppError::NotFound(format!("시트에 '{}' 탭이 없습니다", sheet.unwrap_or("?")))
            }
            "not_allowed" | "bad_request" => {
                AppError::Validation("조회할 수 없는 시트 탭입니다".into())
            }
            _ => AppError::Unavailable(
                "Google Sheets 조회 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요".into(),
            ),
        },
    }
}

/// 분석 실행 상태 (서버 한 대 기준, 메모리에만 둠 — 재시작하면 처음 상태)
#[derive(Debug, Clone, Default, Serialize)]
pub struct AnalysisJob {
    pub running: bool,
    pub started_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
    /// 마지막 실행 결과 (null = 아직 없음)
    pub ok: Option<bool>,
    /// 화면에 보여 줄 결과 문구
    pub message: Option<String>,
    /// 이번 분석으로 새로 저장된 이력 탭 수
    pub changed_tabs: Option<usize>,
}

static JOB: Mutex<Option<AnalysisJob>> = Mutex::new(None);
/// 다시 실행할 수 있기까지 (네이버 데이터랩 하루 호출 한도 보호)
pub const ANALYSIS_COOLDOWN_MINUTES: i64 = 5;

fn job() -> AnalysisJob {
    JOB.lock()
        .map(|j| j.clone().unwrap_or_default())
        .unwrap_or_default()
}

fn set_job(f: impl FnOnce(&mut AnalysisJob)) {
    if let Ok(mut g) = JOB.lock() {
        let j = g.get_or_insert_with(AnalysisJob::default);
        f(j);
    }
}

/// `GET /api/admin/content/analysis`
pub async fn analysis_status(_admin: AdminUser) -> Json<AnalysisJob> {
    Json(job())
}

/// `POST /api/admin/content/analysis` — 202 + 상태. 이미 돌고 있으면 409, 방금 돌렸으면 429
pub async fn start_analysis(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<(StatusCode, Json<AnalysisJob>), AppError> {
    let gas = state.gas.clone().ok_or_else(|| {
        AppError::Unavailable(
            "Google Sheets 연결이 설정되지 않았습니다 (서버 GAS_WEBAPP_URL·GAS_WEBAPP_SECRET)"
                .into(),
        )
    })?;
    {
        let mut g = JOB
            .lock()
            .map_err(|_| AppError::Internal("분석 상태 잠금 실패".into()))?;
        let j = g.get_or_insert_with(AnalysisJob::default);
        if j.running {
            return Err(AppError::Conflict(
                "이미 분석 중이에요. 끝나면 화면이 자동으로 바뀌어요".into(),
            ));
        }
        if let Some(s) = j.started_at
            && Utc::now() - s < Duration::minutes(ANALYSIS_COOLDOWN_MINUTES)
        {
            return Err(AppError::RateLimited(format!(
                "분석은 {ANALYSIS_COOLDOWN_MINUTES}분에 한 번만 할 수 있어요 (네이버 데이터랩 호출 한도 보호)"
            )));
        }
        *j = AnalysisJob {
            running: true,
            started_at: Some(Utc::now()),
            ..AnalysisJob::default()
        };
    }
    let pool = state.pool.clone();
    tokio::spawn(async move {
        let result = gas.run_analysis().await;
        let (ok, message, changed) = match result {
            Ok(sec) => {
                let n = content_history::snapshot_all(&gas, &pool).await;
                (true, format!("분석을 마쳤어요 ({sec}초)"), Some(n))
            }
            Err(e) => {
                tracing::warn!(error = %e, "콘텐츠 스튜디오 분석 실행 실패");
                let msg = match &e {
                    GasError::Remote(c) if c == "busy" => {
                        "다른 분석(자동 실행 등)이 돌고 있어요. 잠시 후 다시 눌러 주세요"
                            .to_string()
                    }
                    GasError::Remote(c) if c == "analysis_failed" => {
                        "분석 중 오류가 났어요. Apps Script 실행 기록을 확인해 주세요".to_string()
                    }
                    GasError::Network(_) => {
                        "Google Sheets 응답이 늦어요. 몇 분 뒤 [새로고침]으로 결과를 확인해 주세요"
                            .to_string()
                    }
                    _ => "분석을 실행하지 못했어요 (GAS 웹앱 배포·설정 확인)".to_string(),
                };
                (false, msg, None)
            }
        };
        set_job(|j| {
            j.running = false;
            j.finished_at = Some(Utc::now());
            j.ok = Some(ok);
            j.message = Some(message);
            j.changed_tabs = changed;
        });
    });
    Ok((StatusCode::ACCEPTED, Json(job())))
}

/// `GET /api/admin/content/sheets`
pub async fn list_sheets(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<Json<SheetListResponse>, AppError> {
    let gas = client(&state)?;
    let sheets = gas.list_sheets().await.map_err(|e| map_err(e, None))?;
    Ok(Json(SheetListResponse {
        sheets,
        fetched_at: Utc::now(),
    }))
}

/// `GET /api/admin/content/sheet?name=…` — 이름은 허용 목록(`ALLOWED_SHEETS`)만
pub async fn read_sheet(
    State(state): State<AppState>,
    _admin: AdminUser,
    Query(q): Query<SheetQuery>,
) -> Result<Json<SheetResponse>, AppError> {
    let name = q.name.as_deref().map(str::trim).unwrap_or("");
    if !ALLOWED_SHEETS.contains(&name) {
        return Err(AppError::Validation(format!(
            "name 은 다음 중 하나여야 합니다: {}",
            ALLOWED_SHEETS.join(", ")
        )));
    }
    let gas = client(&state)?;
    let sheet = gas
        .read_sheet(name)
        .await
        .map_err(|e| map_err(e, Some(name)))?;
    // 이력 저장은 실패해도 조회는 그대로 보여 줌
    let snapshot = content_history::save_snapshot(&state.pool, &sheet)
        .await
        .unwrap_or_else(|e| {
            tracing::warn!("분석 이력 저장 실패 ({name}): {e}");
            None
        });
    Ok(Json(SheetResponse {
        sheet,
        fetched_at: Utc::now(),
        snapshot,
    }))
}

/// `GET /api/admin/content/snapshots?name=…` — 분석 탭(1~4)의 이력 목록
pub async fn list_snapshots(
    State(state): State<AppState>,
    _admin: AdminUser,
    Query(q): Query<SheetQuery>,
) -> Result<Json<SnapshotListResponse>, AppError> {
    let name = q.name.as_deref().map(str::trim).unwrap_or("");
    if !content_history::is_snapshot_sheet(name) {
        return Err(AppError::Validation(format!(
            "name 은 다음 중 하나여야 합니다: {}",
            content_history::SNAPSHOT_SHEETS.join(", ")
        )));
    }
    let items = content_history::list_snapshots(&state.pool, name, MAX_SNAPSHOTS).await?;
    Ok(Json(SnapshotListResponse { items }))
}

/// `GET /api/admin/content/snapshots/{id}` — 이력 하나 (fetched_at = 처음 저장한 시각)
pub async fn get_snapshot(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<i64>,
) -> Result<Json<SheetResponse>, AppError> {
    let (meta, sheet) = content_history::load_snapshot(&state.pool, id)
        .await?
        .ok_or_else(|| AppError::NotFound("분석 이력".into()))?;
    Ok(Json(SheetResponse {
        sheet,
        fetched_at: meta.captured_at,
        snapshot: Some(meta),
    }))
}
