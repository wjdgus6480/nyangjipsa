// 콘텐츠 스튜디오 "대시보드 보기" — 탭마다 핵심 숫자 + 카드 (기존 관리자 대시보드와 같은 카드·색·간격)
// 데이터랩 값은 상대지수(같은 키워드의 기간 비교)라 "검색량"이라고 쓰지 않습니다.
import { useState, type ReactNode } from "react";
import type { Publication } from "../../types/api";
import { Card, SectionSwitches, Segmented } from "./adminUi";
import { useSections } from "./useSections";
import { LineChart } from "./charts";
import { ContentGenerate, Icon, type GenerateRequest } from "./ContentGenerate";
import { compareInterest, compareKeywords, compareTrend, mergeTrendWeeks } from "./contentStudioHistory";
import { CONTENT_FORMATS, contentCards, formatLabel, statusTone, type ContentCard } from "./contentStudioModel";
import { fmtRate, parseInterest, parseKeywords, parseRelated, parseTrend, type InterestItem } from "./contentStudioParse";

type Copy = (key: string, text: string) => void;
type CopyLabel = (key: string, idle: string) => string;

const SERIES_COLORS = ["#2A9FC7", "#14365A", "#F2994A", "#27AE60", "#9B51E0"];

function Kpis({ items, label }: { items: { title: string; value: ReactNode; unit?: string; help?: string; star?: boolean }[]; label: string }) {
  return (
    <section className="adm-kpis adm-kpis--studio" aria-label={label}>
      {items.map((k) => (
        <article key={k.title} className={"adm-kpi" + (k.star ? " is-star" : "")}>
          <div className="adm-kpi__top">
            <h3>{k.title}</h3>
          </div>
          <p className="adm-kpi__value">
            {k.value}
            {k.unit && <small>{k.unit}</small>}
          </p>
          {k.help && <p className="adm-kpi__help">{k.help}</p>}
        </article>
      ))}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="adm-studio-empty">{children}</p>;
}

function TrendBadge({ trend }: { trend: string }) {
  const tone = trend.startsWith("상승") ? "up" : trend.startsWith("하락") ? "down" : trend.startsWith("유지") ? "flat" : "none";
  const arrow = tone === "up" ? "▲ " : tone === "down" ? "▼ " : "";
  return <span className={`adm-trend is-${tone}`}>{arrow + (trend || "—")}</span>;
}

function RiskBadge({ risk }: { risk: string }) {
  if (!risk) return null;
  const title = risk === "A" ? "일반 정보 (자동 생성)" : risk === "B" ? "건강 정보 (근거자료 필요)" : "진단·처방성 (생성 안 함)";
  return (
    <span className={`adm-risk is-${risk.toLowerCase()}`} title={title}>
      {risk}등급
    </span>
  );
}

/* ---------------- 키워드 조사 ---------------- */

export function KeywordsView({ rows, prev, prevLabel }: { rows: string[][]; prev?: string[][] | null; prevLabel?: string }) {
  const items = parseKeywords(rows);
  const diff = prev ? compareKeywords(prev, rows) : null;
  if (!items.length) return <Empty>키워드가 없어요. 시트 메뉴 [냥집사 마케팅] &gt; [0. 처음 준비]를 실행해 주세요.</Empty>;
  const used = items.filter((k) => k.use);
  const fields = [...new Set(items.map((k) => k.field))];
  const issues = items.filter((k) => k.check && k.check !== "OK");
  return (
    <div className="adm-studio">
      <Kpis
        label="키워드 조사 요약"
        items={[
          { title: "전체 키워드", value: items.length, unit: "개" },
          { title: "분석에 사용", value: used.length, unit: "개", star: true, help: "1_키워드조사 탭에서 '사용' 체크" },
          { title: "분야", value: fields.length, unit: "개", help: fields.join(" · ") },
          { title: "확인 필요", value: issues.length, unit: "개", help: "중복·등급 누락 등 검사 결과" },
        ]}
      />
      {diff && (
        <Card title="이전 조사와 달라진 점" desc={`비교 기준: ${prevLabel ?? "이전 분석"}`}>
          {diff.added.length + diff.removed.length + diff.useChanged.length === 0 ? (
            <Empty>키워드 목록이 같아요.</Empty>
          ) : (
            <ul className="adm-list">
              {diff.added.length > 0 && (
                <li>
                  <strong>추가 {diff.added.length}개</strong> <span>{diff.added.join(" · ")}</span>
                </li>
              )}
              {diff.removed.length > 0 && (
                <li>
                  <strong>빠짐 {diff.removed.length}개</strong> <span>{diff.removed.join(" · ")}</span>
                </li>
              )}
              {diff.useChanged.length > 0 && (
                <li>
                  <strong>사용 여부 바뀜</strong> <span>{diff.useChanged.join(" · ")}</span>
                </li>
              )}
            </ul>
          )}
        </Card>
      )}
      <div className="adm-grid">
        {fields.map((f) => (
          <Card key={f} title={f} desc={`${items.filter((k) => k.field === f).length}개`}>
            <ul className="adm-chips">
              {items
                .filter((k) => k.field === f)
                .map((k) => (
                  <li key={k.keyword} className={"adm-chip" + (k.use ? "" : " is-off")} title={k.check || undefined}>
                    <span>{k.keyword}</span>
                    <RiskBadge risk={k.risk} />
                    {k.volume !== null && <small>{k.volume.toLocaleString("ko-KR")}</small>}
                    {k.check && k.check !== "OK" && <small className="adm-warn">{k.check}</small>}
                  </li>
                ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

/* ---------------- 시장 관심도 ---------------- */

function RankList({ items, empty }: { items: InterestItem[]; empty: string }) {
  if (!items.length) return <Empty>{empty}</Empty>;
  const max = Math.max(...items.map((i) => i.score ?? 0), 0.0001);
  return (
    <ol className="adm-rank">
      {items.map((k) => (
        <li key={k.keyword}>
          <span className={"adm-rank__no" + (k.rank <= 3 ? " is-top" : "")}>{k.rank}</span>
          <div>
            <div className="adm-rank__name">
              <strong>{k.keyword}</strong>
              <span className="adm-muted">{k.field}</span>
              <RiskBadge risk={k.risk} />
              <TrendBadge trend={k.trend} />
              {k.rising && <span className="adm-hot">급상승</span>}
            </div>
            <div className="adm-hbars__track">
              <div className="adm-hbars__bar" style={{ width: `${((k.score ?? 0) / max) * 100}%` }} />
            </div>
          </div>
          <span className="adm-rank__val">
            <b>{k.score === null ? "—" : k.score.toFixed(2)}</b>
            <small className="adm-muted"> 상대지수 {fmtRate(k.growth)}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

function MoveBadge({ move, isNew }: { move: number | null; isNew: boolean }) {
  if (isNew) return <span className="adm-move is-new">NEW</span>;
  if (move === null) return null;
  if (move === 0) return <span className="adm-move is-flat">–</span>;
  return (
    <span className={`adm-move ${move > 0 ? "is-up" : "is-down"}`}>
      {move > 0 ? "▲" : "▼"}
      {Math.abs(move)}
      <span className="sr-only">{move > 0 ? "계단 오름" : "계단 내림"}</span>
    </span>
  );
}

function InterestCompare({ prev, rows, prevLabel }: { prev: string[][]; rows: string[][]; prevLabel?: string }) {
  const [all, setAll] = useState(false);
  const changes = compareInterest(prev, rows);
  const focus = changes.filter((c) => c.selected || c.wasSelected || c.isNew);
  const list = all ? changes : focus;
  const ups = changes.filter((c) => (c.move ?? 0) > 0 || c.isNew);
  const newly = changes.filter((c) => c.selected && !c.wasSelected).map((c) => c.keyword);
  const out = changes.filter((c) => !c.selected && c.wasSelected).map((c) => c.keyword);
  return (
    <Card title="이전 분석과 비교" desc={`비교 기준: ${prevLabel ?? "이전 분석"} · 순위는 점수가 있는 키워드끼리`}>
      <p className="adm-insight">
        순위가 오른 키워드 <b>{ups.length}개</b>
        {newly.length > 0 && (
          <>
            {" "}
            · 새로 콘텐츠 후보가 된 키워드 <b>{newly.join(", ")}</b>
          </>
        )}
        {out.length > 0 && <> · 후보에서 빠진 키워드 {out.join(", ")}</>}
      </p>
      <div className="adm-sheet__wrap">
        <table className="adm-sheet__table" aria-label="순위 변동">
          <thead>
            <tr>
              {["키워드", "이전 순위", "지금 순위", "변동", "이전 점수", "지금 점수"].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.keyword} className={c.dropped ? "is-dim" : undefined}>
                <td>
                  {c.keyword}
                  {c.selected && <span className="adm-tag">후보</span>}
                </td>
                <td>{c.prevRank ?? "—"}</td>
                <td>{c.dropped ? "순위 밖" : (c.rank ?? "—")}</td>
                <td>
                  <MoveBadge move={c.move} isNew={c.isNew} />
                </td>
                <td>{c.prevScore?.toFixed(3) ?? "—"}</td>
                <td>{c.score?.toFixed(3) ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {focus.length < changes.length && (
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm adm-more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "콘텐츠 후보 관련만 보기" : `전체 ${changes.length}개 보기`}
        </button>
      )}
    </Card>
  );
}

const INTEREST_SECTIONS = [
  { key: "kpis", label: "요약 숫자" },
  { key: "compare", label: "이전 분석 비교" },
  { key: "top", label: "TOP 10" },
  { key: "side", label: "급상승·검색 적음" },
] as const;
type InterestSection = (typeof INTEREST_SECTIONS)[number]["key"];

export function InterestView({ rows, prev, prevLabel }: { rows: string[][]; prev?: string[][] | null; prevLabel?: string }) {
  const [on, toggle] = useSections<InterestSection>("nj-admin-interest", { kpis: true, compare: true, top: true, side: false });
  const d = parseInterest(rows);
  if (!d || !d.items.length) return <Empty>관심도 분석 결과가 없어요. 시트 메뉴 [2. 관심도 · 우선순위 분석]을 실행해 주세요.</Empty>;
  const scored = d.items.filter((k) => k.score !== null);
  const top = scored.slice(0, 10);
  const rising = d.items.filter((k) => k.rising);
  const up = d.items.filter((k) => k.trend.startsWith("상승"));
  const low = d.items.filter((k) => k.score === null);
  const best = scored[0];
  return (
    <div className="adm-studio">
      <p className="adm-insight">
        {best ? (
          <>
            지금 우선순위 1위는 <b>{best.keyword}</b>
            {best.growth !== null && <> (최근 4주 상대지수 {fmtRate(best.growth)})</>}예요. {d.title && <span className="adm-muted">· {d.title}</span>}
          </>
        ) : (
          "점수를 매길 수 있는 키워드가 아직 없어요."
        )}
      </p>
      <SectionSwitches label="관심도 화면 구역" items={[...INTEREST_SECTIONS]} on={on} toggle={toggle} />
      {on.kpis && <Kpis
        label="관심도 요약"
        items={[
          { title: "분석 키워드", value: d.items.length, unit: "개" },
          { title: "콘텐츠 후보(선정)", value: d.items.filter((k) => k.selected).length, unit: "개", star: true, help: "3·4·5단계 대상" },
          { title: "급상승", value: rising.length, unit: "개", help: "최근 7일이 평소보다 크게 오른 키워드" },
          { title: "상승 추세", value: up.length, unit: "개", help: "최근 4주 상대지수 +10% 이상" },
          { title: "검색 적음", value: low.length, unit: "개", help: "데이터 충분도 50% 미만 → 순위 제외" },
        ]}
      />}
      {on.compare && prev && <InterestCompare prev={prev} rows={rows} prevLabel={prevLabel} />}
      <div className={on.top && on.side ? "adm-grid adm-grid--wide-left" : "adm-studio"}>
        {on.top && <Card title="관심도 TOP 10" desc="우선순위 점수 순 · 막대는 1위 대비 점수">
          <RankList items={top} empty="점수가 있는 키워드가 없어요." />
        </Card>}
        {on.side && <div className="adm-studio__side">
          <Card title="급상승 키워드" desc="상대지수가 평소보다 갑자기 오른 키워드">
            {rising.length ? (
              <ul className="adm-list">
                {rising.map((k) => (
                  <li key={k.keyword}>
                    <strong>{k.keyword}</strong>
                    <span className="adm-muted">
                      상대지수 {fmtRate(k.growth)} · 급상승 정도 {k.spike?.toFixed(2) ?? "—"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>이번 기간에는 급상승 키워드가 없어요.</Empty>
            )}
          </Card>
          <Card title="검색이 적은 키워드" desc="네이버 데이터랩이 값을 거의 주지 않음 (순위 제외)">
            {low.length ? (
              <ul className="adm-chips">
                {low.map((k) => (
                  <li key={k.keyword} className="adm-chip is-off">
                    <span>{k.keyword}</span>
                    <small>{k.presence === null ? "—" : `${Math.round(k.presence * 100)}%`}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>없어요.</Empty>
            )}
          </Card>
        </div>}
      </div>
      <p className="adm-foot">상승률·급상승은 네이버 데이터랩 상대지수 기준(같은 키워드의 기간 비교)이며 실제 검색 건수가 아닙니다.</p>
    </div>
  );
}

/* ---------------- 연관 키워드 ---------------- */

export function RelatedView({ rows, copy, copyLabel }: { rows: string[][]; copy: Copy; copyLabel: CopyLabel }) {
  const { source, groups } = parseRelated(rows);
  if (!groups.length) return <Empty>연관 키워드 결과가 없어요. 시트 메뉴 [3. 연관 검색 키워드 분석]을 실행해 주세요.</Empty>;
  return (
    <div className="adm-studio">
      {source && <p className="adm-insight">{source}</p>}
      <div className="adm-grid">
        {groups.map((g) => {
          const key = `q-${g.keyword}`;
          return (
            <Card
              key={g.keyword}
              title={g.keyword}
              desc={`연관 ${g.words.length}개 · 질문 ${g.questions.length}개`}
              action={
                g.questions.length ? (
                  <button type="button" className="adm-btn adm-btn--ghost" onClick={() => copy(key, g.questions.join("\n"))}>
                    {copyLabel(key, "질문 복사")}
                  </button>
                ) : undefined
              }
            >
              {g.words.length > 0 && (
                <ul className="adm-chips">
                  {g.words.map((w) => (
                    <li key={w.word} className="adm-chip">
                      <span>{w.word}</span>
                      {w.count && <small>{w.count}</small>}
                    </li>
                  ))}
                </ul>
              )}
              {g.questions.length > 0 && (
                <>
                  <h3 className="adm-subhead">보호자들이 실제로 묻는 질문</h3>
                  <ul className="adm-questions">
                    {g.questions.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- 검색 트렌드 ---------------- */

function TrendCompare({ prev, rows, prevLabel }: { prev: string[][]; rows: string[][]; prevLabel?: string }) {
  const changes = compareTrend(prev, rows);
  const merged = mergeTrendWeeks(prev, rows);
  return (
    <>
      <Card title="이전 · 이후 비교" desc={`비교 기준: ${prevLabel ?? "이전 분석"} · 최근 4주 vs 이전 4주 상대지수 상승률`}>
        <div className="adm-sheet__wrap">
          <table className="adm-sheet__table" aria-label="트렌드 이전 이후">
            <thead>
              <tr>
                {["키워드", "이전 분석", "지금 분석", "흐름"].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {changes.map((c) => (
                <tr key={c.keyword}>
                  <td>{c.keyword}</td>
                  <td>
                    {fmtRate(c.prevGrowth)} {c.prevJudge && <TrendBadge trend={c.prevJudge} />}
                  </td>
                  <td>
                    {c.judge ? (
                      <>
                        {fmtRate(c.growth)} <TrendBadge trend={c.judge} />
                      </>
                    ) : (
                      <span className="adm-muted">이번 상위 5개에서 빠짐</span>
                    )}
                  </td>
                  <td>{c.prevJudge && c.judge ? (c.prevJudge === c.judge ? "그대로" : `${c.prevJudge} → ${c.judge}`) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {merged.weeks.length > 0 && (
        <Card title="이어 붙인 주간 추이" desc="이전 분석에만 있는 주를 앞에 붙였어요 · 분석마다 상대지수 기준(최대값 100)이 조금 다를 수 있어요">
          {merged.series.map((s, i) => (
            <div key={s.keyword} className="adm-trend-line">
              <p className="adm-trend-line__name">
                <i style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
                {s.keyword} <small className="adm-muted">{merged.weeks.length}주</small>
              </p>
              <LineChart
                series={[
                  {
                    name: s.keyword,
                    color: SERIES_COLORS[i % SERIES_COLORS.length],
                    data: s.values.map((v, j) => ({ label: merged.weeks[j], range: `${merged.weeks[j]} · ${s.fromPrev[j] ? "이전 분석" : "지금 분석"}`, value: v ?? 0 })),
                  },
                ]}
                unit=""
                height={140}
                label={`${s.keyword} 이어 붙인 주간 상대지수`}
              />
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

const TREND_SECTIONS = [
  { key: "summary", label: "요약" },
  { key: "compare", label: "이전·이후" },
  { key: "weekly", label: "주간 추이" },
  { key: "season", label: "계절 지수" },
] as const;
type TrendSection = (typeof TREND_SECTIONS)[number]["key"];

export function TrendView({ rows, prev, prevLabel }: { rows: string[][]; prev?: string[][] | null; prevLabel?: string }) {
  const [on, toggle] = useSections<TrendSection>("nj-admin-trend", { summary: true, compare: true, weekly: true, season: false });
  const d = parseTrend(rows);
  if (!d || !d.summary.length) return <Empty>검색 트렌드 결과가 없어요. 시트 메뉴 [4. 검색 트렌드 분석]을 실행해 주세요.</Empty>;
  const series = d.series.map((s, i) => ({
    name: s.keyword,
    color: SERIES_COLORS[i % SERIES_COLORS.length],
    data: s.values.map((v, j) => ({ label: d.weeks[j], range: `${d.weeks[j]} · ${s.keyword}`, value: v ?? 0 })),
  }));
  return (
    <div className="adm-studio">
      <SectionSwitches label="트렌드 화면 구역" items={[...TREND_SECTIONS]} on={on} toggle={toggle} />
      {on.summary && <section className="adm-kpis adm-kpis--studio" aria-label="키워드별 트렌드 요약">
        {d.summary.map((s) => (
          <article key={s.keyword} className="adm-kpi">
            <div className="adm-kpi__top">
              <h3>{s.keyword}</h3>
            </div>
            <p className="adm-kpi__value">{fmtRate(s.growth)}</p>
            <p className="adm-kpi__meta">
              <TrendBadge trend={s.judge} />
              {s.season !== null && (
                <span>
                  {d.seasonMonthLabel} 계절 지수 {s.season.toFixed(2)}
                </span>
              )}
            </p>
            <p className="adm-kpi__help">최근 4주 vs 이전 4주 (상대지수)</p>
          </article>
        ))}
      </section>}
      {on.compare && prev && <TrendCompare prev={prev} rows={rows} prevLabel={prevLabel} />}
      {on.weekly && series.length > 0 && !(on.compare && prev) && (
        <Card title="주간 검색 추이" desc="상대지수 · 키워드끼리 높이를 비교하지 말고 각 선의 흐름만 보세요">
          {series.map((s) => (
            <div key={s.name} className="adm-trend-line">
              <p className="adm-trend-line__name">
                <i style={{ background: s.color }} />
                {s.name}
              </p>
              <LineChart series={[s]} unit="" height={140} label={`${s.name} 주간 상대지수`} />
            </div>
          ))}
        </Card>
      )}
      {on.season && d.season.length > 0 && (
        <Card title="계절 지수" desc="1보다 크면 예년에 그 달 관심이 높았어요 (최근 5년 월간 상대지수)">
          <div className="adm-heat__wrap">
            <table className="adm-heat">
              <thead>
                <tr>
                  <th scope="col">키워드</th>
                  {Array.from({ length: 12 }, (_, m) => (
                    <th key={m} scope="col">
                      {m + 1}월
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.season.map((s) => (
                  <tr key={s.keyword}>
                    <th scope="row">{s.keyword}</th>
                    {s.months.map((v, m) => (
                      <td
                        key={m}
                        className={"adm-heat__cell" + (v === null ? " is-none" : "")}
                        style={v === null ? undefined : { background: `rgba(42,159,199,${Math.min(0.85, Math.max(0.06, (v - 0.6) / 0.8))})` }}
                      >
                        {v === null ? "—" : v.toFixed(2)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ---------------- 콘텐츠 ---------------- */

const STATUS_FILTERS = ["전체", "검수 대기", "보류", "생성 실패", "발행함", "삭제됨"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];
type FormatTab = (typeof CONTENT_FORMATS)[number];

const CHANNEL_SHORT: Record<string, string> = { instagram: "인스타", blog: "블로그", homepage: "홈페이지", etc: "기타" };

export function ContentView({
  rows,
  copy,
  copyLabel,
  onPublish,
  published = [],
  interestRows = null,
  generating = false,
  onGenerate,
  onSetStatus,
}: {
  rows: string[][];
  copy: Copy;
  copyLabel: CopyLabel;
  onPublish: (c: ContentCard) => void;
  /** 발행 기록 (콘텐츠 행 번호가 같은 초안에 "발행함" 표시 — 같은 초안을 두 번 발행하지 않게) */
  published?: Publication[];
  /** 관심도 분석 시트 (콘텐츠 제작하기의 TOP 5) */
  interestRows?: string[][] | null;
  /** 콘텐츠를 만드는 중인지 */
  generating?: boolean;
  onGenerate?: (req: GenerateRequest) => void;
  /** 초안 삭제(숨김)·되살리기 */
  onSetStatus?: (c: ContentCard, status: "삭제" | "검수 대기") => void;
}) {
  const [format, setFormat] = useState<FormatTab>("카드뉴스");
  const [filter, setFilter] = useState<StatusFilter>("전체");
  const [openOlder, setOpenOlder] = useState<Record<string, boolean>>({});
  const [showGen, setShowGen] = useState(false);
  const all = contentCards(rows);
  // 결과는 카드뉴스 · 릴스 · FAQ · 블로그 포스팅 4가지만 (예전 형식 SNS·커뮤니티는 숨김), 삭제한 초안은 [삭제됨]에서만
  const valid4 = all.filter((c) => (CONTENT_FORMATS as readonly string[]).includes(c.format));
  const deleted = valid4.filter((c) => c.status === "삭제");
  const valid = valid4.filter((c) => c.status !== "삭제");
  const hidden = all.length - valid4.length;
  const genBar = (
    <div className="adm-gen__bar">
      <button type="button" className="adm-btn adm-btn--icon" onClick={() => setShowGen((v) => !v)} aria-expanded={showGen} disabled={!onGenerate}>
        <Icon name="spark" /> {generating ? "만드는 중…" : "콘텐츠 제작하기"}
      </button>
      <span className="adm-muted">관심도 TOP 5 에서 키워드를 골라 카드뉴스·릴스·FAQ·블로그 초안을 만들어요</span>
    </div>
  );
  const genPanel = showGen && onGenerate && (
    <ContentGenerate
      interestRows={interestRows}
      cards={valid}
      busy={generating}
      onStart={(req) => {
        onGenerate(req);
        setShowGen(false);
      }}
      onClose={() => setShowGen(false)}
    />
  );
  if (!all.length)
    return (
      <div className="adm-studio">
        {genBar}
        {genPanel}
        <Empty>아직 만든 콘텐츠가 없어요. [콘텐츠 제작하기]로 키워드를 골라 만들어 보세요.</Empty>
      </div>
    );
  // 같은 키워드·형식 초안은 최신 1개만 카드로 (이전 초안은 카드 안에서 펼쳐 봄)
  const older = new Map<string, ContentCard[]>();
  const cards: ContentCard[] = [];
  for (const c of valid) {
    const k = `${c.keyword}|${c.format}`;
    if (older.has(k)) older.get(k)!.push(c);
    else {
      older.set(k, []);
      cards.push(c);
    }
  }
  const merged = valid.length - cards.length;
  const ofFormat = (f: string) => cards.filter((c) => c.format === f);
  const inFormat = ofFormat(format);
  const olderOf = (c: ContentCard) => older.get(`${c.keyword}|${c.format}`) ?? [];
  // 이전 초안을 발행했어도 "발행함"으로 (같은 주제를 또 올리지 않게)
  const pubsOf = (row: number) => published.filter((p) => p.content_row === row);
  const pubsOfCard = (c: ContentCard) => [c, ...olderOf(c)].flatMap((x) => pubsOf(x.row));
  const matches = (c: ContentCard, s: StatusFilter) => (s === "발행함" ? pubsOfCard(c).length > 0 : c.status === s);
  const deletedIn = deleted.filter((c) => c.format === format);
  const count = (s: StatusFilter) => (s === "삭제됨" ? deletedIn.length : inFormat.filter((c) => matches(c, s)).length);
  const shown = filter === "전체" ? inFormat : filter === "삭제됨" ? deletedIn : inFormat.filter((c) => matches(c, filter));
  return (
    <div className="adm-studio">
      {genBar}
      {genPanel}
      <Kpis
        label="콘텐츠 요약"
        items={CONTENT_FORMATS.map((f) => ({
          title: formatLabel(f),
          value: ofFormat(f).length,
          unit: "건",
          star: f === format,
          help: `검수 대기 ${ofFormat(f).filter((c) => c.status === "검수 대기").length} · 보류 ${ofFormat(f).filter((c) => c.status === "보류").length}`,
        }))}
      />
      <div className="adm-studio__filter adm-studio__filter--split">
        <Segmented
          label="콘텐츠 형식"
          value={format}
          options={CONTENT_FORMATS.map((f) => ({ value: f, label: `${formatLabel(f)} ${ofFormat(f).length}` }))}
          onChange={(f) => {
            setFormat(f);
            setFilter("전체");
          }}
        />
        <Segmented
          label="상태로 보기"
          value={filter}
          options={STATUS_FILTERS.map((s) => ({ value: s, label: s === "전체" ? `전체 ${inFormat.length}` : `${s} ${count(s)}` }))}
          onChange={setFilter}
        />
      </div>
      {(hidden > 0 || merged > 0) && (
        <p className="adm-foot">
          {merged > 0 && <>같은 키워드·형식의 이전 초안 {merged}건은 최신 카드 안에 합쳤어요. </>}
          {hidden > 0 && <>예전 형식(SNS·커뮤니티) {hidden}건은 숨겼어요. </>}표 보기에서 모두 볼 수 있어요.
        </p>
      )}
      {shown.length === 0 ? (
        <Empty>
          {inFormat.length === 0
            ? `${formatLabel(format)} 초안이 아직 없어요. GAS 코드를 업데이트한 뒤 시트 메뉴 [5. 냥집사 콘텐츠 만들기]를 실행하면 생겨요.`
            : "이 상태의 콘텐츠가 없어요."}
        </Empty>
      ) : (
        <ul className="adm-cards" aria-label="콘텐츠 목록">
          {shown.map((c) => {
            const key = `card-${c.row}`;
            return (
              <li key={key} className="adm-ccard">
                <div className="adm-ccard__head">
                  <div className="adm-ccard__title">
                    <span className="adm-ccard__format">{formatLabel(c.format)}</span>
                    <strong>{c.keyword}</strong>
                    <span className={`adm-status is-${statusTone(c.status)}`}>{c.status || "상태 없음"}</span>
                    {pubsOfCard(c).map((p) => (
                      <span key={p.id} className="adm-status is-ok" title={p.post_url ?? undefined}>
                        발행함 {p.published_on.slice(5).replace("-", "/")} {CHANNEL_SHORT[p.channel] ?? p.channel}
                      </span>
                    ))}
                  </div>
                  <div className="adm-ccard__actions">
                    {onSetStatus &&
                      (c.status === "삭제" ? (
                        <button type="button" className="adm-iconbtn" onClick={() => onSetStatus(c, "검수 대기")} aria-label={`${c.keyword} ${c.format} 초안 되살리기`} title="되살리기">
                          <Icon name="restore" />
                        </button>
                      ) : (
                        <button type="button" className="adm-iconbtn is-danger" onClick={() => onSetStatus(c, "삭제")} aria-label={`${c.keyword} ${c.format} 초안 삭제`} title="삭제 (목록에서 숨김, [삭제됨]에서 되살릴 수 있어요)">
                          <Icon name="trash" />
                        </button>
                      ))}
                    <button type="button" className="adm-btn adm-btn--ghost" onClick={() => onPublish(c)} disabled={!c.body || c.status === "삭제"} aria-label={`${c.keyword} ${c.format} 발행 기록하기`}>
                      발행 기록하기
                    </button>
                    <button type="button" className="adm-btn" onClick={() => copy(key, c.body)} disabled={!c.body} aria-label={`${c.keyword} ${c.format} 내용 복사`}>
                      {copyLabel(key, "내용 복사")}
                    </button>
                  </div>
                </div>
                {c.body ? <div className="adm-ccard__body">{c.body}</div> : <p className="adm-muted">내용이 없어요 ({c.check || "생성 실패"})</p>}
                {olderOf(c).length > 0 && (
                  <div className="adm-ccard__older">
                    <button
                      type="button"
                      className="adm-btn adm-btn--sm adm-btn--ghost"
                      aria-expanded={!!openOlder[key]}
                      onClick={() => setOpenOlder((o) => ({ ...o, [key]: !o[key] }))}
                    >
                      {openOlder[key] ? "이전 초안 접기" : `이전 초안 ${olderOf(c).length}개 보기`}
                    </button>
                    {openOlder[key] &&
                      olderOf(c).map((o) => (
                        <div key={o.row} className="adm-ccard__old">
                          <p className="adm-muted">
                            시트 행 {o.row} · {o.createdAt} · {o.status}
                          </p>
                          <div className="adm-ccard__body">{o.body}</div>
                          <button type="button" className="adm-btn adm-btn--sm adm-btn--ghost" onClick={() => copy(`card-${o.row}`, o.body)} disabled={!o.body}>
                            {copyLabel(`card-${o.row}`, "이 초안 복사")}
                          </button>
                        </div>
                      ))}
                  </div>
                )}
                <dl className="adm-ccard__meta">
                  <div>
                    <dt>시트 행</dt>
                    <dd>{c.row}</dd>
                  </div>
                  {c.createdAt && (
                    <div>
                      <dt>생성</dt>
                      <dd>{c.createdAt}</dd>
                    </div>
                  )}
                  {c.risk && (
                    <div>
                      <dt>위험 등급</dt>
                      <dd>{c.risk}</dd>
                    </div>
                  )}
                  {c.source && (
                    <div>
                      <dt>근거</dt>
                      <dd>{c.source}</dd>
                    </div>
                  )}
                  {c.check && (
                    <div>
                      <dt>자동 검사</dt>
                      <dd className={c.check === "통과" ? undefined : "adm-warn"}>{c.check}</dd>
                    </div>
                  )}
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
