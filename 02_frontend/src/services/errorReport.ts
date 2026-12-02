// 사용자 화면에서 난 오류를 서버(POST /api/client-errors)로 모아 관리자 "설정 및 관리"에서 볼 수 있게 함.
//
// 보내는 것: 오류 종류·메시지·발생 위치(파일)·스택·지금 페이지 경로(?쿼리 없이)·배포 버전
// 보내지 않는 것: 위치 좌표, 입력한 내용, 회원 정보, 주소의 ?쿼리·#해시 (서버에서도 한 번 더 지움)
// 한 페이지에서 최대 10건, 같은 오류는 한 번만 보냄. 운영 빌드에서만 켜짐.
import { CSRF_HEADER, buildUrl } from "./api/client";

export type ErrorKind = "error" | "promise" | "chunk";

export interface ErrorPayload {
  kind: ErrorKind;
  message: string;
  source?: string;
  stack?: string;
  path: string;
  release?: string;
}

const MAX_PER_PAGE = 10;
const CHUNK_PATTERN = /dynamically imported module|Importing a module script failed|Unable to preload CSS|error loading dynamically/i;

/** 오류 값 → 보낼 내용 (보낼 필요 없으면 null) */
export function toPayload(kind: "error" | "promise", value: unknown, source: string | undefined, path: string, release?: string): ErrorPayload | null {
  let message = "";
  let stack: string | undefined;
  if (value instanceof Error) {
    message = `${value.name}: ${value.message}`;
    stack = value.stack;
  } else if (typeof value === "string") {
    message = value;
  } else if (value && typeof value === "object" && "message" in value) {
    message = String((value as { message: unknown }).message);
  } else if (value !== undefined && value !== null) {
    message = String(value);
  }
  message = message.trim();
  if (!message) return null;
  const isChunk = CHUNK_PATTERN.test(message);
  return {
    kind: isChunk ? "chunk" : kind,
    message: message.slice(0, 300),
    source: source ? stripQuery(source).slice(0, 200) : undefined,
    stack: stack ? stack.slice(0, 3000) : undefined,
    path: stripQuery(path).slice(0, 120),
    release,
  };
}

export const stripQuery = (s: string) => s.replace(/[?#].*$/, "");

interface Deps {
  target?: Pick<Window, "addEventListener" | "removeEventListener">;
  send?: (p: ErrorPayload) => void;
  path?: () => string;
  release?: string;
}

/** 앱 시작 시 한 번 호출. 반환값은 정리 함수(테스트용) */
export function installErrorReporter({
  target = window,
  send = sendToServer,
  path = () => window.location.pathname,
  release = import.meta.env.VITE_RELEASE,
}: Deps = {}): () => void {
  const seen = new Set<string>();
  const report = (p: ErrorPayload | null) => {
    if (!p) return;
    const key = `${p.kind}|${p.message}|${p.source ?? ""}`;
    if (seen.has(key) || seen.size >= MAX_PER_PAGE) return;
    seen.add(key);
    try {
      send(p);
    } catch {
      /* 오류 보고가 또 오류를 내지 않게 */
    }
  };
  const onError = (e: Event) => {
    const ev = e as Partial<ErrorEvent>;
    // 그림·스크립트 같은 파일 불러오기 실패는 메시지·오류 값이 없음 (여기선 셈하지 않음)
    if (!ev.message && !ev.error) return;
    const source = ev.filename ? `${ev.filename}:${ev.lineno ?? 0}:${ev.colno ?? 0}` : undefined;
    report(toPayload("error", ev.error ?? ev.message, source, path(), release));
  };
  const onRejection = (e: Event) => {
    report(toPayload("promise", (e as PromiseRejectionEvent).reason, undefined, path(), release));
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}

function sendToServer(p: ErrorPayload) {
  void fetch(buildUrl("/api/client-errors"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...CSRF_HEADER },
    body: JSON.stringify(p),
    keepalive: true, // 오류 직후 페이지가 새로고침돼도 전송되게
    credentials: "omit", // 회원 쿠키를 보내지 않음 (누가 겪었는지는 모으지 않음)
  }).catch(() => {});
}
