// 병원 관리 — 추후 확장. (설정 및 관리는 SettingsPage.tsx) 가짜 숫자 없이 "무엇이 들어올지" 만 안내합니다. (성장 분석은 GrowthPage.tsx)
import type { ReactNode } from "react";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";

function Placeholder({ title, desc, plans, note }: { title: string; desc: string; plans: string[]; note?: ReactNode }) {
  useDocumentTitle(`냥집사 ADMIN — ${title}`);
  return (
    <div className="adm-page">
      <header className="adm-head">
        <div>
          <h1>
            {title} <span className="adm-badge is-soon">준비 중</span>
          </h1>
          <p className="adm-head__sub">{desc}</p>
        </div>
      </header>
      <section className="adm-card adm-soon">
        <h2>들어올 기능</h2>
        <ul>
          {plans.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        {note && <p className="adm-foot">{note}</p>}
      </section>
    </div>
  );
}

export function HospitalsAdminPage() {
  return (
    <Placeholder
      title="병원 관리"
      desc="동물병원 데이터 운영 및 관리"
      plans={["병원 정보 조회 및 관리", "등록·수정·삭제", "지역별 병원 분포"]}
      note="병원·진료비 데이터는 팀 확인 없이 바꾸지 않습니다. 수정 기능은 기록(누가·언제)과 함께 추가할 예정이에요."
    />
  );
}
