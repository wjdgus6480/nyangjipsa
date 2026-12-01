// 경계 GeoJSON → 짧은 좌표 형식(.rc.json) 변환. 모양은 그대로(무손실)이고 파일만 작아짐
//
//   node tools/compact-regions.mjs public/data/regions
//
// 형식: { v:1, s:배율, f:[ [속성, 0|1(Polygon|MultiPolygon), 고리들] ] }
//   좌표 = 정수(경도·위도 × 배율). 고리마다 첫 점은 그대로, 다음 점부터는 앞 점과의 차이만 [dx,dy,dx,dy,...]
//   build-regions.mjs 의 precision(시도 0.0001 / 시군구 0.00005 / 읍면동 0.00001)에 맞춘 배율이라 되돌리면 원래 값과 같음
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] || "public/data/regions");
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

function compact(file, s) {
  const fc = JSON.parse(fs.readFileSync(file, "utf8"));
  const f = fc.features.map((ft) => {
    const g = ft.geometry;
    if (g.type === "Polygon") return [ft.properties, 0, g.coordinates.map((r) => encodeRing(r, s))];
    if (g.type === "MultiPolygon") return [ft.properties, 1, g.coordinates.map((p) => p.map((r) => encodeRing(r, s)))];
    throw new Error(`지원하지 않는 도형: ${g.type}`);
  });
  const outFile = file.replace(/\.json$/, ".rc.json");
  fs.writeFileSync(outFile, JSON.stringify({ v: 1, s, f }));
  return [fs.statSync(file).size, fs.statSync(outFile).size];
}

let before = 0, after = 0;
const add = ([a, b]) => { before += a; after += b; };
add(compact(path.join(dir, "sido.json"), SCALE.sido));
add(compact(path.join(dir, "sigungu.json"), SCALE.sigungu));
for (const f of fs.readdirSync(path.join(dir, "emd")).filter((n) => /^\d+\.json$/.test(n))) add(compact(path.join(dir, "emd", f), SCALE.emd));
console.log(`원본 ${Math.round(before / 1024)}KB → ${Math.round(after / 1024)}KB`);
