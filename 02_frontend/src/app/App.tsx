// 라우팅. 새 화면(회원가입·로그인·마이페이지·관리자)은 여기에 경로를 추가합니다.
// 첫 로딩을 줄이려고 무거운 화면(지도·챗봇·관리자)은 그 화면에 들어갈 때 따로 받습니다 (React.lazy).
// 첫 화면으로 자주 열리는 홈·로그인은 바로 보이도록 기본 파일에 두고, 랜딩(/intro)과
// 가끔 여는 회원 화면(가입·메일 인증·비밀번호 찾기·내 정보·탈퇴)은 들어갈 때 따로 받습니다.
import { lazy, Suspense, type ReactNode } from "react";
import { Route, Routes } from "react-router";
import { ROUTES } from "../services/config/site";
import { HomePage } from "../features/home/HomePage";

import { AuthProvider } from "../features/auth/AuthProvider";
import { LoginPage } from "../features/auth/LoginPage";

const SignupPage = lazy(() => import("../features/auth/SignupPage").then((m) => ({ default: m.SignupPage })));
const CheckEmailPage = lazy(() => import("../features/auth/CheckEmailPage").then((m) => ({ default: m.CheckEmailPage })));
const VerifyEmailPage = lazy(() => import("../features/auth/VerifyEmailPage").then((m) => ({ default: m.VerifyEmailPage })));
const ForgotPasswordPage = lazy(() => import("../features/auth/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import("../features/auth/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })));
const SocialCompletePage = lazy(() => import("../features/auth/SocialPages").then((m) => ({ default: m.SocialCompletePage })));
const SocialDonePage = lazy(() => import("../features/auth/SocialPages").then((m) => ({ default: m.SocialDonePage })));
const MyPage = lazy(() => import("../features/auth/AccountPages").then((m) => ({ default: m.MyPage })));
const WithdrawPage = lazy(() => import("../features/auth/AccountPages").then((m) => ({ default: m.WithdrawPage })));

// 랜딩(/intro)은 광고·공유로 처음 오는 사람용이라 홈 첫 로딩에서 빼고, 들어갈 때 받습니다
const LandingPage = lazy(() => import("../features/landing/LandingPage").then((m) => ({ default: m.LandingPage })));
const MapPage = lazy(() => import("../features/map/MapPage").then((m) => ({ default: m.MapPage })));
const QnaPage = lazy(() => import("../features/qna/QnaPage").then((m) => ({ default: m.QnaPage })));
const ChatPage = lazy(() => import("../features/chatbot/ChatPage").then((m) => ({ default: m.ChatPage })));
const AdminLayout = lazy(() => import("../features/admin/AdminLayout").then((m) => ({ default: m.AdminLayout })));
const DashboardPage = lazy(() => import("../features/admin/DashboardPage").then((m) => ({ default: m.DashboardPage })));
const GrowthPage = lazy(() => import("../features/admin/GrowthPage").then((m) => ({ default: m.GrowthPage })));
const MembersPage = lazy(() => import("../features/admin/MembersPage").then((m) => ({ default: m.MembersPage })));
const InquiriesPage = lazy(() => import("../features/admin/InquiriesPage").then((m) => ({ default: m.InquiriesPage })));
const ContentStudioPage = lazy(() => import("../features/admin/ContentStudioPage").then((m) => ({ default: m.ContentStudioPage })));
const HospitalsAdminPage = lazy(() => import("../features/admin/AdminPlaceholderPages").then((m) => ({ default: m.HospitalsAdminPage })));
const SettingsAdminPage = lazy(() => import("../features/admin/AdminPlaceholderPages").then((m) => ({ default: m.SettingsAdminPage })));

/** 따로 받는 화면을 불러오는 동안 보여 줄 짧은 안내 */
function Loading() {
  return (
    <p role="status" style={{ padding: "48px 16px", textAlign: "center", color: "#5b6b80" }}>
      불러오는 중…
    </p>
  );
}
const page = (node: ReactNode) => <Suspense fallback={<Loading />}>{node}</Suspense>;
import { LegacyRedirect } from "./routes/LegacyRedirect";
import { NotFound } from "./routes/NotFound";

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path={ROUTES.home} element={<HomePage />} />
        {/* 랜딩: 처음 온 사람(광고·공유 유입)용. 홈과 달리 메뉴 없이 이야기 순서 + 행동 하나 */}
        <Route path={ROUTES.landing} element={page(<LandingPage />)} />
        <Route path={ROUTES.map} element={page(<MapPage />)} />
        <Route path={ROUTES.chat} element={page(<ChatPage />)} />
        <Route path={ROUTES.qna} element={page(<QnaPage />)} />

        {/* 회원 (메일 링크·소셜 로그인 후 이동 주소는 백엔드와 같아야 함) */}
        <Route path={ROUTES.login} element={<LoginPage />} />
        <Route path={ROUTES.signup} element={page(<SignupPage />)} />
        <Route path={ROUTES.signupCheckEmail} element={page(<CheckEmailPage />)} />
        <Route path={ROUTES.verifyEmail} element={page(<VerifyEmailPage />)} />
        <Route path={ROUTES.forgotPassword} element={page(<ForgotPasswordPage />)} />
        <Route path={ROUTES.resetPassword} element={page(<ResetPasswordPage />)} />
        <Route path={ROUTES.socialComplete} element={page(<SocialCompletePage />)} />
        <Route path={ROUTES.socialDone} element={page(<SocialDonePage />)} />
        <Route path={ROUTES.me} element={page(<MyPage />)} />
        <Route path={ROUTES.withdraw} element={page(<WithdrawPage />)} />

        {/* 관리자 (role=admin 만. 서버도 /api/admin/* 에서 매 요청 확인) */}
        <Route path={ROUTES.admin} element={page(<AdminLayout />)}>
          <Route index element={page(<DashboardPage />)} />
          <Route path={ROUTES.adminGrowth} element={page(<GrowthPage />)} />
          <Route path={ROUTES.adminMembers} element={page(<MembersPage />)} />
          <Route path={ROUTES.adminInquiries} element={page(<InquiriesPage />)} />
          <Route path={ROUTES.adminContent} element={page(<ContentStudioPage />)} />
          <Route path={ROUTES.adminHospitals} element={page(<HospitalsAdminPage />)} />
          <Route path={ROUTES.adminSettings} element={page(<SettingsAdminPage />)} />
        </Route>

        {/* 기존 정적 화면 주소 호환 (북마크·공유 링크). 쿼리(?focus=…)는 그대로 넘김 */}
        <Route path="/home" element={<LegacyRedirect to={ROUTES.home} />} />
        <Route path="/home/index.html" element={<LegacyRedirect to={ROUTES.home} />} />
        <Route path="/map-poc" element={<LegacyRedirect to={ROUTES.map} />} />
        <Route path="/map-poc/index.html" element={<LegacyRedirect to={ROUTES.map} />} />
        <Route path="/map-poc/chat.html" element={<LegacyRedirect to={ROUTES.chat} />} />
        <Route path="/index.html" element={<LegacyRedirect to={ROUTES.home} />} />

        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthProvider>
  );
}
