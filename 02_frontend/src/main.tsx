import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "./styles/tokens.css";
import "./styles/base.css";
import { App } from "./app/App";
import { startAnalytics } from "./services/analytics/analytics";
import { installChunkReload } from "./app/chunkReload";
import { installErrorReporter } from "./services/errorReport";

// 새 배포 직후 예전 화면에서 다른 페이지로 넘어갈 때 하얀 화면 대신 한 번 새로고침해 새 버전을 받음
installChunkReload();
// 화면 오류를 모아 관리자 "설정 및 관리"에서 확인 (운영 빌드에서만, 개인정보 없이)
if (import.meta.env.PROD) installErrorReporter();

// 분석: 모든 페이지에서 한 번 초기화 + 유입 utm 기억 (키가 없으면 아무것도 안 함)
startAnalytics();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
