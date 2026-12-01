// 콘텐츠 제작하기 — 관심도 TOP 5 에서 키워드를 골라 형식별 초안을 만듭니다 (GAS → NVIDIA, 5_냥집사콘텐츠 에 행 추가).
// 같은 1위 키워드만 계속 만들어지는 것을 막으려고, 관리자가 직접 키워드를 고르고 최근에 만든 초안 수를 함께 보여 줍니다.
import { useState } from "react";
import { CONTENT_FORMATS, formatLabel, type ContentCard } from "./contentStudioModel";
import { fmtRate, parseInterest } from "./contentStudioParse";

/** 한 번에 고를 수 있는 키워드 수 / 한 번 실행 AI 호출 한도 (GAS 설정 기본값) */
const MAX_PICK = 5;
const MAX_CALLS = 10;

export interface GenerateRequest {
  keywords: string[];
  formats: string[];
  force: boolean;
}

/** 작은 아이콘 (선 그림) */
export function Icon({ name }: { name: "spark" | "trash" | "restore" }) {
  const d = {
    spark: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z",
    trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6",
    restore: "M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4",
  }[name];
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function ContentGenerate({
  interestRows,
  cards,
  busy,
  onStart,
  onClose,
}: {
  /** 2_관심도분석 시트 (없으면 불러오는 중) */
  interestRows: string[][] | null;
  /** 지금 있는 초안 (키워드별 개수 표시용, 삭제 제외) */
  cards: ContentCard[];
  busy: boolean;
  onStart: (req: GenerateRequest) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [formats, setFormats] = useState<string[]>([...CONTENT_FORMATS]);
  const [force, setForce] = useState(false);

  const top = (parseInterest(interestRows ?? [])?.items ?? []).filter((k) => k.score !== null).slice(0, MAX_PICK);
  const draftsOf = (kw: string) => cards.filter((c) => c.keyword === kw).length;
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const calls = picked.length * formats.length;

  return (
    <section className="adm-gen" aria-label="콘텐츠 제작하기">
      <div className="adm-gen__head">
        <h2>
          <Icon name="spark" /> 콘텐츠 제작하기
        </h2>
        <button type="button" className="adm-linkbtn" onClick={onClose}>
          닫기
        </button>
      </div>
      {!interestRows ? (
        <p className="adm-muted">관심도 순위를 불러오는 중…</p>
      ) : top.length === 0 ? (
        <p className="adm-muted">관심도 분석 결과가 없어요. 먼저 [지금 분석하기]를 눌러 주세요.</p>
      ) : (
        <>
          <p className="adm-gen__step">1. 만들 키워드 (관심도 TOP {top.length}, 여러 개 고를 수 있어요)</p>
          <ul className="adm-gen__kws">
            {top.map((k) => {
              const n = draftsOf(k.keyword);
              const on = picked.includes(k.keyword);
              return (
                <li key={k.keyword}>
                  <label className={"adm-gen__kw" + (on ? " is-on" : "")}>
                    <input type="checkbox" checked={on} onChange={() => setPicked((p) => toggle(p, k.keyword))} />
                    <span className="adm-gen__rank">{k.rank}위</span>
                    <strong>{k.keyword}</strong>
                    <span className={`adm-risk is-${k.risk.toLowerCase()}`} title={k.risk === "B" ? "건강 정보: 근거자료 탭에 출처가 있어야 만들어져요" : undefined}>
                      {k.risk}등급
                    </span>
                    <small className="adm-muted">{fmtRate(k.growth)}</small>
                    <small className={n ? "adm-gen__made" : "adm-muted"}>{n ? `초안 ${n}건 있음` : "초안 없음"}</small>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="adm-gen__step">2. 형식</p>
          <div className="adm-gen__formats">
            {CONTENT_FORMATS.map((f) => (
              <label key={f} className={"adm-gen__fmt" + (formats.includes(f) ? " is-on" : "")}>
                <input type="checkbox" checked={formats.includes(f)} onChange={() => setFormats((p) => toggle(p, f))} />
                {formatLabel(f)}
              </label>
            ))}
          </div>
          <label className="adm-gen__force">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
            최근 30일 안에 만든 키워드·형식도 다시 만들기
          </label>
          <div className="adm-gen__foot">
            <p className={calls > MAX_CALLS ? "adm-warn" : "adm-muted"}>
              AI 호출 {calls}회{calls > MAX_CALLS ? ` — 한 번에 ${MAX_CALLS}회까지만 만들고 나머지는 건너뛰어요` : ""} · B등급은 근거자료가 있어야 만들어져요
            </p>
            <button
              type="button"
              className="adm-btn"
              disabled={busy || picked.length === 0 || formats.length === 0}
              onClick={() => onStart({ keywords: top.filter((k) => picked.includes(k.keyword)).map((k) => k.keyword), formats, force })}
            >
              {busy ? "만드는 중…" : `${picked.length}개 키워드로 만들기`}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
