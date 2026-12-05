import { describe, expect, it } from "vitest";
import { placeHint, type Rect } from "./hintPlace";

const inter = (a: Rect, b: Rect) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

describe("placeHint (B6: the Layers hint never covers a map control)", () => {
  // a 1150 x 840 map like the 1920 x 1040 default layout: Layers top right, zoom column right middle
  const rects: Record<string, Rect> = {
    layersBtn: { l: 1060, t: 10, r: 1140, b: 40 }, zoom: { l: 1102, t: 380, r: 1138, b: 500 },
    info: { l: 10, t: 10, r: 290, b: 110 }, follow: { l: 450, t: 10, r: 700, b: 34 }, mini: { l: 12, t: 640, r: 222, b: 828 },
  };
  it("sits under the Layers button when that is free", () => {
    const s = placeHint(1150, 840, 288, 150, rects)!;
    expect(s).not.toBeNull();
    expect(s.top).toBeGreaterThanOrEqual(48);
  });
  it("never intersects any control, also when the card is tall enough to reach the zoom column", () => {
    for (const h of [150, 300, 420, 600]) {
      const s = placeHint(1150, 840, 288, h, rects);
      if (!s) continue;
      const box = { l: s.left, t: s.top, r: s.left + 288, b: s.top + h };
      for (const r of Object.values(rects)) expect(inter(box, r)).toBe(false);
      expect(box.r).toBeLessThanOrEqual(1142);
      expect(box.b).toBeLessThanOrEqual(832);
    }
  });
  it("returns null (no card) when nothing fits", () => {
    expect(placeHint(300, 200, 288, 150, rects)).toBeNull();
    expect(placeHint(1150, 840, 288, 150, {})).toBeNull();
  });
});
