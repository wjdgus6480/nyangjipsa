// 새 배포 후 예전 화면 파일을 못 불러오면 한 번만 새로고침하는지
import { describe, expect, it, vi } from "vitest";
import { RELOAD_GUARD_MS, installChunkReload, shouldReload } from "../src/app/chunkReload";

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const fire = (target: EventTarget) => {
  const e = new Event("vite:preloadError", { cancelable: true });
  target.dispatchEvent(e);
  return e;
};

describe("새 배포 후 화면 파일 불러오기 실패", () => {
  it("처음 실패하면 새로고침하고 오류는 막는다", () => {
    const target = new EventTarget() as unknown as Window;
    const reload = vi.fn();
    const off = installChunkReload({ target, storage: memoryStorage(), reload, now: () => 1_000_000 });
    const e = fire(target as unknown as EventTarget);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    off();
  });

  it("새로고침 직후 또 실패하면 반복하지 않고 원래 오류를 둔다", () => {
    const target = new EventTarget() as unknown as Window;
    const storage = memoryStorage();
    const reload = vi.fn();
    let t = 1_000_000;
    installChunkReload({ target, storage, reload, now: () => t });
    fire(target as unknown as EventTarget);
    t += 3_000;
    const second = fire(target as unknown as EventTarget);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second.defaultPrevented).toBe(false);
    // 충분히 지난 뒤(다음 배포 등)에는 다시 새로고침
    t += RELOAD_GUARD_MS;
    fire(target as unknown as EventTarget);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("저장소를 못 써도 새로고침은 한다", () => {
    const target = new EventTarget() as unknown as Window;
    const reload = vi.fn();
    const broken = { getItem: () => { throw new Error("막힘"); }, setItem: () => { throw new Error("막힘"); } };
    installChunkReload({ target, storage: broken, reload, now: () => 5 });
    fire(target as unknown as EventTarget);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("shouldReload: 기록이 없거나 오래됐으면 true", () => {
    expect(shouldReload(0, 100)).toBe(true);
    expect(shouldReload(100, 100 + RELOAD_GUARD_MS)).toBe(true);
    expect(shouldReload(100, 101)).toBe(false);
  });
});
