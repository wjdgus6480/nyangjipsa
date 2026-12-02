// 관리자 API. 서버가 매 요청 관리자 권한을 확인합니다 (비로그인 401, 일반 회원 403).
import { request } from "./client";
import type {
  AdminClientErrorList,
  ClientErrorStatus,
  AdminDashboard,
  AdminGrowth,
  AdminInquiryList,
  AdminMemberList,
  AdminSheet,
  AnalysisJob,
  GenerateJob,
  MetricInput,
  NewPublication,
  PublicationList,
  SheetSnapshotList,
  DashboardPeriodKey,
  GrowthPeriodKey,
  InquiryCategory,
  InquiryStatus,
} from "../../types/api";

/** GET /api/admin/dashboard — Amplitude 행동 데이터 + DB 운영 숫자 (서버에서 5분 캐시) */
export const getAdminDashboard = (period: DashboardPeriodKey, signal?: AbortSignal) =>
  request<AdminDashboard>("/api/admin/dashboard", { query: { period }, signal });

/** GET /api/admin/growth — 성장 분석 (Amplitude). 직접 설정은 start·end (YYYY-MM-DD, 최대 31일) */
export const getAdminGrowth = (period: GrowthPeriodKey, range: { start: string; end: string } | null, signal?: AbortSignal) =>
  request<AdminGrowth>("/api/admin/growth", { query: period === "custom" && range ? { period, ...range } : { period }, signal });

/** GET /api/admin/content/sheet — 콘텐츠 스튜디오: 시트 탭 하나의 내용 (백엔드 → GAS, 읽기 전용) */
export const getAdminSheet = (name: string, signal?: AbortSignal) =>
  request<AdminSheet>("/api/admin/content/sheet", { query: { name }, signal });

/** POST /api/admin/content/analysis — 지금 분석하기 (키워드 조사 → 관심도 → 연관 → 트렌드, 1~2분. 뒤에서 실행) */
export const startAnalysis = () => request<AnalysisJob>("/api/admin/content/analysis", { method: "POST" });

/** GET /api/admin/content/analysis — 분석 진행 상태 */
export const getAnalysisStatus = (signal?: AbortSignal) => request<AnalysisJob>("/api/admin/content/analysis", { signal });

/** POST /api/admin/content/generate — 콘텐츠 제작하기 (고른 키워드 1~5개 × 형식, 뒤에서 실행) */
export const startGenerate = (body: { keywords: string[]; formats: string[]; force: boolean }) =>
  request<GenerateJob>("/api/admin/content/generate", { method: "POST", body });

/** GET /api/admin/content/generate — 콘텐츠 만들기 진행 상태 */
export const getGenerateStatus = (signal?: AbortSignal) => request<GenerateJob>("/api/admin/content/generate", { signal });

/** POST /api/admin/content/drafts/status — 초안 삭제(숨김)·되살리기. 행의 키워드가 다르면 409 */
export const setDraftStatus = (body: { row: number; keyword: string; status: "삭제" | "검수 대기" }) =>
  request<{ ok: true }>("/api/admin/content/drafts/status", { method: "POST", body });

/** GET /api/admin/content/snapshots — 분석 탭(1~4)의 이력 날짜 목록 (최신순) */
export const getSheetSnapshots = (name: string, signal?: AbortSignal) =>
  request<SheetSnapshotList>("/api/admin/content/snapshots", { query: { name }, signal });

/** GET /api/admin/content/snapshots/{id} — 이력 하나 (시트와 같은 모양) */
export const getSheetSnapshot = (id: number, signal?: AbortSignal) => request<AdminSheet>(`/api/admin/content/snapshots/${id}`, { signal });

/** GET /api/admin/content/publications — 발행 기록 + 성과 수치 + 추적 링크 클릭 */
export const getPublications = (signal?: AbortSignal) => request<PublicationList>("/api/admin/content/publications", { signal });

/** POST /api/admin/content/publications — 발행 기록 추가 (추적 링크가 만들어짐) */
export const createPublication = (body: NewPublication) =>
  request<{ id: number; code: string; tracking_url: string }>("/api/admin/content/publications", { method: "POST", body });

/** PATCH /api/admin/content/publications/{id} — 발행 기록 고치기 (모든 칸을 다시 보냄, 빈 문자열 = 지우기. 추적 코드·클릭·성과는 그대로) */
export const updatePublication = (id: number, body: NewPublication) =>
  request<{ ok: true }>(`/api/admin/content/publications/${id}`, { method: "PATCH", body });

/** DELETE /api/admin/content/publications/{id} — 잘못 적은 기록 지우기 */
export const deletePublication = (id: number) => request<{ ok: true }>(`/api/admin/content/publications/${id}`, { method: "DELETE" });

/** PUT /api/admin/content/publications/{id}/metrics — 그날까지의 누적 성과 (같은 날은 덮어씀) */
export const savePublicationMetrics = (id: number, body: MetricInput) =>
  request<{ ok: true }>(`/api/admin/content/publications/${id}/metrics`, { method: "PUT", body });

/** GET /api/admin/users — 회원 목록 (이메일은 가려서 옴). q = 닉네임·이메일 일부 */
export const getAdminMembers = (q: { page: number; status?: string; q?: string }, signal?: AbortSignal) =>
  request<AdminMemberList>("/api/admin/users", { query: { page: q.page, page_size: 20, ...(q.status ? { status: q.status } : {}), ...(q.q ? { q: q.q } : {}) }, signal });

/** PATCH /api/admin/users/{id} — 이용 정지·해제 (정지하면 그 회원은 바로 로그아웃) */
export const updateAdminMember = (id: string, status: "active" | "suspended") =>
  request<{ ok: true; status: string }>(`/api/admin/users/${encodeURIComponent(id)}`, { method: "PATCH", body: { status } });

/** GET /api/admin/inquiries — 1:1 문의함 (접수 → 처리 중 → 답변 완료 순, 상태별 개수 포함) */
export const getAdminInquiries = (q: { page: number; status?: InquiryStatus | ""; category?: InquiryCategory | "" }, signal?: AbortSignal) =>
  request<AdminInquiryList>("/api/admin/inquiries", { query: { page: q.page, page_size: 20, ...(q.status ? { status: q.status } : {}), ...(q.category ? { category: q.category } : {}) }, signal });

/** PATCH /api/admin/inquiries/{id} — 처리 중으로 바꾸기 또는 답변 저장(답변 완료) */
export const updateAdminInquiry = (id: string, body: { status: "received" | "in_progress" } | { answer: string }) =>
  request<{ ok: true }>(`/api/admin/inquiries/${encodeURIComponent(id)}`, { method: "PATCH", body });

/** GET /api/admin/client-errors — 사용자 화면 오류 모음 (같은 오류는 묶어서 횟수로) */
export const getClientErrors = (q: { page: number; status: ClientErrorStatus }, signal?: AbortSignal) =>
  request<AdminClientErrorList>("/api/admin/client-errors", { query: q, signal });

/** PATCH /api/admin/client-errors/{id} — 해결로 표시·다시 열기 */
export const setClientErrorResolved = (id: number, resolved: boolean) =>
  request<{ ok: boolean }>(`/api/admin/client-errors/${id}`, { method: "PATCH", body: { resolved } });
