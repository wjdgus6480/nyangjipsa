// 짧은 좌표 형식(.rc.json)을 되돌리면 원본 경계(.json)와 좌표·속성이 완전히 같은지 (모양이 안 바뀌는지)
// 원본: tools/regions-src (배포 안 함) / 짧은 형식: public/data/regions (배포됨)
import { describe, expect, it } from "vitest";
import { decodeRegions, type CompactRegions, type RegionCollection } from "../src/features/map/regions/regionCore";

const originalsByPath = import.meta.glob<unknown>("../tools/regions-src/**/*.json", { eager: true, import: "default" });
const compactByPath = import.meta.glob<unknown>("../public/data/regions/**/*.rc.json", { eager: true, import: "default" });
const rel = (k: string) => k.replace(/^\.\.\/(tools\/regions-src|public\/data\/regions)\//, "").replace(/\.rc\.json$/, ".json");
const compacts = new Map(Object.entries(compactByPath).map(([k, v]) => [rel(k), v]));

describe("경계 짧은 좌표 형식", () => {
  it("배포 폴더에는 원본 .json 이 없다 (짧은 형식만 배포)", () => {
    const leaked = Object.keys(import.meta.glob("../public/data/regions/**/*.json")).filter((k) => !k.endsWith(".rc.json"));
    expect(leaked).toEqual([]);
  });

  it("시도·시군구·읍면동 전부 원본과 같게 되돌아온다", () => {
    const originals = Object.keys(originalsByPath).filter((k) => !k.endsWith("meta.json"));
    expect(originals.length).toBe(2 + 256);
    for (const k of originals) {
      const original = originalsByPath[k] as RegionCollection;
      const compact = compacts.get(rel(k)) as CompactRegions;
      expect(compact, k).toBeTruthy();
      const decoded = decodeRegions(compact);
      expect(decoded.features.length, k).toBe(original.features.length);
      decoded.features.forEach((ft, i) => {
        expect(ft.properties, k).toEqual(original.features[i].properties);
        expect(ft.geometry, k).toEqual(original.features[i].geometry);
      });
    }
  });
});
