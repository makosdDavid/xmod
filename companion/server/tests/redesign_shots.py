"""Screenshots of the redesigned Missions / Logbook views and the panel states (review, not a gate).

  uv run --locked python tests/redesign_shots.py --dist DIR [--out DIR] [--prefix missions]

Phase 1: own server + simulator (smoke_shell.start_world; X4C_SMOKE_PORT / X4C_SMOKE_PIPE / X4C_SMOKE_CDP /
X4C_SMOKE_PROFILE): both views full (1920x1040, 1366x768), as small panels, Hungarian, UI scale 80 / 160 %,
the empty state (the lists emptied in the page). Phase 2: own server WITHOUT the simulator and with a fresh state
dir: the "no game" state. Stops only the processes it started.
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

PREFIX = "missions"


async def shot(p, out: Path, name: str):
    await asyncio.sleep(0.5)
    await p.screenshot(out / f"{PREFIX}_{name}.png")
    print("shot", name, flush=True)


async def phase1(b, out: Path):
    for view in ("missions", "log"):
        for w, h in ((1920, 1040), (1366, 768)):
            p = await sm.fresh(b, w=w, h=h)
            await p.eval(f"window.__x4ui.setView({json.dumps(view)}); true"); await asyncio.sleep(1.5)
            if view == "missions":
                await p.click_el("document.querySelector('[data-mission-row]')"); await asyncio.sleep(0.6)
            await shot(p, out, f"{view}_full_{w}x{h}")
            await b.close_page(p)
        p = await sm.fresh(b, lang="hu", w=1600, h=1000)
        await p.eval(f"window.__x4ui.setView({json.dumps(view)}); true"); await asyncio.sleep(1.5)
        await shot(p, out, f"{view}_hu")
        await b.close_page(p)
        for font in (80, 160):
            p = await sm.fresh(b, font=font, w=1600, h=1000)
            await p.eval(f"window.__x4ui.setView({json.dumps(view)}); true"); await asyncio.sleep(1.5)
            await shot(p, out, f"{view}_scale{font}")
            await b.close_page(p)
        p = await b.page("about:blank", 420, 860)
        await p.goto(sm.BASE + "/"); await asyncio.sleep(0.8)
        await p.eval("localStorage.setItem('x4c.ui', JSON.stringify({view: 'map', font: 100})); localStorage.setItem('x4c.lang', 'en'); true")
        await p.goto(sm.BASE + f"/?panel={view}"); await asyncio.sleep(3.0)
        if view == "missions":
            await p.click_el("document.querySelector('[data-mission-row]')"); await asyncio.sleep(0.6)
        await shot(p, out, f"{view}_small_420x860")
        await b.close_page(p)
    # dashboard: the 'all' preset (both as small panels in the grid)
    p = await sm.fresh(b, w=1920, h=1040)
    await p.eval("window.__x4ui.applyPreset('all'); true"); await asyncio.sleep(2.0)
    await shot(p, out, "all_1920x1040")
    await b.close_page(p)
    # empty: the lists emptied in the page (the simulator always has missions / entries)
    p = await sm.fresh(b, w=1600, h=1000)
    await p.eval("window.__x4ui.applyPreset('all'); true"); await asyncio.sleep(1.5)
    await p.eval("""(() => { const S = window.__x4c, bus = window.__x4map.c.bus;
        const clear = () => { S.missions = []; S.offers = []; S.log.length = 0; S.ticker.length = 0; bus.emit('missions'); bus.emit('log', { items: [] }); };
        clear(); window.__x4cclr = setInterval(clear, 100); setTimeout(() => clearInterval(window.__x4cclr), 4000); return true; })()""")
    await asyncio.sleep(1.5)
    await shot(p, out, "empty_all")
    await b.close_page(p)


async def phase2(b, out: Path):
    for view, size in (("missions", (1600, 1000)), ("log", (1600, 1000)), ("all", (1920, 1040))):
        p = await b.page("about:blank", *size)
        await p.goto(sm.BASE + "/"); await asyncio.sleep(0.8)
        await p.eval("localStorage.clear(); localStorage.setItem('x4c.lang', 'en'); true")
        await p.goto(sm.BASE + "/"); await asyncio.sleep(3.0)
        if view == "all":
            await p.eval("window.__x4ui.applyPreset('all'); true")
        else:
            await p.eval(f"window.__x4ui.setView({json.dumps(view)}); true")
        await asyncio.sleep(1.5)
        await shot(p, out, f"nogame_{view}")
        await b.close_page(p)


def main() -> int:
    global PREFIX
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path(r"D:\X4-backups\work\shots"))
    ap.add_argument("--prefix", default="missions")
    a = ap.parse_args()
    PREFIX = a.prefix
    a.out.mkdir(parents=True, exist_ok=True)
    port = int(os.environ.get("X4C_SMOKE_CDP", "9350"))
    prof = os.environ.get("X4C_SMOKE_PROFILE", "headless-redesign")
    state = tempfile.mkdtemp(prefix="x4c-redesign-", dir=sm.TMPDIR)
    srv, sim = sm.start_world(a.dist.resolve(), state, None)
    try:
        time.sleep(4)
        async def run1():
            async with Browser(1920, 1040, port=port, profile=prof) as b:
                await phase1(b, a.out)
        asyncio.run(run1())
    finally:
        sm.stop(sim); sm.stop(srv)
    time.sleep(2)
    # phase 2: a server with no game behind it (no simulator) and an empty state dir
    state2 = tempfile.mkdtemp(prefix="x4c-redesign-nogame-", dir=sm.TMPDIR)
    srv2, sim2 = sm.start_world(a.dist.resolve(), state2, None)
    sm.stop(sim2)                       # the simulator is not wanted here: stop it at once
    try:
        time.sleep(3)
        async def run2():
            async with Browser(1920, 1040, port=port, profile=prof) as b:
                await phase2(b, a.out)
        asyncio.run(run2())
    finally:
        sm.stop(srv2)
    return 0


if __name__ == "__main__":
    sys.exit(main())
