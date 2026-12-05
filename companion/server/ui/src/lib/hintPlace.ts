// Where the map's first-run "Layers" hint card may sit (B6): next to the Layers button, but never on any of
// the map's own controls / overlays (map.overlayRects(), web/MAP-API.md) and inside the map container.
// Pure (unit-tested in hintPlace.test.ts).

export interface Rect { l: number; t: number; r: number; b: number }
export interface Spot { left: number; top: number }

const GAP = 8;      // distance from the Layers button and from the container edge
const CLEAR = 4;    // minimum free space around every control

function hits(a: Rect, b: Rect, pad = CLEAR) {
  return a.l < b.r + pad && a.r > b.l - pad && a.t < b.b + pad && a.b > b.t - pad;
}

/** the first candidate spot (left/top in container px) where a w x h card covers no overlay rect, or null */
export function placeHint(W: number, H: number, w: number, h: number, rects: Record<string, Rect | undefined>): Spot | null {
  const btn = rects.layersBtn;
  if (!btn || !(w > 0) || !(h > 0)) return null;
  const all = Object.values(rects).filter((r): r is Rect => !!r && r.r > r.l && r.b > r.t);
  const zoom = rects.zoom, info = rects.info, follow = rects.follow;
  const cands: Spot[] = [
    { left: btn.r - w, top: btn.b + GAP },                                     // under the button, right-aligned
    { left: Math.min(btn.r, (zoom ? zoom.l : W) - GAP) - w, top: btn.b + GAP }, // under it, clear of the zoom column
    { left: btn.l - GAP - w, top: btn.t },                                      // left of the button
    { left: (zoom ? zoom.l : W) - GAP - w, top: (zoom ? zoom.t : btn.b + GAP) }, // left of the zoom column
    { left: info ? info.l : GAP, top: Math.max(info ? info.b : 0, follow ? follow.b : 0) + GAP }, // under the info box
  ];
  for (const c of cands) {
    const box = { l: c.left, t: c.top, r: c.left + w, b: c.top + h };
    if (box.l < GAP || box.t < GAP || box.r > W - GAP || box.b > H - GAP) continue;
    if (all.some((r) => hits(box, r))) continue;
    return { left: Math.round(c.left), top: Math.round(c.top) };
  }
  return null;
}
