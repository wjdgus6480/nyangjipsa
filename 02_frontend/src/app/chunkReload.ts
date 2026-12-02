// 새 버전이 배포된 뒤 예전 화면에서 다른 페이지로 넘어가면, 예전 화면 파일(이름에 해시가 붙은 js)이
// 서버에서 사라져 불러오기에 실패하고 화면이 하얗게 비는 문제를 막음.
// Vite 는 이때 window 에 "vite:preloadError" 를 보냄 → 페이지를 한 번만 새로고침해 새 버전을 받음.
// 새로고침한 지 얼마 안 돼 또 실패하면(진짜 네트워크 오류 등) 반복하지 않고 원래 오류를 그대로 둠.

const KEY = "nj:chunk-reload-at";
/** 이 시간 안에 다시 실패하면 새로고침을 반복하지 않음 */
export const RELOAD_GUARD_MS = 10_000;

export function shouldReload(lastReloadAt: number, now: number): boolean {
  return !(lastReloadAt > 0 && now - lastReloadAt < RELOAD_GUARD_MS);
}

interface Deps {
  target?: Pick<Window, "addEventListener" | "removeEventListener">;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  reload?: () => void;
  now?: () => number;
}

/** 앱 시작 시 한 번 호출. 반환값은 정리 함수(테스트용) */
export function installChunkReload({
  target = window,
  storage = safeSession(),
  reload = () => window.location.reload(),
  now = Date.now,
}: Deps = {}): () => void {
  const onError = (e: Event) => {
    let last = 0;
    try {
      last = Number(storage?.getItem(KEY)) || 0;
    } catch {
      /* 저장소를 못 쓰면 0 으로 봄 */
    }
    const t = now();
    if (!shouldReload(last, t)) return; // 방금 새로고침했는데 또 실패 → 원래 오류대로
    try {
      storage?.setItem(KEY, String(t));
    } catch {
      /* 저장 못 해도 새로고침은 진행 */
    }
    e.preventDefault(); // 오류를 던지지 않게 하고 바로 새 버전으로
    reload();
  };
  target.addEventListener("vite:preloadError", onError);
  return () => target.removeEventListener("vite:preloadError", onError);
}

function safeSession(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
