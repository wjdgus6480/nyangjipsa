// 크기 예산 자동 점검 (npm run check 마지막 단계, vite build 뒤에 실행)
//   1) public 의 그림·영상 파일 하나하나가 너무 크지 않은지
//   2) 첫 화면에서 받는 코드(js·css, 압축 전송 기준)가 너무 커지지 않았는지
// 넘으면 이유와 함께 실패합니다. 예산을 늘려야 하면 아래 숫자를 바꾸고 PR 에 이유를 적어 주세요.
//
//   node tools/check-budgets.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KB = 1024;

const BUDGET = {
  imageKB: 250, // 그림 한 장 (png·jpg·webp·gif·svg·avif)
  videoKB: 3 * KB, // 영상 한 개 (mp4·webm)
  initialJsKB: 125, // 첫 화면 js 합계 (gzip)
  initialCssKB: 15, // 첫 화면 css 합계 (gzip)
};

const problems = [];
const kb = (n) => Math.round((n / KB) * 10) / 10;

// ---------- 1) 그림·영상 ----------
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}
let biggest = { file: "", size: 0 };
for (const file of walk(path.join(root, "public"))) {
  const ext = path.extname(file).toLowerCase();
  const isImage = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif"].includes(ext);
  const isVideo = [".mp4", ".webm"].includes(ext);
  if (!isImage && !isVideo) continue;
  const size = fs.statSync(file).size;
  const rel = path.relative(root, file).replaceAll("\\", "/");
  const limit = (isImage ? BUDGET.imageKB : BUDGET.videoKB) * KB;
  if (isImage && size > biggest.size) biggest = { file: rel, size };
  if (size > limit) problems.push(`${rel}: ${kb(size)}KB (한도 ${kb(limit)}KB) — 압축하거나 WebP 로 바꿔 주세요`);
}

// ---------- 2) 첫 화면 코드 ----------
const dist = path.join(root, "dist");
const html = fs.existsSync(path.join(dist, "index.html")) ? fs.readFileSync(path.join(dist, "index.html"), "utf8") : null;
let js = 0, css = 0;
if (!html) {
  problems.push("dist/index.html 이 없습니다 — vite build 뒤에 실행해 주세요");
} else {
  const refs = new Set();
  for (const m of html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)) refs.add(m[1]);
  for (const ref of refs) {
    const f = path.join(dist, ref);
    if (!fs.existsSync(f)) continue;
    const gz = zlib.gzipSync(fs.readFileSync(f), { level: 9 }).length;
    if (ref.endsWith(".js")) js += gz; else css += gz;
  }
  if (js > BUDGET.initialJsKB * KB) problems.push(`첫 화면 js ${kb(js)}KB (한도 ${BUDGET.initialJsKB}KB) — 무거운 라이브러리는 import() 로 나중에 불러와 주세요`);
  if (css > BUDGET.initialCssKB * KB) problems.push(`첫 화면 css ${kb(css)}KB (한도 ${BUDGET.initialCssKB}KB)`);
}

console.log(`크기 점검: 첫 화면 js ${kb(js)}/${BUDGET.initialJsKB}KB · css ${kb(css)}/${BUDGET.initialCssKB}KB (gzip) · 가장 큰 그림 ${biggest.file} ${kb(biggest.size)}/${BUDGET.imageKB}KB`);
if (problems.length) {
  console.error("\n크기 예산을 넘었습니다:\n- " + problems.join("\n- "));
  process.exit(1);
}
