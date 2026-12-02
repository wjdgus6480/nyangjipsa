// 관리자 — 설정 및 관리: 화면 오류 모음(사용자 화면에서 난 오류를 묶어서 보기·해결 표시) + 관리자 권한·데이터 연동 안내
// 오류는 사이트(src/services/errorReport.ts)가 POST /api/client-errors 로 보내고, 서버가 같은 오류를 한 행으로 묶어 횟수를 셉니다.
// 개인정보(위치·입력 내용·회원 정보·주소의 ?쿼리)는 모으지 않습니다.
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import { getClientErrors, setClientErrorResolved } from "../../services/api/admin";
import { isAbortError } from "../../services/api/client";
import { ROUTES } from "../../services/config/site";
import type { AdminClientError, AdminClientErrorList, ClientErrorStatus } from "../../types/api";
import { fmtDateTime } from "../inquiry/inquiryLabels";
import { Card, Segmented } from "./adminUi";
import { KIND_LABEL, ago } from "./settingsModel";

export function SettingsAdminPage() {
  useDocumentTitle("냥집사 ADMIN — 설정 및 관리");
  const [status, setStatus] = useState<ClientErrorStatus>("open");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<AdminClientErrorList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    getClientErrors({ page, status }, ac.signal)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if (!isAbortError(e)) setError(e instanceof Error ? e.message : "불러오지 못했습니다");
      });
    return () => ac.abort();
  }, [page, status, reload]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const selected = data?.items.find((x) => x.id === selectedId) ?? null;
  // 오류를 고르면 보여 줌. 모바일(목록 아래에 내용)에서는 내용 쪽으로 내려감
  const pick = (id: number) => {
    setSelectedId(id);
    if (window.matchMedia?.("(max-width: 760px)").matches) {
      requestAnimationFrame(() => document.getElementById("adm-err-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  return (
    <div className="adm-page">
      <header className="adm-head">
        <div>
          <h1>설정 및 관리</h1>
          <p className="adm-head__sub">사용자 화면에서 난 오류를 모아 보고, 관리자 권한·데이터 연동 상태를 확인해요</p>
        </div>
      </header>

      {error && (
        <div className="adm-alert is-error" role="alert">
          <strong>화면 오류 모음을 불러오지 못했어요.</strong> {error}
          <button type="button" className="adm-btn" onClick={() => setReload((n) => n + 1)}>
            다시 시도
          </button>
        </div>
      )}

      <div className="adm-err-stats" aria-label="화면 오류 요약">
        <div className="adm-err-stat">
          <span>해결 안 된 오류</span>
          <b className={data && data.open > 0 ? "is-warn" : undefined}>{data ? `${data.open}종류` : "–"}</b>
        </div>
        <div className="adm-err-stat">
          <span>최근 24시간</span>
          <b>{data ? `${data.last_24h}종류` : "–"}</b>
        </div>
        <div className="adm-err-stat">
          <span>보관 기간</span>
          <b>{data ? `${data.keep_days}일` : "–"}</b>
          <small>그동안 다시 안 난 오류는 자동으로 지워요</small>
        </div>
      </div>

      <div className="adm-grid adm-grid--inbox">
        <Card
          className="adm-err-card"
          title="화면 오류 모음"
          desc={data ? `${data.total.toLocaleString("ko-KR")}종류 · 같은 오류는 한 줄로 묶어 횟수로 보여요` : "불러오는 중…"}
          action={
            <Segmented
              label="해결 여부"
              value={status}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
                setSelectedId(null);
              }}
              options={[
                { value: "open", label: "해결 안 됨" },
                { value: "resolved", label: "해결함" },
                { value: "all", label: "전체" },
              ]}
            />
          }
        >
          {data && data.items.length === 0 ? (
            <div className="adm-empty adm-empty--short">
              <p>{status === "open" ? "해결 안 된 오류가 없어요. 👍" : status === "resolved" ? "해결로 표시한 오류가 없어요." : "아직 모인 오류가 없어요."}</p>
            </div>
          ) : (
            <ul className="adm-inq-list">
              {(data?.items ?? []).map((x) => (
                <li key={x.id}>
                  <button type="button" className={"adm-inq-row" + (x.id === selectedId ? " is-sel" : "")} aria-pressed={x.id === selectedId} onClick={() => pick(x.id)}>
                    <span className="adm-inq-row__top">
                      <span className={`adm-pill ${x.resolved_at ? "is-answered" : x.kind === "chunk" ? "is-in_progress" : "is-suspended"}`}>{x.resolved_at ? "해결함" : KIND_LABEL[x.kind]}</span>
                      <span className="adm-inq-row__cat">{x.count.toLocaleString("ko-KR")}회</span>
                      <span className="adm-inq-row__date" title={fmtDateTime(x.last_seen)}>{ago(x.last_seen)}</span>
                    </span>
                    <b className="adm-inq-row__title adm-err-msg">{x.message}</b>
                    <span className="adm-inq-row__who">
                      {x.last_path ?? "-"} · {x.last_browser ?? "-"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data && pages > 1 && (
            <nav className="adm-pager" aria-label="쪽 이동">
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                이전
              </button>
              <span>
                {page} / {pages}
              </span>
              <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                다음
              </button>
            </nav>
          )}
        </Card>

        {selected ? (
          <div id="adm-err-detail" className="adm-err-detail-wrap">
            <ErrorDetail key={selected.id + (selected.resolved_at ?? "")} e={selected} onChanged={() => setReload((n) => n + 1)} />
          </div>
        ) : (
          <Card title="오류 내용" desc="목록에서 오류를 고르면 여기에 보여요">
            <div className="adm-empty adm-empty--short">
              <p>고른 오류가 없어요.</p>
            </div>
          </Card>
        )}
      </div>

      <Card title="관리자 권한 · 데이터 연동" desc="바꾸는 기능은 아직 없고, 어디서 하는지 안내해요">
        <ul className="adm-err-notes">
          <li>관리자 지정은 서버의 <code>create_admin</code> 명령으로만 할 수 있어요.</li>
          <li>
            분석 도구(Amplitude)·데이터 연결 상태는 <Link to={ROUTES.admin}>대시보드</Link> 맨 아래에서 볼 수 있어요.
          </li>
          <li>화면 오류는 위치·입력 내용·회원 정보 없이, 오류 메시지와 페이지 경로(주소의 ? 뒤는 지움)만 모아요.</li>
        </ul>
      </Card>
    </div>
  );
}

function ErrorDetail({ e, onChanged }: { e: AdminClientError; onChanged(): void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const toggle = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await setClientErrorResolved(e.id, !e.resolved_at);
      onChanged();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="오류 내용"
      desc={`${KIND_LABEL[e.kind]} · ${e.count.toLocaleString("ko-KR")}회`}
      action={
        <button type="button" className={"adm-btn adm-btn--sm" + (e.resolved_at ? " adm-btn--ghost" : "")} disabled={busy} onClick={() => void toggle()}>
          {e.resolved_at ? "다시 열기" : "해결로 표시"}
        </button>
      }
    >
      <div className="adm-inq-detail">
        <h3 className="adm-err-msg">{e.message}</h3>
        {msg && (
          <div className="adm-alert is-error" role="alert">
            {msg}
          </div>
        )}
        <dl className="adm-err-meta">
          <dt>처음 발생</dt>
          <dd>{fmtDateTime(e.first_seen)}</dd>
          <dt>마지막 발생</dt>
          <dd>
            {fmtDateTime(e.last_seen)} ({ago(e.last_seen)})
          </dd>
          <dt>마지막 페이지</dt>
          <dd>{e.last_path ?? "-"}</dd>
          <dt>브라우저</dt>
          <dd>{e.last_browser ?? "-"}</dd>
          <dt>발생 위치</dt>
          <dd className="adm-err-code">{e.source ?? "-"}</dd>
          <dt>배포 버전</dt>
          <dd className="adm-err-code">{e.release ?? "-"}</dd>
          {e.resolved_at && (
            <>
              <dt>해결로 표시</dt>
              <dd>{fmtDateTime(e.resolved_at)} · 같은 오류가 다시 나면 자동으로 다시 열려요</dd>
            </>
          )}
        </dl>
        {e.kind === "chunk" && (
          <p className="adm-muted">새 배포 직후 예전 화면에서 생기는 경우가 많아요. 사이트가 한 번 자동으로 새로고침해 대부분 바로 해결돼요.</p>
        )}
        {e.stack && (
          <details className="adm-err-stack">
            <summary>자세한 기록 (개발자용)</summary>
            <pre>{e.stack}</pre>
          </details>
        )}
      </div>
    </Card>
  );
}
