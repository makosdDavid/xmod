"""Shell bug checks B4 / B5 / B6 / B8 (redesign plan 2026-12-02, section 1), run by smoke_shell.py.

B4  a game STATE (background / paused) is shown once, by the navigation-row banner - no toast repeats it
B5  the "+N more" / "N above" controls never cover a list row (Objects, Property, Missions, Factions;
    1920x1040 and 1366x768; English and Hungarian)
B6  the first-run Layers hint covers no map control and stays dismissed after a reload
B8  no "Reward: 0 Cr" for a mission without a reward
"""
from __future__ import annotations

import asyncio
import json

LISTS = ("objects", "property", "missions", "factions")

# rows of the four lists vs the more/above controls: the VISIBLE part of a row (clipped by its scroll box)
OVERLAP_JS = r"""(() => { const out = { checked: {}, overlaps: [] };
  const inter = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  for (const id of %s) {
    const sec = document.querySelector('section[data-panel=' + id + ']'); if (!sec) continue;
    const ctl = [...sec.querySelectorAll('[data-fit]')].filter((e) => e.offsetParent);
    // also any leftover pill-like control whose text is "+N more" / "N above" (en / hu)
    for (const e of sec.querySelectorAll('button')) if (/^\s*(\+\d+\s|\d+\s)/.test(e.textContent || '') && !ctl.includes(e) && e.offsetParent) ctl.push(e);
    const box = sec.querySelector('[data-fit-box]') || sec;
    const br = box.getBoundingClientRect();
    out.checked[id] = ctl.length;
    for (const row of sec.querySelectorAll('[data-key]')) {
      const r = row.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const vis = { left: Math.max(r.left, br.left), right: Math.min(r.right, br.right), top: Math.max(r.top, br.top), bottom: Math.min(r.bottom, br.bottom) };
      if (vis.bottom - vis.top < 1 || vis.right - vis.left < 1) continue;
      for (const c of ctl) if (inter(vis, c.getBoundingClientRect())) out.overlaps.push(id + ': ' + (c.textContent || '').trim() + ' over row ' + row.getAttribute('data-key'));
    }
  }
  return out; })()""" % json.dumps(list(LISTS))


async def shellbug_checks(b, base: str, check, map_ready: str, fresh) -> None:
    # ---- B4: the stale state is the banner's job; a 'gamestate' event must not raise a toast repeating it
    p = await fresh(b, w=1600, h=1000)
    st = await p.eval("""(async () => { const m = window.__x4map, bus = m.c.bus;
        const before = document.querySelectorAll('[data-sonner-toast]').length;
        bus.emit('gamestate', 'background'); bus.emit('gamestate', 'paused');
        await new Promise((r) => setTimeout(r, 1200));
        const toasts = [...document.querySelectorAll('[data-sonner-toast]')].map((e) => e.textContent.trim());
        return { before, toasts }; })()""")
    stale = [t for t in st["toasts"] if "background" in t.lower() or "háttérben" in t.lower() or "last known" in t.lower()]
    check(not stale, f"B4: a game-state change raises no toast that repeats the banner's notice ({st})")
    await b.close_page(p)

    # ---- B5: '+N more' / 'N above' never on a list row (all four lists, two sizes, two languages)
    for lang in ("en", "hu"):
        for w, h in ((1920, 1040), (1366, 768)):
            p = await fresh(b, lang=lang, w=w, h=h)
            await p.eval("window.__x4ui.applyPreset('all'); true")
            await asyncio.sleep(1.8)
            res = await p.eval(OVERLAP_JS)
            # scroll each list a bit so the 'N above' control shows too, then check again
            await p.eval("""(() => { for (const b of document.querySelectorAll('[data-fit-box]')) b.scrollTop = Math.min(b.scrollHeight, b.clientHeight * 0.6); return true; })()""")
            await asyncio.sleep(0.6)
            res2 = await p.eval(OVERLAP_JS)
            n = sum(res["checked"].values()) + sum(res2["checked"].values())
            check(n > 0 and not res["overlaps"] and not res2["overlaps"],
                  f"B5: no '+N more' / 'N above' control covers a list row ({lang} {w}x{h}; controls per list {res['checked']} / scrolled {res2['checked']}; {(res['overlaps'] + res2['overlaps'])[:3]})")
            await b.close_page(p)

    # ---- B6: the Layers hint covers no map control; after 'Got it' it stays away (also after a reload)
    for preset, w, h in (("all", 1920, 1040), ("nav", 1366, 768), ("nav", 1920, 1040)):
        p = await fresh(b, w=w, h=h)
        await p.eval(f"window.__x4ui.applyPreset({json.dumps(preset)}); true")
        await asyncio.sleep(1.8)
        hint = await p.eval("""(() => { const c = document.querySelector('[data-map-hint], section[data-panel=map] [role=note]'), m = window.__x4map; if (!c) return { shown: false };
            const cs = getComputedStyle(c); if (cs.visibility === 'hidden') return { shown: false, reason: 'no free spot' };
            const r = c.getBoundingClientRect(), o = m.overlayRects(), br = m.body.getBoundingClientRect(), hits = [];
            for (const [k, q] of Object.entries(o.rects || {})) { if (!q) continue;
              const a = { l: q.l + br.left, t: q.t + br.top, r: q.r + br.left, b: q.b + br.top };
              if (r.left < a.r && r.right > a.l && r.top < a.b && r.bottom > a.t) hits.push(k); }
            const inside = r.left >= br.left && r.right <= br.right && r.top >= br.top && r.bottom <= br.bottom;
            return { shown: true, hits, inside, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] }; })()""")
        check(not hint.get("shown") or (not hint["hits"] and hint["inside"]),
              f"B6: the Layers hint covers no map control and stays inside the map ({preset} {w}x{h}: {hint})")
        await b.close_page(p)
    p = await fresh(b, w=1920, h=1040)
    await asyncio.sleep(1.0)
    shown0 = await p.eval("(() => { const c = document.querySelector('[data-map-hint], section[data-panel=map] [role=note]'); return !!c; })()")
    ok_btn = await p.click_el("[...document.querySelectorAll('[data-map-hint] button, section[data-panel=map] [role=note] button')].pop()") if shown0 else False
    await asyncio.sleep(0.4)
    gone = await p.eval("!document.querySelector('[data-map-hint], section[data-panel=map] [role=note]') && localStorage.getItem('x4c.hint.layers') === '1'")
    await p.goto(base + "/")
    await p.wait_for(map_ready, 25)
    await asyncio.sleep(2.0)
    after = await p.eval("!document.querySelector('[data-map-hint], section[data-panel=map] [role=note]')")
    check(shown0 and ok_btn and gone and after, f"B6: 'Got it' hides the hint and it stays hidden after a reload (shown {shown0}, clicked {ok_btn}, gone {gone}, after reload {after})")
    await b.close_page(p)

    # ---- B8: a mission without a reward shows no 'Reward: 0 Cr'
    p = await fresh(b, w=1600, h=1000)
    await p.eval("window.__x4ui.setView('missions'); true")
    await asyncio.sleep(1.0)
    await p.eval("""(() => { const m = window.__x4map, S = m.S;
        const add = () => { if (!S.missions.some((x) => x.id === 'x4ctest_norw')) { S.missions.unshift({ id: 'x4ctest_norw', n: 'X4C test mission without reward', rw: 0, rt: '', act: false, mt: 'plot' }); m.c.bus.emit('missions'); } };
        add(); window.__x4ctest_m = setInterval(add, 100); setTimeout(() => clearInterval(window.__x4ctest_m), 5000); return true; })()""")
    await p.wait_for("document.body.innerText.includes('X4C test mission without reward')", 5, 0.1)
    txt = await p.eval("(() => { const s = document.querySelector('section[data-panel=missions]'); return s ? s.innerText : ''; })()")
    shown = "X4C test mission without reward" in txt
    bad = [ln for ln in txt.splitlines() if ln.strip().startswith("Reward: 0 ")]
    check(shown and not bad, f"B8: no 'Reward: 0 Cr' for a mission without a reward (test mission shown {shown}; {bad[:2]})")
    await b.close_page(p)
