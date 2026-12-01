use anyhow::Context;
use nyangjipsa_api::{config::Config, db, geocode, phone};

/// 전화번호가 없는 영업 중 동물병원의 번호를 카카오 장소 검색으로 채웁니다.
/// 실행 (01_backend 에서):
///   cargo run --bin fill_phones -- [--preview 30] [--limit 3000] [--retry]
///
/// - --preview N: DB 를 바꾸지 않고 N곳만 찾아서 결과를 보여 줌 (확인용)
/// - --limit N: 이번에 찾아볼 최대 병원 수 (기본 3000)
/// - --retry: 최근 30일 안에 못 찾은 곳도 다시 찾음 (찾는 기준을 바꾼 뒤 한 번)
/// - 확실한 곳(150m 이내·동물병원·이름 일치·번호 하나)만 채우고, 못 찾은 곳은 30일 뒤 다시 찾음.
///   공공데이터 번호가 있는 병원과 진료비는 건드리지 않습니다.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let num = |flag: &str| -> anyhow::Result<Option<i64>> {
        args.iter()
            .position(|a| a == flag)
            .and_then(|i| args.get(i + 1))
            .map(|v| v.parse::<i64>())
            .transpose()
            .with_context(|| format!("{flag} 는 숫자여야 합니다"))
    };
    let preview = num("--preview")?;
    let limit = num("--limit")?.unwrap_or(3000);
    let retry = args.iter().any(|a| a == "--retry");

    let cfg = Config::from_env()?;
    let pool = db::connect(&cfg.database_url)
        .await
        .context("DB 연결 실패")?;
    let missing = phone::count_missing_with(&pool, retry).await?;
    println!("전화번호를 찾아볼 영업 중 동물병원: {missing}곳");
    if missing == 0 {
        return Ok(());
    }
    let key = cfg
        .kakao_rest_api_key
        .context(".env 에 KAKAO_REST_API_KEY 가 없습니다")?;
    let geocoder = geocode::Geocoder::new(key)?;

    if let Some(n) = preview {
        let rows = phone::preview(&pool, &geocoder, n, retry).await?;
        let found = rows.iter().filter(|r| r.1.is_some()).count();
        for (name, phone, cands) in &rows {
            println!(
                "- {name} → {}",
                phone.as_deref().unwrap_or("못 찾음 (그대로 둠)")
            );
            for c in cands.iter().take(3) {
                println!("    카카오: {c}");
            }
        }
        println!(
            "미리 보기 {}곳 중 {found}곳 찾음 (DB 는 바꾸지 않았습니다)",
            rows.len()
        );
        return Ok(());
    }

    let s = phone::fill_with(&pool, &geocoder, limit, retry).await?;
    println!(
        "전화번호: 시도 {} / 채움 {} / 못 찾음 {} (30일 뒤 다시) / 요청 실패 {} (다음에 다시)",
        s.tried, s.filled, s.not_found, s.failed
    );
    Ok(())
}
