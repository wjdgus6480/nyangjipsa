// 서비스 숫자 (GET /api/stats: 병원·친화병원·24시 병원 수, 진료비 항목 수, 데이터 기준 시각)
// 실패하면 null → 화면은 숫자 없이 문구만 보여 줌
import { useEffect, useState } from "react";
import { getStats } from "../../services/api/endpoints";
import type { ServiceStats } from "../../types/api";

export function useServiceStats() {
  const [stats, setStats] = useState<ServiceStats | null>(null);
  useEffect(() => {
    const c = new AbortController();
    getStats(c.signal)
      // 응답 모양이 다르면(서버 오류 페이지 등) 숫자 없이 문구만 보여 줌
      .then((s) => setStats(typeof s?.hospitals === "number" && typeof s.cat_friendly === "number" ? s : null))
      .catch(() => {});
    return () => c.abort();
  }, []);
  return stats;
}
