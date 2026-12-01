// 관리자 화면 구역 ON/OFF 상태 (adminUi.tsx SectionSwitches 와 함께 씀)
import { useState } from "react";

/**
 * 화면 구역 ON/OFF (관리자가 보고 싶은 것만). 고른 값은 이 브라우저에 기억합니다 (localStorage, 실패해도 기본값으로 동작).
 */
export function useSections<K extends string>(storageKey: string, defaults: Record<K, boolean>): [Record<K, boolean>, (k: K) => void] {
  const [on, setOn] = useState<Record<K, boolean>>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey) || "null") as Partial<Record<K, boolean>> | null;
      return { ...defaults, ...(saved && typeof saved === "object" ? saved : {}) };
    } catch {
      return defaults;
    }
  });
  const toggle = (k: K) =>
    setOn((prev) => {
      const next = { ...prev, [k]: !prev[k] };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* 저장 못 해도 이번 화면에서는 동작 */
      }
      return next;
    });
  return [on, toggle];
}
