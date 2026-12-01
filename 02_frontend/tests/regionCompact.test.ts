// 짧은 좌표 형식(.rc.json)을 되돌리면 원본 경계(.json)와 좌표·속성이 완전히 같은지 (모양이 안 바뀌는지)
import { describe, expect, it } from "vitest";
import { decodeRegions, type CompactRegions, type RegionCollection } from "../src/features/map/regions/regionCore";

const files = import.meta.glob<unknown>("../public/data/regions/**/*.json", { eager: true, import: "default" });

describe("경계 짧은 좌표 형식", () => {
  it("시도·시군구·읍면동 전부 원본과 같게 되돌아온다", () => {
    const originals = Object.keys(files).filter((k) => !k.endsWith(".rc.json") && !k.endsWith("meta.json"));
    expect(originals.length).toBe(2 + 256);
    for (const k of originals) {
      const original = files[k] as RegionCollection;
      const compact = files[k.replace(/\.json$/, ".rc.json")] as CompactRegions;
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
