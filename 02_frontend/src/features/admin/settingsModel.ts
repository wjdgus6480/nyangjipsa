// 설정 및 관리 — 화면 오류 모음에서 쓰는 이름표·시간 표시
import type { ClientErrorKind } from "../../types/api";

export const KIND_LABEL: Record<ClientErrorKind, string> = {
  error: "화면 오류",
  promise: "처리 안 된 오류",
  chunk: "화면 파일 불러오기 실패",
};

/** "3분 전", "2시간 전", "어제" … */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "방금";
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "어제" : `${d}일 전`;
}
