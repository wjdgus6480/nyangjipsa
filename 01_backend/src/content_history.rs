//! 콘텐츠 스튜디오 분석 이력 — GAS 분석 탭(1~4단계)을 읽을 때마다 내용이 바뀌었으면 한 벌씩 DB 에 저장합니다.
//!
//! GAS 는 분석을 다시 돌리면 탭을 지우고 새로 쓰기 때문에 시트에는 "가장 최근 결과"만 남습니다.
//! 여기서 저장한 스냅샷으로 관리자 화면이 날짜별 조회·이전 분석과 비교를 합니다.
//! - 같은 내용이면 새로 저장하지 않고 `last_seen_at` 만 갱신 (`sheet_name + content_hash` 유일)
//! - 시트 제목의 "(2026-09-04 ~ 2026-11-26)" 를 분석 기간으로 저장
//! - 주기 작업(`spawn_scheduler`)이 관리자가 화면을 열지 않아도 정해진 시간마다 탭을 읽어 저장

use std::{sync::Arc, time::Duration};

use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::gas::{GasClient, SheetTable};

/// 이력을 남기는 탭 (콘텐츠·성과 탭은 행이 쌓이는 구조라 제외)
pub const SNAPSHOT_SHEETS: [&str; 4] = [
    "1_키워드조사",
    "2_관심도분석",
    "3_연관키워드",
    "4_검색트렌드",
];

/// 스냅샷 요약 (목록·응답에 쓰는 부분, 표 내용 제외)
#[derive(Debug, Clone, Serialize, sqlx::FromRow, PartialEq)]
pub struct SnapshotMeta {
    pub id: i64,
    pub sheet_name: String,
    pub period_start: Option<NaiveDate>,
    pub period_end: Option<NaiveDate>,
    pub captured_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
}

pub fn is_snapshot_sheet(name: &str) -> bool {
    SNAPSHOT_SHEETS.contains(&name)
}

/// 표 내용의 지문 (행·칸 문자열 그대로)
fn content_hash(rows: &[Vec<String>]) -> String {
    let mut h = Sha256::new();
    for r in rows {
        for c in r {
            h.update(c.as_bytes());
            h.update([0x1f]);
        }
        h.update([0x1e]);
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// 앞쪽 행에서 "YYYY-MM-DD ~ YYYY-MM-DD" 를 찾아 분석 기간으로 (없으면 None)
pub fn find_period(rows: &[Vec<String>]) -> Option<(NaiveDate, NaiveDate)> {
    rows.iter().take(40).flatten().find_map(|cell| {
        let s = cell.as_str();
        let i = s.find('~')?;
        let a = last_date(&s[..i])?;
        let b = first_date(&s[i + 1..])?;
        (a <= b).then_some((a, b))
    })
}

fn first_date(s: &str) -> Option<NaiveDate> {
    let t = s.trim_start();
    NaiveDate::parse_from_str(t.get(..10)?, "%Y-%m-%d").ok()
}

fn last_date(s: &str) -> Option<NaiveDate> {
    let t = s.trim_end();
    let n = t.len();
    NaiveDate::parse_from_str(t.get(n.checked_sub(10)?..)?, "%Y-%m-%d").ok()
}

/// 탭 내용 저장. 이력 대상이 아니거나 비어 있으면 None. 같은 내용이면 기존 스냅샷의 확인 시각만 갱신
pub async fn save_snapshot(
    pool: &PgPool,
    sheet: &SheetTable,
) -> Result<Option<SnapshotMeta>, sqlx::Error> {
    if !is_snapshot_sheet(&sheet.name) || sheet.rows.is_empty() {
        return Ok(None);
    }
    let hash = content_hash(&sheet.rows);
    let period = find_period(&sheet.rows);
    let rows = serde_json::to_value(&sheet.rows).unwrap_or_default();
    let meta: SnapshotMeta = sqlx::query_as(
        "INSERT INTO content_sheet_snapshots
             (sheet_name, content_hash, period_start, period_end, rows, total_rows, total_cols, truncated)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (sheet_name, content_hash) DO UPDATE SET last_seen_at = now()
         RETURNING id, sheet_name, period_start, period_end, captured_at, last_seen_at",
    )
    .bind(&sheet.name)
    .bind(&hash)
    .bind(period.map(|p| p.0))
    .bind(period.map(|p| p.1))
    .bind(rows)
    .bind(i32::try_from(sheet.total_rows).unwrap_or(i32::MAX))
    .bind(i32::try_from(sheet.total_cols).unwrap_or(i32::MAX))
    .bind(sheet.truncated)
    .fetch_one(pool)
    .await?;
    Ok(Some(meta))
}

/// 탭의 스냅샷 목록 (최신순, 최대 `limit` 개)
pub async fn list_snapshots(
    pool: &PgPool,
    sheet: &str,
    limit: i64,
) -> Result<Vec<SnapshotMeta>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, sheet_name, period_start, period_end, captured_at, last_seen_at
         FROM content_sheet_snapshots WHERE sheet_name = $1
         ORDER BY captured_at DESC, id DESC LIMIT $2",
    )
    .bind(sheet)
    .bind(limit)
    .fetch_all(pool)
    .await
}

type SnapshotRow = (
    i64,
    String,
    Option<NaiveDate>,
    Option<NaiveDate>,
    DateTime<Utc>,
    DateTime<Utc>,
    serde_json::Value,
    i32,
    i32,
    bool,
);

/// 스냅샷 하나를 시트 표 모양으로
pub async fn load_snapshot(
    pool: &PgPool,
    id: i64,
) -> Result<Option<(SnapshotMeta, SheetTable)>, sqlx::Error> {
    let row: Option<SnapshotRow> = sqlx::query_as(
        "SELECT id, sheet_name, period_start, period_end, captured_at, last_seen_at,
                    rows, total_rows, total_cols, truncated
             FROM content_sheet_snapshots WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(
        row.map(|(id, name, ps, pe, cap, seen, rows, tr, tc, trunc)| {
            let meta = SnapshotMeta {
                id,
                sheet_name: name.clone(),
                period_start: ps,
                period_end: pe,
                captured_at: cap,
                last_seen_at: seen,
            };
            let table = SheetTable {
                name,
                total_rows: tr.max(0) as u64,
                total_cols: tc.max(0) as u64,
                rows: serde_json::from_value(rows).unwrap_or_default(),
                truncated: trunc,
            };
            (meta, table)
        }),
    )
}

/// 이력 탭 4개를 한 번 읽어 저장. 저장(새 내용)한 탭 수를 돌려줍니다.
pub async fn snapshot_all(gas: &GasClient, pool: &PgPool) -> usize {
    let mut changed = 0;
    for name in SNAPSHOT_SHEETS {
        match gas.read_sheet(name).await {
            Ok(table) => match save_snapshot(pool, &table).await {
                Ok(Some(m)) if m.captured_at == m.last_seen_at => changed += 1,
                Ok(_) => {}
                Err(e) => tracing::warn!("분석 이력 저장 실패 ({name}): {e}"),
            },
            Err(e) => tracing::warn!("분석 이력: 시트 읽기 실패 ({name}): {e}"),
        }
    }
    changed
}

/// 서버가 켜져 있는 동안 `every` 마다 분석 탭을 읽어 이력을 남깁니다 (첫 실행은 시작 2분 뒤).
pub fn spawn_scheduler(gas: Arc<GasClient>, pool: PgPool, every: Duration) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(120)).await;
        loop {
            let n = snapshot_all(&gas, &pool).await;
            if n > 0 {
                tracing::info!("콘텐츠 스튜디오 분석 이력: 새 분석 결과 {n}개 탭 저장");
            }
            tokio::time::sleep(every).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(v: &[&[&str]]) -> Vec<Vec<String>> {
        v.iter()
            .map(|r| r.iter().map(|c| c.to_string()).collect())
            .collect()
    }

    #[test]
    fn period_is_read_from_title() {
        let r = rows(&[
            &["■ 키워드 관심도 · 우선순위 (2026-09-04 ~ 2026-11-26)"],
            &["순위"],
        ]);
        assert_eq!(
            find_period(&r),
            Some((
                NaiveDate::from_ymd_opt(2026, 9, 4).unwrap(),
                NaiveDate::from_ymd_opt(2026, 11, 26).unwrap()
            ))
        );
        let r = rows(&[&["■ 주간 추이 (2026-09-04 ~ 2026-11-26, 상대지수)"]]);
        assert!(find_period(&r).is_some());
        assert_eq!(find_period(&rows(&[&["키워드", "~"], &["a~b"]])), None);
    }

    #[test]
    fn hash_changes_with_content_only() {
        let a = rows(&[&["a", "b"], &["c"]]);
        let b = rows(&[&["a", "b"], &["c"]]);
        let c = rows(&[&["a", "bc"]]);
        let d = rows(&[&["ab", "c"]]);
        assert_eq!(content_hash(&a), content_hash(&b));
        assert_ne!(content_hash(&c), content_hash(&d));
    }
}
