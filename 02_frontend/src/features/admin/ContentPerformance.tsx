// 콘텐츠 스튜디오 "성과 리포트" — 발행 기록(추적 링크 발급) + 1·7·30일 성과 입력 + 기간별 요약.
// 시트(GAS)는 읽기 전용이라 발행·성과 기록은 냥집사 DB(/api/admin/content/publications)에 저장합니다.
// 인스타그램 게시물 숫자는 인사이트를 보고 "그날까지의 누적값"으로 입력합니다 (Instagram API 자동 수집은 비즈니스 계정·Meta 앱 승인 후).
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createPublication, deletePublication, getPublications, savePublicationMetrics, updatePublication } from "../../services/api/admin";
import { isAbortError } from "../../services/api/client";
import type { MetricInput, NewPublication, Publication, PublicationList, PublishChannel, PublishFormat } from "../../types/api";
import { Card, Segmented } from "./adminUi";
import { BarChart } from "./charts";
import { parseReport } from "./contentStudioParse";
import {
  CHANNEL_FORMATS,
  CHANNEL_LABELS,
  CHECKPOINTS,
  channelFor,
  formatName,
  METRIC_KEYS,
  METRIC_LABELS,
  PERIODS,
  byFormat,
  checkpoint,
  dailySeries,
  dueToday,
  parseCount,
  summarize,
  type CheckpointState,
  type PeriodKey,
} from "./performanceModel";

type Copy = (key: string, text: string) => void;
type CopyLabel = (key: string, idle: string) => string;

/** 콘텐츠 카드에서 "발행 기록하기"를 누르면 채워 주는 값 */
export interface PublishDraft {
  keyword: string;
  format: PublishFormat;
  contentRow: number;
}

const fmt = (n: number | null) => (n === null ? "—" : n.toLocaleString("ko-KR"));
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

function Kpi({ title, value, help, star }: { title: string; value: string; help?: string; star?: boolean }) {
  return (
    <article className={"adm-kpi" + (star ? " is-star" : "")}>
      <div className="adm-kpi__top">
        <h3>{title}</h3>
      </div>
      <p className="adm-kpi__value">{value}</p>
      {help && <p className="adm-kpi__help">{help}</p>}
    </article>
  );
}

function CheckpointCell({ st }: { st: CheckpointState }) {
  if (st.kind === "value") return <span title={`${st.measuredOn} 기록`}>{fmt(st.value)}</span>;
  if (st.kind === "due") return <span className="adm-due">입력할 때</span>;
  if (st.kind === "upcoming") return <span className="adm-muted">{md(st.date)} 예정</span>;
  return <span className="adm-muted">미입력</span>;
}

/* ---------------- 발행 기록 추가 ---------------- */

function PublishForm({
  today,
  draft,
  editing,
  onSaved,
  onCancel,
}: {
  today: string;
  draft: PublishDraft | null;
  /** 고칠 기록 (없으면 새 기록) */
  editing: Publication | null;
  onSaved: (msg: string) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState(() =>
    editing
      ? {
          published_on: editing.published_on,
          channel: editing.channel,
          format: editing.format,
          keyword: editing.keyword,
          content_row: editing.content_row ? String(editing.content_row) : "",
          post_url: editing.post_url ?? "",
          landing_path: editing.landing_path,
          memo: editing.memo ?? "",
        }
      : {
          published_on: today,
          channel: channelFor(draft?.format ?? "릴스"),
          format: (draft?.format ?? "릴스") as PublishFormat,
          keyword: draft?.keyword ?? "",
          content_row: draft ? String(draft.contentRow) : "",
          post_url: "",
          landing_path: "/map",
          memo: "",
        },
  );
  // 채널을 바꾸면 그 채널에 맞는 형식으로
  const setChannel = (channel: PublishChannel) =>
    setF((x) => ({ ...x, channel, format: CHANNEL_FORMATS[channel].includes(x.format) ? x.format : CHANNEL_FORMATS[channel][0] }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const row = f.content_row.trim() ? Number(f.content_row) : undefined;
    if (row !== undefined && !(Number.isInteger(row) && row >= 2)) return setError("콘텐츠 행 번호는 2 이상 숫자예요.");
    const body: NewPublication = {
      published_on: f.published_on,
      channel: f.channel,
      format: f.format,
      keyword: f.keyword.trim(),
      ...(row ? { content_row: row } : {}),
      // 고칠 때는 빈칸도 보내야 지워짐
      ...(editing || f.post_url.trim() ? { post_url: f.post_url.trim() } : {}),
      landing_path: f.landing_path,
      ...(editing || f.memo.trim() ? { memo: f.memo.trim() } : {}),
    };
    setBusy(true);
    try {
      if (editing) {
        await updatePublication(editing.id, body);
        onSaved(`${f.keyword.trim()} ${formatName(f.format)} 기록을 고쳤어요. 추적 링크는 그대로예요.`);
      } else {
        const r = await createPublication(body);
        onSaved(`발행 기록을 저장했어요. 게시물 추적 링크: ${r.tracking_url}`);
        setF((x) => ({ ...x, keyword: "", content_row: "", post_url: "", memo: "" }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="adm-form" onSubmit={(e) => void submit(e)} aria-label={editing ? "발행 기록 수정" : "발행 기록 추가"}>
      <label>
        발행일
        <input type="date" className="adm-select" value={f.published_on} max={today} onChange={set("published_on")} required />
      </label>
      <label>
        채널
        <select className="adm-select" value={f.channel} onChange={(e) => setChannel(e.target.value as PublishChannel)}>
          {(Object.keys(CHANNEL_LABELS) as PublishChannel[]).map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABELS[c]}
            </option>
          ))}
        </select>
      </label>
      <label>
        형식
        <select className="adm-select" value={f.format} onChange={set("format")}>
          {CHANNEL_FORMATS[f.channel].map((x) => (
            <option key={x} value={x}>
              {formatName(x)}
            </option>
          ))}
        </select>
      </label>
      <label className="is-wide">
        키워드
        <input className="adm-select" value={f.keyword} onChange={set("keyword")} maxLength={100} placeholder="예: 고양이 종합백신" required />
      </label>
      <label>
        콘텐츠 행
        <input className="adm-select" inputMode="numeric" value={f.content_row} onChange={set("content_row")} placeholder="시트 행 번호" />
      </label>
      <label className="is-wide">
        게시물 주소
        <input
          className="adm-select"
          type="url"
          value={f.post_url}
          onChange={set("post_url")}
          placeholder={f.channel === "blog" ? "https://blog.naver.com/…" : "https://www.instagram.com/reel/…"}
        />
      </label>
      <label>
        링크로 보낼 화면
        <select className="adm-select" value={f.landing_path} onChange={set("landing_path")}>
          <option value="/map">지도 (병원·진료비)</option>
          <option value="/">홈</option>
          <option value="/chat">AI 상담</option>
        </select>
      </label>
      <label className="is-wide">
        메모
        <input className="adm-select" value={f.memo} onChange={set("memo")} maxLength={500} placeholder="예: 광고 5,000원 부스트" />
      </label>
      <div className="adm-form__actions">
        {error && (
          <p className="adm-warn" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="adm-btn adm-btn--ghost" onClick={onCancel}>
          취소
        </button>
        <button type="submit" className="adm-btn" disabled={busy}>
          {busy ? "저장 중…" : editing ? "수정 저장" : "발행 기록 저장 + 추적 링크 만들기"}
        </button>
      </div>
    </form>
  );
}

/* ---------------- 성과 입력 ---------------- */

function MetricsForm({ pub, today, onSaved, onCancel }: { pub: Publication; today: string; onSaved: (msg: string) => void; onCancel: () => void }) {
  const [date, setDate] = useState(today);
  const latest = pub.metrics.find((m) => m.measured_on === date);
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(METRIC_KEYS.map((k) => [k, latest?.[k] != null ? String(latest[k]) : ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: MetricInput = { measured_on: date };
    for (const k of METRIC_KEYS) {
      const n = parseCount(vals[k] ?? "");
      if (Number.isNaN(n)) return setError(`${METRIC_LABELS[k]}은(는) 0 이상 숫자로 적어 주세요.`);
      if (n !== undefined) body[k] = n;
    }
    if (Object.keys(body).length === 1) return setError("숫자를 하나 이상 적어 주세요.");
    setBusy(true);
    setError(null);
    try {
      await savePublicationMetrics(pub.id, body);
      onSaved(`${pub.keyword} ${pub.format} · ${date} 성과를 저장했어요.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "저장하지 못했어요");
      setBusy(false);
    }
  };

  return (
    <form className="adm-form adm-form--metrics" onSubmit={(e) => void submit(e)} aria-label={`${pub.keyword} 성과 입력`}>
      <p className="adm-form__note">
        인스타그램 앱 › 게시물 › <b>인사이트 보기</b>의 숫자를 <b>그날까지의 누적값</b>으로 적어 주세요. 같은 날 다시 저장하면 덮어써요.
      </p>
      <label>
        측정일
        <input type="date" className="adm-select" value={date} min={pub.published_on} max={today} onChange={(e) => setDate(e.target.value)} required />
      </label>
      {METRIC_KEYS.map((k) => (
        <label key={k}>
          {METRIC_LABELS[k]}
          <input className="adm-select" inputMode="numeric" value={vals[k] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} />
        </label>
      ))}
      <div className="adm-form__actions">
        {error && (
          <p className="adm-warn" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="adm-btn adm-btn--ghost" onClick={onCancel}>
          닫기
        </button>
        <button type="submit" className="adm-btn" disabled={busy}>
          {busy ? "저장 중…" : "성과 저장"}
        </button>
      </div>
    </form>
  );
}

/* ---------------- 화면 ---------------- */

/** 게시물 링크를 거는 자리 (?s=… → utm_content) */
const PLACEMENTS: Record<PublishChannel, { s: "story" | "ad" | "post"; label: string; help: string }[]> = {
  instagram: [
    { s: "story", label: "스토리", help: "스토리 링크 스티커에 넣는 링크" },
    { s: "ad", label: "광고", help: "홍보하기(광고) 버튼에 넣는 링크" },
  ],
  blog: [{ s: "post", label: "본문", help: "블로그 글 본문에 넣는 링크" }],
  homepage: [{ s: "post", label: "링크", help: "홈페이지 글에 넣는 링크" }],
  etc: [{ s: "post", label: "링크", help: "글에 넣는 링크" }],
};

/** UTM 링크 복사 칩 (작은 버튼) */
function LinkChip({ id, url, label, help, clicks, copy, copyLabel }: { id: string; url: string; label: string; help: string; clicks?: number; copy: Copy; copyLabel: CopyLabel }) {
  return (
    <button type="button" className="adm-chipbtn" onClick={() => copy(id, url)} title={`${help}\n${url}`} aria-label={`${label} UTM 링크 복사`}>
      {copyLabel(id, label)}
      {clicks ? <small>{clicks}</small> : null}
    </button>
  );
}

export function ContentPerformance({
  sheetRows,
  draft,
  onDraftUsed,
  copy,
  copyLabel,
}: {
  sheetRows: string[][] | null;
  draft: PublishDraft | null;
  onDraftUsed: () => void;
  copy: Copy;
  copyLabel: CopyLabel;
}) {
  const [data, setData] = useState<PublicationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [period, setPeriod] = useState<PeriodKey>("7");
  const [editing, setEditing] = useState<number | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editPub, setEditPub] = useState<Publication | null>(null);
  // 콘텐츠 카드에서 "발행 기록하기"로 오거나 [수정]을 누르면 입력칸을 바로 펼침
  const formOpen = showForm || !!draft || !!editPub;
  const [notice, setNotice] = useState<string | null>(null);
  const closeForm = () => {
    setShowForm(false);
    setEditPub(null);
    onDraftUsed();
  };

  useEffect(() => {
    const ac = new AbortController();
    getPublications(ac.signal)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if (!isAbortError(e)) setError(e instanceof Error ? e.message : "불러오지 못했어요");
      });
    return () => ac.abort();
  }, [reload]);

  const saved = (msg: string) => {
    setNotice(msg);
    setEditing(null);
    closeForm();
    setReload((n) => n + 1);
  };

  const remove = async (p: Publication) => {
    if (!window.confirm(`${p.published_on} ${p.keyword} ${p.format} 기록을 지울까요? 입력한 성과와 링크 클릭 기록도 함께 지워져요.`)) return;
    try {
      await deletePublication(p.id);
      saved("발행 기록을 지웠어요.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "지우지 못했어요");
    }
  };

  const legacy = useMemo(() => (sheetRows ? parseReport(sheetRows) : []), [sheetRows]);
  const sum = data ? summarize(data, period) : null;
  const days = period === "30" || period === "all" ? 30 : 14;
  const daily = data ? dailySeries(data, days) : [];
  const due = data ? dueToday(data) : [];
  const formats = data ? byFormat(data) : [];
  const profileClicks = data ? data.profile_links.reduce((a, l) => a + l.clicks_total, 0) : 0;

  return (
    <div className="adm-studio">
      <div className="adm-perf__bar">
        <Segmented label="성과 기간" value={period} options={PERIODS} onChange={setPeriod} />
        <button type="button" className="adm-btn" onClick={() => (formOpen ? closeForm() : setShowForm(true))} aria-expanded={formOpen}>
          {formOpen ? "입력 닫기" : "+ 발행 기록"}
        </button>
      </div>

      {notice && (
        <p className="adm-alert is-info" role="status">
          {notice}
        </p>
      )}
      {error && (
        <div className="adm-alert is-error" role="alert">
          <strong>발행 기록을 불러오지 못했어요.</strong> {error}
          <button type="button" className="adm-btn" onClick={() => setReload((n) => n + 1)}>
            다시 시도
          </button>
        </div>
      )}

      {formOpen && data && (
        <Card
          title={editPub ? "발행 기록 수정" : "발행 기록 추가"}
          desc={editPub ? "추적 링크와 쌓인 클릭·성과는 그대로예요." : "인스타그램 = 카드뉴스·릴스, 네이버 블로그 = 블로그 포스팅. 저장하면 UTM 링크가 만들어져요."}
        >
          <PublishForm
            key={editPub ? `edit-${editPub.id}` : draft ? `${draft.keyword}-${draft.contentRow}` : "new"}
            today={data.today}
            draft={draft}
            editing={editPub}
            onSaved={saved}
            onCancel={closeForm}
          />
        </Card>
      )}

      {due.length > 0 && (
        <div className="adm-alert is-info" role="region" aria-label="오늘 입력할 성과">
          <strong>오늘 입력할 성과 {due.length}건</strong>
          <ul className="adm-due-list">
            {due.map(({ pub, label }) => (
              <li key={pub.id}>
                {pub.keyword} {formatName(pub.format)} — {label}
                <button type="button" className="adm-btn adm-btn--sm" onClick={() => setEditing(pub.id)}>
                  입력
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {sum && (
        <section className="adm-kpis adm-kpis--studio" aria-label="성과 요약">
          <Kpi title="발행" value={`${sum.published}건`} star help={period === "all" ? "전체" : "이 기간에 발행"} />
          <Kpi title="조회 증가" value={fmt(sum.views)} help="입력한 누적 조회 기준" />
          <Kpi title="저장 · 공유" value={`${fmt(sum.saves)} · ${fmt(sum.shares)}`} />
          <Kpi title="링크 클릭 (자동)" value={sum.clicks.toLocaleString("ko-KR")} help={sum.clickRate === null ? "UTM 링크로 들어온 수" : `조회 대비 ${(sum.clickRate * 100).toFixed(1)}%`} />
        </section>
      )}

      {data && data.profile_links.length > 0 && (
        <section className="adm-utm" aria-label="UTM 링크">
          <h2>UTM 링크</h2>
          {data.profile_links.map((l) => (
            <div key={l.id} className="adm-utm__row">
              <span className="adm-utm__name">{CHANNEL_LABELS[l.channel]} 프로필 (통합)</span>
              <code>{l.tracking_url}</code>
              <LinkChip id={`profile-${l.id}`} url={l.tracking_url} label="복사" help="프로필 편집 › 링크에 한 번만 넣는 링크 (게시물마다 바꾸지 않음)" clicks={l.clicks_total} copy={copy} copyLabel={copyLabel} />
            </div>
          ))}
          <p className="adm-utm__note">게시물별 링크(스토리·광고·블로그 본문)는 아래 표의 작은 버튼으로 복사해요. 버튼 옆 숫자 = 그 링크 클릭 수.</p>
        </section>
      )}

      {data && (
        <Card title="발행 기록" desc="1일·7일·30일 = 발행 후 그날의 누적 조회">
          {data.items.length === 0 ? (
            <p className="adm-studio-empty">아직 발행 기록이 없어요. 발행했다면 [+ 발행 기록]으로 적어 주세요.</p>
          ) : (
            <div className="adm-sheet__wrap">
              <table className="adm-sheet__table adm-perf__table">
                <thead>
                  <tr>
                    {["발행일", "콘텐츠", ...CHECKPOINTS.map((c) => c.label), "클릭", "UTM 링크", ""].map((h, i) => (
                      <th key={i} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((p) => [
                    <tr key={p.id}>
                      <td>{md(p.published_on)}</td>
                      <td className="adm-perf__content">
                        <span className={`adm-chan is-${p.channel}`}>
                          {CHANNEL_LABELS[p.channel]} · {formatName(p.format)}
                        </span>
                        {p.post_url ? (
                          <a href={p.post_url} target="_blank" rel="noreferrer noopener">
                            {p.keyword}
                          </a>
                        ) : (
                          <span>{p.keyword}</span>
                        )}
                        {p.memo && <small className="adm-muted adm-perf__memo">{p.memo}</small>}
                      </td>
                      {CHECKPOINTS.map((c) => (
                        <td key={c.day}>
                          <CheckpointCell st={checkpoint(p, "views", c.day, c.tolerance, data.today)} />
                        </td>
                      ))}
                      <td>{p.clicks_total.toLocaleString("ko-KR")}</td>
                      <td>
                        <div className="adm-chips-row">
                          {PLACEMENTS[p.channel].map((pl) => (
                            <LinkChip
                              key={pl.s}
                              id={`${p.id}-${pl.s}`}
                              url={`${p.tracking_url}?s=${pl.s}`}
                              label={pl.label}
                              help={pl.help}
                              clicks={p.clicks_by?.[pl.s]}
                              copy={copy}
                              copyLabel={copyLabel}
                            />
                          ))}
                        </div>
                      </td>
                      <td className="adm-perf__row-actions">
                        <button type="button" className="adm-linkbtn" onClick={() => setEditing(editing === p.id ? null : p.id)} aria-expanded={editing === p.id}>
                          성과 입력
                        </button>
                        <button
                          type="button"
                          className="adm-linkbtn"
                          onClick={() => {
                            setEditPub(p);
                            window.scrollTo?.({ top: 0, behavior: "smooth" });
                          }}
                          aria-label={`${p.keyword} ${p.format} 기록 수정`}
                        >
                          수정
                        </button>
                        <button type="button" className="adm-linkbtn is-danger" onClick={() => void remove(p)} aria-label={`${p.keyword} ${p.format} 기록 지우기`}>
                          지우기
                        </button>
                      </td>
                    </tr>,
                    editing === p.id && (
                      <tr key={`${p.id}-form`} className="adm-perf__form-row">
                        <td colSpan={9}>
                          <MetricsForm pub={p} today={data.today} onSaved={saved} onCancel={() => setEditing(null)} />
                        </td>
                      </tr>
                    ),
                  ])}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {data && (
        <details className="adm-more-box">
          <summary>날짜별 클릭 · 형식별 성과</summary>
          <BarChart
            data={daily.map((d) => ({ label: md(d.day), range: `${d.day} · 클릭 ${d.clicks} · 발행 ${d.published}`, value: d.clicks }))}
            unit="회"
            height={160}
            label="날짜별 링크 클릭"
          />
          <p className="adm-foot">최근 {days}일 · 프로필 링크 클릭 누적 {profileClicks.toLocaleString("ko-KR")}회 포함 · 미리보기 로봇 제외</p>
          {formats.length > 0 && (
            <table className="adm-sheet__table" aria-label="형식별 성과">
              <thead>
                <tr>
                  {["형식", "발행", "7일 조회 평균", "게시물 링크 클릭"].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {formats.map((f) => (
                  <tr key={f.format}>
                    <td>{formatName(f.format)}</td>
                    <td>{f.count}건</td>
                    <td>{f.avgViews7 === null ? "—" : `${fmt(f.avgViews7)} (${f.measured}건 기준)`}</td>
                    <td>{fmt(f.clicks)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </details>
      )}

      <details className="adm-more-box">
        <summary>UTM 링크는 어디에 넣나요?</summary>
        <ol className="adm-howto">
          <li>
            <b>인스타 프로필 (통합)</b> — 프로필 편집 › 링크에 한 번만. 릴스·카드뉴스 캡션 끝 "👉 프로필 링크에서 확인"을 보고 온 클릭이 모여요
          </li>
          <li>
            <b>스토리</b> — 게시물을 스토리로 공유 › 링크 스티커에 그 게시물의 [스토리] 링크
          </li>
          <li>
            <b>광고</b> — 홍보하기 › 웹사이트 방문 › 그 게시물의 [광고] 링크 (영상 아래 버튼을 바로 누름)
          </li>
          <li>
            <b>네이버 블로그</b> — 글 마지막 안내 문장에 그 글의 [본문] 링크
          </li>
        </ol>
        <p className="adm-foot">
          게시물 본문·릴스 자막의 주소는 인스타그램이 눌리지 않게 막아요. UTM 링크는 짧은 주소라 붙여 넣기 쉽고, 누르면 utm_source·medium·campaign·content 가 붙어 성장 분석(Amplitude)에도 잡혀요.
        </p>
      </details>

      {legacy.length > 0 && (
        <details className="adm-more-box">
          <summary>시트에 적은 예전 발행 기록 {legacy.length}건</summary>
          <table className="adm-sheet__table">
            <thead>
              <tr>
                {["발행일", "키워드", "형식", "채널", "조회", "저장", "공유", "클릭"].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {legacy.map((p, i) => (
                <tr key={i}>
                  <td>{p.date}</td>
                  <td>{p.keyword}</td>
                  <td>{p.format}</td>
                  <td>{p.channel}</td>
                  <td>{fmt(p.views)}</td>
                  <td>{fmt(p.saves)}</td>
                  <td>{fmt(p.shares)}</td>
                  <td>{fmt(p.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
