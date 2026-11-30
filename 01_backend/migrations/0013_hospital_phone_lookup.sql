-- 공공데이터에 전화번호가 없는 영업 중 동물병원의 번호를 카카오 장소 검색으로 채운 기록 (2026-11-30 사용자 요청)
--
-- phone_source:    public = 공공데이터 번호, kakao = 카카오 장소 검색으로 채운 번호
-- phone_lookup_at: 카카오에서 마지막으로 찾아본 시각 (못 찾은 곳은 30일 동안 다시 찾지 않음, 무료 한도 보호)
--
-- 공공데이터 동기화는 공공데이터에 번호가 있으면 그 번호로 바꾸고, 없으면 카카오로 채운 번호를 지우지 않는다
-- (collector::sync_hospitals_from_businesses).
ALTER TABLE hospitals ADD COLUMN phone_source TEXT CHECK (phone_source IN ('public', 'kakao'));
ALTER TABLE hospitals ADD COLUMN phone_lookup_at TIMESTAMPTZ;

-- 지금 있는 번호는 모두 공공데이터 번호 (값은 바꾸지 않고 출처만 표시)
UPDATE hospitals SET phone_source = 'public' WHERE phone IS NOT NULL AND btrim(phone) <> '';
