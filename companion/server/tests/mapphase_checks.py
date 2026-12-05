"""Map phase E checks on a REAL shell build (smoke_shell.py, suite "mapphase"): continuous motion, events
on the map, selection emphasis, quick filters, B9 colours, highlightSectors.

As far as possible the checks observe the map from outside (where the icons are drawn frame by frame, canvas
pixels, DOM, public API), so they are red on a build without the behaviour and green on one with it.
Simulator world: ships move, scans arrive once a second, the player message four times a second.
"""
from __future__ import annotations

import asyncio
import json

from maplabel_checks import HELPERS

MAP = "window.__x4map"

# positions of every drawn ship over N animation frames (the hit list = where the icons were drawn)
TRACK = r"""(async (ms, pausedState) => {
  const m = window.__x4map, raf = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
  const seen = new Map(); let frames = 0; const cost = [];
  const t0 = performance.now(); let busy = 0;
  while (performance.now() - t0 < ms) {
    await raf();
    if (pausedState) m.S.status = { ...(m.S.status || {}), game: pausedState };
    const a = performance.now(); m.dirty = true; m.frame(a); cost.push(performance.now() - a); frames++; busy += performance.now() - a;
    for (const h of m.hit || []) {
      const c = h.o.c || h.o.class || "";
      if (!/^ship_/.test(c)) continue;
      if (h.x < 0 || h.y < 0 || h.x > m.w || h.y > m.h) continue;
      let s = seen.get(h.o.id);
      if (!s) seen.set(h.o.id, (s = { x: h.x, y: h.y, x0: h.x, y0: h.y, maxStep: 0, moves: 0, n: 0 }));
      const d = Math.hypot(h.x - s.x, h.y - s.y);
      if (d > 0.001) s.moves++;
      if (d > s.maxStep) s.maxStep = d;
      s.x = h.x; s.y = h.y; s.n++;
    }
  }
  const all = [...seen.values()].filter((s) => s.n > frames * 0.8);
  const moving = all.filter((s) => Math.hypot(s.x - s.x0, s.y - s.y0) > 1.5);
  cost.sort((a, b) => a - b);
  return { frames, ships: all.length, moving: moving.length, maxStep: Math.max(0, ...moving.map((s) => s.maxStep)),
           maxStepAll: Math.max(0, ...all.map((s) => s.maxStep)),
           moveShare: moving.length ? moving.reduce((a, s) => a + s.moves / s.n, 0) / moving.length : 0,
           med: cost[Math.floor(cost.length / 2)], p95: cost[Math.floor(cost.length * 0.95)], objects: (m.hit || []).length, w: m.w, h: m.h,
           vis: document.visibilityState, focus: document.hasFocus(), fps: +(frames / (ms / 1000)).toFixed(1) };
})"""


async def _panel(p, w, h):
    await p.eval(f"""(() => {{ const s = document.querySelector('section[data-panel=map]'); s.style.width = '{w}px'; s.style.height = '{h}px'; s.style.flex = 'none';
        window.dispatchEvent(new Event('resize')); return true; }})()""")
    await asyncio.sleep(0.9)
    return await p.eval(f"[{MAP}.w, {MAP}.h]")


async def _dismiss_hint(p):
    await p.eval("""(() => { const b = [...document.querySelectorAll('button')].find((e) => /^(Got it|Értem)$/.test(e.textContent.trim())); if (b) b.click(); return !!b; })()""")
    await asyncio.sleep(0.3)


async def mapphase_checks(b, check, fresh, replay: bool) -> None:
    world = "replay" if replay else "sim"
    p = await fresh(b, lang="en", w=2100, h=1200)
    # a page the browser thinks is in the background gets throttled animation frames: make it the front one
    await p.call("Page.bringToFront")
    await p.call("Emulation.setFocusEmulationEnabled", {"enabled": True})
    await p.eval(HELPERS)
    await _dismiss_hint(p)
    cv = await _panel(p, 1920, 1082)          # canvas about 1920x1040
    tag = f"{world} canvas {cv[0]}x{cv[1]}"

    # ---- E1 continuous motion (simulator: moving ships; a frozen replay has none)
    VIEW = f"""(() => {{ const m = {MAP}, S = m.S; m.setMode('sector'); m.cfg.labels = 'auto'; m.autoZoom = {{ sector: false, galaxy: false }};
        m.toManual(); m.manualUntil = Infinity; m.view.cx = S.player.object.x; m.view.cz = S.player.object.z; m.view.scale = 0.006; m.dirty = true; return true; }})()"""
    await p.eval(f"(() => {{ {MAP}.auto(); return true; }})()")
    await p.eval(VIEW)
    await asyncio.sleep(1.5)
    sysrm = await p.eval("matchMedia('(prefers-reduced-motion: reduce)').matches")
    if not replay and sysrm:
        # this browser asks for reduced motion (on this PC: Windows animations are off): snapshot positions only
        rm = await p.eval(TRACK + "(2500, null)", timeout=40)
        check(rm["moving"] >= 3 and rm["moveShare"] < 0.2,
              f"E1 {tag}: prefers-reduced-motion is set: no glide - ships move only when a snapshot arrives ({rm['moveShare'] * 100:.0f} % of frames, largest step {rm['maxStep']:.1f} px)")
    await p.eval(f"(() => {{ {MAP}.reduceMotion = false; return true; }})()")      # what 'Smooth motion' (Layers) does
    r = await p.eval(TRACK + "(4000, null)", timeout=40)
    if not replay:
        check(r["moving"] >= 3 and r["maxStep"] < 3.0 and r["moveShare"] > 0.6,
              f"E1 {tag}: moving ships glide - largest single-frame step {r['maxStep']:.2f} px, they move in {r['moveShare'] * 100:.0f} % of the frames "
              f"({r['moving']} moving of {r['ships']} ships on screen, {r['frames']} frames in 4 s = {r['fps']} fps, page {r['vis']}; without interpolation: one jump per snapshot)")
    else:
        check(r["maxStepAll"] < 0.01, f"E1 {tag}: a frozen snapshot: nothing moves ({r['maxStepAll']:.3f} px over {r['frames']} frames, {r['ships']} ships)")
    check(r["med"] < 8 and r["p95"] < 16,
          f"E1 {tag}: frame cost with {r['objects']} objects drawn: median {r['med']:.2f} ms, p95 {r['p95']:.2f} ms (budget: median < 8 ms, p95 < 16 ms; headless software canvas)")
    if not replay:
        # dense: the whole sector on screen (several hundred objects)
        await p.eval(f"(() => {{ const m = {MAP}; m.fit(); m.fitPending = true; m.dirty = true; m.frame(performance.now()); m.toManual(); m.manualUntil = Infinity; return true; }})()")
        await asyncio.sleep(0.8)
        d = await p.eval(TRACK + "(2500, null)", timeout=40)
        check(d["med"] < 8 and d["p95"] < 16,
              f"E1 {tag}: whole sector on screen, {d['objects']} objects: median {d['med']:.2f} ms, p95 {d['p95']:.2f} ms per frame (same budget)")
        await p.eval(VIEW)
        await asyncio.sleep(1.2)
        # paused: the status says paused while the data keeps arriving -> nothing may move
        q = await p.eval(TRACK + "(2500, 'paused')", timeout=40)
        check(q["ships"] >= 3 and q["maxStepAll"] < 0.01,
              f"E1 {tag}: game paused: no ship moves ({q['maxStepAll']:.3f} px largest step over {q['frames']} frames, {q['ships']} ships)")
        await p.eval(f"(() => {{ const m = {MAP}; m.S.status = {{ ...(m.S.status || {{}}), game: 'live' }}; return true; }})()")
        await asyncio.sleep(1.5)
    await p.eval(VIEW)
    await asyncio.sleep(0.6)

    # ---- E2 own property under attack: pulse, edge indicator off screen, acknowledged by selecting
    st = await p.eval(f"""(() => {{ const m = {MAP}, S = m.S, ps = String(S.player.sector.id);
        const objs = (S.scans[ps] || {{}}).objs || [];
        const [wx0, wz1] = m.toWorld(60, 60), [wx1, wz0] = m.toWorld(m.w - 60, m.h - 60);
        const on = objs.find(o => o.pl && o.id !== S.player.object.id && o.x > wx0 && o.x < wx1 && o.z > wz0 && o.z < wz1) || objs.find(o => o.x > wx0 && o.x < wx1 && o.z > wz0 && o.z < wz1 && o.id !== S.player.object.id);
        const off = objs.find(o => o.id !== (on && on.id) && o.id !== S.player.object.id && (o.x < wx0 - 20000 || o.x > wx1 + 20000 || o.z < wz0 - 20000 || o.z > wz1 + 20000));
        if (!on || !off) return null;
        m.c.bus.emit('alert', [{{ cat: 'alerts', ic: on.id, ti: 'under attack' }}, {{ cat: 'alerts', ic: off.id, ti: 'under attack' }}]);
        m.dirty = true; m.frame(performance.now());
        const h = (m.hit || []).find(q => q.o.id === on.id);
        const e = (m.edgeHits || []).find(q => q.key === 'alert:' + off.id);
        const cr = m.canvas.getBoundingClientRect();
        return {{ on: on.id, off: off.id, pulses: m.pulses ? m.pulses.size : -1, drawn: (m.lastAlerts || []).map(a => a.id), hit: !!h,
                 edge: e && e.label ? {{ text: e.text, x: cr.left + (e.label[0] + e.label[2]) / 2, y: cr.top + (e.label[1] + e.label[3]) / 2 }} : null }}; }})()""")
    check(bool(st) and st["on"] in st["drawn"] and bool(st["edge"]) and st["edge"]["text"].startswith("Under attack"),
          f"E2 {tag}: alert for two objects -> the one on screen is ringed, the one off screen gets an edge indicator ({st and st['edge'] and st['edge']['text']}; ringed: {st and st['drawn']})")
    if st and st["edge"]:
        await p.click(st["edge"]["x"], st["edge"]["y"])
        await asyncio.sleep(1.6)
    st2 = await p.eval(f"""(() => {{ const m = {MAP}; m.dirty = true; m.frame(performance.now()); const s = m.S.selected;
        return [s && String(s.id), m.alerts ? [...m.alerts.keys()] : null, (m.edgeHits || []).filter(q => q.key === 'alert:{st and st["off"]}').length, m.cam]; }})()""")
    check(bool(st) and bool(st["edge"]) and st2[0] == st["off"] and st2[1] is not None and st["off"] not in st2[1] and st2[2] == 0,
          f"E2 {tag}: clicking the indicator selects that object, its alert is acknowledged and the indicator is gone ({st2})")
    on_id = json.dumps(st["on"] if st else "")
    cl = await p.eval(f"""(() => {{ const m = {MAP}, id = {on_id}; if (!m.alerts) return null;
        const ua = ((m.S.player && m.S.player.ua) || []).some(u => String(u.id) === id);
        const a = m.alerts.get(id); if (a) a.until = performance.now() - 1;
        m.dirty = true; m.frame(performance.now()); m.frame(performance.now());
        return [ua, m.alerts.has(id), (m.lastAlerts || []).some(q => q.id === id)]; }})()""")
    check(cl is not None and (cl[0] or cl[1:] == [False, False]), f"E2 {tag}: the pulse clears when the alert's time is over ([listed by the game's ua, still alert, still ringed] = {cl})")
    ua = await p.eval(f"""(() => {{ const m = {MAP}, ua = (m.S.player && m.S.player.ua) || []; m.dirty = true; m.frame(performance.now());
        return [ua.length, ua.filter(u => m.alerts && m.alerts.has(String(u.id))).length, (m.lastAlerts || []).length + (m.edgeHits || []).filter(q => /^alert:/.test(q.key)).length]; }})()""")
    if not replay:
        check(ua[0] == 0 or (ua[1] >= 1), f"E2 {tag}: bridge 1.40 player.ua (simulator): the objects the game reports under attack are alerted ([listed, alerted, ringed + indicators] = {ua})")

    # ---- E3 selection emphasis: real click on a ship, the others dim; click on empty space clears
    await p.eval(f"""(() => {{ const m = {MAP}, S = m.S; m.c.select ? m.c.select(null) : (S.selected = null);
        m.autoZoom = {{ sector: false, galaxy: false }}; m.toManual(); m.manualUntil = Infinity; m.view.cx = S.player.object.x; m.view.cz = S.player.object.z; m.view.scale = 0.004;
        m.dirty = true; m.frame(performance.now()); return true; }})()""")
    await asyncio.sleep(0.8)
    pick = await p.eval(f"""(() => {{ const m = {MAP}; m.dirty = true; m.frame(performance.now());
        const ov = Object.values(m.overlayRects().rects);
        const free = (h, pad) => h.x > 80 && h.y > 80 && h.x < m.w - 80 && h.y < m.h - 80 && !ov.some(r => h.x > r.l - pad && h.x < r.r + pad && h.y > r.t - pad && h.y < r.b + pad);
        const hs = (m.hit || []).filter(h => h.o.id !== m.S.player.object.id && free(h, 14));
        const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) > 70;
        const st = hs.filter(h => (h.o.c || '') === 'station' && !h.o.mt && !h.o.pl && !(m.alerts && m.alerts.has(h.o.id)));
        const a = hs.find(h => hs.every(o => o === h || far(o, h)));
        const other = a && st.find(h => h !== a && far(h, a)) || (a && hs.find(h => h !== a && far(h, a) && !h.o.mt && !h.o.pl && !(m.alerts && m.alerts.has(h.o.id)) && !/^ship_/.test(h.o.c || '')));
        if (!a || !other) return null;
        const cr = m.canvas.getBoundingClientRect();
        // an empty spot: far from every icon and overlay
        let empty = null;
        for (let x = 120; x < m.w - 120 && !empty; x += 40) for (let y = 120; y < m.h - 120 && !empty; y += 40) {{
          const q = {{ x, y }}; if (free(q, 30) && (m.hit || []).every(h => Math.hypot(h.x - x, h.y - y) > 45) && !(m.guidanceAt && m.guidanceAt(x, y))) empty = q; }}
        return {{ a: {{ id: a.o.id, x: cr.left + a.x, y: cr.top + a.y }}, other: {{ id: other.o.id, x: other.x, y: other.y }}, empty: empty && {{ x: cr.left + empty.x, y: cr.top + empty.y }} }}; }})()""")
    LUM = f"""((o) => {{ const m = {MAP}; m.dirty = true; m.frame(performance.now()); const h = (m.hit || []).find(q => q.o.id === o.id) || o;
        const d = m.ctx2d.getImageData(Math.round(h.x - 9), Math.round(h.y - 9), 18, 18).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += d[k] + d[k + 1] + d[k + 2]; return s; }})"""
    if pick and pick["empty"]:
        l0 = await p.eval(LUM + f"({json.dumps(pick['other'])})")
        await p.click(pick["a"]["x"], pick["a"]["y"])
        await asyncio.sleep(0.9)
        l1 = await p.eval(LUM + f"({json.dumps(pick['other'])})")
        sel1 = await p.eval(f"{MAP}.S.selected && String({MAP}.S.selected.id)")
        dimf = await p.eval(f"(() => {{ const h = ({MAP}.hit || []).find(q => q.o.id === {json.dumps(pick['other']['id'])}); return h ? !!h.dim : null; }})()")
        check(sel1 == pick["a"]["id"] and l1 < l0 * 0.9 and dimf is True,
              f"E3 {tag}: a real click selects the object and the others dim (a station's pixels {l0} -> {l1}, drawn dimmed: {dimf}; selected {sel1})")
        await p.click(pick["empty"]["x"], pick["empty"]["y"])
        await asyncio.sleep(0.9)
        l2 = await p.eval(LUM + f"({json.dumps(pick['other'])})")
        sel2 = await p.eval(f"{MAP}.S.selected")
        check(sel2 is None and l2 > l1 * 1.2, f"E3 {tag}: a click on empty space clears the selection and everything is lit again ({l1} -> {l2}; selected {sel2})")
    else:
        check(False, f"E3 {tag}: no suitable objects / empty spot found on screen ({pick})")

    # ---- E4 quick filter column: real clicks, persistence, overlays
    for (w, h) in ((1900, 950), (940, 510), (480, 360)):
        cvs = await _panel(p, w, h)
        await p.eval(f"(() => {{ const m = {MAP}; m.setMode('sector'); m.viewSector = null; m.fit(); m.fitPending = true; m.dirty = true; m.frame(performance.now()); m.toManual(); m.manualUntil = Infinity; return true; }})()")
        await asyncio.sleep(0.4)
        qf = await p.eval(f"""(() => {{ const m = {MAP}; m.dirty = true; m.frame(performance.now());
            const bs = [...document.querySelectorAll('[data-qf]')].filter(b => b.getBoundingClientRect().width > 0);
            const R = m.overlayRects().rects; const cr = m.canvas.getBoundingClientRect();
            const by = (k) => {{ const b = bs.find(x => x.dataset.qf === k); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }};
            const clash = R.quick ? Object.keys(R).filter(k => k !== 'quick' && R[k].l < R.quick.r - 0.5 && R[k].r > R.quick.l + 0.5 && R[k].t < R.quick.b - 0.5 && R[k].b > R.quick.t + 0.5) : ['no quick rect'];
            return {{ n: bs.length, quick: !!R.quick, clash, station: by('qf_station'), st: (m.hit || []).filter(q => (q.o.c || '') === 'station').length, issues: window.__lbl ? window.__lbl.run().bad.slice(0, 3) : [] }}; }})()""")
        ok = bool(qf) and qf["n"] == 6 and qf["quick"] and not qf["clash"] and not qf["issues"]
        check(ok, f"E4 {tag} panel {w}x{h} (canvas {cvs[0]}x{cvs[1]}): six quick filter buttons at the map edge, in overlayRects, clear of the other overlays and of every label ({qf})")
        if qf and qf["station"]:
            await p.click(qf["station"][0], qf["station"][1])
            await asyncio.sleep(0.5)
            a1 = await p.eval(f"""(() => {{ const m = {MAP}; m.dirty = true; m.frame(performance.now());
                return [(m.hit || []).filter(q => (q.o.c || '') === 'station').length, JSON.parse(localStorage.getItem('x4c.map') || '{{}}').qf_station, document.querySelector('[data-qf=qf_station]').getAttribute('aria-pressed')]; }})()""")
            await p.click(qf["station"][0], qf["station"][1])
            await asyncio.sleep(0.5)
            a2 = await p.eval(f"""(() => {{ const m = {MAP}; m.dirty = true; m.frame(performance.now());
                return [(m.hit || []).filter(q => (q.o.c || '') === 'station').length, JSON.parse(localStorage.getItem('x4c.map') || '{{}}').qf_station]; }})()""")
            check(qf["st"] > 0 and a1 == [0, False, "false"] and a2[0] == qf["st"] and a2[1] is True,
                  f"E4 {tag} panel {w}x{h}: a real click on 'Stations' hides the stations and is stored, a second click brings them back ({qf['st']} -> {a1} -> {a2})")
        else:
            check(False, f"E4 {tag} panel {w}x{h}: 'Stations' quick filter button not found")
    await _panel(p, 1920, 1082)

    # ---- E5 (B9): an abandoned ship's icon colour; ring / badge unchanged
    c5 = await p.eval(f"""(() => {{ const m = {MAP}, S = m.S; let o = null;
        for (const sc of Object.values(S.scans || {{}})) {{ o = (sc.objs || []).find(x => x.o === 'ownerless' && /^ship_/.test(x.c)); if (o) break; }}
        if (!o) return null; const c = m.colorOf(o); return [c.r, c.g, c.b]; }})()""")
    if c5 is None and replay:
        check(True, f"E5 {tag}: no abandoned ship in this snapshot (colour rule checked in the simulator run)")
    else:
        check(c5 == [192, 192, 192], f"E5 {tag}: an abandoned ship's icon is drawn in the game's ownerless faction colour grey 192 ({c5}); ring and badge keep their own colour")

    # ---- E6 highlightSectors: the galaxy view frames and outlines the sectors; cleared by the next selection
    h6 = await p.eval(f"""(() => {{ const m = {MAP}, S = m.S; if (typeof m.highlightSectors !== 'function') return null;
        const ids = [...S.sectors.keys()].slice(0, 40).filter((k, i) => i % 9 === 0).slice(0, 4);
        const n = m.highlightSectors(ids.concat(['no-such-sector']), {{ label: 'Smoke Faction' }});
        m.dirty = true; m.frame(performance.now()); m.frame(performance.now());
        const H = m.lastHighlight || [];
        return {{ n, want: ids.length, mode: m.mode, view: window.__x4ui.getUI().view, banner: m.followBadge.textContent,
                 inside: H.length === ids.length && H.every(q => q.x - q.r >= 0 && q.x + q.r <= m.w && q.y - q.r * 0.87 >= 0 && q.y + q.r * 0.87 <= m.h) }}; }})()""")
    await asyncio.sleep(0.6)
    check(bool(h6) and h6["n"] == h6["want"] and h6["mode"] == "galaxy" and h6["inside"] and "Smoke Faction" in h6["banner"],
          f"E6 {tag}: highlightSectors outlines the known sectors in the galaxy view, all of them on screen, the banner names them ({h6})")
    nav = await p.eval("window.__x4ui.getUI().view")
    c6 = await p.eval(f"""(() => {{ const m = {MAP}; if (!m.hl) return null; const s = [...m.S.sectors.keys()][1];
        (m.c.select || ((x) => {{ m.S.selected = x; m.c.bus.emit('select', x); }}))({{ kind: 'sector', id: s, from: 'galaxy' }});
        m.dirty = true; m.frame(performance.now()); return [m.hl === null, (m.lastHighlight || []).length]; }})()""")
    check(bool(h6) and nav == "galaxy" and c6 == [True, 0], f"E6 {tag}: the shell's navigation follows to 'galaxy'; the next selection clears the highlight (nav {nav}, cleared {c6})")
    await p.eval(f"(() => {{ const m = {MAP}; (m.c.select || (() => {{}}))(null); m.setMode('sector'); m.auto(); return true; }})()")
    await b.close_page(p)
