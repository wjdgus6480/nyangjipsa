-- 콘텐츠 스튜디오: 분석 이력(시트 스냅샷) + 발행 기록 + 성과 수치 + 추적 링크 클릭
--
-- 기존 테이블은 건드리지 않고 새 테이블만 추가한다. 병원·진료비·회원 데이터와 무관.
--
-- 1) content_sheet_snapshots
--    GAS 분석(1~4단계)은 실행할 때마다 시트 탭을 지우고 다시 쓰므로 이전 결과가 남지 않는다.
--    백엔드가 탭을 읽을 때(관리자 조회 + 주기 작업) 내용이 바뀌었으면 한 벌씩 저장해 날짜별로 다시 보고 비교한다.
--    같은 내용(content_hash 같음)이면 새로 저장하지 않고 last_seen_at 만 갱신한다.
CREATE TABLE content_sheet_snapshots (
    id            BIGSERIAL PRIMARY KEY,
    sheet_name    TEXT NOT NULL CHECK (sheet_name IN ('1_키워드조사', '2_관심도분석', '3_연관키워드', '4_검색트렌드')),
    content_hash  TEXT NOT NULL,
    -- 시트 제목에서 읽은 분석 기간 시작·끝 (예: 2026-09-04 ~ 2026-11-26). 제목이 없으면 NULL
    period_start  DATE,
    period_end    DATE,
    rows          JSONB NOT NULL,
    total_rows    INTEGER NOT NULL,
    total_cols    INTEGER NOT NULL,
    truncated     BOOLEAN NOT NULL DEFAULT false,
    -- 이 내용을 처음 본 시각 / 마지막으로 다시 확인한 시각
    captured_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT content_sheet_snapshots_unique UNIQUE (sheet_name, content_hash)
);
CREATE INDEX content_sheet_snapshots_sheet_idx ON content_sheet_snapshots (sheet_name, captured_at DESC);

-- 2) content_publications — 관리자가 실제로 발행한 콘텐츠 1건 = 1행
--    code 는 추적 링크(/go/{code})용 짧은 코드. 링크를 누르면 클릭이 쌓이고 utm 을 붙여 냥집사로 이동한다.
CREATE TABLE content_publications (
    id            BIGSERIAL PRIMARY KEY,
    code          TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9]{6,16}$'),
    published_on  DATE NOT NULL,
    channel       TEXT NOT NULL CHECK (channel IN ('instagram', 'blog', 'homepage', 'etc')),
    format        TEXT NOT NULL CHECK (format IN ('카드뉴스', '릴스', 'FAQ', '블로그', '기타')),
    keyword       TEXT NOT NULL CHECK (char_length(btrim(keyword)) BETWEEN 1 AND 100),
    -- 5_냥집사콘텐츠 시트의 행 번호 (어느 초안을 발행했는지)
    content_row   INTEGER CHECK (content_row IS NULL OR content_row >= 2),
    -- 실제 게시물 주소 (인스타그램 게시물·블로그 글)
    post_url      TEXT CHECK (post_url IS NULL OR (post_url ~ '^https://' AND char_length(post_url) <= 500)),
    -- 추적 링크를 눌렀을 때 보낼 냥집사 화면 경로 (같은 사이트 안만)
    landing_path  TEXT NOT NULL DEFAULT '/' CHECK (landing_path ~ '^/' AND landing_path !~ '^//' AND char_length(landing_path) <= 200),
    memo          TEXT CHECK (memo IS NULL OR char_length(memo) <= 500),
    created_by    UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX content_publications_date_idx ON content_publications (published_on DESC, id DESC);

-- 3) content_metrics — 게시물 성과 수치 (인스타그램 인사이트 등에서 본 "그날까지의 누적값")
--    하루에 한 줄. 같은 날 다시 입력하면 덮어쓴다. 1일·7일·30일 성과는 발행일 + N일에 가장 가까운 기록으로 계산한다.
CREATE TABLE content_metrics (
    id              BIGSERIAL PRIMARY KEY,
    publication_id  BIGINT NOT NULL REFERENCES content_publications (id) ON DELETE CASCADE,
    measured_on     DATE NOT NULL,
    views           BIGINT CHECK (views IS NULL OR views >= 0),
    reach           BIGINT CHECK (reach IS NULL OR reach >= 0),
    likes           BIGINT CHECK (likes IS NULL OR likes >= 0),
    comments        BIGINT CHECK (comments IS NULL OR comments >= 0),
    saves           BIGINT CHECK (saves IS NULL OR saves >= 0),
    shares          BIGINT CHECK (shares IS NULL OR shares >= 0),
    profile_visits  BIGINT CHECK (profile_visits IS NULL OR profile_visits >= 0),
    -- manual = 관리자 입력 (나중에 인스타그램 API 로 자동 수집하면 instagram_api)
    source          TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'instagram_api')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT content_metrics_unique UNIQUE (publication_id, measured_on)
);

-- 4) content_link_clicks — 추적 링크 클릭 (자동). 개인정보(IP·기기)는 저장하지 않고 시각만 남긴다
CREATE TABLE content_link_clicks (
    id              BIGSERIAL PRIMARY KEY,
    publication_id  BIGINT NOT NULL REFERENCES content_publications (id) ON DELETE CASCADE,
    clicked_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX content_link_clicks_pub_idx ON content_link_clicks (publication_id, clicked_at);
