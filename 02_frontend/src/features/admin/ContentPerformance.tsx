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
  valueAt,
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
  const closeForm = () => {
    setShowForm(false);
    setEditPub(null);
    onDraftUsed();
  };
  const [notice, setNotice] = useState<string | null>(null);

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

  return (
    <div className="adm-studio">
      <div className="adm-perf__bar">
        <Segmented label="성과 기간" value={period} options={PERIODS} onChange={setPeriod} />
        <div className="adm-perf__actions">
          <button
            type="button"
            className="adm-btn"
            onClick={() => (formOpen ? closeForm() : setShowForm(true))}
            aria-expanded={formOpen}
          >
            {formOpen ? "입력 닫기" : "+ 발행 기록 추가"}
          </button>
        </div>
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
          desc={
            editPub
              ? "날짜·채널·형식·키워드·주소·메모를 고칠 수 있어요. 추적 링크와 쌓인 클릭·성과는 그대로예요."
              : "인스타그램 = 카드뉴스·릴스, 네이버 블로그 = 블로그 포스팅. 저장하면 게시물 추적 링크(UTM 자동 포함)가 만들어져요."
          }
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

      {data && data.profile_links.length > 0 && (
        <Card title="인스타그램 프로필 링크 (통합)" desc="프로필 편집 › 링크에 한 번만 넣어 두세요. 게시물마다 바꾸지 않아요 — 릴스·카드뉴스를 보고 프로필로 온 클릭이 여기에 모여요.">
          <ul className="adm-profile-links">
            {data.profile_links.map((l) => (
              <li key={l.id}>
                <code>{l.tracking_url}</code>
                <button type="button" className="adm-btn adm-btn--sm" onClick={() => copy(`profile-${l.id}`, l.tracking_url)}>
                  {copyLabel(`profile-${l.id}`, "프로필 링크 복사")}
                </button>
                <span>
                  누적 클릭 <b>{l.clicks_total.toLocaleString("ko-KR")}</b>
                </span>
              </li>
            ))}
          </ul>
          <p className="adm-foot">
            누르면 지도(진료비) 화면으로 가고, 성장 분석(Amplitude)에는 utm_source=instagram · utm_medium=profile 로 보여요. 게시물별 링크는 스토리 링크 스티커·광고 버튼·블로그 본문용이에요.
          </p>
        </Card>
      )}

      {due.length > 0 && (
        <div className="adm-alert is-info" role="region" aria-label="오늘 입력할 성과">
          <strong>오늘 입력할 성과 {due.length}건</strong>
          <ul className="adm-due-list">
            {due.map(({ pub, label }) => (
              <li key={pub.id}>
                {pub.published_on} {pub.keyword} {pub.format} — {label}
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
          <Kpi title="발행" value={`${sum.published}건`} star help={period === "all" ? "전체 발행 기록" : "이 기간에 발행한 수"} />
          <Kpi title="조회 증가" value={fmt(sum.views)} help="입력한 누적 조회의 기간 안 증가분" />
          <Kpi title="저장 · 공유" value={`${fmt(sum.saves)} · ${fmt(sum.shares)}`} />
          <Kpi title="프로필 방문" value={fmt(sum.profileVisits)} help="릴스·게시물 → 프로필 → 링크로 이어지는 첫 단계" />
          <Kpi title="링크 클릭 (자동)" value={sum.clicks.toLocaleString("ko-KR")} help={sum.clickRate === null ? "추적 링크로 냥집사에 들어온 수" : `조회 대비 ${(sum.clickRate * 100).toFixed(1)}%`} />
        </section>
      )}

      {data && (
        <Card title="날짜별 링크 클릭" desc={`최근 ${days}일 · 추적 링크(/go/…)로 들어온 수 (미리보기 로봇 제외)`}>
          <BarChart
            data={daily.map((d) => ({ label: md(d.day), range: `${d.day} · 클릭 ${d.clicks} · 발행 ${d.published}`, value: d.clicks }))}
            unit="회"
            height={180}
            label="날짜별 링크 클릭"
          />
        </Card>
      )}

      {data && (
        <Card title="발행 기록" desc="1일·7일·30일 조회는 발행일 + N일에 입력한 누적 조회예요. '입력할 때'가 보이면 그날 인사이트 숫자를 적어 주세요.">
          {data.items.length === 0 ? (
            <p className="adm-studio-empty">아직 발행 기록이 없어요. 콘텐츠를 발행했다면 [+ 발행 기록 추가]로 적어 주세요.</p>
          ) : (
            <div className="adm-sheet__wrap">
              <table className="adm-sheet__table adm-perf__table">
                <thead>
                  <tr>
                    {["발행일", "채널 · 형식", "키워드", ...CHECKPOINTS.map((c) => `${c.label} 조회`), "누적 조회 · 저장", "링크 클릭", "추적 링크", ""].map((h, i) => (
                      <th key={i} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((p) => {
                    const key = `link-${p.id}`;
                    return [
                      <tr key={p.id}>
                        <td>{p.published_on}</td>
                        <td>
                          {CHANNEL_LABELS[p.channel]} · {formatName(p.format)}
                        </td>
                        <td>
                          {p.post_url ? (
                            <a href={p.post_url} target="_blank" rel="noreferrer noopener">
                              {p.keyword}
                            </a>
                          ) : (
                            p.keyword
                          )}
                          {p.memo && <small className="adm-muted adm-perf__memo">{p.memo}</small>}
                        </td>
                        {CHECKPOINTS.map((c) => (
                          <td key={c.day}>
                            <CheckpointCell st={checkpoint(p, "views", c.day, c.tolerance, data.today)} />
                          </td>
                        ))}
                        <td>
                          {fmt(valueAt(p.metrics, "views", data.today))} · {fmt(valueAt(p.metrics, "saves", data.today))}
                        </td>
                        <td>{p.clicks_total.toLocaleString("ko-KR")}</td>
                        <td>
                          <button
                            type="button"
                            className="adm-btn adm-btn--sm adm-btn--ghost"
                            onClick={() => copy(key, p.tracking_url)}
                            title={`${p.tracking_url} — ${p.channel === "instagram" ? "스토리 링크 스티커·광고 버튼에 넣는 이 게시물 전용 링크" : "글 본문에 넣는 이 게시물 전용 링크"}`}
                          >
                            {copyLabel(key, p.channel === "instagram" ? "스토리·광고용" : "본문용 링크")}
                          </button>
                        </td>
                        <td className="adm-perf__row-actions">
                          <button type="button" className="adm-btn adm-btn--sm" onClick={() => setEditing(editing === p.id ? null : p.id)} aria-expanded={editing === p.id}>
                            성과 입력
                          </button>
                          <button
                            type="button"
                            className="adm-btn adm-btn--sm adm-btn--ghost"
                            onClick={() => {
                              setEditPub(p);
                              window.scrollTo?.({ top: 0, behavior: "smooth" });
                            }}
                            aria-label={`${p.keyword} ${p.format} 기록 수정`}
                          >
                            수정
                          </button>
                          <button type="button" className="adm-btn adm-btn--sm adm-btn--ghost" onClick={() => void remove(p)} aria-label={`${p.keyword} ${p.format} 기록 지우기`}>
                            지우기
                          </button>
                        </td>
                      </tr>,
                      editing === p.id && (
                        <tr key={`${p.id}-form`} className="adm-perf__form-row">
                          <td colSpan={10}>
                            <MetricsForm pub={p} today={data.today} onSaved={saved} onCancel={() => setEditing(null)} />
                          </td>
                        </tr>
                      ),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {formats.length > 0 && (
        <Card title="형식별 성과" desc="7일 조회는 기록이 있는 게시물만 평균 — 다음 콘텐츠 형식을 고를 때 참고하세요">
          <table className="adm-sheet__table">
            <thead>
              <tr>
                {["형식", "발행", "7일 조회 평균", "링크 클릭 합계"].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {formats.map((f) => (
                <tr key={f.format}>
                  <td>{f.format}</td>
                  <td>{f.count}건</td>
                  <td>{f.avgViews7 === null ? "—" : `${fmt(f.avgViews7)} (${f.measured}건 기준)`}</td>
                  <td>{fmt(f.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card
        title="릴스·게시물에서 바로 누르게 하려면"
        desc="인스타그램은 게시물 본문·릴스 자막의 주소를 누를 수 없게 막아 둡니다. 아래 자리에 '추적 링크'를 넣으세요. 추적 링크는 UTM 을 자동으로 붙여 주는 짧은 주소라 UTM 을 따로 만들 필요가 없어요."
      >
        <ol className="adm-howto">
          <li>
            <b>프로필 링크</b> — 위 <b>인스타그램 프로필 링크(통합)</b>를 프로필 편집 › 링크에 한 번만. 릴스 자막·캡션 끝에 "👉 프로필 링크에서 우리 동네 진료비 확인" (GAS 콘텐츠 초안에 이 문구가 들어가요)
          </li>
          <li>
            <b>스토리 링크 스티커</b> — 릴스를 스토리로 공유 › 스티커 › 링크 › 그 게시물의 [스토리·광고용] 링크. 스토리에서는 바로 눌러요 (24시간, 하이라이트에 고정하면 계속)
          </li>
          <li>
            <b>광고(홍보하기) 버튼</b> — 게시물 › 홍보하기 › 목표 "웹사이트 방문" › 그 게시물의 [스토리·광고용] 링크 + 버튼 "더 알아보기". 광고로 본 사람은 영상 아래 버튼을 바로 눌러요
          </li>
          <li>
            <b>네이버 블로그</b> — 블로그 글은 링크를 바로 누를 수 있어요. 글 마지막 안내 문장에 그 글의 [본문용 링크]를 넣으세요
          </li>
          <li>
            <b>댓글·DM 자동 응답</b> — "진료비" 댓글을 남기면 DM 으로 링크 보내기 (인스타그램 자동 응답 또는 Meta 인증 도구, 프로페셔널 계정 필요)
          </li>
        </ol>
        <p className="adm-foot">
          추적 링크로 들어온 사람은 utm_campaign=pub_코드 가 붙어 관리자 성장 분석(Amplitude)에서 유입 경로로 보여요. 클릭 수는 이 화면에 자동으로 쌓여요.
        </p>
      </Card>

      {legacy.length > 0 && (
        <Card title="시트에 적은 예전 발행 기록" desc="'6_성과리포트' 탭에 직접 적은 기록 (새 기록은 위 [발행 기록 추가]로 적어 주세요)">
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
        </Card>
      )}
    </div>
  );
}
