import type { LatLon } from "./chatCore";
import type { RouteChatContext } from "../../types/api";

/** 지도에 표시할 장소 (병원 카드·가격 비교 행 공통) */
export interface FocusCard {
  lat: number | null;
  lon: number | null;
  name: string;
  address?: string | null;
  phone?: string | null;
  typeLabel?: string | null;
}

/**
 * 챗봇 ↔ 지도 연결 지점. 챗봇은 지도 내부를 모르고 이 두 함수만 씁니다. (기존 chatMapBridge)
 * - getCenter: 챗봇 검색 기준 위치. 지도가 아직 없으면 null → 챗봇이 위치를 물어봄
 * - focus: 병원 카드의 "지도에서 보기". rightInset = 지도 오른쪽을 가리는 채팅창 폭(px)
 * - getRoute: 지금 열어 둔 길찾기 요약 (없으면 null). 챗봇이 질문과 함께 보내 길 질문에 맞게 답함
 * - getArea: 지금 지도 화면의 지역 이름 (예: "부산광역시 부산진구 범천동"). Gemini 에는 보내지 않고 "지금 여기 어디야?" 서버 답변에만 씀
 */
export interface MapBridge {
  getCenter(): LatLon | null;
  focus(card: FocusCard, opts?: { rightInset?: number }): void;
  getRoute?(): RouteChatContext | null;
  getArea?(): string | null;
}
