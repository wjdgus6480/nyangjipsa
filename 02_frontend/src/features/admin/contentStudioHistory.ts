// 콘텐츠 스튜디오 분석 이력 비교 — 같은 탭의 "이전 분석"과 "지금 보는 분석"을 나란히 계산합니다.
// GAS 는 분석을 다시 돌리면 시트를 덮어쓰므로, 이전 결과는 백엔드가 저장한 이력(스냅샷)에서 가져옵니다.
import type { SheetSnapshot } from "../../types/api";
import { parseInterest, parseKeywords, parseTrend } from "./contentStudioParse";

type Rows = string[][];

/** 이력 날짜 표시: 분석 기간이 있으면 "11/26 분석 (09/04~11/26)", 없으면 저장한 날 */
export function snapshotLabel(s: SheetSnapshot): string {
  const md = (ymd: string) => `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}`;
  if (s.period_end) return `${s.period_end} 분석` + (s.period_start ? ` (${md(s.period_start)}~${md(s.period_end)})` : "");
  return `${kstDate(s.captured_at)} 저장`;
}

/** UTC ISO → 한국 날짜 YYYY-MM-DD */
export function kstDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 두 날짜(YYYY-MM-DD) 사이 일 수 (b - a) */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** 분석이 오래됐는지: 분석 기간 끝(없으면 저장일)이 오늘보다 8일 넘게 지났으면 일수, 아니면 null */
export function staleDays(s: SheetSnapshot | null | undefined, today: string): number | null {
  if (!s) return null;
  const end = s.period_end ?? kstDate(s.captured_at);
  const d = daysBetween(end, today);
  return d > 8 ? d : null;
}

/* ---------------- 관심도: 순위 변동 ---------------- */

export interface RankChange {
  keyword: string;
  rank: number | null;
  prevRank: number | null;
  /** 양수 = 순위 상승 (숫자가 작아짐) */
  move: number | null;
  score: number | null;
  prevScore: number | null;
  /** 이번에 처음 순위에 들어옴 / 이번에 순위에서 빠짐 */
  isNew: boolean;
  dropped: boolean;
  selected: boolean;
  wasSelected: boolean;
}

/** 점수가 있는 키워드끼리 순위 비교 (검색이 적어 순위에서 빠진 키워드는 rank null) */
export function compareInterest(prev: Rows, cur: Rows): RankChange[] {
  const a = parseInterest(prev)?.items ?? [];
  const b = parseInterest(cur)?.items ?? [];
  const ranked = (items: typeof a) => new Map(items.filter((x) => x.score !== null).map((x) => [x.keyword, x]));
  const pa = ranked(a);
  const pb = ranked(b);
  const sel = (items: typeof a) => new Set(items.filter((x) => x.selected).map((x) => x.keyword));
  const sa = sel(a);
  const sb = sel(b);
  const keys = [...new Set([...pb.keys(), ...pa.keys()])];
  return keys
    .map((k) => {
      const x = pb.get(k);
      const y = pa.get(k);
      return {
        keyword: k,
        rank: x?.rank ?? null,
        prevRank: y?.rank ?? null,
        move: x && y ? y.rank - x.rank : null,
        score: x?.score ?? null,
        prevScore: y?.score ?? null,
        isNew: !!x && !y,
        dropped: !x && !!y,
        selected: sb.has(k),
        wasSelected: sa.has(k),
      };
    })
    .sort((p, q) => (p.rank ?? 999) - (q.rank ?? 999) || (p.prevRank ?? 999) - (q.prevRank ?? 999));
}

/* ---------------- 키워드 조사: 추가·삭제 ---------------- */

export function compareKeywords(prev: Rows, cur: Rows): { added: string[]; removed: string[]; useChanged: string[] } {
  const a = new Map(parseKeywords(prev).map((k) => [k.keyword, k]));
  const b = new Map(parseKeywords(cur).map((k) => [k.keyword, k]));
  return {
    added: [...b.keys()].filter((k) => !a.has(k)),
    removed: [...a.keys()].filter((k) => !b.has(k)),
    useChanged: [...b.values()].filter((k) => a.has(k.keyword) && a.get(k.keyword)!.use !== k.use).map((k) => `${k.keyword} (${k.use ? "사용" : "사용 안 함"})`),
  };
}

/* ---------------- 검색 트렌드: 이전·이후 ---------------- */

export interface TrendChange {
  keyword: string;
  prevGrowth: number | null;
  growth: number | null;
  prevJudge: string;
  judge: string;
}

export function compareTrend(prev: Rows, cur: Rows): TrendChange[] {
  const a = new Map((parseTrend(prev)?.summary ?? []).map((s) => [s.keyword, s]));
  const b = parseTrend(cur)?.summary ?? [];
  const out: TrendChange[] = b.map((s) => ({
    keyword: s.keyword,
    prevGrowth: a.get(s.keyword)?.growth ?? null,
    growth: s.growth,
    prevJudge: a.get(s.keyword)?.judge ?? "",
    judge: s.judge,
  }));
  a.forEach((s, k) => {
    if (!b.some((x) => x.keyword === k)) out.push({ keyword: k, prevGrowth: s.growth, growth: null, prevJudge: s.judge, judge: "" });
  });
  return out;
}

/**
 * 두 분석의 주간 추이를 합쳐 더 긴 흐름으로 (같은 주는 최신 분석 값).
 * 데이터랩 상대지수는 "요청 안의 최대값 = 100" 이라 분석마다 기준이 달라질 수 있어, 화면에서 이 점을 함께 알립니다.
 */
export function mergeTrendWeeks(prev: Rows, cur: Rows): { weeks: string[]; series: { keyword: string; values: (number | null)[]; fromPrev: boolean[] }[] } {
  const a = parseTrend(prev);
  const b = parseTrend(cur);
  if (!b) return { weeks: [], series: [] };
  const weeks = [...new Set([...(a?.weeks ?? []), ...b.weeks])].sort((x, y) => sortWeek(x, y, b.weeks));
  const series = b.series.map((s) => {
    const p = a?.series.find((x) => x.keyword === s.keyword);
    const values: (number | null)[] = [];
    const fromPrev: boolean[] = [];
    weeks.forEach((w) => {
      const i = b.weeks.indexOf(w);
      if (i >= 0) {
        values.push(s.values[i] ?? null);
        fromPrev.push(false);
      } else {
        const j = a ? a.weeks.indexOf(w) : -1;
        values.push(j >= 0 && p ? (p.values[j] ?? null) : null);
        fromPrev.push(true);
      }
    });
    return { keyword: s.keyword, values, fromPrev };
  });
  return { weeks, series };
}

/** "MM/DD주" 정렬. 최신 분석의 마지막 주보다 달이 크면(예: 12월 → 1월 넘어감) 작년으로 봄 */
function sortWeek(x: string, y: string, latest: string[]): number {
  const last = latest[latest.length - 1] ?? "12/31주";
  const lastMonth = Number(last.slice(0, 2));
  const key = (w: string) => {
    const m = Number(w.slice(0, 2));
    const d = Number(w.slice(3, 5));
    const year = m > lastMonth + 1 ? -1 : 0;
    return year * 10000 + m * 100 + d;
  };
  return key(x) - key(y);
}
