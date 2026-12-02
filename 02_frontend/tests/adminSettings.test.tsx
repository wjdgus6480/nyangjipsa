// 관리자 설정 및 관리: 화면 오류 모음 보기·해결 표시
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { SettingsAdminPage } from "../src/features/admin/SettingsPage";
import { ago } from "../src/features/admin/settingsModel";
import { mockFetch } from "./helpers/fetch";

const item = (over: Record<string, unknown> = {}) => ({
  id: 7,
  kind: "error",
  message: "TypeError: Cannot read properties of undefined (reading 'lat')",
  source: "https://nyangjipsa.vercel.app/assets/MapPage-AB.js:3:99",
  stack: "TypeError: Cannot read properties of undefined\n    at f (MapPage-AB.js:3:99)",
  last_path: "/map",
  last_browser: "Chrome · Android",
  release: "abc1234",
  count: 12,
  first_seen: new Date(Date.now() - 2 * 86400_000).toISOString(),
  last_seen: new Date(Date.now() - 5 * 60_000).toISOString(),
  resolved_at: null,
  ...over,
});

describe("설정 및 관리 — 화면 오류 모음", () => {
  it("해결 안 된 오류를 보여 주고, 골라서 해결로 표시한다", async () => {
    const { calls } = mockFetch((url, init) => {
      if (init?.method === "PATCH") return { json: { ok: true } };
      const status = url.searchParams.get("status");
      const items = status === "open" ? [item()] : [];
      return { json: { items, total: items.length, page: 1, page_size: 30, open: 1, last_24h: 1, keep_days: 30 } };
    });
    render(
      <MemoryRouter>
        <SettingsAdminPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/reading 'lat'/)).toBeInTheDocument();
    expect(screen.getByText("12회")).toBeInTheDocument();
    expect(screen.getByText("/map · Chrome · Android")).toBeInTheDocument();
    expect(screen.getAllByText("1종류", { selector: "b" })).toHaveLength(2); // 해결 안 된 오류·최근 24시간

    fireEvent.click(screen.getByRole("button", { name: /reading 'lat'/ }));
    expect(await screen.findByText("abc1234")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "해결로 표시" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH" && c.url === "/api/admin/client-errors/7")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ resolved: true });
  });

  it("오류가 없으면 안내 문구", async () => {
    mockFetch(() => ({ json: { items: [], total: 0, page: 1, page_size: 30, open: 0, last_24h: 0, keep_days: 30 } }));
    render(
      <MemoryRouter>
        <SettingsAdminPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/해결 안 된 오류가 없어요/)).toBeInTheDocument();
  });

  it("ago: 몇 분 전·몇 시간 전·어제", () => {
    const now = Date.parse("2026-12-02T12:00:00Z");
    expect(ago("2026-12-02T11:59:30Z", now)).toBe("방금");
    expect(ago("2026-12-02T11:30:00Z", now)).toBe("30분 전");
    expect(ago("2026-12-02T09:00:00Z", now)).toBe("3시간 전");
    expect(ago("2026-12-01T10:00:00Z", now)).toBe("어제");
    expect(ago("2026-11-28T12:00:00Z", now)).toBe("4일 전");
  });
});
