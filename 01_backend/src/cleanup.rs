//! 만료 데이터 자동 정리 (서버가 켜져 있으면 하루 한 번).
//!
//! 쌓이기만 하고 다시 쓰이지 않는 행만 지웁니다. 병원·진료비·회원·고양이·문의 데이터는 건드리지 않습니다.
//!
//! | 테이블 | 지우는 행 | 남기는 이유 |
//! |---|---|---|
//! | `user_sessions` | 만료 후 1일 지난 세션 | 만료된 세션은 로그인에 쓰이지 않음 (다시 오지 않는 회원의 세션이 남던 문제) |
//! | `email_verifications` | 만료 후 7일 지난 인증 토큰 | 7일 안에 옛 메일 링크를 누르면 "만료됨" 안내를 보여 주려고 남김 |
//! | `password_reset_tokens` | 만료 후 7일 지난 재설정 토큰 | 위와 같음 (재발송 제한은 최근 1시간만 봄) |
//! | `chat_api_log` | 90일 지난 AI 호출 기록 | 최근 사용량·오류 확인용으로 90일 보관 |
//! | `client_errors` | 30일 동안 다시 안 난 화면 오류 | 관리자 "설정 및 관리"에서 최근 오류만 보면 됨 |

use std::time::Duration;

use sqlx::PgPool;

/// 만료된 세션을 지우기 전 여유 (일)
pub const SESSION_GRACE_DAYS: i32 = 1;
/// 만료된 인증·재설정 토큰을 남겨 두는 기간 (일)
pub const TOKEN_KEEP_DAYS: i32 = 7;
/// AI 호출 기록 보관 기간 (일)
pub const CHAT_LOG_KEEP_DAYS: i32 = 90;

/// 서버 시작 후 첫 정리까지 기다리는 시간 (시작 직후 부담을 피함)
const FIRST_DELAY: Duration = Duration::from_secs(10 * 60);
/// 정리 주기
const EVERY: Duration = Duration::from_secs(24 * 3600);

/// 한 번 정리한 결과 (지운 행 수)
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct CleanupReport {
    pub sessions: u64,
    pub email_verifications: u64,
    pub password_resets: u64,
    pub chat_logs: u64,
    pub client_errors: u64,
}

impl CleanupReport {
    pub fn total(&self) -> u64 {
        self.sessions
            + self.email_verifications
            + self.password_resets
            + self.chat_logs
            + self.client_errors
    }
}

/// 만료 데이터 한 번 정리
pub async fn run_cleanup(pool: &PgPool) -> Result<CleanupReport, sqlx::Error> {
    let sessions = sqlx::query(
        "DELETE FROM user_sessions WHERE expires_at < now() - make_interval(days => $1)",
    )
    .bind(SESSION_GRACE_DAYS)
    .execute(pool)
    .await?
    .rows_affected();
    let email_verifications = sqlx::query(
        "DELETE FROM email_verifications WHERE expires_at < now() - make_interval(days => $1)",
    )
    .bind(TOKEN_KEEP_DAYS)
    .execute(pool)
    .await?
    .rows_affected();
    let password_resets = sqlx::query(
        "DELETE FROM password_reset_tokens WHERE expires_at < now() - make_interval(days => $1)",
    )
    .bind(TOKEN_KEEP_DAYS)
    .execute(pool)
    .await?
    .rows_affected();
    let chat_logs = sqlx::query(
        "DELETE FROM chat_api_log WHERE created_at < now() - make_interval(days => $1)",
    )
    .bind(CHAT_LOG_KEEP_DAYS)
    .execute(pool)
    .await?
    .rows_affected();
    let client_errors = sqlx::query(
        "DELETE FROM client_errors WHERE last_seen < now() - make_interval(days => $1)",
    )
    .bind(crate::client_errors::KEEP_DAYS)
    .execute(pool)
    .await?
    .rows_affected();
    Ok(CleanupReport {
        sessions,
        email_verifications,
        password_resets,
        chat_logs,
        client_errors,
    })
}

/// 하루 한 번 자동 정리 시작 (실패해도 서버에는 영향 없음, 다음 날 다시 시도)
pub fn spawn_daily(pool: PgPool) {
    tokio::spawn(async move {
        tokio::time::sleep(FIRST_DELAY).await;
        loop {
            match run_cleanup(&pool).await {
                Ok(r) if r.total() > 0 => tracing::info!(
                    "만료 데이터 정리: 세션 {} · 인증 토큰 {} · 재설정 토큰 {} · AI 호출 기록 {} · 화면 오류 {}",
                    r.sessions,
                    r.email_verifications,
                    r.password_resets,
                    r.chat_logs,
                    r.client_errors
                ),
                Ok(_) => tracing::debug!("만료 데이터 정리: 지울 것 없음"),
                Err(e) => tracing::warn!("만료 데이터 정리 실패 (내일 다시 시도): {e}"),
            }
            tokio::time::sleep(EVERY).await;
        }
    });
}
