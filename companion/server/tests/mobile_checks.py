"""Mobile map mode + page overflow checks (real browser, real build, own server + simulator).

  uv run --locked python tests/mobile_checks.py --dist DIR [--only overflow] [--shots DIR]

1. overflow: no page wider than the viewport at 320 / 360 / 390 / 420 / 768 px (main window, the map pop-out, two
   other pop-outs), as a desktop window and with phone emulation (where Chrome would zoom a too wide page out),
   plus the desktop layout at 820 / 1024 px.
2. mobile map mode in Chromium device emulation (CDP Emulation.*, touch on): 360x780, 390x844 portrait, 780x360,
   844x390 landscape, 768x1024 tablet: the map canvas covers >= 95 % of the visual viewport, the bar is <= 40 px,
   touch targets >= 44 px, text >= 12 px, the menu sheet opens / closes, each module opens as a full-screen sheet and
   returns to the map, rotation re-lays out without a reload, one-finger pan moves the map, no horizontal scroll;
   the map pop-out on a touch device at desktop size uses the mobile layout too.
Ports from smoke_shell (X4C_SMOKE_PORT / PIPE / CDP / PROFILE / X4C_TMP). Stops only what it started.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import smoke_shell as sm  # noqa: E402
from cdp import Browser  # noqa: E402

results: list[tuple[bool, str]] = []
MAP_READY = "window.__x4map && window.__x4map.w > 0 && window.__x4map.S.player"


def check(ok, what):
    results.append((bool(ok), what))
    print(("PASS " if ok else "FAIL ") + what, flush=True)


async def emulate(p, w, h, mobile=True, touch=True, dpr=2):
    land = w > h
    await p.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": dpr if mobile else 1, "mobile": mobile,
                                                       "screenOrientation": {"type": "landscapePrimary" if land else "portraitPrimary", "angle": 90 if land else 0}})
    await p.call("Emulation.setTouchEmulationEnabled", {"enabled": touch, "maxTouchPoints": 5 if touch else 1})


async def open_page(b, url, w, h, mobile=True, touch=True, lang="en", font=100):
    p = await b.page("about:blank", w, h)
    await emulate(p, w, h, mobile, touch)
    await p.goto(sm.BASE + "/"); await asyncio.sleep(0.6)
    await p.eval(f"localStorage.clear(); localStorage.setItem('x4c.lang', '{lang}'); localStorage.setItem('x4c.ui', JSON.stringify({{view: 'map', font: {font}}})); true")
    await p.goto(sm.BASE + url)
    try:
        await p.wait_for(MAP_READY if url in ("/", "/?panel=map") else "document.querySelector('main')", 20)
    except Exception:  # noqa: BLE001 - reported by the checks below
        pass
    await asyncio.sleep(1.5)
    return p

OVER_JS = r"""(() => { const de = document.documentElement;
  const wide = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > window.innerWidth + 1
      && !(e.parentElement && e.parentElement.getBoundingClientRect().right > window.innerWidth + 1); })
    .slice(0, 3).map((e) => e.tagName + ' [' + (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 24)) + '] ' + Math.round(e.getBoundingClientRect().right));
  return { sw: de.scrollWidth, iw: window.innerWidth, vw: Math.round(window.visualViewport ? window.visualViewport.width : 0), wide }; })()"""


async def overflow(b):
    bad, n = [], 0
    for mobile in (False, True):
        for w in (320, 360, 390, 420, 768):
            for url in ("/", "/?panel=map", "/?panel=objects", "/?panel=log"):
                p = await open_page(b, url, w, 800, mobile=mobile, touch=mobile)
                r = await p.eval(OVER_JS)
                n += 1
                if r["sw"] > w or r["iw"] != w:
                    bad.append((("phone " if mobile else "window ") + f"{w} {url}", r))
                await b.close_page(p)
    for w in (820, 1024):
        p = await open_page(b, "/", w, 800, mobile=False, touch=False)
        r = await p.eval(OVER_JS); n += 1
        if r["sw"] > w or r["iw"] != w:
            bad.append((f"window {w} / (desktop layout)", r))
        await b.close_page(p)
    check(not bad, f"overflow: no page wider than the viewport at 320-1024 px, window and phone emulation ({n} pages; {len(bad)} too wide: {bad[:3]})")


MOB_JS = r"""(() => { const vv = window.visualViewport, W = vv ? vv.width : innerWidth, H = vv ? vv.height : innerHeight;
  const shell = document.querySelector('[data-mobile-shell]'), bar = document.querySelector('[data-mobile-bar]');
  const cv = document.querySelector('[data-mobile-map] canvas');
  let cover = 0; if (cv) { const r = cv.getBoundingClientRect(); cover = Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0)) / (W * H); }
  const tgt = [...document.querySelectorAll('[data-mobile-bar] button, [data-mobile-zoom] button')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  const small = [...document.querySelectorAll('[data-mobile-bar] *')].filter((e) => e.childElementCount === 0 && e.textContent.trim()).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((s) => s < 12);
  return { shell: !!shell, desktop: !!document.querySelector('nav [role=tab]'), cover: Math.round(cover * 1000) / 10, bar: bar ? Math.round(bar.getBoundingClientRect().height) : null,
           tgt, small, hs: document.documentElement.scrollWidth > innerWidth, W: Math.round(W), H: Math.round(H),
           cvW: cv ? Math.round(cv.getBoundingClientRect().width) : 0, cvH: cv ? Math.round(cv.getBoundingClientRect().height) : 0 }; })()"""


KEEP_JS = r"""(() => { const m = window.__x4map, slot = document.querySelector('[data-mobile-map]'); if (!m || !slot) return null;
  const body = slot.getBoundingClientRect(), bar = document.querySelector('[data-mobile-bar]').getBoundingClientRect(), z = document.querySelector('[data-mobile-zoom]').getBoundingClientRect();
  const rel = (r) => [r.left - body.left, r.top - body.top, r.right - body.left, r.bottom - body.top];
  const B = rel(bar), Z = rel(z), hit = (a, b) => a && a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  m.dirty = true; if (m.frame) m.frame(performance.now());
  const boxes = (m.lastLabels || []).map((l) => ['label ' + l.text, l.box]).concat((m.edgeHits || []).flatMap((h) => [['edge', h.arrow], ['edge label', h.label]]));
  const bad = boxes.filter(([, b]) => Array.isArray(b) && (hit(b, B) || hit(b, Z))).slice(0, 4).map(([n, b]) => n + ' ' + b.map(Math.round));
  const fb = document.querySelector('.x4map-root .followbadge'), fr = fb && fb.offsetParent !== null && !fb.hidden ? fb.getBoundingClientRect() : null;
  // "directly below the bar": nothing but the bar or the map's top row (info / Layers) above the banner
  const above = fr ? Math.max(bar.bottom, ...['.mapinfo', '.layers-btn'].map((q) => document.querySelector('.x4map-root ' + q)).filter(Boolean)
    .map((e) => e.getBoundingClientRect()).filter((r) => r.height && r.bottom <= fr.top + 1 && r.left < fr.right && r.right > fr.left).map((r) => r.bottom)) : 0;
  return { n: boxes.length, bad, gap: fr && fr.height ? Math.round(fr.top - above) : null, below: fr ? Math.round(fr.top - bar.bottom) : null,
           insets: !!document.querySelector('.x4map-root.x4map-insets'), zoomHidden: !!m.zoomHidden }; })()"""


def _mob_ok(r):
    return (r["shell"] and not r["desktop"] and r["cover"] >= 95 and r["bar"] is not None and r["bar"] <= 40 and not r["hs"] and not r["small"]
            and all(w >= 44 and h >= 40 for w, h in r["tgt"]) and len(r["tgt"]) >= 7)


async def tap(p, js_el):
    c = await p.center_of(js_el)
    if not c:
        return False
    x, y = c
    await p.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    await p.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    return True


async def mobile(b, shots: Path | None):
    sizes = [("portrait_360x780", 360, 780), ("portrait_390x844", 390, 844), ("landscape_780x360", 780, 360), ("landscape_844x390", 844, 390), ("tablet_768x1024", 768, 1024)]
    for name, w, h in sizes:
        p = await open_page(b, "/", w, h)
        r = await p.eval(MOB_JS)
        check(_mob_ok(r), f"mobile {name}: map {r['cover']} % of the visual viewport, bar {r['bar']} px, targets {r['tgt'][:4]}..., text >= 12 px {not r['small']}, no h-scroll {not r['hs']} ({r})")
        if shots:
            await p.screenshot(shots / f"mobile_{name}.png")
        # map v1.4.1 hooks: no label / edge indicator under the bar or the thumb cluster; the banner right below the bar
        k = await p.eval(KEEP_JS)
        check(k and k["insets"] and k["zoomHidden"] and k["n"] > 0 and not k["bad"] and k["gap"] is not None and 0 <= k["gap"] <= 12,
              f"mobile {name}: {k and k['n']} labels / edge indicators, none under the bar or the thumb cluster; follow banner directly below the bar / the map's top row ({k and k['gap']} px gap, {k and k['below']} px under the bar) ({k})")
        # menu sheet opens / closes; its rows are touch size
        await tap(p, "document.querySelector('[data-mobile-menu-btn]')"); await asyncio.sleep(0.7)
        m = await p.eval("""(() => { const s = document.querySelector('[data-mobile-menu]'); if (!s) return null; const r = s.getBoundingClientRect();
            const rows = [...s.querySelectorAll('button')].filter((e) => e.offsetParent !== null).map((e) => Math.round(e.getBoundingClientRect().height));
            return { w: Math.round(r.width), inside: r.left >= -1 && r.right <= innerWidth + 1, rows: rows.length, low: rows.filter((x) => x < 44).length,
                     follow: !!s.querySelector('[data-mobile-follow] select'), hs: document.documentElement.scrollWidth > innerWidth }; })()""")
        if shots and name in ("portrait_390x844", "landscape_844x390"):
            await p.screenshot(shots / f"mobile_menu_{name}.png")
        await tap(p, "document.querySelector('[data-mobile-menu] [data-mobile-close]')"); await asyncio.sleep(0.7)
        gone = await p.eval("!document.querySelector('[data-mobile-menu]')")
        check(m and m["inside"] and m["rows"] >= 12 and m["low"] == 0 and m["follow"] and not m["hs"] and gone,
              f"mobile {name}: the menu sheet opens inside the screen (rows >= 44 px, the map's follow selector inside) and closes ({m}, closed {gone})")
        # the modules open as full-screen sheets and go back to the map (all seven at 390x844, one elsewhere)
        views = ["objects", "info", "property", "log", "missions", "factions", "economy"] if name == "portrait_390x844" else ["log"]
        bad = []
        for v in views:
            await tap(p, "document.querySelector('[data-mobile-menu-btn]')"); await asyncio.sleep(0.6)
            await tap(p, f"document.querySelector('[data-mobile-view={v}]')"); await asyncio.sleep(0.9)
            s = await p.eval(f"""(() => {{ const s = document.querySelector('[data-mobile-sheet={v}]'); if (!s) return null; const r = s.getBoundingClientRect();
                return {{ full: r.left <= 1 && r.top <= 1 && r.right >= innerWidth - 1 && r.bottom >= innerHeight - 1, hs: document.documentElement.scrollWidth > innerWidth,
                         menu: !!document.querySelector('[data-mobile-menu]') }}; }})()""")
            if shots and v in ("log", "missions") and name in ("portrait_390x844", "landscape_844x390"):
                await p.screenshot(shots / f"mobile_view_{v}_{name}.png")
            await tap(p, f"document.querySelector('[data-mobile-sheet={v}] [data-mobile-back]')"); await asyncio.sleep(0.8)
            back = await p.eval("[!document.querySelector('[data-mobile-sheet]'), window.__x4ui.getUI().view]")
            if not (s and s["full"] and not s["hs"] and not s["menu"] and back[0] and back[1] == "map"):
                bad.append((v, s, back))
        check(not bad, f"mobile {name}: {', '.join(views)} open as full-screen sheets over the map and 'Map' returns to it ({bad[:2]})")
        await b.close_page(p)

    # rotation without a reload; one-finger pan
    p = await open_page(b, "/", 390, 844)
    await p.eval("window.__noReload = 1; true")
    await emulate(p, 844, 390); await asyncio.sleep(1.2)
    r = await p.eval(MOB_JS)
    kept = await p.eval("window.__noReload === 1")
    check(kept and _mob_ok(r) and abs(r["cvW"] - 844) <= 2 and abs(r["cvH"] - 390) <= 2,
          f"mobile: portrait -> landscape re-lays out without a reload (canvas {r['cvW']}x{r['cvH']}, cover {r['cover']} %, bar {r['bar']} px, same page {kept})")
    await emulate(p, 390, 844); await asyncio.sleep(1.2)
    r = await p.eval(MOB_JS)
    check(await p.eval("window.__noReload === 1") and _mob_ok(r) and abs(r["cvW"] - 390) <= 2, f"mobile: landscape -> portrait again ({r['cvW']}x{r['cvH']}, cover {r['cover']} %)")
    c0 = await p.eval("[window.__x4map.view.cx, window.__x4map.view.cz, window.__x4map.cam]")
    x, y = 195, 450
    await p.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    for i in range(1, 9):
        await p.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x + i * 12, "y": y + i * 6}]}); await asyncio.sleep(0.03)
    await p.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}); await asyncio.sleep(0.5)
    c1 = await p.eval("[window.__x4map.view.cx, window.__x4map.view.cz, window.__x4map.cam]")
    check(c0 != c1 and c1[2] == "manual", f"mobile: a one-finger drag on the map pans it ({c0} -> {c1})")
    # two-finger pinch
    s0 = await p.eval("window.__x4map.view.scale")
    await p.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 150, "y": 450, "id": 1}, {"x": 240, "y": 450, "id": 2}]})
    for i in range(1, 9):
        await p.call("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 150 - i * 8, "y": 450, "id": 1}, {"x": 240 + i * 8, "y": 450, "id": 2}]}); await asyncio.sleep(0.03)
    await p.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}); await asyncio.sleep(0.5)
    s1 = await p.eval("window.__x4map.view.scale")
    check(s1 > s0 * 1.2, f"mobile: a two-finger pinch zooms the map ({s0} -> {s1})")
    # thumb zoom
    s2 = await p.eval("window.__x4map.view.scale")
    await tap(p, "document.querySelector('[data-mobile-zoom] button')"); await asyncio.sleep(0.6)
    s3 = await p.eval("window.__x4map.view.scale")
    check(s3 > s2, f"mobile: the + thumb button zooms in ({s2} -> {s3})")
    await b.close_page(p)

    # the map pop-out on a touch device at desktop size, and the same pop-out without touch (desktop window)
    p = await open_page(b, "/?panel=map", 1280, 800, mobile=True, touch=True)
    r = await p.eval(MOB_JS)
    check(r["shell"] and r["cover"] >= 95, f"mobile: /?panel=map on a touch device at 1280x800 uses the mobile layout ({r['cover']} %, bar {r['bar']})")
    if shots:
        await p.screenshot(shots / "mobile_popout_touch_1280x800.png")
    await b.close_page(p)
    p = await open_page(b, "/?panel=map", 1280, 800, mobile=False, touch=False)
    r = await p.eval("[!!document.querySelector('[data-mobile-shell]'), !!document.querySelector('header')]")
    check(r == [False, True], f"desktop: /?panel=map in a desktop window keeps the pop-out layout ({r})")
    await b.close_page(p)
    p = await open_page(b, "/", 1920, 1040, mobile=False, touch=False)
    r = await p.eval("[!!document.querySelector('[data-mobile-shell]'), document.querySelectorAll('nav [role=tab]').length, !!document.querySelector('html.x4c-mobile')]")
    check(r[0] is False and r[1] >= 8 and r[2] is False, f"desktop: 1920x1040 keeps the desktop shell (top bar, navigation, workspace) ({r})")
    if shots:
        await p.screenshot(shots / "mobile_desktop_1920x1040.png")
    await b.close_page(p)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", type=Path, required=True)
    ap.add_argument("--only", choices=["overflow", "mobile"], default=None)
    ap.add_argument("--shots", type=Path, default=None)
    a = ap.parse_args()
    if a.shots:
        a.shots.mkdir(parents=True, exist_ok=True)
    state = tempfile.mkdtemp(prefix="x4c-mobile-", dir=sm.TMPDIR)
    srv, sim = sm.start_world(a.dist.resolve(), state, None)
    try:
        time.sleep(4)

        async def run():
            async with Browser(1280, 900, port=int(os.environ.get("X4C_SMOKE_CDP", "9351")), profile=os.environ.get("X4C_SMOKE_PROFILE", "headless-mobile")) as b:
                if a.only in (None, "overflow"):
                    await overflow(b)
                if a.only in (None, "mobile"):
                    await mobile(b, a.shots)
        asyncio.run(run())
    finally:
        sm.stop(sim); sm.stop(srv)
    failed = [w for ok, w in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
