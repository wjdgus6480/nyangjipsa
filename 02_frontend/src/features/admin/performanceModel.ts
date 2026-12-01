// 성과 리포트 계산 (ContentPerformance.tsx). 서버가 준 발행 기록·누적 성과·클릭으로만 계산하고, 없는 값은 null (지어내지 않음).
//
// 성과 수치는 "그날까지의 누적값"으로 입력합니다 (인스타그램 인사이트 숫자 그대로).
// - D+1 / D+7 / D+30 = 발행일 + N일에 가까운 기록 (허용 오차 안에서). 아직 그날이 안 됐으면 "예정"
// - 기간(1·7·30일) 증가량 = 기간 끝 누적값 − 기간 시작 전날 누적값 (기간 안에 발행했으면 시작값 0)
import type { Publication, PublicationList, PublicationMetric, PublishChannel, PublishFormat } from "../../types/api";
import { daysBetween } from "./contentStudioHistory";

export type MetricKey = "views" | "reach" | "likes" | "comments" | "saves" | "shares" | "profile_visits";

export const METRIC_LABELS: Record<MetricKey, string> = {
  views: "조회",
  reach: "도달",
  likes: "좋아요",
  comments: "댓글",
  saves: "저장",
  shares: "공유",
  profile_visits: "프로필 방문",
};
export const METRIC_KEYS = Object.keys(METRIC_LABELS) as MetricKey[];

export const CHANNEL_LABELS: Record<PublishChannel, string> = { instagram: "인스타그램", blog: "네이버 블로그", homepage: "홈페이지", etc: "기타" };
export const FORMAT_OPTIONS: PublishFormat[] = ["카드뉴스", "릴스", "FAQ", "블로그", "기타"];

/** 채널에 올릴 수 있는 형식 (백엔드 admin_publish.rs format_fits 와 같음) */
export const CHANNEL_FORMATS: Record<PublishChannel, PublishFormat[]> = {
  instagram: ["카드뉴스", "릴스"],
  blog: ["블로그"],
  homepage: ["FAQ"],
  etc: FORMAT_OPTIONS,
};

/** 형식 → 기본 채널 (카드뉴스·릴스 = 인스타그램, 블로그 = 네이버 블로그, FAQ = 홈페이지) */
export function channelFor(format: PublishFormat): PublishChannel {
  return format === "블로그" ? "blog" : format === "FAQ" ? "homepage" : format === "기타" ? "etc" : "instagram";
}

/** 형식 화면 이름 */
export const formatName = (f: string) => (f === "블로그" ? "블로그 포스팅" : f);

/** 성과를 확인하는 날 (발행 후 N일)과 기록으로 인정하는 오차(일) */
export const CHECKPOINTS = [
  { day: 1, label: "1일", tolerance: 1 },
  { day: 7, label: "7일", tolerance: 2 },
  { day: 30, label: "30일", tolerance: 5 },
] as const;

export type PeriodKey = "1" | "7" | "30" | "all";
export const PERIODS: { value: PeriodKey; label: string }[] = [
  { value: "1", label: "오늘" },
  { value: "7", label: "최근 7일" },
  { value: "30", label: "최근 30일" },
  { value: "all", label: "전체" },
];

/** YYYY-MM-DD + n일 */
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** date 까지의 마지막 누적값 (그 지표를 적은 기록만). 없으면 null */
export function valueAt(metrics: PublicationMetric[], key: MetricKey, date: string): number | null {
  let v: number | null = null;
  for (const m of metrics) {
    if (m.measured_on > date) break;
    if (m[key] !== null) v = m[key];
  }
  return v;
}

export type CheckpointState = { kind: "value"; value: number; measuredOn: string } | { kind: "due"; date: string } | { kind: "upcoming"; date: string } | { kind: "missing" };

/** D+N 성과: 목표일 ± 오차 안의 기록 중 가장 가까운 것. 아직 안 왔으면 upcoming, 입력할 때면 due */
export function checkpoint(p: Publication, key: MetricKey, day: number, tolerance: number, today: string): CheckpointState {
  const target = addDays(p.published_on, day);
  let best: PublicationMetric | null = null;
  for (const m of p.metrics) {
    if (m[key] === null) continue;
    const gap = Math.abs(daysBetween(target, m.measured_on));
    if (gap <= tolerance && (!best || gap < Math.abs(daysBetween(target, best.measured_on)))) best = m;
  }
  if (best) return { kind: "value", value: best[key] as number, measuredOn: best.measured_on };
  if (today < target) return { kind: "upcoming", date: target };
  if (daysBetween(target, today) <= tolerance) return { kind: "due", date: target };
  return { kind: "missing" };
}

/** 오늘 성과를 적어야 하는 발행 기록 (D+1·7·30 중 오늘이 그 날이거나 오차 안인데 아직 기록 없음) */
export function dueToday(list: PublicationList): { pub: Publication; label: string }[] {
  const out: { pub: Publication; label: string }[] = [];
  list.items.forEach((p) => {
    for (const c of CHECKPOINTS) {
      const st = checkpoint(p, "views", c.day, c.tolerance, list.today);
      if (st.kind === "due") {
        out.push({ pub: p, label: `${c.label} 성과` });
        break;
      }
    }
  });
  return out;
}

/** 기간 시작일 (오늘 포함 N일). 전체면 null */
export function periodStart(period: PeriodKey, today: string): string | null {
  return period === "all" ? null : addDays(today, -(Number(period) - 1));
}

/** 기간 안 증가량 (그 지표 기록이 하나도 없으면 null) */
export function gainInPeriod(p: Publication, key: MetricKey, start: string | null, today: string): number | null {
  const end = valueAt(p.metrics, key, today);
  if (end === null) return null;
  if (!start || p.published_on >= start) return end;
  const before = valueAt(p.metrics, key, addDays(start, -1));
  return Math.max(0, end - (before ?? 0));
}

export interface PeriodSummary {
  published: number;
  views: number | null;
  saves: number | null;
  shares: number | null;
  profileVisits: number | null;
  clicks: number;
  /** 클릭 ÷ 조회 증가 (조회가 없으면 null) */
  clickRate: number | null;
}

const add = (a: number | null, b: number | null) => (b === null ? a : (a ?? 0) + b);

export function summarize(list: PublicationList, period: PeriodKey): PeriodSummary {
  const start = periodStart(period, list.today);
  let views: number | null = null;
  let saves: number | null = null;
  let shares: number | null = null;
  let profileVisits: number | null = null;
  list.items.forEach((p) => {
    views = add(views, gainInPeriod(p, "views", start, list.today));
    saves = add(saves, gainInPeriod(p, "saves", start, list.today));
    shares = add(shares, gainInPeriod(p, "shares", start, list.today));
    profileVisits = add(profileVisits, gainInPeriod(p, "profile_visits", start, list.today));
  });
  // 클릭 = 게시물 링크 + 채널 프로필 링크
  const clicks =
    period === "all"
      ? list.items.reduce((a, p) => a + p.clicks_total, 0) + (list.profile_links ?? []).reduce((a, l) => a + l.clicks_total, 0)
      : list.clicks_daily.filter((c) => !start || c.day >= start).reduce((a, c) => a + c.clicks, 0);
  const v = views as number | null;
  return {
    published: list.items.filter((p) => !start || p.published_on >= start).length,
    views: v,
    saves,
    shares,
    profileVisits,
    clicks,
    clickRate: v ? clicks / v : null,
  };
}

/** 날짜별 클릭·발행 수 (오늘 포함 최근 days 일, 오래된 날부터) */
export function dailySeries(list: PublicationList, days: number): { day: string; clicks: number; published: number }[] {
  return Array.from({ length: days }, (_, i) => {
    const day = addDays(list.today, i - days + 1);
    return {
      day,
      clicks: list.clicks_daily.filter((c) => c.day === day).reduce((a, c) => a + c.clicks, 0),
      published: list.items.filter((p) => p.published_on === day).length,
    };
  });
}

/** 형식별 성과: 발행 수, 7일 조회 평균(기록 있는 것만), 클릭 합계 → 다음 콘텐츠 정할 때 참고 */
export function byFormat(list: PublicationList): { format: string; count: number; avgViews7: number | null; measured: number; clicks: number }[] {
  const groups = new Map<string, Publication[]>();
  list.items.forEach((p) => groups.set(p.format, [...(groups.get(p.format) ?? []), p]));
  return [...groups.entries()]
    .map(([format, ps]) => {
      const v7 = ps.map((p) => checkpoint(p, "views", 7, 2, list.today)).flatMap((s) => (s.kind === "value" ? [s.value] : []));
      return {
        format,
        count: ps.length,
        avgViews7: v7.length ? Math.round(v7.reduce((a, b) => a + b, 0) / v7.length) : null,
        measured: v7.length,
        clicks: ps.reduce((a, p) => a + p.clicks_total, 0),
      };
    })
    .sort((a, b) => b.count - a.count);
}

/** 입력칸 글자 → 0 이상 정수 (빈칸 undefined, 잘못된 값 NaN) */
export function parseCount(s: string): number | undefined {
  const t = s.replace(/[,\s]/g, "");
  if (!t) return undefined;
  return /^\d+$/.test(t) ? Number(t) : Number.NaN;
}
