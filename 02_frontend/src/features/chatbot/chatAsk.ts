// 다른 화면(예: 지도 길찾기)에서 지도 위 챗봇을 열고 질문을 입력칸에 미리 채우기
// 보내기는 사용자가 직접 누름 (자동으로 AI 를 부르지 않음)
export const CHAT_ASK_EVENT = "nj:chat-ask";

export function askChatbot(text: string) {
  window.dispatchEvent(new CustomEvent<{ text: string }>(CHAT_ASK_EVENT, { detail: { text } }));
}
