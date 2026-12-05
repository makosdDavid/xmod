"""Player balance history (server.py EconomyHistory): bounded size, down-sampling with income / expenses kept,
restart survival, pause handling, an older save loaded, malformed files, the HTTP endpoint.
Pure unit test, no server process, writes only into a temporary folder.

    uv run --locked python tests\\test_econ_history.py
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import server  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    pass

results: list[tuple[bool, str]] = []


def check(ok, what):
    results.append((bool(ok), what))
    print(("PASS " if ok else "FAIL ") + what, flush=True)


def P(gt, money, name="Cpt"):
    return {"type": "player", "name": name, "gametime": gt, "money": money}


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="x4c-econ-", dir=os.environ.get("X4C_TMP") or None))

    # ---- basic: points, income / expenses, finest spacing
    h = server.EconomyHistory(tmp / "a")
    h.add(P(1000.0, 1_000_000))
    for i in range(1, 61):                      # 60 s of messages: +100 every second, -400 on every 10th second
        h.add(P(1000.0 + i, 1_000_000 + 100 * i - 400 * (i // 10)))
    v = h.view()
    inc, exp = sum(p[2] for p in v["pts"]), sum(p[3] for p in v["pts"])
    check(v["key"] == "Cpt" and v["pts"][-1][1] == 1_000_000 + 6000 - 2400, f"latest point = the latest balance ({v['pts'][-1]})")
    check(inc - exp == v["pts"][-1][1] - v["pts"][0][1] and exp == 6 * 300, f"income - expenses = balance change ({inc} - {exp})")
    gaps = [b[0] - a[0] for a, b in zip(v["pts"], v["pts"][1:])]
    check(len(v["pts"]) <= 8 and all(g <= 10.0 + 1e-6 for g in gaps[:-1]), f"recent points are at most 10 game-s apart, merged ({len(v['pts'])} points)")

    # ---- pause: game time stands still -> nothing new
    n0 = len(h.view()["pts"])
    for _ in range(200):
        h.add(P(1060.0, h.view()["pts"][-1][1]))
    check(len(h.view()["pts"]) == n0, "paused game (same game time, same money): no new points")
    # a transaction while paused (same game time) still counts, merged into the newest point
    e0 = sum(p[3] for p in h.view()["pts"])
    h.add(P(1060.0, h.view()["pts"][-1][1] - 500))
    check(sum(p[3] for p in h.view()["pts"]) == e0 + 500 and len(h.view()["pts"]) == n0, "money change while paused is recorded without a new time point")

    # ---- an older save loaded: the abandoned future is dropped, a new session starts there
    h.add(P(1030.0, 5))
    v = h.view()
    check(v["pts"][-1][0] <= 1030.0 and all(p[0] <= 1030.0 for p in v["pts"]) and v["sess"] == 1030.0, f"game time jumped back: later points dropped, session restarts ({v['pts'][-2:]}, sess {v['sess']})")

    # ---- bounded: 40 game days at 5 s steps
    b = server.EconomyHistory(tmp / "b")
    t, m = 0.0, 10_000_000
    while t < 40 * 86400:
        t += 5.0
        m += 37 if int(t) % 2 else -11
        b.add(P(t, m))
    b.compact(b.series["Cpt"])
    pts = b.view()["pts"]
    span = pts[-1][0] - pts[0][0]
    check(len(pts) <= server.ECON_MAX_POINTS and span <= server.ECON_MAX_SPAN + 1, f"40 game days -> {len(pts)} points over {span / 86400:.1f} days (cap {server.ECON_MAX_POINTS}, 30 days)")
    old = [q for q in pts if pts[-1][0] - q[0] > 8 * 86400]
    gaps = [z[0] - x[0] for x, z in zip(old, old[2:])]       # every point and the next-but-one span >= the tier spacing
    check(gaps and min(gaps) >= 3600 - 1e-6 and len(old) <= 2 * 23 * 24 + 2, f"points older than 7 days: <= 2 per game hour ({len(old)} points, min 2-step gap {min(gaps) if gaps else None})")
    inc = sum(q[2] for q in pts[1:]); exp = sum(q[3] for q in pts[1:])
    check(inc - exp == pts[-1][1] - pts[0][1], "down-sampling keeps income - expenses = balance change")

    # ---- restart survival
    b.save()
    b2 = server.EconomyHistory(tmp / "b")
    check(b2.view()["pts"] == pts and b2.view()["sess"] == b.view()["sess"], f"history survives a restart ({len(b2.view()['pts'])} points)")
    size = (tmp / "b" / server.ECON_FILE).stat().st_size
    check(size < 400 * 1024, f"file stays small ({size // 1024} KB)")
    b2.add(P(pts[-1][0] + 20, pts[-1][1] + 1))
    check(b2.view()["pts"][-1][1] == pts[-1][1] + 1, "after a restart new points continue the series")

    # ---- several saves: at most ECON_MAX_SERIES kept; the current one is served
    for i in range(6):
        b2.add(P(100.0 + i, 1, name=f"Save {i}"))
    check(len(b2.series) == server.ECON_MAX_SERIES and b2.view()["key"] == "Save 5", f"at most {server.ECON_MAX_SERIES} saves kept, the current one served ({sorted(b2.series)})")

    # ---- malformed input is ignored
    c = server.EconomyHistory(tmp / "c")
    for bad in ({"gametime": "x", "money": 1}, {"gametime": 1.0, "money": None}, {"gametime": float("nan"), "money": 1},
                {"gametime": -5, "money": 1}, {"gametime": True, "money": 1}, {}):
        c.add(bad)
    check(c.view()["pts"] == [], "player messages without numeric game time / money add nothing")

    # ---- malformed files: kept as .bad, empty history
    for name, content in (("d", b"{not json"), ("e", json.dumps({"v": 2, "series": []}).encode()), ("f", b"x" * (server.ECON_FILE_MAX + 1))):
        d = tmp / name
        d.mkdir()
        (d / server.ECON_FILE).write_bytes(content)
        e = server.EconomyHistory(d)
        check(e.view()["pts"] == [] and (d / (server.ECON_FILE.replace(".json", ".json.bad"))).is_file() and not (d / server.ECON_FILE).is_file(),
              f"malformed file '{name}' -> empty history, file kept as .bad")
    g = tmp / "g"
    g.mkdir()
    (g / server.ECON_FILE).write_text(json.dumps({"v": 1, "series": [{"key": "K", "sess": 5, "upd": 1, "pts": [[1, 10, 0, 0], ["x"], [0, 5, 0, 0], [3, 12, 2, 0], [4, 1, -1, 0]]}]}))
    check(server.EconomyHistory(g).view()["pts"] == [[1.0, 10, 0, 0], [3.0, 12, 2, 0]], "bad points in a valid file are skipped (wrong shape, time going back, negative sums)")

    # ---- the HTTP endpoint (in-process app, read-only GET)
    async def http():
        from aiohttp.test_utils import TestClient, TestServer
        hub = server.Hub(None)
        hub.econ = server.EconomyHistory(tmp / "h")
        for i in range(30):
            hub.on_pipe_line(json.dumps(P(500.0 + i * 11, 1000 + i)), 1)
        app = server.make_app(hub, 8899, ROOT / "web", server.LayoutStore(tmp / "h"))
        async with TestClient(TestServer(app, host="127.0.0.1", port=8899)) as cl:
            r = await cl.get("/api/economy/history", headers={"Host": "127.0.0.1:8899"})
            d = await r.json()
            r2 = await cl.get("/api/economy/history?since=700", headers={"Host": "127.0.0.1:8899"})
            d2 = await r2.json()
            r3 = await cl.get("/api/economy/history?since=abc", headers={"Host": "127.0.0.1:8899"})
            r4 = await cl.get("/api/economy/history", headers={"Host": "evil.example:8899"})
            return r.status, d, d2, r3.status, r4.status, r.headers.get("Content-Security-Policy", "")
    st, d, d2, s3, s4, csp = asyncio.run(http())
    check(st == 200 and len(d["pts"]) == 30 and d["key"] == "Cpt", f"GET /api/economy/history serves the current series ({len(d['pts'])} points)")
    check(all(p[0] > 700 for p in d2["pts"]) and len(d2["pts"]) < 30, f"?since=<game s> returns only newer points ({len(d2['pts'])})")
    check(s3 == 400 and s4 == 403 and "default-src 'self'" in csp, f"bad 'since' -> 400, foreign Host -> 403, CSP kept ({s3}, {s4})")

    failed = [w for ok, w in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
