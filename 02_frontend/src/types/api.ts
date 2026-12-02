// Rust Axum 백엔드 요청·응답 타입.
// 실제 serde 구조체를 기준으로 작성했습니다 (01_backend/src/…). 백엔드를 바꾸면 여기도 함께 맞춥니다.
// 좌표: WGS84, lon = 경도(X), lat = 위도(Y). 네이버 LatLng(lat, lng) 는 위도가 먼저입니다.

/** animal_business.rs BusinessType */
export type PlaceType = "hospital" | "pharmacy" | "grooming" | "boarding" | "cremation";

/** coordinate.rs Coordinate */
export interface Coordinate {
  lon: number;
  lat: number;
}

/** routes/hospitals.rs FeeOut — 고양이 기준 진료비. is_dummy=true 는 참고용 추정 가격 */
export interface Fee {
  category: string;
  item_name: string;
  condition: string;
  price: number;
  is_dummy: boolean;
}

/** animal_business.rs NearbyPlace + routes/places.rs PlaceItem(fees) */
export interface NearbyPlace {
  id: number;
  type: PlaceType | string;
  /** 병원이면 서비스용 병원 id (GET /api/hospitals/{id}) */
  hospital_id?: number;
  name: string;
  road_address: string | null;
  lot_address: string | null;
  phone: string | null;
  /** 주소 번지가 가려진(자택 영업일 수 있는) 업소 */
  address_masked: boolean;
  lon: number;
  lat: number;
  distance_m: number;
  /** 고양이 친화병원 인증(ISFM 등) 병원이면 true (병원이 아닌 업소는 false) */
  cat_friendly?: boolean;
  /** include_fees=true 이고 진료비가 있는 병원에만 */
  fees?: Fee[];
}

/** GET /api/places/nearby 쿼리 */
export interface NearbyPlacesQuery {
  lon: number;
  lat: number;
  /** 기본 1000, 최대 20000 */
  radius_m?: number;
  type?: readonly string[];
  /** 기본 50, 최대 200 */
  limit?: number;
  include_fees?: boolean;
  /** true 면 고양이 친화병원 인증 병원만 */
  cat_friendly?: boolean;
}

/** GET /api/places/nearby 응답 (routes/places.rs NearbyResponse) */
export interface NearbyPlacesResponse {
  center: Coordinate;
  radius_m: number;
  count: number;
  items: NearbyPlace[];
}

/** GET /api/places/points 응답: [경도, 위도] 목록 (반올림) */
export interface PlacePointsResponse {
  count: number;
  points: [number, number][];
}

/** routes/hospitals.rs HospitalOut (챗봇 응답의 hospitals, GET /api/hospitals/nearby) */
export interface HospitalOut {
  id: number;
  name: string;
  address: string | null;
  phone: string | null;
  business_status: string | null;
  lat: number;
  lon: number;
  distance_m: number;
  /** 고양이 친화병원 인증(ISFM 등) */
  cat_friendly?: boolean;
  /** 이름 기준 24시 병원 추정 */
  open_24h?: boolean;
  fees?: Fee[];
}

/** GET /api/hospitals/nearby 응답 (routes/hospitals.rs NearbyResponse) */
export interface HospitalsNearbyResponse {
  radius_m: number;
  count: number;
  hospitals: HospitalOut[];
}

/** GET /api/hospitals/emergency 응답 (routes/hospitals.rs EmergencyResponse) — 응급 호출 */
export interface EmergencyResponse {
  count: number;
  radius_m: number;
  /** 이름 기준 추정이라 전화로 확인하라는 안내 */
  notice: string;
  hospitals: HospitalOut[];
}

/** GET /api/stats 응답 (routes/stats.rs ServiceStats) — 랜딩 페이지 숫자 */
export interface ServiceStats {
  hospitals: number;
  cat_friendly: number;
  open_24h: number;
  regions: number;
  fee_items: number;
  /** 공공데이터 마지막 수집 시각 (RFC 3339) */
  data_updated_at: string | null;
}

/** GET /api/hospitals/{id} 응답 (routes/hospitals.rs HospitalDetail) */
export interface HospitalDetail {
  id: number;
  name: string;
  address: string | null;
  phone: string | null;
  business_status: string | null;
  lat: number;
  lon: number;
  fees: Fee[];
}

// ---------- 챗봇 (POST /api/chat, chat/mod.rs) ----------

export interface ChatHistoryItem {
  role: "user" | "assistant";
  text: string;
}

/** 위치는 lat/lon 을 함께 보내거나 둘 다 생략 (서버가 하나만 오면 400) */
export interface ChatRequest {
  message: string;
  history: ChatHistoryItem[];
  lat?: number;
  lon?: number;
  choice_keyword?: string;
  /** 답변 기준으로 쓸 내 고양이 (user_cats.id). 서버가 본인 고양이일 때만 사용 */
  cat_id?: string;
  /** 지도에서 지금 열어 둔 길찾기 요약 (좌표 없음. 위치 허용 시에만 장소·정류장 이름 포함) */
  route?: RouteChatContext;
  /** 위치 사용을 허용한 사용자가 보고 있는 지도 지역 이름 (좌표 아님). Gemini 에는 보내지 않고 "지금 여기 어디야?" 서버 답변에만 씀 */
  area?: string;
  /** lat/lon 이 무엇인지: 내 위치(위치 사용 허용) / 지도 화면 중심 */
  location_basis?: "my_location" | "map_center";
}

/** 챗봇에 보내는 길찾기 요약. 좌표는 넣지 않음. from·to·steps·alternatives 는 위치 사용을 허용했을 때만 */
export interface RouteChatContext {
  mode: "walk" | "transit";
  /** 지금 고른 경로 (조회 중·경로 없음이면 null) */
  selected: { kind: string; minutes: number; distance_m: number; transfers?: number; fare?: number } | null;
  /** 검색된 경로들의 종류 (WALK | BUS | SUBWAY | BUS_AND_SUBWAY) */
  options: string[];
  /** 출발지 이름 ("내 위치" 또는 검색한 장소) */
  from?: string;
  /** 도착지 이름 (병원 또는 검색한 장소) */
  to?: string;
  /** 지금 경로의 단계 안내 (노선·정류장·걷기) */
  steps?: string[];
  /** 다른 경로 후보 한 줄 요약 */
  alternatives?: string[];
}

export interface ChatKeyword {
  keyword: string;
  /** high / medium / low */
  importance: string;
  reason: string;
}

export interface ChatChoice {
  label: string;
  keyword: string;
  /** core / explore */
  kind: string;
}

/** chat/mod.rs ChatPlace — 주소 비공개 업소는 phone/lat/lon 이 없음 */
export interface ChatPlace {
  id: number;
  type: PlaceType | string;
  name: string;
  road_address: string | null;
  address_masked: boolean;
  distance_m: number;
  phone?: string | null;
  lat?: number;
  lon?: number;
}

export interface PriceRow {
  hospital_id: number;
  name: string;
  price: number;
  distance_m: number;
  phone: string | null;
  address: string | null;
  lat: number;
  lon: number;
}

/** 가격 비교표. 숫자는 모두 DB 값 (rows 는 가격 낮은 순) */
export interface PriceComparison {
  item_name: string;
  condition: string;
  is_dummy: boolean;
  count: number;
  min: number | null;
  max: number | null;
  avg: number | null;
  rows: PriceRow[];
  notice: string;
}

export interface ChatResponse {
  mode: string;
  answer: string;
  keywords: ChatKeyword[];
  question: string | null;
  choices: ChatChoice[];
  /** 서버가 병원 검색을 했을 때만 (빈 배열일 수 있음) */
  hospitals?: HospitalOut[];
  places?: ChatPlace[];
  price_comparison?: PriceComparison;
  needs_location: boolean;
  fallback: boolean;
  /** 서버 규칙으로 분류한 질문 유형 (emergency / symptom / disease / vaccine_checkup / nutrition / behavior / care) */
  question_type?: string;
  /** 즉시 진료가 필요할 수 있는 신호가 있으면 true */
  emergency?: boolean;
  /** 답변에 참고한 자료 출처 (DB 에서 찾은 것만, 없으면 생략) */
  sources?: ChatSource[];
  disclaimer: string;
}

/** health::SourceRef */
export interface ChatSource {
  name: string;
  url: string | null;
  license: string | null;
  /** 실제 임상 사례 / 일반 Q&A / 공식 지침 */
  kind: string;
}

/** error.rs AppError → { "error": "…" } */
export interface ApiErrorBody {
  error: string;
}

// ---------- 회원 인증 (01_backend/src/routes/auth.rs, users.rs, auth/users.rs) ----------

export type SocialProvider = "kakao" | "google";

/** auth/users.rs UserOut */
export interface AuthUser {
  id: string;
  email: string | null;
  nickname: string | null;
  role: "user" | "admin";
  /** pending = 가입 절차 미완료 (이메일 인증 또는 소셜 가입 약관·이메일) */
  status: "pending" | "active";
  email_verified: boolean;
  has_password: boolean;
  /** 연결된 로그인 수단 */
  providers: ("email" | SocialProvider)[];
  /** pending 일 때 남은 절차 */
  pending_step: "profile" | "email_verification" | null;
  created_at: string;
}

export interface UserResponse {
  user: AuthUser;
}

export interface MessageResponse {
  message: string;
}

/** POST /api/auth/register — role 같은 필드는 보내지 않음 (서버가 거부) */
export interface RegisterRequest {
  email: string;
  password: string;
  password_confirm: string;
  nickname?: string;
  agree_terms: boolean;
  agree_privacy: boolean;
  /** 반려묘 정보 (선택). 비워 두면 보내지 않음 */
  cat?: CatInput;
}

// ---------- 반려묘 건강 프로필 (01_backend/src/cats.rs) ----------
// 값의 뜻: null/없음 = 미입력, "none" = 해당 없음, "unknown" = 모름

export type CatSex = "female" | "male" | "unknown";
export type CatDoneStatus = "done" | "not_done" | "unknown";
export type CatAllergy = "none" | "yes" | "unknown";
export type CatMedication = "none" | "taking" | "unknown";
export type CatCondition = "none" | "kidney" | "heart" | "diabetes" | "urinary" | "digestive" | "skin" | "dental" | "other";
export type CatParasite = "heartworm" | "internal" | "external" | "none" | "unknown";

/** 가입·추가·수정 요청 (cats.rs CatInput). 출생일과 나이 중 하나만 */
export interface CatInput {
  name?: string;
  weight_kg?: number;
  sex?: CatSex;
  neutered?: CatDoneStatus;
  birth_date?: string;
  age_years?: number;
  conditions?: CatCondition[];
  condition_other?: string;
  allergy?: CatAllergy;
  medication?: CatMedication;
  vaccination?: CatDoneStatus;
  parasite_prevention?: CatParasite[];
  checkup?: CatDoneStatus;
}

/** 저장된 고양이 (cats.rs CatOut) */
export interface Cat {
  id: string;
  name: string;
  weight_kg: number | null;
  sex: CatSex | null;
  neutered: CatDoneStatus | null;
  /** YYYY-MM-DD */
  birth_date: string | null;
  /** 나이로 입력해 추정한 출생일 */
  birth_date_estimated: boolean;
  conditions: CatCondition[] | null;
  condition_other: string | null;
  allergy: CatAllergy | null;
  medication: CatMedication | null;
  vaccination: CatDoneStatus | null;
  parasite_prevention: CatParasite[] | null;
  checkup: CatDoneStatus | null;
  created_at: string;
  updated_at: string;
}

export interface RegisterResponse {
  status: "pending_verification";
  email: string;
  /** false 면 메일 발송 실패 → 재발송 안내 */
  email_sent: boolean;
}

export interface LoginRequest {
  email: string;
  password: string;
  remember: boolean;
}

export interface ResetPasswordRequest {
  token: string;
  password: string;
  password_confirm: string;
}

export interface ChangePasswordRequest {
  current_password: string;
  new_password: string;
  new_password_confirm: string;
}

export interface SocialCompleteRequest {
  email?: string;
  nickname?: string;
  agree_terms: boolean;
  agree_privacy: boolean;
  /** 반려묘 정보 (선택). 다시 제출하면 가입 때 등록한 고양이를 교체 */
  cat?: CatInput;
}

export type SocialCompleteResponse =
  | { status: "active"; user: AuthUser }
  | { status: "pending_verification"; email: string; email_sent: boolean };

/** POST /api/share 요청 (routes/share.rs CreateShare) */
export interface ShareRequest {
  hospital_id: number;
  /** kakaotalk(기본) | link | other */
  channel?: "kakaotalk" | "link" | "other";
}

/** 카카오톡 공유 카드(피드 템플릿) 내용 (share.rs ShareCard) */
export interface ShareCard {
  title: string;
  /** 지역 · 영업상태 · 대표 진료비(참고용) */
  description: string;
  image_url: string;
  button_title: string;
  /** 카드를 누르면 열 주소 (utm_source=share&utm_medium=referral&utm_campaign=hospital_card 포함) */
  link_url: string;
}

/** POST /api/share 응답 (routes/share.rs ShareResponse) */
export interface ShareResponse {
  code: string;
  share_url: string;
  map_url: string;
  card: ShareCard;
  hospital: { id: number; name: string; address: string | null; phone: string | null; business_status: string | null; lat: number; lon: number };
}

/** GET /api/route 쿼리 (routes/directions.rs RouteQuery) */
export interface RouteQuery {
  /** walk(도보, 기본) | transit(대중교통) */
  mode: "walk" | "transit";
  from_lat: number;
  from_lon: number;
  to_lat: number;
  to_lon: number;
  /** 대중교통: 앞뒤 도보를 실제 경로로 계산할 후보 번호 (기본 0) */
  detail?: number;
}

/** 경로 좌표 [경도, 위도] */
export type LonLat = [number, number];

/** routing.rs WalkLeg — 대중교통 앞뒤 도보 */
export interface WalkLeg {
  distance_m: number;
  time_s: number;
  /** true 면 직선거리 기반 추정치 */
  estimated: boolean;
  guidance?: string[];
  path: LonLat[];
}

/** routing.rs RouteStep */
export interface RouteStep {
  /** WALKING | BUS | SUBWAY */
  kind: string;
  guidance: string;
  distance_m: number;
  time_s: number;
  vehicles?: string[];
  stops?: string[];
  path: LonLat[];
}

/** routing.rs RouteOption */
export interface RouteOption {
  /** WALK | BUS | SUBWAY | BUS_AND_SUBWAY */
  kind: string;
  time_s: number;
  distance_m: number;
  fare?: number;
  transfers?: number;
  steps: RouteStep[];
  access_walk?: WalkLeg;
  egress_walk?: WalkLeg;
  /** 문 앞에서 문 앞까지 총 시간(초) */
  total_time_s?: number;
  /** 대중교통 후보 이름표 (가장 빠름 / 환승 없음 / 환승 있음 / 지하철) */
  labels?: string[];
}

/** GET /api/route 응답 (routing.rs RouteResponse) */
export interface RouteResponse {
  mode: "walk" | "transit";
  routes: RouteOption[];
  landing_url?: string;
  message?: string;
  notices: string[];
  detail_index?: number;
}

/** GET /api/search/places 결과 한 건 (routing.rs PlaceHit) — 길찾기 출발·도착지 검색 */
export interface PlaceHit {
  name: string;
  address: string;
  category: string;
  lat: number;
  lon: number;
}

/** GET /api/search/places 응답 */
export interface PlaceSearchResponse {
  places: PlaceHit[];
}

// ---------- 관리자 대시보드 (GET /api/admin/dashboard, 01_backend/src/routes/admin_dashboard.rs) ----------

export type DashboardPeriodKey = "today" | "7d" | "30d";

export interface DashboardCompare {
  current: number;
  previous: number;
}

export interface DashboardMetric extends DashboardCompare {
  /** 이벤트 이름. 일일 활성 사용자는 active_users */
  key: string;
  /** 그래프 날짜(dates)별 일일 고유 사용자 수 */
  daily: number[];
}

export interface DashboardFunnelStep extends DashboardCompare {
  key: string;
}

export interface DashboardTopHospital {
  hospital_id: number;
  /** 폐업 등으로 DB 에서 삭제된 병원이면 null */
  name: string | null;
  region: string | null;
  clicks: number;
}

export interface AdminDashboard {
  period: {
    key: DashboardPeriodKey;
    days: number;
    start: string;
    end: string;
    prev_start: string;
    prev_end: string;
    chart_start: string;
  };
  /** 그래프 날짜 (YYYY-MM-DD, 한국 시간) */
  dates: string[];
  generated_at: string;
  amplitude: {
    status: "connected" | "not_configured" | "error";
    message: string | null;
    data: {
      metrics: DashboardMetric[];
      funnel: DashboardFunnelStep[];
      /** 퍼널만 조회 실패 (나머지는 정상 표시) */
      funnel_error?: string | null;
      top_hospitals: DashboardTopHospital[];
    } | null;
  };
  db: {
    members_total: number;
    signups: DashboardCompare;
    signups_daily: number[];
    share_links: DashboardCompare;
    share_opens_total: number;
    hospitals: number;
    cat_friendly: number;
    data_updated_at: string | null;
  };
}

// ---------- 성장 분석 (GET /api/admin/growth, 01_backend/src/routes/admin_growth.rs) ----------

export type GrowthPeriodKey = "1d" | "7d" | "30d" | "custom";

/** 비율 비교 (0~1). 방문자가 0 이면 null */
export interface RateCompare {
  current: number | null;
  previous: number | null;
}

export interface GrowthStep {
  key: string;
  users: number;
  /** false = 이벤트가 아직 수집되지 않아 계산할 수 없음 (0 과 다름) */
  collected: boolean;
}

export interface CohortCells {
  size: number;
  /** N일째 다시 온 사용자. null = 아직 그날이 지나지 않음 */
  d1: number | null;
  d7: number | null;
  d30: number | null;
}

export interface AdminGrowth {
  period: {
    key: GrowthPeriodKey;
    days: number;
    start: string;
    end: string;
    prev_start: string;
    prev_end: string;
    /** 그래프 단위 (1일 = 시간별) */
    unit: "hour" | "day";
  };
  generated_at: string;
  status: "connected" | "not_configured" | "error";
  message: string | null;
  data: {
    kpis: {
      lookup_users: DashboardCompare;
      conversion: RateCompare;
      lookups: DashboardCompare;
      repeat_users: DashboardCompare;
      repeat_collected: boolean;
      visitors: DashboardCompare;
    };
    trend: { buckets: string[]; lookup_users: number[]; visitors: number[] };
    acquisition: {
      /** search | direct | sns | share | referral | campaign (사용자가 있는 채널만) */
      channels: { key: string; users: number }[];
      channels_error: string | null;
      new_users: DashboardCompare;
      returning_users: DashboardCompare;
      new_daily: number[];
      returning_daily: number[];
    };
    funnel: { steps: GrowthStep[]; error: string | null };
    hospital: { steps: GrowthStep[]; after_lookup: number | null; error: string | null };
    retention: { cohorts: { date: string; new: CohortCells; returning: CohortCells }[]; error: string | null };
  } | null;
}

// ---------- 콘텐츠 스튜디오 Google Sheets (GET /api/admin/content/*, 01_backend/src/routes/admin_content.rs) ----------
export interface SheetInfo {
  name: string;
  rows: number;
  cols: number;
}

export interface AdminSheetList {
  sheets: SheetInfo[];
  /** 서버가 GAS 에서 받아 온 시각 (UTC ISO) */
  fetched_at: string;
}

/** 시트 탭 내용 — 화면에 보이는 문자열 그대로 (최대 500행 × 30열, 셀 2000자) */
export interface SheetTable {
  name: string;
  total_rows: number;
  total_cols: number;
  rows: string[][];
  truncated: boolean;
}

export interface AdminSheet {
  sheet: SheetTable;
  fetched_at: string;
  /** 분석 탭(1~4)이면 이 내용이 저장된 이력 (content_history.rs SnapshotMeta) */
  snapshot?: SheetSnapshot | null;
}

/** 지금 분석하기 (GAS runAll) 진행 상태 — routes/admin_content.rs AnalysisJob */
export interface AnalysisJob {
  running: boolean;
  started_at: string | null;
  finished_at: string | null;
  ok: boolean | null;
  message: string | null;
  changed_tabs: number | null;
}

/** 콘텐츠 제작하기 진행 상태 — routes/admin_drafts.rs GenerateJob */
export interface GenerateJob {
  running: boolean;
  keywords: string[];
  started_at: string | null;
  finished_at: string | null;
  ok: boolean | null;
  message: string | null;
  made: number | null;
  skipped: string[];
}

/** 분석 이력 하나 (시트 내용이 바뀔 때마다 1개) */
export interface SheetSnapshot {
  id: number;
  sheet_name: string;
  /** 시트 제목의 분석 기간 (YYYY-MM-DD) */
  period_start: string | null;
  period_end: string | null;
  /** 이 내용을 처음 본 시각 / 마지막으로 다시 확인한 시각 (UTC ISO) */
  captured_at: string;
  last_seen_at: string;
}

export interface SheetSnapshotList {
  items: SheetSnapshot[];
}

// ---------- 콘텐츠 발행 기록·성과 (routes/admin_publish.rs) ----------
export type PublishChannel = "instagram" | "blog" | "homepage" | "etc";
export type PublishFormat = "카드뉴스" | "릴스" | "FAQ" | "블로그" | "기타";

/** 그날까지의 누적 성과 (인스타그램 인사이트 등에서 본 값) */
export interface PublicationMetric {
  measured_on: string;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  profile_visits: number | null;
  source: "manual" | "instagram_api";
}

export interface Publication {
  id: number;
  code: string;
  published_on: string;
  channel: PublishChannel;
  format: PublishFormat;
  keyword: string;
  content_row: number | null;
  post_url: string | null;
  landing_path: string;
  memo: string | null;
  created_at: string;
  /** 추적 링크 클릭 누계 (자동) */
  clicks_total: number;
  /** 추적(UTM) 링크 ({사이트}/go/{code}). 자리는 ?s=story|ad|post */
  tracking_url: string;
  /** 자리별 클릭 (story·ad·post, 자리 표시 없는 옛 링크는 none) */
  clicks_by?: Record<string, number>;
  metrics: PublicationMetric[];
}

/** 채널 프로필에 상시로 거는 추적 링크 (인스타그램 프로필 링크는 하나뿐이라 채널 단위로 집계) */
export interface ProfileLink {
  id: number;
  channel: PublishChannel;
  code: string;
  landing_path: string;
  clicks_total: number;
  tracking_url: string;
}

export interface PublicationList {
  /** 한국 기준 오늘 (YYYY-MM-DD) */
  today: string;
  items: Publication[];
  profile_links: ProfileLink[];
  /** 최근 120일 추적 링크 클릭 (한국 날짜별) */
  clicks_daily: { publication_id: number; day: string; clicks: number }[];
}

export interface NewPublication {
  published_on: string;
  channel: PublishChannel;
  format: PublishFormat;
  keyword: string;
  content_row?: number;
  post_url?: string;
  landing_path?: string;
  memo?: string;
}

export interface MetricInput {
  measured_on: string;
  views?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  saves?: number;
  shares?: number;
  profile_visits?: number;
}

// ---------- 1:1 문의 (routes/inquiries.rs) ----------
export type InquiryCategory = "service" | "hospital_info" | "fee" | "account" | "etc";
/** received = 접수, in_progress = 처리 중, answered = 답변 완료 */
export type InquiryStatus = "received" | "in_progress" | "answered";

export interface Inquiry {
  id: string;
  category: InquiryCategory;
  title: string;
  body: string;
  status: InquiryStatus;
  answer: string | null;
  answered_at: string | null;
  created_at: string;
}

export interface InquiryInput {
  category: InquiryCategory;
  title: string;
  body: string;
}

export interface AdminInquiry extends Inquiry {
  updated_at: string;
  user_id: string;
  user_nickname: string | null;
  /** 가린 이메일 (ab***@gmail.com) */
  user_email: string | null;
  user_status: string;
  answered_by_nickname: string | null;
  /** 회원이 내 목록에서 지운 시각 (관리자에게는 계속 보임) */
  user_deleted_at?: string | null;
}

export interface AdminInquiryList {
  total: number;
  page: number;
  page_size: number;
  counts: Record<InquiryStatus, number>;
  items: AdminInquiry[];
}

// ---------- 화면 오류 모음 (routes/client_errors.rs) ----------
export type ClientErrorKind = "error" | "promise" | "chunk";
export type ClientErrorStatus = "open" | "resolved" | "all";

export interface AdminClientError {
  id: number;
  kind: ClientErrorKind;
  message: string;
  source: string | null;
  stack: string | null;
  last_path: string | null;
  last_browser: string | null;
  release: string | null;
  count: number;
  first_seen: string;
  last_seen: string;
  resolved_at: string | null;
}

export interface AdminClientErrorList {
  items: AdminClientError[];
  total: number;
  page: number;
  page_size: number;
  /** 해결 안 된 오류 종류 수 */
  open: number;
  /** 최근 24시간에 난 오류 종류 수 */
  last_24h: number;
  /** 이 기간 동안 다시 안 난 오류는 자동으로 지움 (일) */
  keep_days: number;
}

// ---------- 관리자 회원 관리 (routes/admin.rs) ----------
export type MemberStatus = "pending" | "active" | "suspended" | "withdrawn";

export interface AdminMember {
  id: string;
  /** 가린 이메일 */
  email: string | null;
  nickname: string | null;
  role: "user" | "admin";
  status: MemberStatus;
  email_verified: boolean;
  created_at: string;
  /** 아래 항목은 서버 배포 전(예전 서버)에는 없을 수 있음 */
  providers?: string[];
  cat_count?: number;
  inquiry_count?: number;
  last_seen_at?: string | null;
}

export interface AdminMemberList {
  count: number;
  total: number;
  page: number;
  page_size: number;
  items: AdminMember[];
}
