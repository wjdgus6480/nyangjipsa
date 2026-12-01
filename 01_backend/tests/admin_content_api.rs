//! 콘텐츠 스튜디오 Google Sheets 조회 API (`/api/admin/content/*`) 테스트.
//!
//! 실제 GAS 대신 로컬 가짜 웹앱을 띄웁니다. 실제 GAS 처럼 POST 에 302 로 답하고, 결과는 리다이렉트된 GET 으로 돌려줍니다.

mod common;

use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    extract::State,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use common::*;
use nyangjipsa_api::{
    AppState, app,
    auth::{AuthConfig, AuthService, mailer::Mailer},
    gas::GasClient,
};
use serde_json::{Value, json};
use sqlx::PgPool;

const SECRET: &str = "test-secret-0123456789";

/// 가짜 GAS: 마지막 POST 의 결과를 저장했다가 /echo GET 에서 돌려줌
#[derive(Clone, Default)]
struct FakeGas {
    pending: Arc<Mutex<Option<String>>>,
    /// Some 이면 JSON 대신 이 HTML 을 돌려줌 (구글 로그인 화면 흉내)
    html: Arc<Mutex<bool>>,
}

async fn fake_exec(State(f): State<FakeGas>, Json(body): Json<Value>) -> Response {
    let reply = if body["secret"] != SECRET {
        json!({ "ok": false, "error": { "code": "unauthorized" } })
    } else {
        match body["action"].as_str() {
            Some("listSheets") => json!({ "ok": true, "data": { "sheets": [
                { "name": "1_키워드조사", "rows": 26, "cols": 12 },
                { "name": "2_관심도분석", "rows": 2, "cols": 2 },
                { "name": "설정", "rows": 6, "cols": 3 },
                { "name": "1_상품검색", "rows": 3, "cols": 8 }
            ] } }),
            Some("readSheet") if body["params"]["name"] == "2_관심도분석" => {
                json!({ "ok": true, "data": {
                    "name": "2_관심도분석", "total_rows": 2, "total_cols": 2,
                    "rows": [["키워드", "우선순위 점수"], ["고양이 진료비", "0.905"]], "truncated": false
                } })
            }
            Some("readSheet") => json!({ "ok": false, "error": { "code": "sheet_not_found" } }),
            // 콘텐츠 제작하기 — 고른 키워드만, 근거 없는 B등급은 건너뜀
            Some("generateContent") => {
                tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                let n = body["params"]["keywords"]
                    .as_array()
                    .map(|a| a.len())
                    .unwrap_or(0);
                json!({ "ok": true, "data": { "made": (n as u64 - 1) * 4, "skipped": ["고양이 설사(근거자료 없음)"], "seconds": 42 } })
            }
            Some("setContentStatus") if body["params"]["keyword"] == "고양이 종합백신" => {
                json!({ "ok": true, "data": { "row": body["params"]["row"], "status": body["params"]["status"] } })
            }
            Some("setContentStatus") => json!({ "ok": false, "error": { "code": "row_mismatch" } }),
            // 지금 분석하기 (runAll) — 실제로는 1~2분
            Some("runAnalysis") => {
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                json!({ "ok": true, "data": { "seconds": 61 } })
            }
            _ => json!({ "ok": false, "error": { "code": "bad_request" } }),
        }
    };
    *f.pending.lock().unwrap() = Some(reply.to_string());
    (StatusCode::FOUND, [(header::LOCATION, "/echo")]).into_response()
}

async fn fake_echo(State(f): State<FakeGas>) -> Response {
    if *f.html.lock().unwrap() {
        return (
            [(header::CONTENT_TYPE, "text/html")],
            "<!DOCTYPE html><html>로그인</html>",
        )
            .into_response();
    }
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

/// 한글 탭 이름을 쿼리스트링용으로 인코딩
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

#[sqlx::test]
async fn sheets_are_admin_only_and_read_through_gas(pool: PgPool) {
    let (url, _fake) = start_fake_gas().await;
    let app = app_with_gas(pool, Some(GasClient::new(&url, SECRET).unwrap()));

    // 비로그인 401, 일반 회원 403
    let r = send(&app, Req::new("GET", "/api/admin/content/sheets")).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    register_verified(&app, "user@nyang.com").await;
    let user = login(&app, "user@nyang.com", PW).await;
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/sheets").cookie(&user),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    let boss = admin_cookie(&app).await;

    // 탭 목록: 허용 목록 밖('설정')은 빠짐, 조회 시각 포함
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/sheets").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let names: Vec<&str> = r.body["sheets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["name"].as_str().unwrap())
        .collect();
    // 설정 탭·옛 쇼핑 탭은 목록에서 빠짐
    assert_eq!(names, ["1_키워드조사", "2_관심도분석"]);
    assert!(r.body["fetched_at"].as_str().is_some());

    // 탭 내용 (302 → GET 을 따라가 받은 JSON)
    let uri = format!("/api/admin/content/sheet?name={}", enc("2_관심도분석"));
    let r = send(&app, Req::new("GET", &uri).cookie(&boss)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["sheet"]["name"], "2_관심도분석");
    assert_eq!(r.body["sheet"]["rows"][1][1], "0.905");
    assert_eq!(r.body["sheet"]["truncated"], false);

    // 허용 목록 밖 탭(설정·근거자료·옛 쇼핑 탭)은 GAS 를 부르지 않고 400
    for bad in ["설정", "근거자료", "1_상품검색"] {
        let uri = format!("/api/admin/content/sheet?name={}", enc(bad));
        let r = send(&app, Req::new("GET", &uri).cookie(&boss)).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{bad}");
    }
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/sheet").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);

    // 허용 목록에 있지만 시트에 없는 탭 → 404
    let uri = format!("/api/admin/content/sheet?name={}", enc("4_검색트렌드"));
    let r = send(&app, Req::new("GET", &uri).cookie(&boss)).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn gas_problems_become_clear_errors_without_leaking_settings(pool: PgPool) {
    let (url, fake) = start_fake_gas().await;

    // 연결 설정 없음 → 503
    let app = app_with_gas(pool.clone(), None);
    let boss = admin_cookie(&app).await;
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/sheets").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(r.error().contains("설정되지 않았습니다"));

    // 비밀값 불일치 → 503, 응답에 주소·비밀값 없음
    let wrong = "wrong-secret-0123456789";
    let app = app_with_gas(pool.clone(), Some(GasClient::new(&url, wrong).unwrap()));
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/sheets").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(r.error().contains("비밀값"));
    let text = r.body.to_string();
    assert!(!text.contains(wrong) && !text.contains(&url));

    // JSON 이 아닌 응답(구글 로그인 화면) → 503 설정 확인 안내
    *fake.html.lock().unwrap() = true;
    let app = app_with_gas(pool.clone(), Some(GasClient::new(&url, SECRET).unwrap()));
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/sheets").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(r.error().contains("접근 권한"));

    // 웹앱이 꺼져 있음(연결 거부) → 503 응답 없음 안내
    let dead = GasClient::new("http://127.0.0.1:9/exec", SECRET).unwrap();
    let app = app_with_gas(pool, Some(dead));
    let r = send(
        &app,
        Req::new("GET", "/api/admin/content/sheets").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(r.error().contains("응답이 없습니다"));
}

#[sqlx::test]
async fn run_analysis_on_demand_then_save_history(pool: PgPool) {
    let (url, _fake) = start_fake_gas().await;
    let app = app_with_gas(pool, Some(GasClient::new(&url, SECRET).unwrap()));

    // 관리자만
    register_verified(&app, "user@nyang.com").await;
    let user = login(&app, "user@nyang.com", PW).await;
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/analysis").cookie(&user),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    let boss = admin_cookie(&app).await;
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/analysis").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::ACCEPTED, "{:?}", r.body);
    assert_eq!(r.body["running"], true);

    // 도는 동안 또 누르면 409
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/analysis").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::CONFLICT);

    // 끝날 때까지 상태 확인
    let mut last = serde_json::Value::Null;
    for _ in 0..60 {
        let r = send(
            &app,
            Req::new("GET", "/api/admin/content/analysis").cookie(&boss),
        )
        .await;
        assert_eq!(r.status, StatusCode::OK);
        if r.body["running"] == false {
            last = r.body;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    assert_eq!(last["ok"], true, "{last:?}");
    assert!(last["message"].as_str().unwrap().contains("61초"));
    // 분석이 끝나면 바뀐 탭을 이력으로 저장 (가짜 시트는 2_관심도분석 만 있음)
    assert_eq!(last["changed_tabs"], 1);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM content_sheet_snapshots")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(n, 1);

    // 방금 돌렸으면 잠깐 쉬어야 함 (데이터랩 한도 보호)
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/analysis").cookie(&boss),
    )
    .await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
}

#[sqlx::test]
async fn generate_chosen_keywords_and_hide_drafts(pool: PgPool) {
    let (url, _fake) = start_fake_gas().await;
    let app = app_with_gas(pool, Some(GasClient::new(&url, SECRET).unwrap()));
    let boss = admin_cookie(&app).await;

    // 입력 검사: 키워드 0개·6개, 모르는 형식
    for bad in [
        json!({ "keywords": [] }),
        json!({ "keywords": ["a", "b", "c", "d", "e", "f"] }),
        json!({ "keywords": ["a"], "formats": ["SNS"] }),
    ] {
        let r = send(
            &app,
            Req::new("POST", "/api/admin/content/generate")
                .cookie(&boss)
                .json(bad),
        )
        .await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{:?}", r.body);
    }

    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/generate").cookie(&boss).json(json!({
            "keywords": ["고양이 종합백신", "고양이 설사", "고양이 종합백신"], "formats": ["릴스", "카드뉴스"]
        })),
    )
    .await;
    assert_eq!(r.status, StatusCode::ACCEPTED, "{:?}", r.body);
    assert_eq!(
        r.body["keywords"],
        json!(["고양이 종합백신", "고양이 설사"]),
        "중복 키워드는 한 번만"
    );
    let r2 = send(
        &app,
        Req::new("POST", "/api/admin/content/generate")
            .cookie(&boss)
            .json(json!({ "keywords": ["x"] })),
    )
    .await;
    assert_eq!(r2.status, StatusCode::CONFLICT, "만드는 중에는 또 못 누름");

    let mut last = serde_json::Value::Null;
    for _ in 0..60 {
        let r = send(
            &app,
            Req::new("GET", "/api/admin/content/generate").cookie(&boss),
        )
        .await;
        if r.body["running"] == false {
            last = r.body;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    assert_eq!(last["ok"], true, "{last:?}");
    assert_eq!(last["made"], 4);
    assert_eq!(last["skipped"][0], "고양이 설사(근거자료 없음)");
    assert!(last["message"].as_str().unwrap().contains("4건"));

    // 초안 삭제(숨김)·되살리기
    let st =
        |row: u32, kw: &str, status: &str| json!({ "row": row, "keyword": kw, "status": status });
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/drafts/status")
            .cookie(&boss)
            .json(st(3, "고양이 종합백신", "삭제")),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/drafts/status")
            .cookie(&boss)
            .json(st(3, "고양이 종합백신", "검수 대기")),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    // 그 사이 시트가 바뀜 → 409, 허용 안 된 상태·행 → 400
    let r = send(
        &app,
        Req::new("POST", "/api/admin/content/drafts/status")
            .cookie(&boss)
            .json(st(3, "다른 키워드", "삭제")),
    )
    .await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    for bad in [
        st(3, "고양이 종합백신", "발행"),
        st(1, "고양이 종합백신", "삭제"),
    ] {
        let r = send(
            &app,
            Req::new("POST", "/api/admin/content/drafts/status")
                .cookie(&boss)
                .json(bad),
        )
        .await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST);
    }
}
