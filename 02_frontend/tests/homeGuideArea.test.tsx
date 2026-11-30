// 홈 안내 영역(HomeGuideArea): 기능 사용법 탭 · 노란 고양이(고양이 친화병원) · 인증 패널
import { describe, expect, test } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { App } from "../src/app/App";
import { mockFetch } from "./helpers/fetch";

const STATS = { hospitals: 5498, cat_friendly: 86, open_24h: 190, regions: 17, fee_items: 17, data_updated_at: "2026-11-24T11:45:57+09:00" };

const renderHome = () =>
  render(
    <MemoryRouter initialEntries={["/"]}>
      <App />
    </MemoryRouter>,
  );

describe("홈 안내 영역", () => {
  test("히어로 → 기능 사용법 → 노란 고양이 → 병원 찾기(원래 CTA) 순서", () => {
    const { container } = renderHome();
    // 떠 있는 상담창(#chat)은 화면 흐름과 별개라 뺌
    const ids = [...container.querySelectorAll("main section")].map((s) => s.id).filter((id) => id && id !== "chat");
    expect(ids).toEqual(["hero", "usage", "cat-friendly", "hospital-cta"]);
    expect(screen.getByRole("heading", { level: 2, name: "처음 쓰기 전에 알아 두면 편해요" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "지도에서 노란 고양이를 찾으세요" })).toBeInTheDocument();
    expect(screen.queryByText(/황금/)).toBeNull();
  });

  test("기능 사용법 탭: 탭을 누르면 그 기능 설명만 보이고, 지도·진료비 탭은 /map 으로", () => {
    renderHome();
    const tabs = within(screen.getByRole("tablist", { name: "기능 사용법" }));
    expect(tabs.getByRole("tab", { name: "AI 건강 상담" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(tabs.getByRole("tab", { name: "병원 지도" }));
    expect(tabs.getByRole("tab", { name: "병원 지도" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("노란 고양이는 고양이 친화병원");
    expect(screen.getByRole("link", { name: "병원 지도 열기" })).toHaveAttribute("href", "/map");
    fireEvent.click(tabs.getByRole("tab", { name: "진료비 비교" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("최대 4곳");
    expect(screen.getByRole("link", { name: "진료비 비교하러 가기" })).toHaveAttribute("href", "/map");
    fireEvent.click(tabs.getByRole("tab", { name: "응급 호출" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("이름을 기준으로 추정");
  });

  test("예시 질문을 누르면 떠 있는 상담창이 열리고 입력칸에 채워짐", () => {
    renderHome();
    fireEvent.click(screen.getByRole("button", { name: "어제부터 밥을 잘 안 먹어요" }));
    expect(document.querySelector(".chat-float")).toHaveClass("is-open");
    expect(document.querySelector<HTMLInputElement>("#chat input")!.value).toBe("어제부터 밥을 잘 안 먹어요");
  });

  test("노란 고양이: 지도로 가는 버튼, 인증 패널은 서비스 숫자로 희소성 비율을 계산", async () => {
    mockFetch((url) => (String(url).includes("/api/stats") ? { status: 200, json: STATS } : { status: 401, json: { error: "unauthorized" } }));
    renderHome();
    expect(screen.getByRole("link", { name: "우리 동네 노란 고양이 찾기" })).toHaveAttribute("href", "/map");
    expect(document.querySelector(".seal__disc img")).toHaveAttribute("src", expect.stringContaining("cat-friendly-clinic-mark.webp"));
    await waitFor(() => expect(screen.getByRole("heading", { level: 3, name: /전국 동물병원의 단 1\.6%/ })).toBeInTheDocument());
    expect(screen.getByText(/전국 86곳/)).toBeInTheDocument();
  });

  test("서비스 숫자를 못 받으면 숫자 없이 문구만", () => {
    mockFetch(() => ({ status: 500, json: {} }));
    renderHome();
    expect(screen.getByRole("heading", { level: 3, name: "전국 동물병원 중 극소수만 받은 국제 인증" })).toBeInTheDocument();
  });
});
