-- 사용자 화면(브라우저)에서 난 오류 모음 — 관리자 "설정 및 관리"에서 확인
-- 같은 오류(종류·메시지·위치가 같음)는 한 행으로 묶고 횟수만 늘립니다 (행이 무한히 늘지 않게).
-- 개인정보는 저장하지 않습니다: IP·위치·회원 정보 없음, 주소의 ?쿼리·#해시 제거, 메시지의 이메일·긴 숫자 가림.
-- 30일 동안 다시 나지 않은 오류는 매일 정리 작업(cleanup.rs)이 지웁니다.
CREATE TABLE client_errors (
    id           BIGSERIAL PRIMARY KEY,
    fingerprint  TEXT NOT NULL UNIQUE,
    kind         TEXT NOT NULL CHECK (kind IN ('error', 'promise', 'chunk')),
    message      TEXT NOT NULL,
    source       TEXT,
    stack        TEXT,
    last_path    TEXT,
    last_browser TEXT,
    release      TEXT,
    count        INTEGER NOT NULL DEFAULT 1,
    first_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at  TIMESTAMPTZ
);

CREATE INDEX client_errors_last_seen_idx ON client_errors (last_seen DESC);
