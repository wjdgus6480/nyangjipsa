// 경계 GeoJSON → 짧은 좌표 형식(.rc.json) 변환. 모양은 그대로(무손실)이고 파일만 작아짐
//
//   node tools/compact-regions.mjs [원본 폴더=tools/regions-src] [출력 폴더=public/data/regions]
//
// 원본(.json)은 화면에서 쓰지 않아 배포 폴더(public) 밖 tools/regions-src 에 둡니다. 출력(.rc.json)만 배포됩니다.
// 형식: { v:1, s:배율, f:[ [속성, 0|1(Polygon|MultiPolygon), 고리들] ] }
//   좌표 = 정수(경도·위도 × 배율). 고리마다 첫 점은 그대로, 다음 점부터는 앞 점과의 차이만 [dx,dy,dx,dy,...]
//   build-regions.mjs 의 precision(시도 0.0001 / 시군구 0.00005 / 읍면동 0.00001)에 맞춘 배율이라 되돌리면 원래 값과 같음
import fs from "node:fs";
import path from "node:path";

const srcDir = path.resolve(process.argv[2] || "tools/regions-src");
const outDir = path.resolve(process.argv[3] || "public/data/regions");
const SCALE = { sido: 10000, sigungu: 20000, emd: 100000 };

function encodeRing(ring, s) {
  const out = [];
  let px = 0, py = 0;
  for (const [x, y] of ring) {
    const ix = Math.round(x * s), iy = Math.round(y * s);
    if (ix / s !== x || iy / s !== y) throw new Error(`배율 ${s} 로 되돌릴 수 없는 좌표: ${x},${y}`);
    out.push(ix - px, iy - py);
    px = ix; py = iy;
  }
  return out;
}

/** rel: 원본 폴더 기준 경로 (예: "sido.json", "emd/11110.json") */
function compact(rel, s) {
  const file = path.join(srcDir, rel);
  const fc = JSON.parse(fs.readFileSync(file, "utf8"));
  const f = fc.features.map((ft) => {
    const g = ft.geometry;
    if (g.type === "Polygon") return [ft.properties, 0, g.coordinates.map((r) => encodeRing(r, s))];
    if (g.type === "MultiPolygon") return [ft.properties, 1, g.coordinates.map((p) => p.map((r) => encodeRing(r, s)))];
    throw new Error(`지원하지 않는 도형: ${g.type}`);
  });
  const outFile = path.join(outDir, rel.replace(/\.json$/, ".rc.json"));
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ v: 1, s, f }));
  return [fs.statSync(file).size, fs.statSync(outFile).size];
}

let before = 0, after = 0;
const add = ([a, b]) => { before += a; after += b; };
add(compact("sido.json", SCALE.sido));
add(compact("sigungu.json", SCALE.sigungu));
for (const f of fs.readdirSync(path.join(srcDir, "emd")).filter((n) => /^\d+\.json$/.test(n))) add(compact(path.join("emd", f), SCALE.emd));
console.log(`원본 ${Math.round(before / 1024)}KB → ${Math.round(after / 1024)}KB`);
