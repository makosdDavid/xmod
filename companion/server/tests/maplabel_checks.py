"""Map label checks for the redesign-plan bugs B3 (labels on each other / on the map's overlays) and B7
(truncated banner, info line and route label; edge indicator) on a REAL shell build.

Build-independent on purpose: what the map draws is observed from outside - every canvas text of one
frame (a fillText recorder, tight boxes), the overlay rectangles (overlayRects, public API) and the DOM of
the banner / info line - so the same checks are red on a build with the bugs and green on a fixed one.
Only the edge-indicator checks need the new feature itself (edgeHits).

Called by smoke_shell.py (suite "maplabels"); panel sizes 1900x950 / 940x510 / 480x360, en + hu,
sector + galaxy view, simulator (dense sector) or a replayed live snapshot.
"""
from __future__ import annotations

import asyncio
import json

MAP = "window.__x4map"
SIZES = [(1900, 950), (940, 510), (480, 360)]

HELPERS = r"""(() => {
  const X = (a, c, e = 0.5) => a[0] < c[2] - e && a[2] > c[0] + e && a[1] < c[3] - e && a[3] > c[1] + e;
  const IN = (a, c, e = 1) => a[0] >= c[0] - e && a[2] <= c[2] + e && a[1] >= c[1] - e && a[3] <= c[3] + e;
  const L = window.__lbl = { X, IN };
  // every text drawn on the map canvas in one frame (shadow copies removed), tight boxes
  L.texts = () => {
    const m = window.__x4map, P = CanvasRenderingContext2D.prototype, orig = P.fillText, out = [];
    P.fillText = function (str, x, y) {
      if (this.canvas === m.canvas) { const mt = this.measureText(str); out.push({ s: String(str), x, y, b: [x, y - mt.actualBoundingBoxAscent, x + mt.width, y + mt.actualBoundingBoxDescent] }); }
      return orig.apply(this, arguments);
    };
    try { m.dirty = true; m.frame(performance.now()); } finally { P.fillText = orig; }
    return out.filter((t) => !out.some((u) => u !== t && u.s === t.s && Math.abs(u.x + 1 - t.x) < 0.01 && Math.abs(u.y + 1 - t.y) < 0.01));
  };
  // cut at the canvas edge / on an overlay / on another text
  L.issues = (texts) => {
    const m = window.__x4map, R = m.overlayRects(), cv = [0, 0, R.w, R.h], bad = [];
    const ov = Object.entries(R.rects).map(([k, r]) => [k, [r.l, r.t, r.r, r.b]]);
    const vis = texts.filter((t) => X(t.b, cv, 0));
    const own = (t) => ov.some(([k, r]) => (k === "mini" || k === "scale") && IN(t.b, r, 2));
    for (const t of vis) {
      if (!IN(t.b, cv)) bad.push("cut at the edge: " + t.s);
      for (const [k, r] of ov) if (X(t.b, r) && !((k === "mini" || k === "scale") && IN(t.b, r, 2))) bad.push("on " + k + ": " + t.s);
    }
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
      if (own(vis[i]) || own(vis[j])) continue;
      if (X(vis[i].b, vis[j].b)) bad.push("'" + vis[i].s + "' x '" + vis[j].s + "'");
    }
    return { bad, n: vis.length };
  };
  L.run = () => { const t = L.texts(); L.texts(); const r = L.issues(L.texts()); return r; };
  // the banner / info line: text cut (ellipsis or overflow), outside the map
  L.chrome = () => {
    const m = window.__x4map, R = m.overlayRects(), bad = [];
    for (const [k, e] of [["follow", m.followBadge], ["info", m.info]]) {
      const r = R.rects[k];
      if (!r) { bad.push(k + " missing"); continue; }
      if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) bad.push(k + " cut: \"" + e.textContent + "\"");
      if (r.l < -0.5 || r.t < -0.5 || r.r > R.w + 0.5 || r.b > R.h + 0.5) bad.push(k + " leaves the map");
    }
    const names = Object.keys(R.rects);
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const A = R.rects[names[i]], B = R.rects[names[j]];
      if (/^layers/.test(names[i]) && /^layers/.test(names[j])) continue;
      if (A.l < B.r - 0.5 && A.r > B.l + 0.5 && A.t < B.b - 0.5 && A.b > B.t + 0.5) bad.push(names[i] + " x " + names[j]);
    }
    return { bad, follow: m.followBadge.textContent, info: m.info.textContent };
  };
  // keep an injected guidance alive across player messages
  if (!window.__lblHook) { window.__lblHook = true; m0().c.bus.on("player", () => { if (window.__gdInject && m0().S.player) m0().S.player.gd = window.__gdInject; }); }
  function m0() { return window.__x4map; }
  return true;
})()"""


async def _panel(p, w, h):
    await p.eval(f"""(() => {{ const s = document.querySelector('section[data-panel=map]'); s.style.width = '{w}px'; s.style.height = '{h}px'; s.style.flex = 'none';
        window.dispatchEvent(new Event('resize')); return true; }})()""")
    await asyncio.sleep(0.9)
    return await p.eval(f"[{MAP}.w, {MAP}.h]")


async def maplabel_checks(b, check, fresh, replay: bool) -> None:
    world = "replay" if replay else "sim"
    for lang in ("en", "hu"):
        p = await fresh(b, lang=lang, w=2100, h=1200)
        await p.eval(HELPERS)
        for (w, h) in SIZES:
            cv = await _panel(p, w, h)
            tag = f"{world} {lang} {w}x{h} (canvas {cv[0]}x{cv[1]})"
            # ---- B3 sector view: follow zoom and whole-sector zoom, names 'when zoomed in' and 'always', Layers open
            bad, seen = [], []
            for cam, mode, layers in (("follow", "auto", False), ("fit", "auto", False), ("fit", "all", False), ("fit", "all", True), ("follow", "all", False)):
                await p.eval(f"""(() => {{ const m = {MAP}; m.setMode('sector'); m.viewSector = null; m.cfg.labels = '{mode}'; m.cfg.mini = true; m.cfg.legend = true; m.renderLegend();
                    if (m.layers.hidden === {'true' if layers else 'false'}) m.togglePop('layers');
                    if ('{cam}' === 'fit') m.fit(); else m.auto(); m.fitPending = true; m.dirty = true; m.frame(performance.now()); return true; }})()""")
                await asyncio.sleep(0.5)
                r = await p.eval("window.__lbl.run()")
                seen.append(f"{cam}/{mode}{'+layers' if layers else ''}: {r['n']} texts")
                if r["bad"]:
                    bad.append(f"{cam}/{mode}{'+layers' if layers else ''}: " + " | ".join(r["bad"][:2]) + f" ({len(r['bad'])})")
            await p.eval(f"(() => {{ const m = {MAP}; if (!m.layers.hidden) m.togglePop('layers'); m.cfg.labels = 'auto'; return true; }})()")
            check(not bad, f"B3 sector {tag}: no label on another label, on an overlay or cut at the edge [{'; '.join(seen)}]" + (" - " + "; ".join(bad[:3]) if bad else ""))
            # ---- B3 galaxy view: follow zoom, whole galaxy, close-up
            bad, seen = [], []
            for cam in ("follow", "fit", "near"):
                await p.eval(f"""(() => {{ const m = {MAP}; m.setMode('galaxy');
                    if ('{cam}' === 'fit') m.fit(); else m.auto(), m.setMode('galaxy'); m.fitPending = true; m.dirty = true; m.frame(performance.now());
                    if ('{cam}' === 'near') {{ m.toManual(); m.manualUntil = Infinity; m.gview.scale *= 2.2; m.dirty = true; }} return true; }})()""")
                await asyncio.sleep(0.5)
                r = await p.eval("window.__lbl.run()")
                seen.append(f"{cam}: {r['n']} texts")
                if r["bad"]:
                    bad.append(f"{cam}: " + " | ".join(r["bad"][:2]) + f" ({len(r['bad'])})")
            check(not bad, f"B3 galaxy {tag}: sector names clear of each other and of the overlays [{'; '.join(seen)}]" + (" - " + "; ".join(bad[:3]) if bad else ""))
            # ---- B7 banner + info line: follow, manual (countdown), galaxy
            bad, shown = [], []
            for st, js in (("follow", "m.setMode('sector'); m.auto();"), ("manual", "m.setMode('sector'); m.auto(); m.toManual();"), ("galaxy", "m.auto(); m.setMode('galaxy');")):
                await p.eval(f"(() => {{ const m = {MAP}; {js} m.dirty = true; m.frame(performance.now()); return true; }})()")
                await asyncio.sleep(0.6)
                r = await p.eval("window.__lbl.chrome()")
                shown.append(f"{st}: \"{r['follow']}\"")
                if r["bad"]:
                    bad.append(f"{st}: " + " | ".join(r["bad"][:3]))
            check(not bad, f"B7 {tag}: follow banner and info line fully shown, never cut [{'; '.join(shown)}]" + (" - " + "; ".join(bad[:3]) if bad else ""))
            await p.eval(f"(() => {{ const m = {MAP}; m.setMode('sector'); m.auto(); return true; }})()")

        # ---- B7 route label / edge indicator (the reported panel size), with an injected guidance
        if lang == "en":
            cv = await _panel(p, 940, 510)
            tag = f"{world} 940x510"
            # the shell's first-run "Layers" hint lies over the map: dismiss it like a user would
            await p.eval("""(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Got it'); if (b) b.click(); return !!b; })()""")
            await asyncio.sleep(0.3)
            setup = await p.eval(f"""(() => {{ const m = {MAP}, S = m.S, ps = String(S.player.sector.id);
                m.setMode('sector'); m.auto(); m.cfg.lines = true; m.cfg.labels = 'auto'; m.autoZoom = {{ sector: false, galaxy: false }};
                m.toManual(); m.manualUntil = Infinity; m.view.cx = S.player.object.x; m.view.cz = S.player.object.z; m.view.scale = 0.004;
                const other = [...S.sectors.keys()].find(k => k !== ps);
                const [gx, gz] = m.toWorld(m.w + 40, m.h * 0.62);
                window.__gdInject = {{ k: 'mission', mid: 'smoke', n: 'Operation Draco', ob: 'Deliver: Fully stocked ship',
                    r: [{{ s: ps, x: gx, z: gz, id: 'smoke-gate', k: 'g', next: other }}, {{ s: other, x: 0, z: 0, id: 'smoke-gate2', k: 'g' }}],
                    t: {{ id: 'smoke-target', s: other, x: 1000, z: 1000, n: 'Wharf', c: 'station' }} }};
                S.player.gd = window.__gdInject; m.dirty = true; m.frame(performance.now());
                return {{ gx, gz, label: m.lastGuidance && m.lastGuidance.label }}; }})()""")
            await asyncio.sleep(0.4)
            r = await p.eval("""(() => { const m = window.__x4map; m.toManual(); m.manualUntil = Infinity; const t = window.__lbl.texts(); const i = window.__lbl.issues(t);
                const route = t.filter((q) => /^→/.test(q.s)); return { cut: i.bad.filter((s) => /^cut at the edge/.test(s)), route: route.map((q) => [q.s, q.b.map(Math.round)]), w: m.w, h: m.h }; })()""")
            inside = bool(r["route"]) and all(q[1][0] >= 0 and q[1][2] <= r["w"] and q[1][1] >= 0 and q[1][3] <= r["h"] for q in r["route"])
            check(setup and setup.get("label") and inside and not r["cut"],
                  f"B7 {tag}: route end 40 px beyond the right edge -> its label is drawn fully inside the canvas ({r['route'][:1]}, cut: {r['cut'][:2]})")
            eh = await p.eval(f"""(() => {{ const m = {MAP}; const e = (m.edgeHits || []).find((q) => q.key === 'gd'); if (!e || !e.label) return null;
                const cr = m.canvas.getBoundingClientRect(); return {{ text: e.text, x: cr.left + (e.label[0] + e.label[2]) / 2, y: cr.top + (e.label[1] + e.label[3]) / 2,
                    arrow: e.arrow, label: e.label, scale: m.view.scale }}; }})()""")
            check(bool(eh) and "km" in (eh or {}).get("text", ""), f"B7 {tag}: edge indicator for the off-screen route end: arrow + name + distance ({eh and eh['text']})")
            if eh:
                await p.click(eh["x"], eh["y"])
                await asyncio.sleep(1.6)
            st = await p.eval(f"""(() => {{ const m = {MAP}, g = window.__gdInject.r[0]; m.dirty = true; m.frame(performance.now());
                return [Math.hypot(m.view.cx - g.x, m.view.cz - g.z) * m.view.scale, m.view.scale, m.cam, (m.edgeHits || []).length, window.__x4ui.getUI().view]; }})()""")
            check(bool(eh) and st[0] < 3 and abs(st[1] - eh["scale"]) / eh["scale"] < 1e-9 and st[3] == 0,
                  f"B7 {tag}: clicking the indicator (real click) centres the off-screen point, zoom unchanged ({[round(st[0], 1), st[1], st[2], st[3]]})")
            # target in the player's sector, off screen -> the indicator centres the target (focus camera)
            st2 = await p.eval(f"""(() => {{ const m = {MAP}, S = m.S, ps = String(S.player.sector.id);
                m.toManual(); m.manualUntil = Infinity; m.view.cx = S.player.object.x; m.view.cz = S.player.object.z; m.view.scale = 0.004;
                const [qx, qz] = m.toWorld(-260, -180);
                window.__gdInject = {{ k: 'mission', mid: 'smoke', n: 'Local', ob: 'Hack: Repair Terminal', r: [], t: {{ id: 'smoke-zone', s: ps, x: qx, z: qz, n: 'Terminal', c: 'zone' }} }};
                S.player.gd = window.__gdInject; m.dirty = true; m.frame(performance.now());
                const e = (m.edgeHits || []).find((q) => q.key === 'gd'); if (!e || !e.label) return null;
                const cr = m.canvas.getBoundingClientRect(); return {{ text: e.text, x: cr.left + e.x, y: cr.top + e.y, qx, qz }}; }})()""")
            if st2:
                await p.click(st2["x"], st2["y"])
                await asyncio.sleep(1.8)
            st3 = await p.eval(f"""(() => {{ const m = {MAP}, t = window.__gdInject.t; return [Math.hypot(m.view.cx - t.x, m.view.cz - t.z) * m.view.scale, m.view.scale, m.cam, m.focusObj]; }})()""")
            check(bool(st2) and st3[0] < 3 and abs(st3[1] - 0.004) < 1e-9 and st3[2] == "focus",
                  f"B7 {tag}: guidance target off screen in this sector -> indicator '{st2 and st2['text']}'; clicking its arrow centres the target ({[round(st3[0], 1), st3[1], st3[2], st3[3]]})")
            await p.eval(f"(() => {{ window.__gdInject = null; const m = {MAP}; if (m.S.player) delete m.S.player.gd; m.auto(); return true; }})()")
        await b.close_page(p)
