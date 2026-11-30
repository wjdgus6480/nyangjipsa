// 홈 안내 영역: 기능 사용법(탭) · 노란 고양이(고양이 친화병원)
// HomePage 에서 히어로와 병원 찾기(HospitalCta) 사이에 <HomeGuideArea /> 한 줄로 들어갑니다.
// - 기능 사용법: 처음 온 사용자가 AI 상담·병원 지도·진료비 비교·응급 호출을 막힘없이 쓰도록 기능마다 꼭 알아야 할 것만
// - 노란 고양이: 지도에서 노란 고양이 핀 = ISFM 고양이 친화병원 인증 병원, 그리고 인증을 믿어도 되는 이유
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import "../../styles/home.css";
import { ROUTES } from "../../services/config/site";
import { asset } from "../../services/config/env";
import type { ServiceStats } from "../../types/api";
import { CAT_HEAD_PATH, CAT_HEAD_VIEWBOX } from "../map/catShape";
import { CAT_FRIENDLY, EXAMPLE_QUESTIONS, USAGE_TABS, type GuideTab } from "./homeContent";
import { useServiceStats } from "./useServiceStats";

const fmt = (n: number | undefined) => (typeof n === "number" ? n.toLocaleString("ko-KR") : "");

/** 지도와 똑같은 고양이 얼굴 핀 (yellow: 고양이 친화병원) */
export function CatPin({ yellow = false, sel = false, className = "" }: { yellow?: boolean; sel?: boolean; className?: string }) {
  return (
    <svg className={`cpin${yellow ? " cpin--yellow" : ""}${sel ? " cpin--sel" : ""} ${className}`} viewBox={CAT_HEAD_VIEWBOX} aria-hidden="true">
      <path d={CAT_HEAD_PATH} />
    </svg>
  );
}

function SectionHead({ eyebrow, title, desc }: { eyebrow: string; title: ReactNode; desc?: ReactNode }) {
  return (
    <div className="section__head reveal">
      <span className="eyebrow">{eyebrow}</span>
      <h2>{title}</h2>
      {desc && <p>{desc}</p>}
    </div>
  );
}

/* ===== 처음 쓰기 전에 알아 두면 편한 것 (기능 사용법) ===== */
export function UsageGuide({ onAsk }: { onAsk(q: string): void }) {
  const [tab, setTab] = useState<GuideTab>("chat");
  const cur = USAGE_TABS.find((t) => t.id === tab) ?? USAGE_TABS[0];
  return (
    <section id="usage" className="section">
      <div className="container">
        <SectionHead eyebrow="기능 사용법" title="처음 쓰기 전에 알아 두면 편해요" desc="기능마다 꼭 알아야 할 것만 모았어요." />
        <div className="usage reveal">
          <div className="usage__tabs" role="tablist" aria-label="기능 사용법">
            {USAGE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`usage-tab-${t.id}`}
                aria-controls="usage-panel"
                aria-selected={tab === t.id}
                className={`usage__tab${tab === t.id ? " is-on" : ""}${t.id === "emergency" ? " usage__tab--red" : ""}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="usage__panel" id="usage-panel" role="tabpanel" aria-labelledby={`usage-tab-${cur.id}`}>
            <div className="usage__copy">
              <h3>{cur.title}</h3>
              <dl className="usage__list">
                {cur.items.map((it) => (
                  <div key={it.b}>
                    <dt>{it.b}</dt>
                    <dd>{it.t}</dd>
                  </div>
                ))}
              </dl>
              {cur.id === "chat" && (
                <div className="usage__ask">
                  <p>이렇게 물어보세요 (누르면 상담창에 바로 들어가요)</p>
                  <div className="usage__chips">
                    {EXAMPLE_QUESTIONS.map((q) => (
                      <button key={q} type="button" className="chip" onClick={() => onAsk(q)}>{q}</button>
                    ))}
                  </div>
                </div>
              )}
              <p className={`usage__tip${cur.id === "emergency" ? " usage__tip--red" : ""}`}>{cur.tip}</p>
              <UsageAction tab={cur.id} onAsk={onAsk} />
            </div>
            <div className="usage__art" aria-hidden="true"><UsageArt tab={cur.id} /></div>
          </div>
        </div>
      </div>
    </section>
  );
}

function UsageAction({ tab, onAsk }: { tab: GuideTab; onAsk(q: string): void }) {
  if (tab === "chat") return <button type="button" className="btn btn--navy" onClick={() => onAsk("")}>AI 상담 시작하기</button>;
  // 응급 호출 탭: 버튼 없이 안내만 (응급 호출은 헤더의 빨간 버튼 하나로 통일)
  if (tab === "emergency") return null;
  return <Link className="btn btn--navy" to={ROUTES.map}>{tab === "price" ? "진료비 비교하러 가기" : "병원 지도 열기"}</Link>;
}

function UsageArt({ tab }: { tab: GuideTab }) {
  if (tab === "chat")
    return (
      <div className="art-phone">
        <div className="art-phone__top">AI 간호사 <span>📍 위치 사용</span></div>
        <p className="shot-chat__me">하루에 두 번 토했어요</p>
        <div className="art-phone__bot">
          <b>확인할 증상</b>
          <span><b className="kw__tag kw__tag--high">중요</b>피가 섞였는지</span>
          <span><b className="kw__tag kw__tag--medium">참고</b>밥·물을 먹는지</span>
          <span><b className="kw__tag kw__tag--low">알아두기</b>헤어볼 여부</span>
        </div>
        <div className="art-phone__input">증상을 입력하세요</div>
      </div>
    );
  if (tab === "map")
    return (
      <div className="art-map">
        <div className="art-map__chips"><span className="is-on">동물병원</span><span>동물약국</span><span>미용</span><span>위탁</span><span>장묘</span></div>
        <div className="art-map__ground">
          <span className="map-art__road map-art__road--1" />
          <span className="map-art__road map-art__road--2" />
          <CatPin className="art-map__p art-map__p--1" />
          <CatPin className="art-map__p art-map__p--2" />
          <CatPin yellow className="art-map__p art-map__p--3" />
          <CatPin sel className="art-map__p art-map__p--4" />
          <span className="art-map__me">◎ 내 위치</span>
        </div>
        <div className="art-legend">
          <span><CatPin /> 동물병원</span>
          <span><CatPin yellow /> 고양이 친화병원</span>
          <span><CatPin sel /> 누른 병원</span>
        </div>
      </div>
    );
  if (tab === "price")
    return (
      <div className="art-price">
        <div className="art-price__tabs"><span>길찾기</span><span className="is-on">가격 조회</span></div>
        <table>
          <thead><tr><th>항목</th><th>A병원</th><th>B병원</th></tr></thead>
          <tbody>
            <tr><td>초진 진찰료</td><td>○○원</td><td>○○원</td></tr>
            <tr><td>종합백신</td><td>○○원</td><td>○○원</td></tr>
            <tr><td>혈액화학 검사</td><td>○○원</td><td>○○원</td></tr>
          </tbody>
        </table>
        <div className="art-price__bar"><span>2곳 선택</span><b>조회하기</b><b>비교하기</b></div>
      </div>
    );
  return (
    <div className="art-sos">
      <span className="art-sos__btn">🚨 응급 호출</span>
      <div className="art-sos__card">
        <span className="art-sos__label">가장 가까운 병원</span>
        <strong>○○동물메디컬센터</strong>
        <span className="art-sos__badge">24시</span>
        <p>1.2km · 서울 ○○구</p>
        <div className="art-sos__btns"><span>전화하기</span><span>길찾기 보기</span></div>
      </div>
    </div>
  );
}

/* ===== 노란 고양이 (고양이 친화병원) ===== */
export function CatFriendly({ stats }: { stats: ServiceStats | null }) {
  const n = stats && stats.cat_friendly > 0 ? stats.cat_friendly : null;
  // 전국 동물병원 중 친화병원 비율 (예: 86 / 5,498 → 1.6)
  const rare = n && stats && stats.hospitals > 0 ? ((n / stats.hospitals) * 100).toFixed(1) : null;
  return (
    <section id="cat-friendly" className="section section--sky cf">
      <div className="container cf__inner">
        <div className="cf__copy reveal">
          <span className="eyebrow">고양이 친화병원</span>
          <h2>지도에서 <span className="cf__yellow">노란 고양이</span>를 찾으세요</h2>
          <p className="cf__lead">{CAT_FRIENDLY.lead}</p>
          <ul className="cf__points">
            {CAT_FRIENDLY.points.map((p) => <li key={p}>{p}</li>)}
          </ul>
          <p className="cf__count">
            {n ? <>지금 냥집사 지도에 <strong>전국 {fmt(n)}곳</strong>의 고양이 친화병원이 노란 고양이로 표시돼 있어요.</> : "냥집사 지도에서 고양이 친화병원은 노란 고양이로 표시돼요."}
          </p>
          <Link className="btn btn--navy btn--lg" to={ROUTES.map}>우리 동네 노란 고양이 찾기</Link>
          <p className="muted small cf__note">{CAT_FRIENDLY.note}</p>
        </div>
        <div className="cf__art reveal" aria-hidden="true">
          <div className="cf__map">
            <span className="map-art__road map-art__road--1" />
            <span className="map-art__road map-art__road--2" />
            <CatPin className="cf__p cf__p--1" />
            <CatPin className="cf__p cf__p--2" />
            <CatPin className="cf__p cf__p--3" />
            <CatPin className="cf__p cf__p--4" />
            <CatPin yellow className="cf__p cf__p--yellow" />
            <div className="cf__bubble"><strong>○○동물병원</strong><span>고양이 친화병원</span></div>
          </div>
          <div className="art-legend">
            <span><CatPin /> 동물병원</span>
            <span><CatPin yellow /> 고양이 친화병원</span>
          </div>
        </div>
      </div>

      {/* 인증 패널: 엠블럼 | 희소성 한 줄 + 국제 기관 숫자 3개 + 기준 배지 */}
      <div className="container reveal">
        <article className="seal" aria-labelledby="seal-title">
          <div className="seal__emblem" aria-hidden="true">
            <svg className="seal__ring" viewBox="0 0 200 200">
              <defs>
                <path id="seal-ring-path" d="M100,100 m-82,0 a82,82 0 1,1 164,0 a82,82 0 1,1 -164,0" />
              </defs>
              <circle cx="100" cy="100" r="96" className="seal__ring-outer" />
              <circle cx="100" cy="100" r="68" className="seal__ring-inner" />
              <text><textPath href="#seal-ring-path" textLength="512" lengthAdjust="spacing">{CAT_FRIENDLY.why.ring}</textPath></text>
            </svg>
            <span className="seal__disc">
              <img src={asset("assets/cat-friendly-clinic-mark.webp")} alt="" width={300} height={201} loading="lazy" />
            </span>
          </div>
          <div className="seal__body">
            <p className="seal__kicker">{CAT_FRIENDLY.why.kicker}</p>
            <h3 id="seal-title" className="seal__title">
              {rare ? (
                <>
                  {CAT_FRIENDLY.why.rareLead} <em>{rare}%</em>
                  <br />
                  {CAT_FRIENDLY.why.rareTail}
                </>
              ) : (
                CAT_FRIENDLY.why.rareFallback
              )}
            </h3>
            <p className="seal__desc">{CAT_FRIENDLY.why.desc}</p>
            <dl className="seal__creds">
              {CAT_FRIENDLY.why.creds.map((c) => (
                <div key={c.label}>
                  <dt>{c.label}</dt>
                  <dd>{c.big}{c.unit && <small>{c.unit}</small>}</dd>
                </div>
              ))}
            </dl>
            <ul className="seal__badges">
              {CAT_FRIENDLY.why.badges.map((b) => <li key={b}>{b}</li>)}
            </ul>
          </div>
        </article>
        <p className="seal__fine">{CAT_FRIENDLY.why.fine}</p>
      </div>
    </section>
  );
}

/** 홈에 들어가는 묶음: 기능 사용법 → 노란 고양이. onAsk: 예시 질문을 상담창에 채워 여는 함수 (HomePage 의 HomeChat 과 연결) */
export function HomeGuideArea({ onAsk }: { onAsk(q: string): void }) {
  const stats = useServiceStats();
  return (
    <div className="home-guide-area">
      <UsageGuide onAsk={onAsk} />
      <CatFriendly stats={stats} />
    </div>
  );
}
