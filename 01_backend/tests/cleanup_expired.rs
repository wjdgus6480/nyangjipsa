// 만료 데이터 자동 정리: 오래된 세션·토큰·AI 호출 기록만 지우고, 최근 것과 다른 데이터는 그대로
use nyangjipsa_api::cleanup;
use sqlx::PgPool;
use uuid::Uuid;

async fn user(pool: &PgPool, email: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO users (email, status, email_verified_at) VALUES ($1, 'active', now()) RETURNING id")
        .bind(email)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn count(pool: &PgPool, table: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn removes_only_old_expired_rows(pool: PgPool) {
    let u = user(&pool, "cat@nyang.com").await;

    // 세션: 만료 2일 지남(삭제) / 만료 1시간 지남(유지, 여유 1일) / 유효(유지)
    for (hash, expires) in [
        (1u8, "now() - interval '2 days'"),
        (2, "now() - interval '1 hour'"),
        (3, "now() + interval '7 days'"),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO user_sessions (user_id, session_token_hash, expires_at) VALUES ($1, $2, {expires})"
        )))
        .bind(u)
        .bind(vec![hash; 32])
        .execute(&pool)
        .await
        .unwrap();
    }
    // 인증 토큰: 만료 8일 지남(삭제) / 만료 3일 지남(유지: 7일 동안 "만료됨" 안내) / 유효(유지)
    for (hash, expires) in [
        (11u8, "now() - interval '8 days'"),
        (12, "now() - interval '3 days'"),
        (13, "now() + interval '1 day'"),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO email_verifications (user_id, email, token_hash, expires_at) VALUES ($1, 'cat@nyang.com', $2, {expires})"
        )))
        .bind(u)
        .bind(vec![hash; 32])
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, {expires})"
        )))
        .bind(u)
        .bind(vec![hash + 100; 32])
        .execute(&pool)
        .await
        .unwrap();
    }
    // AI 호출 기록: 91일 전(삭제) / 89일 전(유지) / 오늘(유지)
    for days in [91, 89, 0] {
        sqlx::query(
            "INSERT INTO chat_api_log (created_at, question_type, emergency, outcome)
             VALUES (now() - make_interval(days => $1), 'general', false, 'ok')",
        )
        .bind(days)
        .execute(&pool)
        .await
        .unwrap();
    }

    // 화면 오류: 31일 동안 안 남(삭제) / 29일 전(유지) / 오늘(유지)
    for (i, days) in [31, 29, 0].into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO client_errors (fingerprint, kind, message, last_seen)
             VALUES ($1, 'error', 'boom', now() - make_interval(days => $2))",
        )
        .bind(format!("fp{i}"))
        .bind(days)
        .execute(&pool)
        .await
        .unwrap();
    }

    let r = cleanup::run_cleanup(&pool).await.unwrap();
    assert_eq!(
        r,
        cleanup::CleanupReport {
            sessions: 1,
            email_verifications: 1,
            password_resets: 1,
            chat_logs: 1,
            client_errors: 1
        }
    );
    assert_eq!(count(&pool, "user_sessions").await, 2);
    assert_eq!(count(&pool, "email_verifications").await, 2);
    assert_eq!(count(&pool, "password_reset_tokens").await, 2);
    assert_eq!(count(&pool, "chat_api_log").await, 2);
    assert_eq!(count(&pool, "client_errors").await, 2);
    // 회원은 그대로
    assert_eq!(count(&pool, "users").await, 1);

    // 두 번째 실행은 지울 것이 없음
    assert_eq!(cleanup::run_cleanup(&pool).await.unwrap().total(), 0);
}
