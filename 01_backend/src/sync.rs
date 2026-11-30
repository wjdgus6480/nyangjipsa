//! 공공데이터 동기화: 5개 업종 수집 → (좌표 없는 병원 주소→좌표) → 병원 파생(`hospitals`) → 신규 병원 더미 진료비 채우기.
//!
//! 서버가 켜져 있으면 `SYNC_INTERVAL_HOURS` 주기로 자동 실행할 수 있습니다(기본 꺼짐).
//! 수동 실행은 `cargo run --bin collect` 입니다.
//!
//! 데이터 보호: 기존 병원 id 와 진료비 가격은 바뀌지 않습니다. 신규 병원에만 가격을 채우고,
//! 삭제되는 것은 폐업 업소(와 그 진료비)뿐입니다.

use std::time::Duration;

use anyhow::bail;
use sqlx::PgPool;

use crate::{
    animal_business::BusinessType,
    collector::{self, DeriveStats},
    fees,
    geocode::{self, GeocodeStats, Geocoder},
    ingest::{self, Summary},
    phone::{self, PhoneStats},
    public_data::PublicDataClient,
};

/// 동기화 1회에 주소→좌표 변환할 최대 병원 수 (카카오 무료 한도 보호)
pub const GEOCODE_PER_SYNC: i64 = 500;
/// 동기화 한 번에 전화번호를 찾아볼 최대 병원 수 (카카오 무료 한도 보호)
const PHONES_PER_SYNC: i64 = 300;

/// 실패 시 다음 시도까지 최대 대기 시간
const RETRY_AFTER: Duration = Duration::from_secs(3600);

/// 어느 시점 이후 변경분을 받을지
#[derive(Debug, Clone)]
pub enum Since {
    /// 전체 수집
    Full,
    /// 업종별로 저장된 마지막 변경 시각 − 1일부터 (저장된 게 없으면 전체)
    Auto,
    /// 지정한 시각(YYYYMMDDHHMMSS) 이후
    Fixed(String),
}

#[derive(Debug, Clone)]
pub struct CollectOptions {
    pub types: Vec<BusinessType>,
    pub since: Since,
    pub max_pages: Option<u64>,
}

impl CollectOptions {
    /// 5개 업종 전체, 증분 수집(저장된 게 없는 업종은 전체)
    pub fn all_auto() -> Self {
        Self {
            types: BusinessType::ALL.to_vec(),
            since: Since::Auto,
            max_pages: None,
        }
    }
}

#[derive(Debug, Default)]
pub struct Report {
    pub summaries: Vec<(BusinessType, Summary)>,
    pub failed: Vec<(BusinessType, String)>,
    pub hospitals: Option<DeriveStats>,
    /// 새로 채운 더미 진료비 행 수
    pub new_fees: Option<u64>,
    /// 좌표 없는 병원 주소→좌표 변환 결과 (카카오 키가 있을 때)
    pub geocoded: Option<GeocodeStats>,
    /// 번호 없는 병원 전화번호 채우기 결과 (카카오 키가 있을 때)
    pub phones: Option<PhoneStats>,
}

impl Report {
    pub fn log(&self) {
        for (t, s) in &self.summaries {
            tracing::info!(
                "[{}] API 총 {}건 / 받은 {} / 신규 {} / 갱신 {} / 제외 {} / 좌표없음 {} / 폐업 {}(미저장) / 삭제 {}",
                t.label_ko(),
                s.total_count,
                s.fetched,
                s.inserted,
                s.updated,
                s.skipped,
                s.without_location,
                s.closed,
                s.removed
            );
        }
        for (t, e) in &self.failed {
            tracing::error!("[{}] 실패: {e}", t.label_ko());
        }
        if let Some(g) = &self.geocoded {
            tracing::info!(
                "좌표 없는 병원 주소→좌표: 시도 {} / 채움 {} / 실패 {}",
                g.tried,
                g.filled,
                g.failed
            );
        }
        if let Some(p) = &self.phones {
            tracing::info!(
                "번호 없는 병원 전화번호: 시도 {} / 채움 {} / 못 찾음 {} / 요청 실패 {}",
                p.tried,
                p.filled,
                p.not_found,
                p.failed
            );
        }
        if let Some(h) = &self.hospitals {
            tracing::info!(
                "병원 파생(hospitals): 저장 {} / 폐업 삭제 {} / 시군구 미확인 {} | 신규 진료비 {}건",
                h.upserted,
                h.removed,
                h.no_sigungu,
                self.new_fees.unwrap_or(0)
            );
        }
    }
}

/// 업종을 수집하고, 병원을 포함했다면 `hospitals` 파생과 신규 병원 더미 진료비 채우기까지 합니다.
/// 한 업종이 실패해도 나머지는 계속하고, 실패한 업종은 `Report.failed` 에 담습니다.
pub async fn collect_and_derive(
    client: &PublicDataClient,
    pool: &PgPool,
    opts: &CollectOptions,
) -> Report {
    collect_and_derive_with(client, pool, opts, None).await
}

/// `collect_and_derive` + 좌표 없는 영업 중 병원의 주소→좌표 변환(`geocoder` 가 있을 때, 병원 파생 전에)
pub async fn collect_and_derive_with(
    client: &PublicDataClient,
    pool: &PgPool,
    opts: &CollectOptions,
    geocoder: Option<&Geocoder>,
) -> Report {
    let mut report = Report::default();
    let mut hospital_ok = false;

    for &t in &opts.types {
        let since = match &opts.since {
            Since::Full => None,
            Since::Fixed(s) => Some(s.clone()),
            Since::Auto => match ingest::auto_since(pool, t).await {
                Ok(s) => s,
                Err(e) => {
                    report
                        .failed
                        .push((t, format!("증분 기준 시각 조회 실패: {e}")));
                    continue;
                }
            },
        };
        match ingest::collect_type(client, pool, t, since.as_deref(), opts.max_pages).await {
            Ok(s) => {
                hospital_ok |= t == BusinessType::Hospital;
                report.summaries.push((t, s));
            }
            Err(e) => report.failed.push((t, format!("{e:#}"))),
        }
    }

    if hospital_ok {
        if let Some(g) = geocoder {
            match geocode::fill_missing_hospital_locations(pool, g, GEOCODE_PER_SYNC).await {
                Ok(s) => report.geocoded = Some(s),
                Err(e) => report.failed.push((
                    BusinessType::Hospital,
                    format!("주소→좌표 변환 실패: {e:#}"),
                )),
            }
        }
        match collector::sync_hospitals_from_businesses(pool).await {
            Ok(h) => report.hospitals = Some(h),
            Err(e) => report
                .failed
                .push((BusinessType::Hospital, format!("병원 파생 실패: {e:#}"))),
        }
        // 신규 병원 중 번호가 없는 곳의 전화번호를 카카오 장소 검색으로 (확실한 곳만)
        if report.hospitals.is_some()
            && let Some(g) = geocoder
        {
            match phone::fill_missing_hospital_phones(pool, g, PHONES_PER_SYNC).await {
                Ok(s) => report.phones = Some(s),
                Err(e) => report.failed.push((
                    BusinessType::Hospital,
                    format!("전화번호 채우기 실패: {e:#}"),
                )),
            }
        }
        if report.hospitals.is_some() {
            match fees::fill_missing_dummy_fees(pool).await {
                Ok(n) => report.new_fees = Some(n),
                Err(e) => report.failed.push((
                    BusinessType::Hospital,
                    format!("더미 진료비 채우기 실패: {e:#}"),
                )),
            }
        }
    }
    report
}

/// 자동 동기화 1회 (증분)
async fn run_scheduled(
    client: &PublicDataClient,
    pool: &PgPool,
    geocoder: Option<&Geocoder>,
) -> anyhow::Result<()> {
    let report = collect_and_derive_with(client, pool, &CollectOptions::all_auto(), geocoder).await;
    report.log();
    if !report.failed.is_empty() {
        bail!(
            "동기화 실패 업종: {}",
            report
                .failed
                .iter()
                .map(|(t, _)| t.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        );
    }
    Ok(())
}

/// 마지막 수집(`animal_businesses.collected_at` 최댓값) 후 `every` 가 지났으면 즉시, 아니면 남은 시간만큼 대기.
/// 서버를 자주 재시작해도 동기화가 밀리거나 중복 실행되지 않게 합니다.
async fn initial_delay(pool: &PgPool, every: Duration) -> Duration {
    let remaining: Result<Option<f64>, _> = sqlx::query_scalar(
        "SELECT EXTRACT(EPOCH FROM (max(collected_at) + $1 * interval '1 second' - now()))::float8
         FROM animal_businesses",
    )
    .bind(every.as_secs() as f64)
    .fetch_one(pool)
    .await;
    match remaining {
        Ok(Some(secs)) if secs > 0.0 => Duration::from_secs_f64(secs),
        _ => Duration::ZERO,
    }
}

/// 백그라운드에서 `every` 주기로 동기화를 반복합니다. (한 번에 하나씩만 실행됨)
/// `geocoder` 가 있으면 좌표 없는 영업 중 병원의 좌표를 주소로 채웁니다.
pub fn spawn_scheduler(
    client: PublicDataClient,
    pool: PgPool,
    every: Duration,
    geocoder: Option<Geocoder>,
) {
    tokio::spawn(async move {
        let mut delay = initial_delay(&pool, every).await;
        loop {
            tracing::info!("다음 공공데이터 동기화까지 {}분", delay.as_secs() / 60);
            tokio::time::sleep(delay).await;
            delay = match run_scheduled(&client, &pool, geocoder.as_ref()).await {
                Ok(()) => every,
                Err(e) => {
                    tracing::error!("공공데이터 동기화 실패: {e:#}");
                    every.min(RETRY_AFTER)
                }
            };
        }
    });
}
