//! 콘텐츠 스튜디오 분석 이력·발행 기록·추적 링크 테스트.
//!
//! - 분석 탭을 읽으면 이력이 저장되고, 같은 내용이면 새로 저장하지 않음
//! - 발행 기록·성과 입력은 관리자만, 입력값 검사
//! - 추적 링크는 클릭을 세고(미리보기 로봇 제외) utm 을 붙여 냥집사로 이동

mod common;

use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    body::Body,
    extract::State,
    http::{Request, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use common::*;
use nyangjipsa_api::{
    AppState, app,
    auth::{AuthConfig, AuthService, mailer::Mailer},
    gas::GasClient,
    routes::admin_publish::today_kst,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;

const SECRET: &str = "test-secret-0123456789";

/// 가짜 GAS: 2_관심도분석 내용은 `version` 에 따라 바뀜
#[derive(Clone, Default)]
struct FakeGas {
    pending: Arc<Mutex<Option<String>>>,
    version: Arc<Mutex<u32>>,
}

async fn fake_exec(State(f): State<FakeGas>, Json(body): Json<Value>) -> Response {
    let v = *f.version.lock().unwrap();
    let reply = if body["params"]["name"] == "2_관심도분석" {
        let (period, score) = if v == 0 {
            ("2026-09-04 ~ 2026-11-26", "0.940")
        } else {
            ("2026-09-11 ~ 2026-12-03", "0.910")
        };
        json!({ "ok": true, "data": {
            "name": "2_관심도분석", "total_rows": 3, "total_cols": 2,
            "rows": [[format!("■ 키워드 관심도 · 우선순위 ({period})"), ""], ["키워드", "우선순위 점수"], ["고양이 종합백신", score]],
            "truncated": false
        } })
    } else {
        json!({ "ok": true, "data": {
            "name": body["params"]["name"], "total_rows": 1, "total_cols": 1,
            "rows": [["발행일"]], "truncated": false
        } })
    };
    *f.pending.lock().unwrap() = Some(reply.to_string());
    (StatusCode::FOUND, [(header::LOCATION, "/echo")]).into_response()
}

async fn fake_echo(State(f): State<FakeGas>) -> Response {
    let body = f.pending.lock().unwrap().take().unwrap_or_default();
    ([(header::CONTENT_TYPE, "application/json")], body).into_response()
}

async fn start_fake_gas() -> (String, FakeGas) {
    let fake = FakeGas::default();
    let router = Router::new()
        .route("/exec", post(fake_exec))
        .route("/echo", get(fake_echo))
        .with_state(fake.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    (format!("http://{addr}/exec"), fake)
}

fn app_with_gas(pool: PgPool, gas: Option<GasClient>) -> TestApp {
    let (mailer, mails) = Mailer::memory();
    let mut state = AppState::new(pool.clone()).with_auth(AuthService::new(
        AuthConfig::default(),
        mailer,
        vec![],
    ));
    if let Some(g) = gas {
        state = state.with_gas(g);
    }
    TestApp {
        router: app(state, true),
        mails,
        pool,
    }
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b == b'_' {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

async fn admin_cookie(app: &TestApp) -> String {
    register_verified(app, "boss@nyang.com").await;
    sqlx::query("UPDATE users SET role = 'admin' WHERE email = 'boss@nyang.com'")
        .execute(&app.pool)
        .await
        .unwrap();
    login(app, "boss@nyang.com", PW).await
}

/// 추적 링크 열기 (User-Agent 지정)
async fn open(app: &TestApp, uri: &str, ua: &str) -> (StatusCode, String) {
    let res = app
        .router
        .clone()
        .oneshot(
            Request::builder()
                .uri(uri)
                .header(header::USER_AGENT, ua)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let loc = res
        .headers()
        .get(header::LOCATION)
        .map(|v| v.to_str().unwrap().to_string())
        .unwrap_or_default();
    (res.status(), loc)
}

#[sqlx::test]
async fn analysis_snapshots_keep_history_by_date(pool: PgPool) {
    let (url, fake) = start_fake_gas().await;
    let app = app_with_gas(pool, Some(GasClient::new(&url, SECRET).unwrap()));
    let boss = admin_cookie(&app).await;
    let sheet = format!("/api/admin/content/sheet?name={}", enc("2_관심도분석"));
    let list = format!("/api/admin/content/snapshots?name={}", enc("2_관심도분석"));

    // 처음 읽기 → 이력 1개 (분석 기간은 제목에서)
    let r = send(&app, Req::new("GET", &sheet).cookie(&boss)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let first = r.body["snapshot"]["id"].as_i64().unwrap();
    assert_eq!(r.body["snapshot"]["period_end"], "2026-11-26");

    // 같은 내용을 다시 읽어도 새 이력은 생기지 않음
    let r = send(&app, Req::new("GET", &sheet).cookie(&boss)).await;
    assert_eq!(r.body["snapshot"]["id"].as_i64().unwrap(), first);

    // GAS 가 다시 분석해 내용이 바뀌면 새 이력
    *fake.version.lock().unwrap() = 1;
    let r = send(&app, Req::new("GET", &sheet).cookie(&boss)).await;
    let second = r.body["snapshot"]["id"].as_i64().unwrap();
    assert_ne!(first, second);

    let r = send(&app, Req::new("GET", &list).cookie(&boss)).await;
    assert_eq!(r.status, StatusCode::OK);
    let items = r.body["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["id"].as_i64().unwrap(), second, "최신이 먼저");

    // 옛 이력을 그대로 다시 볼 수 있음
    let r = send(
        &app,
        Req::new("GET", &format!("/api/admin/content/snapshots/{first}")).cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["sheet"]["rows"][2][1], "0.940");

    // 콘텐츠·성과 탭은 이력 대상이 아님
    let r = send(
        &app,
        Req::new(
            "GET",
            &format!("/api/admin/content/snapshots?name={}", enc("6_성과리포트")),
        )
        .cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/snapshots/999999").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);

    // 일반 회원은 이력도 못 봄
    register_verified(&app, "user@nyang.com").await;
    let user = login(&app, "user@nyang.com", PW).await;
    let r = send(&app, Req::new("GET", &list).cookie(&user)).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn publications_metrics_and_tracking_link(pool: PgPool) {
    let app = app_with_gas(pool, None);
    let boss = admin_cookie(&app).await;
    let today = today_kst();
    let d = |days: i64| (today - chrono::Duration::days(days)).to_string();

    // 관리자만
    let r = send(&app, Req::new("GET", "/api/admin/content/publications")).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);

    // 입력값 검사: 미래 발행일, 모르는 형식, 다른 사이트로 가는 이동 경로, http 주소, 모르는 칸
    for (bad, why) in [
        (
            json!({"published_on": d(-2), "channel": "instagram", "format": "릴스", "keyword": "k"}),
            "미래",
        ),
        (
            json!({"published_on": d(0), "channel": "instagram", "format": "SNS", "keyword": "k"}),
            "형식",
        ),
        (
            json!({"published_on": d(0), "channel": "instagram", "format": "릴스", "keyword": "k", "landing_path": "//evil.com"}),
            "경로",
        ),
        (
            json!({"published_on": d(0), "channel": "instagram", "format": "릴스", "keyword": "k", "post_url": "http://x"}),
            "주소",
        ),
        (
            json!({"published_on": d(0), "channel": "instagram", "format": "릴스", "keyword": "k", "clicks": 5}),
            "모르는 칸",
        ),
        (
            json!({"published_on": d(0), "channel": "instagram", "format": "블로그", "keyword": "k"}),
            "채널·형식 짝",
        ),
    ] {
        let r = send(
            &app,
            Req::new("POST", "/api/admin/content/publications")
                .cookie(&boss)
                .json(bad),
        )
        .await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{why}: {:?}", r.body);
    }

    // 30일 전에 인스타 릴스 발행
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/publications")
            .cookie(&boss)
            .json(json!({
                "published_on": d(30), "channel": "instagram", "format": "릴스",
                "keyword": "고양이 종합백신", "content_row": 4,
                "post_url": "https://www.instagram.com/reel/abc/", "landing_path": "/map"
            })),
    )
    .await;
    assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
    let id = r.body["id"].as_i64().unwrap();
    let code = r.body["code"].as_str().unwrap().to_string();
    assert!(
        r.body["tracking_url"]
            .as_str()
            .unwrap()
            .ends_with(&format!("/go/{code}"))
    );

    // 성과: 발행 다음 날·7일·30일 누적값 (같은 날 다시 넣으면 덮어씀)
    let metrics = format!("/api/admin/content/publications/{id}/metrics");
    for (day, views) in [(29, 120), (23, 800), (23, 850), (0, 2100)] {
        let r = send(
            &app,
            Req::new("PUT", &metrics)
                .cookie(&boss)
                .json(json!({ "measured_on": d(day), "views": views, "saves": views / 20 })),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    // 발행일 전·빈 입력·음수는 거절
    for bad in [
        json!({ "measured_on": d(31), "views": 1 }),
        json!({ "measured_on": d(1) }),
        json!({ "measured_on": d(1), "views": -1 }),
    ] {
        let r = send(&app, Req::new("PUT", &metrics).cookie(&boss).json(bad)).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST);
    }

    // 추적 링크: 사람 클릭 2번, 미리보기 로봇 1번 → 클릭 2
    let go = format!("/go/{code}");
    let (st, loc) = open(
        &app,
        &format!("{go}?s=story"),
        "Mozilla/5.0 (iPhone) Instagram 300.0",
    )
    .await;
    assert_eq!(st, StatusCode::FOUND);
    assert!(
        loc.ends_with(&format!(
            "/map?utm_source=instagram&utm_medium=reels&utm_campaign=pub_{code}&utm_content=story"
        )),
        "{loc}"
    );
    // 모르는 자리 값은 무시 (utm_content 없음)
    let (_, loc) = open(
        &app,
        &format!("{go}?s=evil"),
        "Mozilla/5.0 (Android) Instagram",
    )
    .await;
    assert!(loc.ends_with(&format!("utm_campaign=pub_{code}")), "{loc}");
    open(&app, &go, "facebookexternalhit/1.1").await;
    // 없는 코드·이상한 코드는 홈으로 (기록 없음)
    let (st, loc) = open(&app, "/go/zzzzzzzz", "Mozilla").await;
    assert_eq!(st, StatusCode::FOUND);
    assert!(loc.ends_with('/'));
    let (st, _) = open(&app, "/go/..%2F..", "Mozilla").await;
    assert_eq!(st, StatusCode::FOUND);

    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/publications").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    let p = &r.body["items"][0];
    assert_eq!(p["clicks_total"], 2);
    assert_eq!(p["clicks_by"]["story"], 1);
    assert_eq!(p["clicks_by"]["none"], 1);
    let ms = p["metrics"].as_array().unwrap();
    assert_eq!(ms.len(), 3);
    assert_eq!(ms[1]["views"], 850, "같은 날은 덮어씀");
    let today_clicks: i64 = r.body["clicks_daily"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["day"] == today.to_string())
        .map(|c| c["clicks"].as_i64().unwrap())
        .sum();
    assert_eq!(today_clicks, 2);
    assert_eq!(r.body["today"], today.to_string());

    // 같은 초안(행 4)을 같은 채널에 또 기록 → 409, 다른 채널(블로그 아님 → 형식 짝 오류)
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/publications")
            .cookie(&boss)
            .json(json!({ "published_on": d(1), "channel": "instagram", "format": "카드뉴스", "keyword": "고양이 종합백신", "content_row": 4 })),
    )
    .await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{:?}", r.body);
    assert!(r.error().contains("수정"));

    // 수정: 형식·키워드·주소·메모를 고쳐도 추적 코드와 클릭은 그대로
    let one = format!("/api/admin/content/publications/{id}");
    let r = send(
        &app,
        Req::new("PATCH", &one).cookie(&boss).json(json!({
            "published_on": d(30), "channel": "instagram", "format": "카드뉴스",
            "keyword": "고양이 종합백신 비용", "content_row": 4,
            "post_url": "https://www.instagram.com/p/fixed/", "landing_path": "/map", "memo": "프로필 링크로 연결"
        })),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    // 이미 적은 성과(30일 전)보다 발행일을 늦출 수 없음
    let r = send(
        &app,
        Req::new("PATCH", &one).cookie(&boss).json(json!({
            "published_on": d(10), "channel": "instagram", "format": "카드뉴스", "keyword": "k"
        })),
    )
    .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/publications").cookie(&boss),
    )
    .await;
    let p = &r.body["items"][0];
    assert_eq!(p["code"], code.as_str());
    assert_eq!(p["format"], "카드뉴스");
    assert_eq!(p["keyword"], "고양이 종합백신 비용");
    assert_eq!(p["clicks_total"], 2);

    // 인스타그램 프로필 링크: 채널마다 하나, 목록에는 따로, 클릭은 프로필로 집계
    let links = r.body["profile_links"].as_array().unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links[0]["channel"], "instagram");
    let pcode = links[0]["code"].as_str().unwrap().to_string();
    assert_eq!(
        r.body["items"].as_array().unwrap().len(),
        1,
        "프로필 링크는 발행 기록 목록에 안 섞임"
    );
    let (_, loc) = open(
        &app,
        &format!("/go/{pcode}"),
        "Mozilla/5.0 (iPhone) Instagram",
    )
    .await;
    assert!(
        loc.ends_with(
            "/map?utm_source=instagram&utm_medium=profile&utm_campaign=instagram_profile&utm_content=profile"
        ),
        "{loc}"
    );
    open(
        &app,
        &format!("/go/{pcode}"),
        "Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)",
    )
    .await;
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/publications").cookie(&boss),
    )
    .await;
    assert_eq!(
        r.body["profile_links"][0]["clicks_total"], 1,
        "네이버 로봇은 안 셈"
    );
    assert_eq!(
        r.body["profile_links"][0]["code"],
        pcode.as_str(),
        "다시 불러도 같은 링크"
    );
    let pid = r.body["profile_links"][0]["id"].as_i64().unwrap();
    let r = send(
        &app,
        Req::new("DELETE", &format!("/api/admin/content/publications/{pid}")).cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "프로필 링크는 못 지움");
    let r = send(&app, Req::new("DELETE", &one).cookie(&boss)).await;
    assert_eq!(r.status, StatusCode::OK);
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM content_link_clicks c JOIN content_publications p ON p.id = c.publication_id WHERE p.kind = 'post'")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(left, 0, "클릭 기록도 함께 지워짐");
}
