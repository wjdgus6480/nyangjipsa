//! 전화번호가 없는 영업 중 동물병원의 번호를 카카오 장소 검색으로 채웁니다 (2026-11-30 사용자 요청).
//!
//! 잘못된 번호를 넣지 않는 것이 가장 중요해서, 아래를 모두 만족하는 곳이 **딱 하나**일 때만 채웁니다.
//! - 이름이 같음 (띄어쓰기·"동물병원"·"24시" 같은 공통 낱말을 뺀 핵심 이름이 서로 포함)
//! - 핵심 이름이 완전히 같으면 500m 이내, 일부만 같으면 150m 이내
//!   (공공데이터 좌표가 실제와 수백 m 어긋난 곳이 있어서. 근처에 같은 이름이 둘이면 번호가 둘이라 채우지 않음)
//! - 카카오 분류가 동물병원이거나 이름에 "동물"이 들어감
//! - 번호 형식이 올바름
//!
//! 채운 번호는 `phone_source = 'kakao'` 로 표시하고, 공공데이터 동기화가 지우지 않습니다.
//! 못 찾은 곳은 `phone_lookup_at` 을 남겨 30일 동안 다시 찾지 않습니다 (카카오 무료 한도 보호).
//! 카카오에는 병원 이름과 좌표(공공데이터)만 보냅니다.

use std::time::Duration;

use serde::Serialize;
use sqlx::PgPool;

use crate::geocode::{Geocoder, PlaceDoc};

/// 우리 좌표와 카카오 장소 사이 최대 거리(m): 이름이 일부만 같을 때
pub const MAX_DISTANCE_M: u32 = 150;
/// 핵심 이름이 완전히 같을 때 최대 거리(m)
pub const EXACT_MAX_DISTANCE_M: u32 = 500;
/// 카카오 검색 반경(m)
const SEARCH_RADIUS_M: u32 = EXACT_MAX_DISTANCE_M;
/// 요청 사이 간격 (카카오에 부담 주지 않게)
const PAUSE: Duration = Duration::from_millis(80);

/// 괄호 안 설명을 뺀 이름: "중원 동물병원(출장진료 전문)" → "중원 동물병원".
/// 카카오 검색어와 이름 비교에 씀 (괄호: () （） [] 「」 『』 <>)
pub fn strip_brackets(name: &str) -> String {
    let mut out = String::new();
    let mut depth = 0usize;
    for c in name.chars() {
        match c {
            '(' | '（' | '[' | '「' | '『' | '<' => depth += 1,
            ')' | '）' | ']' | '」' | '』' | '>' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    let t = out.split_whitespace().collect::<Vec<_>>().join(" ");
    // 괄호만 남는 이름이면 원래 이름 그대로
    if t.is_empty() {
        name.trim().to_string()
    } else {
        t
    }
}

/// 이름 비교용: 괄호 설명·띄어쓰기·기호·공통 낱말을 뺀 핵심 이름
pub fn core_name(name: &str) -> String {
    let mut s: String = strip_brackets(name)
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    for w in [
        "동물메디컬센터",
        "동물의료센터",
        "동물의료원",
        "동물병원",
        "동물클리닉",
        "메디컬센터",
        "의료센터",
        "클리닉",
        "병원",
        "24시간",
        "24시",
    ] {
        s = s.replace(w, "");
    }
    s
}

/// 번호 형식 확인 후 정리 (예: "02-518-0207"). 숫자 9~12자리, 0 또는 15·16·18 로 시작
pub fn valid_phone(phone: &str) -> Option<String> {
    let t = phone.trim();
    let digits: String = t.chars().filter(|c| c.is_ascii_digit()).collect();
    let ok_chars = t
        .chars()
        .all(|c| c.is_ascii_digit() || c == '-' || c == ' ');
    let ok_prefix =
        digits.starts_with('0') || ["15", "16", "18"].iter().any(|p| digits.starts_with(p));
    (ok_chars && ok_prefix && (8..=12).contains(&digits.len())).then(|| t.to_string())
}

/// 카카오 검색 결과에서 이 병원의 번호 하나를 고름 (확실하지 않으면 None)
pub fn pick_phone(our_name: &str, docs: &[PlaceDoc]) -> Option<String> {
    let ours = core_name(our_name);
    if ours.chars().count() < 2 {
        return None; // "동물병원" 처럼 핵심 이름이 없으면 같은 곳인지 확신할 수 없음
    }
    let mut phones: Vec<String> = docs
        .iter()
        .filter(|d| d.category_name.contains("동물병원") || d.place_name.contains("동물"))
        .filter(|d| {
            let Ok(m) = d.distance.parse::<u32>() else {
                return false;
            };
            let theirs = core_name(&d.place_name);
            if theirs == ours {
                m <= EXACT_MAX_DISTANCE_M
            } else {
                // 일부만 같을 때: 짧은 쪽이 3글자 이상이고 긴 쪽의 절반 이상이어야 같은 곳으로 봄
                // ("리드" ⊂ "리드동물외과영상센터" 처럼 짧은 이름이 겹친 다른 병원은 제외)
                let (short, long) = if theirs.chars().count() <= ours.chars().count() {
                    (&theirs, &ours)
                } else {
                    (&ours, &theirs)
                };
                let (s, l) = (short.chars().count(), long.chars().count());
                long.contains(short.as_str()) && s >= 3 && s * 2 >= l && m <= MAX_DISTANCE_M
            }
        })
        .filter_map(|d| valid_phone(&d.phone))
        .collect();
    phones.sort();
    phones.dedup();
    (phones.len() == 1).then(|| phones.remove(0))
}

#[derive(Debug, Default, Clone, Serialize)]
pub struct PhoneStats {
    pub tried: usize,
    pub filled: usize,
    pub not_found: usize,
    pub failed: usize,
}

#[derive(Debug, sqlx::FromRow)]
struct Target {
    id: i64,
    name: String,
    lon: f64,
    lat: f64,
}

macro_rules! target_where {
    () => {
        "business_status LIKE '영업%'
      AND (phone IS NULL OR btrim(phone) = '')
      AND ($2 OR phone_lookup_at IS NULL OR phone_lookup_at < now() - interval '30 days')"
    };
}

/// 번호를 찾아볼 영업 중 동물병원 수 (번호 없음, 최근 30일 안에 못 찾은 곳 제외)
pub async fn count_missing(pool: &PgPool) -> Result<i64, sqlx::Error> {
    count_missing_with(pool, false).await
}

/// `retry` 면 최근 30일 안에 못 찾은 곳도 포함 (기준을 바꿔 다시 찾을 때)
pub async fn count_missing_with(pool: &PgPool, retry: bool) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(concat!(
        "SELECT count(*) FROM hospitals WHERE $1::int = 1 AND ",
        target_where!()
    ))
    .bind(1i32)
    .bind(retry)
    .fetch_one(pool)
    .await
}

async fn targets(pool: &PgPool, limit: i64, retry: bool) -> Result<Vec<Target>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT id, name, ST_X(location::geometry) AS lon, ST_Y(location::geometry) AS lat
         FROM hospitals WHERE ",
        target_where!(),
        " ORDER BY id LIMIT $1"
    ))
    .bind(limit)
    .bind(retry)
    .fetch_all(pool)
    .await
}

/// 미리 보기 한 건: (병원 이름, 찾은 번호, 카카오 후보 이름 목록)
pub type Preview = (String, Option<String>, Vec<String>);

/// DB 를 바꾸지 않고 `limit` 곳만 찾아봄 (확인용)
pub async fn preview(
    pool: &PgPool,
    geocoder: &Geocoder,
    limit: i64,
    retry: bool,
) -> anyhow::Result<Vec<Preview>> {
    let mut out = Vec::new();
    for t in targets(pool, limit, retry).await? {
        let docs = geocoder
            .keyword_near(&strip_brackets(&t.name), t.lon, t.lat, SEARCH_RADIUS_M)
            .await?;
        let names = docs
            .iter()
            .map(|d| {
                format!(
                    "{} ({}m, {})",
                    d.place_name,
                    d.distance,
                    if d.phone.is_empty() {
                        "번호 없음"
                    } else {
                        &d.phone
                    }
                )
            })
            .collect();
        out.push((t.name.clone(), pick_phone(&t.name, &docs), names));
        tokio::time::sleep(PAUSE).await;
    }
    Ok(out)
}

/// 번호 없는 영업 중 동물병원을 최대 `limit` 곳 찾아 채움
pub async fn fill_missing_hospital_phones(
    pool: &PgPool,
    geocoder: &Geocoder,
    limit: i64,
) -> anyhow::Result<PhoneStats> {
    fill_with(pool, geocoder, limit, false).await
}

/// `retry` 면 최근 30일 안에 못 찾은 곳도 다시 찾음
pub async fn fill_with(
    pool: &PgPool,
    geocoder: &Geocoder,
    limit: i64,
    retry: bool,
) -> anyhow::Result<PhoneStats> {
    let mut stats = PhoneStats::default();
    for t in targets(pool, limit, retry).await? {
        stats.tried += 1;
        match geocoder
            .keyword_near(&strip_brackets(&t.name), t.lon, t.lat, SEARCH_RADIUS_M)
            .await
        {
            Ok(docs) => match pick_phone(&t.name, &docs) {
                Some(phone) => {
                    // 그사이 공공데이터 번호가 생겼으면 덮어쓰지 않음
                    sqlx::query(
                        "UPDATE hospitals SET phone = $2, phone_source = 'kakao', phone_lookup_at = now()
                         WHERE id = $1 AND (phone IS NULL OR btrim(phone) = '')",
                    )
                    .bind(t.id)
                    .bind(&phone)
                    .execute(pool)
                    .await?;
                    stats.filled += 1;
                }
                None => {
                    sqlx::query("UPDATE hospitals SET phone_lookup_at = now() WHERE id = $1")
                        .bind(t.id)
                        .execute(pool)
                        .await?;
                    stats.not_found += 1;
                }
            },
            Err(e) => {
                // 요청 실패(한도·네트워크)는 기록하지 않고 다음에 다시 시도
                tracing::warn!("전화번호 검색 실패 ({}): {e}", t.name);
                stats.failed += 1;
                if stats.failed >= 5 && stats.filled + stats.not_found == 0 {
                    anyhow::bail!("카카오 장소 검색이 계속 실패해 멈춥니다: {e}");
                }
            }
        }
        tokio::time::sleep(PAUSE).await;
    }
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(name: &str, phone: &str, distance: &str, category: &str) -> PlaceDoc {
        PlaceDoc {
            place_name: name.into(),
            phone: phone.into(),
            distance: distance.into(),
            category_name: category.into(),
        }
    }
    const VET: &str = "가정,생활 > 반려동물 > 동물병원";

    #[test]
    fn core_name_strips_common_words() {
        assert_eq!(core_name("24시 청담우리 동물병원"), "청담우리");
        assert_eq!(core_name("VIP동물의료센터 청담점"), "vip청담점");
        assert_eq!(core_name("동물병원"), "");
    }

    #[test]
    fn picks_only_one_confident_match() {
        // 이름이 같고 가까운 동물병원 하나 → 채움
        let docs = vec![
            doc("도담동물병원", "051-123-4567", "12", VET),
            doc("도담약국", "051-999-9999", "20", "의료,건강 > 약국"),
        ];
        assert_eq!(
            pick_phone("도담동물병원", &docs).as_deref(),
            Some("051-123-4567")
        );
        // 이름이 완전히 같으면 500m 까지 (공공데이터 좌표 어긋남)
        assert_eq!(
            pick_phone(
                "이봄동물병원",
                &[doc("이봄동물병원", "032-710-6675", "257", VET)]
            )
            .as_deref(),
            Some("032-710-6675")
        );
        assert_eq!(
            pick_phone(
                "이봄동물병원",
                &[doc("이봄동물병원", "032-710-6675", "600", VET)]
            ),
            None
        );
        // 짧은 이름만 겹친 다른 병원은 제외
        assert_eq!(
            pick_phone(
                "24시 리드동물외과영상센터",
                &[doc("24시 리드동물의료센터", "053-745-7512", "10", VET)]
            ),
            None
        );
        // 이름이 일부만 같으면 150m 까지만
        assert_eq!(
            pick_phone(
                "도담동물병원",
                &[doc("도담동물병원 본관", "051-123-4567", "200", VET)]
            ),
            None
        );
        // 이름이 다름 → 안 채움
        assert_eq!(
            pick_phone(
                "도담동물병원",
                &[doc("행복동물병원", "051-123-4567", "10", VET)]
            ),
            None
        );
        // 같은 이름인데 번호가 둘 → 확신할 수 없어 안 채움
        let two = vec![
            doc("도담행복동물병원", "051-123-4567", "10", VET),
            doc("도담행복 동물병원 2관", "051-765-4321", "30", VET),
        ];
        assert_eq!(pick_phone("도담행복동물병원", &two), None);
        // 핵심 이름이 없는 병원 → 안 채움
        assert_eq!(
            pick_phone("동물병원", &[doc("동물병원", "02-000-0000", "5", VET)]),
            None
        );
        // 번호 없음 → 안 채움
        assert_eq!(
            pick_phone("도담동물병원", &[doc("도담동물병원", "", "5", VET)]),
            None
        );
        // 지점 표기 차이는 같은 곳으로 봄
        assert_eq!(
            pick_phone(
                "VIP동물의료센터 청담점",
                &[doc("VIP동물의료센터 청담점", "02-511-7522", "3", VET)]
            )
            .as_deref(),
            Some("02-511-7522")
        );
    }

    #[test]
    fn brackets_are_ignored_in_names() {
        assert_eq!(
            strip_brackets("중원 동물병원(출장진료 전문)"),
            "중원 동물병원"
        );
        assert_eq!(
            strip_brackets("경기남부동물병원「산업동물 출장진료 전문」"),
            "경기남부동물병원"
        );
        assert_eq!(
            strip_brackets("제이동물의료센터(J동물의료센터)"),
            "제이동물의료센터"
        );
        assert_eq!(strip_brackets("(주)"), "(주)");
        assert_eq!(core_name("성심동물병원(출장진료전문)"), "성심");
        assert_eq!(
            pick_phone(
                "중원 동물병원(출장진료 전문)",
                &[doc("중원동물병원", "031-123-4567", "20", VET)]
            )
            .as_deref(),
            Some("031-123-4567")
        );
    }

    #[test]
    fn validates_phone_format() {
        assert_eq!(valid_phone("02-518-0207").as_deref(), Some("02-518-0207"));
        assert_eq!(
            valid_phone("0507-1234-5678").as_deref(),
            Some("0507-1234-5678")
        );
        assert_eq!(valid_phone("1588-1234").as_deref(), Some("1588-1234"));
        assert_eq!(valid_phone("문의 바람"), None);
        assert_eq!(valid_phone("123"), None);
    }
}
