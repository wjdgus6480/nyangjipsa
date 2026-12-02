// 화면 오류 보고: 보낼 내용 정리, 같은 오류 한 번만, 한 페이지 최대 10건
import { describe, expect, it, vi } from "vitest";
import { installErrorReporter, toPayload, type ErrorPayload } from "../src/services/errorReport";

function setup() {
  const target = new EventTarget() as unknown as Window;
  const sent: ErrorPayload[] = [];
  const off = installErrorReporter({ target, send: (p) => sent.push(p), path: () => "/map?focus=37.5,127.0#x", release: "abc1234" });
  const fireError = (error: unknown, filename = "https://s/assets/MapPage-AB.js?v=1") => {
    const e = new Event("error") as Event & Record<string, unknown>;
    Object.assign(e, { message: error instanceof Error ? error.message : String(error), error, filename, lineno: 3, colno: 9 });
    (target as unknown as EventTarget).dispatchEvent(e);
  };
  const fireRejection = (reason: unknown) => {
    const e = new Event("unhandledrejection") as Event & Record<string, unknown>;
    e.reason = reason;
    (target as unknown as EventTarget).dispatchEvent(e);
  };
  return { sent, off, fireError, fireRejection };
}

describe("화면 오류 보고", () => {
  it("오류를 정리해서 보낸다 (주소의 쿼리는 빼고)", () => {
    const { sent, fireError } = setup();
    fireError(new TypeError("x is undefined"));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: "error", message: "TypeError: x is undefined", path: "/map", release: "abc1234" });
    expect(sent[0].source).toBe("https://s/assets/MapPage-AB.js");
  });

  it("같은 오류는 한 번만, 한 페이지에 최대 10건", () => {
    const { sent, fireError } = setup();
    fireError(new Error("same"));
    fireError(new Error("same"));
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 20; i++) fireError(new Error(`e${i}`));
    expect(sent).toHaveLength(10);
  });

  it("처리 안 된 비동기 오류와 화면 파일 불러오기 실패를 구분한다", () => {
    const { sent, fireRejection } = setup();
    fireRejection(new Error("network down"));
    fireRejection(new TypeError("Failed to fetch dynamically imported module: https://s/assets/MapPage-AB.js"));
    expect(sent.map((p) => p.kind)).toEqual(["promise", "chunk"]);
  });

  it("빈 오류는 보내지 않고, 보내기가 실패해도 화면에 영향 없다", () => {
    expect(toPayload("promise", undefined, undefined, "/")).toBeNull();
    const target = new EventTarget() as unknown as Window;
    const send = vi.fn(() => {
      throw new Error("offline");
    });
    installErrorReporter({ target, send, path: () => "/" });
    const e = new Event("unhandledrejection") as Event & Record<string, unknown>;
    e.reason = "boom";
    expect(() => (target as unknown as EventTarget).dispatchEvent(e)).not.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
