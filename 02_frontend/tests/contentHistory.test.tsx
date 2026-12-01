// 콘텐츠 스튜디오 분석 이력·성과 리포트: 날짜별 조회, 이전 분석과 비교, 분석 오래됨 경고,
// 발행 기록하기 → 추적 링크, 1·7·30일 성과 계산, 인스타그램 바로가기
import { afterEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { App } from "../src/app/App";
import { compareInterest, compareKeywords, compareTrend, mergeTrendWeeks, snapshotLabel, staleDays } from "../src/features/admin/contentStudioHistory";
import { addDays, byFormat, checkpoint, dailySeries, dueToday, gainInPeriod, parseCount, summarize, valueAt } from "../src/features/admin/performanceModel";
import type { Publication, PublicationList, SheetSnapshot } from "../src/types/api";
import { mockFetch } from "./helpers/fetch";

const admin = {
  id: "6f1c2b9e-1111-4222-8333-944455556666",
  email: "boss@nyang.com",
  nickname: "집사장",
  role: "admin",
  status: "active",
  email_verified: true,
  has_password: true,
  providers: ["email"],
  pending_step: null,
  created_at: "2026-11-25T01:00:00Z",
};

const H = ["순위", "키워드", "분야", "위험 등급", "월간 검색수(검색광고)", "상대지수 상승률(4주)", "추세", "급상승 정도", "급상승", "데이터 충분도", "서비스 연관성", "우선순위 점수", "선정"];
const interest = (period: string, rows: string[][]) => [[`■ 키워드 관심도 · 우선순위 (${period})`], [""], H, ...rows];
const OLD = interest("2026-09-04 ~ 2026-11-26", [
  ["1", "고양이 종합백신", "비용", "A", "", "+15.7%", "상승", "0.06", "", "99%", "1.0", "0.940", "TRUE"],
  ["2", "고양이 설사", "건강", "B", "", "+12.2%", "상승", "2.27", "", "99%", "0.7", "0.856", "TRUE"],
  ["3", "고양이 구토", "건강", "B", "", "-8.3%", "유지", "-0.51", "", "99%", "0.7", "0.642", "FALSE"],
]);
const NEW = interest("2026-09-11 ~ 2026-12-03", [
  ["1", "고양이 설사", "건강", "B", "", "+20.0%", "상승", "1.1", "", "99%", "0.7", "0.900", "TRUE"],
  ["2", "고양이 종합백신", "비용", "A", "", "+3.0%", "유지", "0.1", "", "99%", "1.0", "0.850", "TRUE"],
  ["3", "고양이 신부전", "질병", "B", "", "+9.0%", "유지", "0.3", "", "99%", "0.7", "0.700", "TRUE"],
]);

const snap = (id: number, end: string, start: string, captured: string): SheetSnapshot => ({
  id,
  sheet_name: "2_관심도분석",
  period_start: start,
  period_end: end,
  captured_at: captured,
  last_seen_at: captured,
});
const S1 = snap(1, "2026-11-26", "2026-09-04", "2026-11-26T03:00:00Z");
const S2 = snap(2, "2026-12-03", "2026-09-11", "2026-12-03T03:00:00Z");

const pub = (over: Partial<Publication> = {}): Publication => ({
  id: 1,
  code: "abcd2345",
  published_on: "2026-11-01",
  channel: "instagram",
  format: "릴스",
  keyword: "고양이 종합백신",
  content_row: 4,
  post_url: "https://www.instagram.com/reel/x/",
  landing_path: "/map",
  memo: null,
  created_at: "2026-11-01T01:00:00Z",
  clicks_total: 9,
  tracking_url: "http://localhost:5173/go/abcd2345",
  metrics: [],
  ...over,
});
const m = (measured_on: string, views: number | null, saves: number | null = null) => ({
  measured_on,
  views,
  reach: null,
  likes: null,
  comments: null,
  saves,
  shares: null,
  profile_visits: null,
  source: "manual" as const,
});

afterEach(() => {
  window.localStorage.clear();
  document.cookie = "nj_auth=; Max-Age=0; Path=/";
  vi.unstubAllGlobals();
});

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

function login(opts: { snaps?: SheetSnapshot[]; live?: { rows: string[][]; snapshot: SheetSnapshot | null }; pubs?: PublicationList }) {
  document.cookie = "nj_auth=1; Path=/";
  const content = [["생성 시각", "키워드", "분야", "위험 등급", "형식", "내용", "근거", "상태", "모델", "자동 검사"], ["2026-11-27 09:00", "고양이 설사", "건강", "B", "릴스", "옛 대본", "기관", "검수 대기", "m", "통과"], ["2026-11-27 10:00", "고양이 설사", "건강", "B", "릴스", "0~3초: 화면", "기관", "검수 대기", "m", "통과"]];
  return mockFetch((url, init) => {
    const p = url.pathname;
    if (p === "/api/auth/me") return { json: { user: admin } };
    if (p === "/api/admin/content/snapshots") return { json: { items: opts.snaps ?? [] } };
    if (p === "/api/admin/content/snapshots/1") return { json: { sheet: { name: "2_관심도분석", total_rows: 6, total_cols: 13, rows: OLD, truncated: false }, fetched_at: S1.captured_at, snapshot: S1 } };
    if (p === "/api/admin/content/publications" && init?.method === "POST") return { status: 201, json: { id: 7, code: "zz23abcd", tracking_url: "http://localhost:5173/go/zz23abcd" } };
    if (p === "/api/admin/content/publications/1" && init?.method === "PATCH") return { json: { ok: true } };
    if (p === "/api/admin/content/generate")
      return init?.method === "POST"
        ? { status: 202, json: { running: true, keywords: JSON.parse(String(init.body)).keywords, started_at: "x", finished_at: null, ok: null, message: null, made: null, skipped: [] } }
        : { json: { running: false, keywords: [], started_at: null, finished_at: null, ok: null, message: null, made: null, skipped: [] } };
    if (p === "/api/admin/content/drafts/status") return { json: { ok: true } };
    if (p === "/api/admin/content/analysis")
      return init?.method === "POST"
        ? { status: 202, json: { running: true, started_at: "2026-12-01T03:00:00Z", finished_at: null, ok: null, message: null, changed_tabs: null } }
        : { json: { running: false, started_at: null, finished_at: null, ok: null, message: null, changed_tabs: null } };
    if (p === "/api/admin/content/publications") return { json: opts.pubs ?? { today: "2026-12-01", items: [], profile_links: [], clicks_daily: [] } };
    if (p === "/api/admin/content/sheet") {
      const name = url.searchParams.get("name");
      if (name === "5_냥집사콘텐츠") return { json: { sheet: { name, total_rows: 2, total_cols: 10, rows: content, truncated: false }, fetched_at: "2026-12-01T00:00:00Z", snapshot: null } };
      if (name === "6_성과리포트") return { json: { sheet: { name, total_rows: 1, total_cols: 12, rows: [["발행일", "채널", "URL"]], truncated: false }, fetched_at: "2026-12-01T00:00:00Z", snapshot: null } };
      const live = opts.live ?? { rows: NEW, snapshot: S2 };
      return { json: { sheet: { name, total_rows: live.rows.length, total_cols: 13, rows: live.rows, truncated: false }, fetched_at: "2026-12-03T03:00:00Z", snapshot: live.snapshot } };
    }
    return { json: {} };
  });
}

describe("분석 이력 화면", () => {
  test("이력이 2개면 바로 이전 분석과 자동 비교: 순위 변동·NEW·후보 변화", async () => {
    const { calls } = login({ snaps: [S2, S1] });
    at("/admin/content");
    const cmp = await screen.findByRole("region", { name: "이전 분석과 비교" }, { timeout: 5000 });
    expect(cmp).toHaveTextContent("비교 기준: 2026-11-26 분석 (09/04~11/26)");
    expect(cmp).toHaveTextContent("새로 콘텐츠 후보가 된 키워드 고양이 신부전");
    const table = within(cmp).getByRole("table", { name: "순위 변동" });
    const row = (k: string) => within(table).getByText(k).closest("tr")!;
    expect(row("고양이 설사")).toHaveTextContent("▲1");
    expect(row("고양이 종합백신")).toHaveTextContent("▼1");
    expect(row("고양이 신부전")).toHaveTextContent("NEW");
    // 기본은 콘텐츠 후보 관련 키워드만, 버튼으로 전체
    expect(within(table).queryByText("고양이 구토")).toBeNull();
    fireEvent.click(within(cmp).getByRole("button", { name: "전체 4개 보기" }));
    expect(row("고양이 구토")).toHaveTextContent("순위 밖");
    expect(calls.some((c) => c.url === "/api/admin/content/snapshots/1")).toBe(true);

    // 조회 날짜를 옛 분석으로 바꾸면 그 날의 순위를 보여 주고, 더 이전 분석이 없으니 비교는 없음
    fireEvent.change(screen.getByRole("combobox", { name: "조회 날짜" }), { target: { value: "1" } });
    await waitFor(() => expect(screen.getByText(/지금 우선순위 1위는/)).toHaveTextContent("고양이 종합백신"));
    expect(screen.queryByRole("region", { name: "이전 분석과 비교" })).toBeNull();
    expect(screen.getByText(/이전 분석이 아직 없어요/)).toBeInTheDocument();
  });

  test("분석이 오래됐으면 자동 분석을 켜라고 알려 줌", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T03:00:00Z") });
    login({ snaps: [S1], live: { rows: OLD, snapshot: S1 } });
    at("/admin/content");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("분석이 16일째 그대로예요");
    expect(alert).toHaveTextContent("매주 월요일 자동 분석 + 리포트 켜기");
    vi.useRealTimers();
  });

  test("콘텐츠 카드 [발행 기록하기] → 성과 리포트 입력칸이 채워지고, 저장하면 추적 링크를 알려 줌", async () => {
    const { calls } = login({});
    at("/admin/content");
    await screen.findByRole("region", { name: "관심도 요약" });
    // 사이드 메뉴·머리글 인스타그램 바로가기
    for (const a of screen.getAllByRole("link", { name: /인스타그램 @cat__butler_/ })) expect(a).toHaveAttribute("href", "https://www.instagram.com/cat__butler_/");

    fireEvent.click(screen.getByRole("radio", { name: "콘텐츠 제작 결과" }));
    fireEvent.click(await screen.findByRole("radio", { name: "릴스 1" }));
    // 같은 키워드·형식 초안 2개 → 카드 1개, 이전 초안은 카드 안에서 펼쳐 봄
    expect(within(screen.getByRole("list", { name: "콘텐츠 목록" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText(/이전 초안 1건은 최신 카드 안에 합쳤어요/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "이전 초안 1개 보기" }));
    expect(screen.getByText("옛 대본")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "고양이 설사 릴스 발행 기록하기" }));

    const form = await screen.findByRole("form", { name: "발행 기록 추가" });
    expect(within(form).getByRole("textbox", { name: "키워드" })).toHaveValue("고양이 설사");
    expect(within(form).getByRole("combobox", { name: "형식" })).toHaveValue("릴스");
    fireEvent.change(within(form).getByRole("textbox", { name: "게시물 주소" }), { target: { value: "https://www.instagram.com/reel/abc/" } });
    fireEvent.click(within(form).getByRole("button", { name: /발행 기록 저장/ }));
    expect(await screen.findByText(/추적 링크: http:\/\/localhost:5173\/go\/zz23abcd/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ channel: "instagram", format: "릴스", keyword: "고양이 설사", content_row: 3, post_url: "https://www.instagram.com/reel/abc/" });
  });

  test("성과 리포트: 기간별 요약, 1·7·30일 칸, 오늘 입력할 성과, 형식별 성과", async () => {
    const pubs: PublicationList = {
      today: "2026-12-01",
      profile_links: [{ id: 9, channel: "instagram", code: "igprof22", landing_path: "/map", clicks_total: 5, tracking_url: "http://localhost:5173/go/igprof22" }],
      items: [
        pub({ id: 2, code: "new22222", published_on: "2026-11-24", format: "카드뉴스", clicks_total: 3, metrics: [m("2026-11-25", 90, 4)] }),
        pub({ metrics: [m("2026-11-02", 100, 2), m("2026-11-08", 700, 20), m("2026-11-30", 1500, 40)] }),
      ],
      clicks_daily: [
        { publication_id: 1, day: "2026-11-20", clicks: 5 },
        { publication_id: 1, day: "2026-12-01", clicks: 4 },
        { publication_id: 2, day: "2026-12-01", clicks: 3 },
      ],
    };
    const { calls } = login({ pubs });
    at("/admin/content");
    await screen.findByRole("region", { name: "관심도 요약" });
    fireEvent.click(screen.getByRole("radio", { name: "성과 리포트" }));
    const kpis = await screen.findByRole("region", { name: "성과 요약" });
    expect(kpis).toHaveTextContent("발행0건"); // 최근 7일 = 11/25~12/1 (11/24 발행은 밖)
    // 조회 증가 = 릴스 1500-700 + 카드뉴스 90 (11/24 발행이라 기간 전 누적 0)
    expect(kpis).toHaveTextContent("조회 증가890");
    expect(kpis).toHaveTextContent("링크 클릭 (자동)7");
    // 오늘(12/1) = 11/24 발행 + 7일 → 입력할 때
    expect(screen.getByRole("region", { name: "오늘 입력할 성과" })).toHaveTextContent("고양이 종합백신 카드뉴스 — 7일 성과");
    const row = screen.getAllByText("고양이 종합백신")[0].closest("li")!;
    expect(row).toHaveTextContent("입력할 때");
    expect(row).toHaveTextContent("12/24 예정");
    fireEvent.click(screen.getByRole("radio", { name: "전체" }));
    expect(screen.getByRole("region", { name: "성과 요약" })).toHaveTextContent("링크 클릭 (자동)17"); // 게시물 12 + 프로필 5
    // 형식별 성과는 처음에 꺼져 있음 → 보기 스위치로 켬
    expect(screen.queryByRole("region", { name: "형식별 성과" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "형식별 성과" }));
    expect(screen.getByRole("region", { name: "형식별 성과" })).toHaveTextContent("700 (1건 기준)");

    // UTM 링크: 인스타 프로필(통합) 하나 + 게시물마다 자리별 작은 복사 버튼
    const utm = screen.getByRole("region", { name: "UTM 링크" });
    expect(utm).toHaveTextContent("인스타그램 프로필 (통합)");
    expect(utm).toHaveTextContent("http://localhost:5173/go/igprof22");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(within(utm).getByRole("button", { name: "복사 UTM 링크 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("http://localhost:5173/go/igprof22"));
    const reelRow = screen.getByRole("button", { name: "고양이 종합백신 릴스 기록 수정" }).closest("li")!;
    fireEvent.click(within(reelRow).getByRole("button", { name: "스토리 UTM 링크 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("http://localhost:5173/go/abcd2345?s=story"));
    expect(within(reelRow).getByRole("button", { name: "광고 UTM 링크 복사" })).toBeInTheDocument();
    const blogLike = screen.getByRole("button", { name: "고양이 종합백신 카드뉴스 기록 수정" }).closest("li")!;
    expect(within(blogLike).queryByRole("button", { name: "본문 UTM 링크 복사" })).toBeNull();

    // [수정]: 입력칸이 기존 값으로 채워지고, 채널을 블로그로 바꾸면 형식이 블로그 포스팅으로 맞춰짐
    fireEvent.click(screen.getByRole("button", { name: "고양이 종합백신 릴스 기록 수정" }));
    const form = screen.getByRole("form", { name: "발행 기록 수정" });
    expect(within(form).getByRole("combobox", { name: "형식" })).toHaveValue("릴스");
    expect(within(form).getByRole("textbox", { name: "게시물 주소" })).toHaveValue("https://www.instagram.com/reel/x/");
    fireEvent.change(within(form).getByRole("combobox", { name: "채널" }), { target: { value: "blog" } });
    expect(within(form).getByRole("combobox", { name: "형식" })).toHaveValue("블로그");
    fireEvent.change(within(form).getByRole("combobox", { name: "채널" }), { target: { value: "instagram" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "게시물 주소" }), { target: { value: "" } });
    fireEvent.click(within(form).getByRole("button", { name: "수정 저장" }));
    expect(await screen.findByText(/기록을 고쳤어요/)).toBeInTheDocument();
    const patchCall = calls.find((c) => c.method === "PATCH")!;
    expect(patchCall.url).toBe("/api/admin/content/publications/1");
    expect(patchCall.body).toMatchObject({ channel: "instagram", format: "카드뉴스", post_url: "", memo: "" });
  });
});

describe("지금 분석하기", () => {
  test("버튼을 누르면 확인 후 분석을 시작하고, 도는 동안 버튼을 막고 안내를 보여 줌", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { calls } = login({});
    at("/admin/content");
    await screen.findByRole("region", { name: "관심도 요약" });
    fireEvent.click(screen.getByRole("button", { name: "지금 분석하기" }));
    expect(await screen.findByRole("button", { name: "분석 중…" })).toBeDisabled();
    expect(screen.getByText(/분석 중이에요 — 키워드 조사 → 관심도/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.url === "/api/admin/content/analysis")).toBe(true);
  });
});

describe("콘텐츠 제작하기", () => {
  test("관심도 TOP 5 에서 키워드를 골라 만들기, 초안 삭제(숨김)", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { calls } = login({});
    at("/admin/content");
    await screen.findByRole("region", { name: "관심도 요약" });
    fireEvent.click(screen.getByRole("radio", { name: "콘텐츠 제작 결과" }));
    fireEvent.click(await screen.findByRole("button", { name: /콘텐츠 제작하기/ }));
    const panel = screen.getByRole("region", { name: "콘텐츠 제작하기" });
    // 관심도 순위 (NEW: 설사 1위, 종합백신 2위, 신부전 3위) + 키워드별 기존 초안 수
    const boxes = within(panel).getAllByRole("checkbox", { name: /위/ });
    expect(boxes).toHaveLength(3);
    expect(panel).toHaveTextContent("1위고양이 설사");
    expect(panel).toHaveTextContent("초안 2건 있음"); // 같은 키워드 초안 2건 (이전 초안 포함)
    const make = within(panel).getByRole("button", { name: "0개 키워드로 만들기" });
    expect(make).toBeDisabled();
    // 1위가 아닌 2·3위를 골라 만들기, 형식은 릴스만
    fireEvent.click(within(panel).getByRole("checkbox", { name: /2위/ }));
    fireEvent.click(within(panel).getByRole("checkbox", { name: /3위/ }));
    for (const f of ["카드뉴스", "FAQ", "블로그 포스팅"]) fireEvent.click(within(panel).getByRole("checkbox", { name: f }));
    expect(panel).toHaveTextContent("AI 호출 2회");
    fireEvent.click(within(panel).getByRole("button", { name: "2개 키워드로 만들기" }));
    expect(await screen.findByText(/콘텐츠를 만드는 중이에요 — 고양이 종합백신, 고양이 신부전/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST" && c.url === "/api/admin/content/generate")!;
    expect(post.body).toEqual({ keywords: ["고양이 종합백신", "고양이 신부전"], formats: ["릴스"], force: false });

    // 초안 삭제 → 시트 상태 '삭제'
    fireEvent.click(screen.getByRole("radio", { name: "릴스 1" }));
    fireEvent.click(screen.getByRole("button", { name: "고양이 설사 릴스 초안 삭제" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/admin/content/drafts/status")).toBe(true));
    const st = calls.find((c) => c.url === "/api/admin/content/drafts/status")!;
    expect(st.body).toEqual({ row: 3, keyword: "고양이 설사", status: "삭제" });
  });
});

describe("이력·성과 계산", () => {
  test("순위 비교·키워드 추가/삭제·트렌드 이전/이후·주간 이어 붙이기", () => {
    const c = compareInterest(OLD, NEW);
    expect(c.map((x) => [x.keyword, x.move, x.isNew, x.dropped])).toEqual([
      ["고양이 설사", 1, false, false],
      ["고양이 종합백신", -1, false, false],
      ["고양이 신부전", null, true, false],
      ["고양이 구토", null, false, true],
    ]);
    const kw = (ks: string[]) => [["사용", "분야", "키워드", "위험 등급"], ...ks.map((k) => ["TRUE", "건강", k, "A"])];
    expect(compareKeywords(kw(["a", "b"]), kw(["b", "c"]))).toEqual({ added: ["c"], removed: ["a"], useChanged: [] });

    const trend = (weeks: [string, string][], growth: string, judge: string) => [
      ["키워드", "이전 4주 평균", "최근 4주 평균", "상대지수 상승률", "판단"],
      ["고양이 설사", "1", "1", growth, judge],
      [""],
      ["주", "고양이 설사"],
      ...weeks.map(([w, v]) => [w, v]),
    ];
    const a = trend([["11/27주", "50"], ["12/04주", "60"]], "+10.0%", "상승");
    const b = trend([["12/04주", "62"], ["12/11주", "70"], ["01/01주", "40"]], "-12.0%", "하락");
    expect(compareTrend(a, b)[0]).toMatchObject({ prevGrowth: 0.1, growth: -0.12, prevJudge: "상승", judge: "하락" });
    const merged = mergeTrendWeeks(a, b);
    expect(merged.weeks).toEqual(["11/27주", "12/04주", "12/11주", "01/01주"]);
    expect(merged.series[0].values).toEqual([50, 62, 70, 40]);
    expect(merged.series[0].fromPrev).toEqual([true, false, false, false]);

    expect(snapshotLabel(S1)).toBe("2026-11-26 분석 (09/04~11/26)");
    expect(staleDays(S1, "2026-12-03")).toBeNull();
    expect(staleDays(S1, "2026-12-05")).toBe(9);
  });

  test("누적값·D+N·기간 증가·날짜별 클릭·형식별", () => {
    const p = pub({ metrics: [m("2026-11-02", 100), m("2026-11-08", 700), m("2026-11-20", null, 9), m("2026-11-30", 1500)] });
    expect(addDays("2026-11-30", 2)).toBe("2026-12-02");
    expect(valueAt(p.metrics, "views", "2026-11-25")).toBe(700);
    expect(valueAt(p.metrics, "views", "2026-10-31")).toBeNull();
    expect(checkpoint(p, "views", 1, 1, "2026-12-01")).toEqual({ kind: "value", value: 100, measuredOn: "2026-11-02" });
    expect(checkpoint(p, "views", 7, 2, "2026-12-01")).toMatchObject({ value: 700 });
    expect(checkpoint(p, "views", 30, 5, "2026-12-01")).toMatchObject({ value: 1500 });
    expect(checkpoint(pub({ published_on: "2026-11-30" }), "views", 7, 2, "2026-12-01")).toEqual({ kind: "upcoming", date: "2026-12-07" });
    expect(checkpoint(pub({ published_on: "2026-11-30" }), "views", 1, 1, "2026-12-01")).toEqual({ kind: "due", date: "2026-12-01" });
    expect(checkpoint(pub({ published_on: "2026-10-01" }), "views", 7, 2, "2026-12-01")).toEqual({ kind: "missing" });

    // 최근 7일(11/25~12/1) 증가 = 1500 - 700, 기간 안에 발행했으면 전체
    expect(gainInPeriod(p, "views", "2026-11-25", "2026-12-01")).toBe(800);
    expect(gainInPeriod(pub({ published_on: "2026-11-28", metrics: [m("2026-11-29", 50)] }), "views", "2026-11-25", "2026-12-01")).toBe(50);
    expect(gainInPeriod(pub(), "views", null, "2026-12-01")).toBeNull();

    const list: PublicationList = {
      today: "2026-12-01",
      profile_links: [{ id: 9, channel: "instagram", code: "igprof22", landing_path: "/map", clicks_total: 4, tracking_url: "x" }],
      items: [p, pub({ id: 2, published_on: "2026-12-01", format: "카드뉴스", clicks_total: 1 })],
      clicks_daily: [
        { publication_id: 1, day: "2026-11-30", clicks: 2 },
        { publication_id: 2, day: "2026-12-01", clicks: 1 },
        { publication_id: 1, day: "2026-11-01", clicks: 6 },
      ],
    };
    const s = summarize(list, "7");
    expect([s.published, s.views, s.clicks]).toEqual([1, 800, 3]);
    expect(s.clickRate).toBeCloseTo(3 / 800);
    expect(summarize(list, "all").clicks).toBe(14); // 게시물 10 + 프로필 링크 4
    expect(dailySeries(list, 3)).toEqual([
      { day: "2026-11-29", clicks: 0, published: 0 },
      { day: "2026-11-30", clicks: 2, published: 0 },
      { day: "2026-12-01", clicks: 1, published: 1 },
    ]);
    expect(dueToday(list).map((d) => [d.pub.id, d.label])).toEqual([]);
    expect(byFormat(list).find((f) => f.format === "릴스")).toMatchObject({ count: 1, avgViews7: 700, clicks: 9 });
    expect([parseCount(""), parseCount("1,200"), parseCount("-3"), parseCount("1.5")]).toEqual([undefined, 1200, Number.NaN, Number.NaN]);
  });
});
