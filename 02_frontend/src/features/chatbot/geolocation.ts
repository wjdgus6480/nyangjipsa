import type { LatLon } from "./chatCore";

/** 위치 결과: 성공이면 좌표, 실패면 이유 (denied = 사용자가 거부, unavailable = 시간 초과·측정 실패·미지원) */
export type LocationResult = { ok: true; pos: LatLon } | { ok: false; reason: "denied" | "unavailable" };

/** 브라우저 위치 요청 (실패 이유 포함) */
export function getMyLocation(opts: PositionOptions): Promise<LocationResult> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ ok: false, reason: "unavailable" });
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ ok: true, pos: { lat: pos.coords.latitude, lon: pos.coords.longitude } }),
      (err) => resolve({ ok: false, reason: err?.code === 1 ? "denied" : "unavailable" }),
      opts,
    );
  });
}

/** 브라우저 위치 권한 요청. 실패·거부·미지원이면 null. 좌표는 서버의 병원 검색에만 쓰이고 AI 에는 전달되지 않습니다. */
export async function requestMyLocation(opts: PositionOptions = { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 }): Promise<LatLon | null> {
  const r = await getMyLocation(opts);
  return r.ok ? r.pos : null;
}

/**
 * 한 번 누르면 끝나도록 하는 위치 요청 (응급 호출용).
 * 모바일은 위치 권한을 처음 허용한 직후 GPS 첫 측정이 늦어 시간 초과가 나기 쉬워서,
 * 거부가 아니면 저정밀(기지국·와이파이) 위치로 한 번 더 자동으로 시도합니다.
 */
export async function requestLocationOnce(): Promise<LocationResult> {
  const first = await getMyLocation({ enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  if (first.ok || first.reason === "denied") return first;
  return getMyLocation({ enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
}
