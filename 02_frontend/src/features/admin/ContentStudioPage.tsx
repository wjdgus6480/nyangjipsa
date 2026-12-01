// 콘텐츠 스튜디오 (/admin/content) — 냥집사 마케팅 자동화(Google Sheets) 결과를 관리자 대시보드처럼 보여 줍니다.
// 탭은 화면 이름(SHEET_LABELS)으로 보이지만, 백엔드·GAS 에는 실제 탭 이름(CONTENT_SHEETS)을 그대로 보냅니다.
// 브라우저 → 백엔드(/api/admin/content/sheet, 관리자 확인) → GAS 웹앱 → Google Sheets. GAS 주소·비밀값은 서버에만 있습니다.
// 보기: "대시보드"(탭별 핵심 숫자·순위·그래프·카드) / "표"(시트 그대로). 표 전체 복사는 TSV(시트·엑셀 붙여넣기용).
// 분석 탭(1~4)은 GAS 가 다시 분석하면 시트를 덮어쓰므로, 서버가 저장한 이력으로 날짜별 조회·이전 분석과 비교를 합니다.
// 성과 리포트는 냥집사 DB 의 발행 기록·성과 입력(ContentPerformance)으로 보여 줍니다.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAdminSheet,
  getAnalysisStatus,
  getGenerateStatus,
  getPublications,
  getSheetSnapshot,
  getSheetSnapshots,
  setDraftStatus,
  startAnalysis,
  startGenerate,
} from "../../services/api/admin";
import { isAbortError } from "../../services/api/client";
import { SITE } from "../../services/config/site";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import type { AdminSheet, AnalysisJob, GenerateJob, Publication, SheetSnapshot } from "../../types/api";
import type { GenerateRequest } from "./ContentGenerate";
import { InstaIcon, Segmented } from "./adminUi";
import { ContentPerformance, type PublishDraft } from "./ContentPerformance";
import { kstDate, snapshotLabel, staleDays } from "./contentStudioHistory";
import { CONTENT_SHEETS, HISTORY_SHEETS, SHEET_LABELS, columnName, fmtFetchedAt, sheetLabel, toTsv, type ContentCard, type SheetName } from "./contentStudioModel";
import { ContentView, InterestView, KeywordsView, RelatedView, TrendView } from "./ContentStudioViews";

/** 이 글자 수보다 긴 칸은 높이를 제한하고 칸 안에서 스크롤 */
const LONG_CELL = 160;
/** 처음 열었을 때 보여 줄 탭 */
const FIRST_TAB: SheetName = "2_관심도분석";
const REPORT_TAB: SheetName = "6_성과리포트";

type View = "dashboard" | "table";
/** 조회 날짜: 지금 시트(live) 또는 이력 id */
type Pick = "live" | number;
/** 비교 기준: 자동(바로 이전 분석) / 안 함 / 이력 id */
type Compare = "auto" | "none" | number;

/** 탭마다 한 줄 설명 */
const TAB_HELP: Record<SheetName, string> = {
  "1_키워드조사": "분석할 고양이 키워드 목록과 위험 등급",
  "2_관심도분석": "네이버 데이터랩으로 매긴 키워드 관심도 순위",
  "3_연관키워드": "상위 키워드의 연관 키워드와 보호자 실제 질문",
  "4_검색트렌드": "상위 5개 키워드의 주간 추이와 계절 패턴",
  "5_냥집사콘텐츠": "카드뉴스 · 릴스 · FAQ · 블로그 포스팅 초안 — 확인 후 복사해서 발행",
  "6_성과리포트": "발행 기록과 1·7·30일 성과, 추적 링크 클릭",
};

const isHistoryTab = (t: SheetName) => HISTORY_SHEETS.includes(t);
const todayKst = () => kstDate(new Date().toISOString());

/** 클립보드에 글 복사. 권한이 없거나 오래된 브라우저면 숨긴 입력칸으로 복사 */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function ContentStudioPage() {
  useDocumentTitle("냥집사 ADMIN — 콘텐츠 스튜디오");
  const [tab, setTab] = useState<SheetName>(FIRST_TAB);
  const [view, setView] = useState<View>("dashboard");
  // 탭별로 마지막에 받은 결과 (탭을 다시 누르면 바로 보이고, 새로고침으로 다시 받음)
  const [cache, setCache] = useState<Partial<Record<SheetName, AdminSheet>>>({});
  // 요청 = {탭, 번호}. 번호가 바뀌면 effect 가 그 탭을 불러옴 (처음 열면 첫 탭). 끝난 요청 번호와 같으면 로딩 끝
  const [req, setReq] = useState<{ tab: SheetName; n: number }>({ tab: FIRST_TAB, n: 0 });
  const [done, setDone] = useState<{ n: number; error: string | null } | null>(null);
  const [copied, setCopied] = useState<{ key: string; ok: boolean } | null>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  // 분석 이력: 탭별 날짜 목록, 이력 내용(id별), 탭별 조회 날짜·비교 기준
  const [snaps, setSnaps] = useState<Partial<Record<SheetName, SheetSnapshot[]>>>({});
  const [snapData, setSnapData] = useState<Record<number, AdminSheet>>({});
  const [pick, setPick] = useState<Partial<Record<SheetName, Pick>>>({});
  const [compare, setCompare] = useState<Partial<Record<SheetName, Compare>>>({});
  const [draft, setDraft] = useState<PublishDraft | null>(null);
  // 지금 분석하기: 진행 상태 (돌고 있으면 몇 초마다 확인, 끝나면 지금 탭을 다시 불러옴)
  const [job, setJob] = useState<AnalysisJob | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const wasRunning = useRef(false);

  /** 새 상태를 받음. 돌던 분석이 성공으로 끝났으면 분석 탭 결과를 비우고 지금 탭을 다시 불러옴 */
  const applyJob = useCallback((next: AnalysisJob) => {
    if (wasRunning.current && !next.running && next.ok) {
      setCache((c) => ({ ...c, "1_키워드조사": undefined, "2_관심도분석": undefined, "3_연관키워드": undefined, "4_검색트렌드": undefined }));
      setReq((r) => ({ tab: r.tab, n: r.n + 1 }));
    }
    wasRunning.current = next.running;
    setJob(next);
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    getAnalysisStatus(ac.signal)
      .then(applyJob)
      .catch(() => {});
    return () => ac.abort();
  }, [applyJob]);

  useEffect(() => {
    if (!job?.running) return;
    const t = window.setInterval(() => {
      getAnalysisStatus()
        .then(applyJob)
        .catch(() => {});
    }, 4000);
    return () => window.clearInterval(t);
  }, [job?.running, applyJob]);

  const runAnalysis = async () => {
    if (!window.confirm("네이버 데이터랩으로 키워드 조사 → 관심도 → 연관 키워드 → 검색 트렌드를 다시 분석할까요? 1~2분 걸리고, 끝나면 화면이 자동으로 바뀌어요.")) return;
    setJobError(null);
    try {
      applyJob(await startAnalysis());
    } catch (e) {
      setJobError(e instanceof Error ? e.message : "분석을 시작하지 못했어요");
    }
  };

  // 콘텐츠 제작하기: 진행 상태 (끝나면 콘텐츠 탭을 다시 불러옴)
  const [gen, setGen] = useState<GenerateJob | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const genRunning = useRef(false);
  const applyGen = useCallback((next: GenerateJob) => {
    if (genRunning.current && !next.running) {
      setCache((c) => ({ ...c, "5_냥집사콘텐츠": undefined }));
      setReq((r) => ({ tab: r.tab, n: r.n + 1 }));
    }
    genRunning.current = next.running;
    setGen(next);
  }, []);
  useEffect(() => {
    const ac = new AbortController();
    getGenerateStatus(ac.signal)
      .then(applyGen)
      .catch(() => {});
    return () => ac.abort();
  }, [applyGen]);
  useEffect(() => {
    if (!gen?.running) return;
    const t = window.setInterval(() => {
      getGenerateStatus()
        .then(applyGen)
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(t);
  }, [gen?.running, applyGen]);
  const generate = async (req: GenerateRequest) => {
    setGenError(null);
    try {
      applyGen(await startGenerate(req));
    } catch (e) {
      setGenError(e instanceof Error ? e.message : "콘텐츠 만들기를 시작하지 못했어요");
    }
  };
  const setStatus = async (c: ContentCard, status: "삭제" | "검수 대기") => {
    if (status === "삭제" && !window.confirm(`${c.keyword} ${c.format} 초안을 삭제할까요? 목록에서 숨기고, [삭제됨]에서 되살릴 수 있어요.`)) return;
    setGenError(null);
    try {
      await setDraftStatus({ row: c.row, keyword: c.keyword, status });
      load("5_냥집사콘텐츠");
    } catch (e) {
      setGenError(e instanceof Error ? e.message : "바꾸지 못했어요");
    }
  };
  // 콘텐츠 제작하기의 TOP 5 = 관심도 분석 (콘텐츠 탭에서 아직 안 받았으면 따로 받음)
  const interestRows = cache["2_관심도분석"]?.sheet.rows ?? null;
  useEffect(() => {
    if (tab !== "5_냥집사콘텐츠" || interestRows) return;
    const ac = new AbortController();
    getAdminSheet("2_관심도분석", ac.signal)
      .then((res) => setCache((c) => ({ ...c, "2_관심도분석": res })))
      .catch(() => {});
    return () => ac.abort();
  }, [tab, interestRows]);

  // 콘텐츠 탭: 어떤 초안을 이미 발행했는지 (발행 기록의 콘텐츠 행 번호)
  const [published, setPublished] = useState<Publication[]>([]);

  useEffect(() => {
    if (tab !== "5_냥집사콘텐츠") return;
    const ac = new AbortController();
    getPublications(ac.signal)
      .then((d) => setPublished(d.items))
      .catch(() => {});
    return () => ac.abort();
  }, [tab]);

  useEffect(() => {
    const ac = new AbortController();
    getAdminSheet(req.tab, ac.signal)
      .then((res) => {
        setCache((prev) => ({ ...prev, [req.tab]: res }));
        setDone({ n: req.n, error: null });
        // 지금 시트를 읽으면 서버가 이력을 저장하므로 날짜 목록도 다시 받음
        if (isHistoryTab(req.tab))
          getSheetSnapshots(req.tab, ac.signal)
            .then((l) => setSnaps((p) => ({ ...p, [req.tab]: l.items })))
            .catch(() => {});
      })
      .catch((e) => {
        if (!isAbortError(e)) setDone({ n: req.n, error: e instanceof Error ? e.message : "불러오지 못했습니다" });
      });
    return () => ac.abort();
  }, [req]);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const load = (name: SheetName) => setReq((r) => ({ tab: name, n: r.n + 1 }));
  const pending = done?.n !== req.n;
  const loadingTab = pending ? req.tab : null;
  const error = !pending && done?.error ? { tab: req.tab, message: done.error } : null;

  const pickTab = (name: SheetName) => {
    setTab(name);
    if (!cache[name]) load(name);
  };

  const copy = async (key: string, text: string) => {
    const ok = await copyText(text);
    setCopied({ key, ok });
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(null), 2500);
  };
  const copyLabel = (key: string, idle: string) => (copied?.key === key ? (copied.ok ? "복사했어요 ✓" : "복사 실패") : idle);

  const publish = (c: ContentCard) => {
    const format = (["카드뉴스", "릴스", "FAQ", "블로그"] as const).find((f) => f === c.format) ?? "기타";
    setDraft({ keyword: c.keyword, format, contentRow: c.row });
    setView("dashboard");
    pickTab(REPORT_TAB);
  };

  // ---- 분석 이력: 지금 보는 분석과 비교 기준 ----
  const history = isHistoryTab(tab) ? (snaps[tab] ?? []) : [];
  const live = cache[tab];
  const picked: Pick = pick[tab] ?? "live";
  const viewedId = picked === "live" ? (live?.snapshot?.id ?? null) : picked;
  const viewedIdx = viewedId === null ? -1 : history.findIndex((s) => s.id === viewedId);
  const cmp: Compare = compare[tab] ?? "auto";
  const compareSnap: SheetSnapshot | null =
    cmp === "none" ? null : cmp === "auto" ? (viewedIdx >= 0 ? (history[viewedIdx + 1] ?? null) : null) : (history.find((s) => s.id === cmp) ?? null);
  const need = [picked === "live" ? null : picked, compareSnap?.id ?? null].filter((x): x is number => x !== null && !snapData[x]);
  const needKey = need.join(",");

  useEffect(() => {
    if (!needKey) return;
    const ac = new AbortController();
    needKey.split(",").forEach((id) =>
      getSheetSnapshot(Number(id), ac.signal)
        .then((d) => setSnapData((p) => ({ ...p, [Number(id)]: d })))
        .catch(() => {}),
    );
    return () => ac.abort();
  }, [needKey]);

  const data = picked === "live" ? live : snapData[picked];
  const sheet = data?.sheet;
  const prevRows = compareSnap ? (snapData[compareSnap.id]?.sheet.rows ?? null) : null;
  const prevLabel = compareSnap ? snapshotLabel(compareSnap) : undefined;
  const loading = loadingTab === tab;
  const tabError = error?.tab === tab ? error.message : null;
  const cols = sheet ? Math.max(0, ...sheet.rows.map((r) => r.length)) : 0;
  const latestSnap = history[0] ?? live?.snapshot ?? null;
  const stale = isHistoryTab(tab) && picked === "live" ? staleDays(latestSnap, todayKst()) : null;

  return (
    <div className="adm-page">
      <header className="adm-head">
        <div>
          <h1>콘텐츠 스튜디오</h1>
          <p className="adm-head__sub">네이버 검색 관심도로 고른 주제와 AI 콘텐츠 초안을 확인하고, 발행한 뒤 성과를 기록하세요. 시트 내용은 바뀌지 않아요.</p>
        </div>
        <div className="adm-studio__head-actions">
          <p className="adm-sheet__meta" aria-live="polite">
            {loading ? (
              <span role="status">Google Sheets 에서 불러오는 중…</span>
            ) : data ? (
              <>
                {picked === "live" ? "마지막 조회" : "이력 저장"} <b>{fmtFetchedAt(data.fetched_at)}</b>
              </>
            ) : (
              <span className="adm-muted">아직 불러오지 않았어요</span>
            )}
          </p>
          <a className="adm-btn adm-btn--ghost adm-btn--insta" href={SITE.instagram.url} target="_blank" rel="noreferrer noopener" aria-label={`냥집사 인스타그램 @${SITE.instagram.handle} 새 창으로 열기`}>
            <InstaIcon /> 인스타그램
          </a>
          <button type="button" className="adm-btn adm-btn--ghost" onClick={() => load(tab)} disabled={loading} aria-busy={loading}>
            {loading ? "불러오는 중…" : "새로고침"}
          </button>
          <button type="button" className="adm-btn" onClick={() => void runAnalysis()} disabled={!!job?.running} aria-busy={!!job?.running} title="키워드 조사 → 관심도 → 연관 키워드 → 검색 트렌드 (네이버 데이터랩)">
            {job?.running ? "분석 중…" : "지금 분석하기"}
          </button>
        </div>
      </header>

      {(job?.running || jobError || (job?.finished_at && job.message)) && (
        <p className={"adm-alert " + (jobError || job?.ok === false ? "is-error" : "is-info")} role="status">
          {jobError
            ? jobError
            : job?.running
              ? "분석 중이에요 — 키워드 조사 → 관심도 → 연관 키워드 → 검색 트렌드 (1~2분). 끝나면 화면이 자동으로 바뀌어요."
              : `${job?.message}${job?.changed_tabs ? ` · 새 결과 ${job.changed_tabs}개 탭 저장` : ""} (${fmtFetchedAt(job?.finished_at ?? "")})`}
        </p>
      )}

      <nav className="adm-studio__tabs" aria-label="콘텐츠 스튜디오 탭">
        <Segmented label="시트 탭" value={tab} options={CONTENT_SHEETS.map((s) => ({ value: s, label: SHEET_LABELS[s] }))} onChange={pickTab} />
      </nav>

      <div className="adm-studio__bar">
        <p className="adm-studio__help">
          <b>{SHEET_LABELS[tab]}</b> <span className="adm-muted">— {TAB_HELP[tab]}</span>
        </p>
        <div className="adm-sheet__actions">
          <Segmented
            label="보기 방식"
            value={view}
            options={[
              { value: "dashboard", label: "대시보드" },
              { value: "table", label: "표" },
            ]}
            onChange={setView}
          />
          {sheet && sheet.rows.length > 0 && (
            <button
              type="button"
              className="adm-btn adm-btn--ghost"
              onClick={() => void copy("table", toTsv(sheet.rows))}
              title="Google Sheets·엑셀에 붙여넣으면 칸이 그대로 나뉘어요"
            >
              {copyLabel("table", "표 전체 복사")}
            </button>
          )}
        </div>
      </div>

      {isHistoryTab(tab) && live && (
        <section className="adm-history" aria-label="분석 이력">
          <label>
            조회 날짜
            <select className="adm-select" value={String(picked)} onChange={(e) => setPick((p) => ({ ...p, [tab]: e.target.value === "live" ? "live" : Number(e.target.value) }))}>
              <option value="live">최신 (지금 시트)</option>
              {history.map((s) => (
                <option key={s.id} value={s.id}>
                  {snapshotLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label>
            비교
            <select
              className="adm-select"
              value={String(cmp)}
              onChange={(e) => setCompare((p) => ({ ...p, [tab]: e.target.value === "auto" || e.target.value === "none" ? e.target.value : Number(e.target.value) }))}
            >
              <option value="auto">바로 이전 분석</option>
              <option value="none">비교 안 함</option>
              {history
                .filter((s) => s.id !== viewedId)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {snapshotLabel(s)}
                  </option>
                ))}
            </select>
          </label>
          <p className="adm-history__note">
            분석 이력 <b>{history.length}개</b>
            {history.length > 0 && <> · 첫 기록 {kstDate(history[history.length - 1].captured_at)}</>}
            {cmp === "auto" && !compareSnap && <> · 이전 분석이 아직 없어요. GAS 가 다시 분석하면 자동으로 쌓이고 여기서 비교돼요.</>}
          </p>
        </section>
      )}

      {tab === "5_냥집사콘텐츠" && (gen?.running || genError || (gen?.finished_at && gen.message)) && (
        <div className={"adm-alert " + (genError || gen?.ok === false ? "is-error" : "is-info")} role="status">
          {genError
            ? genError
            : gen?.running
              ? `콘텐츠를 만드는 중이에요 — ${gen.keywords.join(", ")} (키워드·형식마다 AI 호출, 몇 분 걸려요). 끝나면 목록이 자동으로 바뀌어요.`
              : `${gen?.message} (${fmtFetchedAt(gen?.finished_at ?? "")})`}
          {!genError && !gen?.running && gen && gen.skipped.length > 0 && <span className="adm-gen__skipped">건너뜀: {gen.skipped.join(" · ")}</span>}
        </div>
      )}

      {stale !== null && (
        <div className="adm-alert is-error" role="alert">
          <strong>분석이 {stale}일째 그대로예요.</strong> 마지막 분석 기간이 {latestSnap?.period_end ?? "확인 불가"} 에 끝났어요. GAS 자동 분석이 꺼져 있으면 시트 메뉴 [냥집사 마케팅] › [매주 월요일 자동 분석 + 리포트 켜기]를 한 번 눌러 주세요.
        </div>
      )}

      {tabError && (
        <div className="adm-alert is-error" role="alert">
          <strong>불러오지 못했어요.</strong> {tabError}
          <button type="button" className="adm-btn" onClick={() => load(tab)}>
            다시 시도
          </button>
        </div>
      )}

      {!sheet && loading && (
        <div className="adm-body" aria-hidden="true">
          <div className="adm-kpis adm-kpis--studio">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="adm-kpi adm-skel" />
            ))}
          </div>
          <div className="adm-card adm-skel adm-skel--tall" />
        </div>
      )}

      {tab === REPORT_TAB && view === "dashboard" && (
        <ContentPerformance sheetRows={cache[REPORT_TAB]?.sheet.rows ?? null} draft={draft} onDraftUsed={() => setDraft(null)} copy={(k, t) => void copy(k, t)} copyLabel={copyLabel} />
      )}

      {sheet && !(tab === REPORT_TAB && view === "dashboard") && (
        <div className={"adm-body" + (loading ? " is-stale" : "")}>
          {view === "dashboard" ? (
            <>
              {tab === "1_키워드조사" && <KeywordsView rows={sheet.rows} prev={prevRows} prevLabel={prevLabel} />}
              {tab === "2_관심도분석" && <InterestView rows={sheet.rows} prev={prevRows} prevLabel={prevLabel} />}
              {tab === "3_연관키워드" && <RelatedView rows={sheet.rows} copy={(k, t) => void copy(k, t)} copyLabel={copyLabel} />}
              {tab === "4_검색트렌드" && <TrendView rows={sheet.rows} prev={prevRows} prevLabel={prevLabel} />}
              {tab === "5_냥집사콘텐츠" && <ContentView
                  rows={sheet.rows}
                  copy={(k, t) => void copy(k, t)}
                  copyLabel={copyLabel}
                  onPublish={publish}
                  published={published}
                  interestRows={interestRows}
                  generating={!!gen?.running}
                  onGenerate={(r) => void generate(r)}
                  onSetStatus={(c, s) => void setStatus(c, s)}
                />}
            </>
          ) : (
            <section className="adm-card">
              <p className="adm-sheet__size">
                <b>{sheetLabel(sheet.name)}</b>
                <span className="adm-muted">(실제 탭: {sheet.name})</span>
                <span>
                  · 전체 {sheet.total_rows.toLocaleString("ko-KR")}행 × {sheet.total_cols.toLocaleString("ko-KR")}열
                </span>
                {sheet.truncated && <span className="adm-tag">일부만 표시 (최대 500행 × 30열, 긴 칸은 잘림)</span>}
              </p>
              {sheet.rows.length === 0 ? (
                <p className="adm-muted">이 탭은 비어 있어요.</p>
              ) : (
                <div className="adm-sheet__wrap" tabIndex={0} role="region" aria-label={`${sheetLabel(sheet.name)} 시트 내용`}>
                  <table className="adm-sheet__table">
                    <thead>
                      <tr>
                        <th scope="col" aria-label="행 번호" />
                        {Array.from({ length: cols }, (_, i) => (
                          <th key={i} scope="col">
                            {columnName(i)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sheet.rows.map((row, r) => (
                        <tr key={r}>
                          <th scope="row">{r + 1}</th>
                          {Array.from({ length: cols }, (_, i) => {
                            const v = row[i] ?? "";
                            return <td key={i}>{v.length > LONG_CELL ? <div className="adm-sheet__long">{v}</div> : v}</td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {copied ? (copied.ok ? "클립보드에 복사했어요" : "복사하지 못했어요. 직접 선택해서 복사해 주세요") : ""}
      </p>
    </div>
  );
}
