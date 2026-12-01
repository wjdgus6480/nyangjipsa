-- 콘텐츠 발행 기록 보완 (0014 의 새 테이블만 바꿈, 다른 테이블 무관)
--
-- 1) kind: post = 게시물 1건의 기록 / profile = 채널 프로필에 상시로 거는 링크 (인스타그램 프로필 링크는 하나뿐이라
--    게시물마다 링크를 바꾸면 클릭이 엉뚱한 게시물에 잡힘 → 프로필 링크는 채널마다 하나만 두고 따로 집계)
-- 2) 같은 초안(콘텐츠 행)을 같은 채널에 두 번 기록하지 못하게 막음
ALTER TABLE content_publications
    ADD COLUMN kind TEXT NOT NULL DEFAULT 'post' CHECK (kind IN ('post', 'profile'));

CREATE UNIQUE INDEX content_publications_profile_uniq
    ON content_publications (channel) WHERE kind = 'profile';

CREATE UNIQUE INDEX content_publications_row_channel_uniq
    ON content_publications (content_row, channel) WHERE kind = 'post' AND content_row IS NOT NULL;
