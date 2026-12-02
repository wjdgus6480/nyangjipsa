//! 화면 오류 모음: 저장(묶기·개인정보 제거)과 관리자 목록·해결 표시
mod common;

use axum::http::StatusCode;
use common::*;
use serde_json::json;
use sqlx::PgPool;

async fn admin_cookie(app: &TestApp) -> String {
    register_verified(app, "boss@nyang.com").await;
    sqlx::query("UPDATE users SET role = 'admin' WHERE email = 'boss@nyang.com'")
        .execute(&app.pool)
        .await
        .unwrap();
    login(app, "boss@nyang.com", PW).await
}

fn report(message: &str) -> serde_json::Value {
    json!({
        "kind": "error",
        "message": message,
        "source": "https://nyangjipsa.vercel.app/assets/MapPage-Ab12.js?v=2:3:99",
        "stack": "TypeError: boom\n    at f (https://nyangjipsa.vercel.app/assets/MapPage-Ab12.js?t=1:3:99)",
        "path": "/map?focus=37.51,127.02&name=냥병원",
        "release": "abc123"
    })
}

#[sqlx::test]
async fn collects_grouped_errors_without_personal_data(pool: PgPool) {
    let app = test_app(pool);

    // 로그인 없이 보낼 수 있음, 같은 오류는 한 행으로 묶임
    for _ in 0..3 {
        let r = send(
            &app,
            Req::new("POST", "/api/client-errors").json(report("x is undefined (user a@b.com)")),
        )
        .await;
        assert_eq!(r.status, StatusCode::NO_CONTENT);
    }
    // 의미 없는 오류(확장 프로그램 등)는 저장 안 함
    let r = send(
        &app,
        Req::new("POST", "/api/client-errors")
            .json(json!({"kind": "error", "message": "ResizeObserver loop limit exceeded"})),
    )
    .await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);

    let (n, count, message, path, stack): (i64, i32, String, Option<String>, Option<String>) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM client_errors), count, message, last_path, stack FROM client_errors LIMIT 1",
    )
    .fetch_one(&app.pool)
    .await
    .unwrap();
    assert_eq!(n, 1);
    assert_eq!(count, 3);
    assert_eq!(path.as_deref(), Some("/map"), "주소의 쿼리(위치 등)는 지움");
    assert!(message.contains("[이메일]") && !message.contains("a@b.com"));
    assert!(!stack.unwrap().contains("?t="));
}

#[sqlx::test]
async fn admin_lists_and_resolves_errors(pool: PgPool) {
    let app = test_app(pool);
    send(
        &app,
        Req::new("POST", "/api/client-errors").json(report("첫 번째 오류")),
    )
    .await;
    send(
        &app,
        Req::new("POST", "/api/client-errors").json(report("두 번째 오류")),
    )
    .await;

    // 비로그인 401, 일반 회원 403
    let r = send(&app, Req::new("GET", "/api/admin/client-errors")).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    register_verified(&app, "member@nyang.com").await;
    let member = login(&app, "member@nyang.com", PW).await;
    let r = send(
        &app,
        Req::new("GET", "/api/admin/client-errors").cookie(&member),
    )
    .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);

    let admin = admin_cookie(&app).await;
    let r = send(
        &app,
        Req::new("GET", "/api/admin/client-errors").cookie(&admin),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["open"], 2);
    assert_eq!(r.body["last_24h"], 2);
    let items = r.body["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    let id = items[0]["id"].as_i64().unwrap();

    // 해결로 표시 → 미해결 목록에서 빠지고 해결 목록에 보임
    let r = send(
        &app,
        Req::new("PATCH", &format!("/api/admin/client-errors/{id}"))
            .cookie(&admin)
            .json(json!({"resolved": true})),
    )
    .await;
    assert_eq!(r.status, StatusCode::OK);
    let open = send(
        &app,
        Req::new("GET", "/api/admin/client-errors?status=open").cookie(&admin),
    )
    .await;
    assert_eq!(open.body["items"].as_array().unwrap().len(), 1);
    let resolved = send(
        &app,
        Req::new("GET", "/api/admin/client-errors?status=resolved").cookie(&admin),
    )
    .await;
    assert_eq!(resolved.body["items"][0]["id"], id);

    // 해결한 오류가 다시 나면 자동으로 다시 열림
    let message = resolved.body["items"][0]["message"]
        .as_str()
        .unwrap()
        .to_owned();
    send(
        &app,
        Req::new("POST", "/api/client-errors").json(report(&message)),
    )
    .await;
    let open = send(
        &app,
        Req::new("GET", "/api/admin/client-errors?status=open").cookie(&admin),
    )
    .await;
    assert_eq!(open.body["open"], 2);

    // 없는 id 404, 잘못된 상태 400
    let r = send(
        &app,
        Req::new("PATCH", "/api/admin/client-errors/999999")
            .cookie(&admin)
            .json(json!({"resolved": true})),
    )
    .await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    let r = send(
        &app,
        Req::new("GET", "/api/admin/client-errors?status=weird").cookie(&admin),
    )
    .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
}
