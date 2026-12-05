"""Redesign checks, phase C (Missions, Logbook) and the shared shell elements - run by smoke_shell.py.

Real browser, real build, the simulator's data (and the bridge 1.40 fields when the data has them):
layout at every size / scale / language (no horizontal scroll, no visible scrollbar, nothing outside its
panel), keyboard navigation, the game's colours by meaning, no upper-casing, groups in the game's order and
their remembered open / closed state, the description clamp, the offers tab, logbook tabs / time groups /
search / "Show on map", value-change feedback and the designed panel states.
"""
from __future__ import annotations

import asyncio
import json

from style_checks import JS_LIB

GAME_ORDER = ["plot", "guild", "other", "upkeep", "guidance"]
MISSION = (255, 191, 0)          # text_mission
LOGHL = (255, 0, 0)              # text_logbook_highlight
TIP = (77, 181, 255)             # azure_bright (tip)

LAYOUT_JS = r"""(() => { const sec = document.querySelector('section[data-panel=%s]'); if (!sec) return { missing: true };
  const de = document.documentElement, sr = sec.getBoundingClientRect(), out = { hscroll: sec.scrollWidth > sec.clientWidth + 1, page: de.scrollWidth > de.clientWidth + 1, bars: [], outside: [], upper: [] };
  for (const e of sec.querySelectorAll('*')) {
    const cs = getComputedStyle(e);
    if (e.offsetParent === null && cs.position !== 'fixed') continue;
    if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1 && e.offsetWidth - e.clientWidth > 2) out.bars.push(e.className.toString().slice(0, 50));
    if (/(auto|scroll)/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1) out.bars.push('x:' + e.className.toString().slice(0, 50));
    if (cs.textTransform === 'uppercase') out.upper.push(e.tagName);
    { const r = e.getBoundingClientRect();     // every visible element of the panel stays inside it
      if (r.width > 1 && (r.right > sr.right + 1 || r.left < sr.left - 1)) out.outside.push(e.tagName + ':' + (e.textContent || '').trim().slice(0, 30)); }
  }
  // the page itself (shell: top bar, navigation) - reported, owned by the shell, not by this panel
  if (out.page) out.wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > de.clientWidth + 1 && !(e.parentElement && e.parentElement.getBoundingClientRect().right > de.clientWidth + 1))
    .slice(0, 2).map((e) => e.tagName + ' [' + (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30)) + '] ' + Math.round(e.getBoundingClientRect().right) + '/' + de.clientWidth);
  return out; })()"""


def _ok_layout(r) -> bool:
    return r and not r.get("missing") and not r["hscroll"] and not r["bars"] and not r["outside"] and not r["upper"]


async def redesign_checks(b, base: str, check, map_ready: str, fresh) -> None:
    # ---- layout: both views, full at two sizes, scale 80 / 160 %, both languages, and as small panels
    for view in ("missions", "log"):
        res = []
        for lang, font, w, h in (("en", 100, 1920, 1040), ("en", 100, 1366, 768), ("hu", 100, 1366, 768), ("en", 80, 1600, 1000), ("en", 160, 1600, 1000), ("hu", 160, 1366, 768)):
            p = await fresh(b, lang=lang, font=font, w=w, h=h)
            await p.eval(f"window.__x4ui.setView({json.dumps(view)}); true"); await asyncio.sleep(1.4)
            if view == "missions":
                await p.click_el("document.querySelector('[data-mission-row]')"); await asyncio.sleep(0.5)
            r = await p.eval(LAYOUT_JS % view)
            res.append((f"{lang} {font}% {w}x{h}", r))
            await b.close_page(p)
        for w, h in ((420, 860), (700, 600)):
            p = await b.page("about:blank", w, h)
            await p.goto(base + "/"); await asyncio.sleep(0.6)
            await p.eval("localStorage.clear(); localStorage.setItem('x4c.ui', JSON.stringify({view: 'map', font: 100})); true")
            await p.goto(base + f"/?panel={view}"); await asyncio.sleep(3.0)
            if view == "missions":
                await p.click_el("document.querySelector('[data-mission-row]')"); await asyncio.sleep(0.5)
            res.append((f"small {w}x{h}", await p.eval(LAYOUT_JS % view)))
            await b.close_page(p)
        page = [(k, r.get("wide")) for k, r in res if r and r.get("page")]
        if page:   # not this panel's: the shell's top bar is wider than a small pop-out (same with Objects / Property)
            print(f"NOTE {view}: the PAGE scrolls horizontally (shell, outside the panel): {page}", flush=True)
        bad = [(k, r) for k, r in res if not _ok_layout(r)]
        check(not bad, f"{view}: no horizontal scroll in the panel, no visible scrollbar, nothing outside the panel, no upper-casing "
                       f"at 1920x1040 / 1366x768 / 80 % / 160 % / en + hu / small panel ({len(res)} layouts; {bad[:2]})")

    # ---- Missions: groups, active pin, clamp, offers, keyboard, colours
    p = await fresh(b, w=1920, h=1040)
    await p.eval(JS_LIB)
    await p.eval("window.__x4ui.setView('missions'); true"); await asyncio.sleep(1.5)
    st = await p.eval("""(() => { const g = [...document.querySelectorAll('[data-mission-group]')].map((e) => e.getAttribute('data-mission-group'));
        const pin = document.querySelector('[data-active-mission]'), pcs = pin ? getComputedStyle(pin) : null;
        const name = pin && pin.querySelector('[data-mission-name=active]');
        const rows = [...document.querySelectorAll('[data-mission-row]')];
        const filled = rows.filter((r) => !r.classList.contains('x4-sel') && __st.parse(getComputedStyle(r).backgroundColor)[3] > 0.05).length;
        return { groups: g, pin: !!pin, edge: pcs && __st.parse(pcs.borderLeftColor), edgeW: pcs && pcs.borderLeftWidth, name: name && __st.parse(getComputedStyle(name).color),
                 rows: rows.length, filled, heads: [...document.querySelectorAll('[data-mission-group] [data-group-head] button')].map((e) => e.getAttribute('aria-expanded')) }; })()""".replace("__st.", "window.__st."))
    order_ok = st["groups"] == [k for k in GAME_ORDER if k in st["groups"]] and len(st["groups"]) >= 2
    check(order_ok and st["pin"] and st["edgeW"] == "3px" and tuple(st["edge"][:3]) == MISSION and tuple(st["name"][:3]) == MISSION
          and st["rows"] > 0 and st["filled"] == 0,
          f"Missions: groups in the game's order {st['groups']}, active mission pinned with the amber (text_mission) edge and name, no fill on the rows ({st})")
    # collapse a group, reload: it stays closed
    g0 = st["groups"][0]
    await p.click_el(f"document.querySelector('[data-mission-group={g0}] [data-group-head] button')"); await asyncio.sleep(0.5)
    closed = await p.eval(f"document.querySelector('[data-mission-group={g0}] [data-group-head] button').getAttribute('aria-expanded')")
    await p.goto(base + "/"); await p.wait_for(map_ready, 25)
    await p.eval("window.__x4ui.setView('missions'); true"); await asyncio.sleep(1.5)
    after = await p.eval(f"(() => {{ const b = document.querySelector('[data-mission-group={g0}] [data-group-head] button'); return b && b.getAttribute('aria-expanded'); }})()")
    rows_in = await p.eval(f"document.querySelectorAll('[data-mission-group={g0}] [data-mission-row]').length")
    check(closed == "false" and after == "false" and rows_in == 0, f"Missions: a collapsed group stays collapsed after a reload ({g0}: {closed} -> {after}, rows {rows_in})")
    # the group header is a real button: Enter on it re-opens the group
    await p.eval(f"document.querySelector('[data-mission-group={g0}] [data-group-head] button').focus(); true")
    for typ in ("keyDown", "keyUp"):     # a real Enter (with its text "\r", which is what activates a focused button)
        await p.call("Input.dispatchKeyEvent", {"type": typ, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "nativeVirtualKeyCode": 13, **({"text": "\r"} if typ == "keyDown" else {})})
    await asyncio.sleep(0.5)
    reopened = await p.eval(f"[document.querySelector('[data-mission-group={g0}] [data-group-head] button').getAttribute('aria-expanded'), document.querySelectorAll('[data-mission-group={g0}] [data-mission-row]').length]")
    check(reopened[0] == "true" and reopened[1] > 0, f"Missions: Enter on a focused group header opens the group again ({reopened})")
    # keyboard: focus the list, arrows move the selection, the briefing follows
    await p.eval("document.querySelector('[data-missions-list]').focus(); true")
    ids = []
    for _ in range(3):
        await p.key("ArrowDown", code="ArrowDown", vk=40); await asyncio.sleep(0.3)
        ids.append(await p.eval("(() => { const r = document.querySelector('[data-mission-row][aria-current=true]'); const d = document.querySelector('[data-mission-pane] [data-mission-detail]'); return [r && r.getAttribute('data-key'), d && d.getAttribute('data-mission-detail')]; })()"))
    kb_ok = all(a and a == d for a, d in ids) and len({a for a, _ in ids}) == 3
    check(kb_ok, f"Missions: arrow keys move the selection and the briefing follows ({ids})")
    # description: two lines, opens on click
    dsc = await p.eval("""(async () => { const d = document.querySelector('[data-mission-pane] [data-desc]'); if (!d) return null;
        const a = [d.getAttribute('data-desc'), getComputedStyle(d).webkitLineClamp]; d.click(); await new Promise((r) => setTimeout(r, 300));
        const e = document.querySelector('[data-mission-pane] [data-desc]'); return a.concat([e.getAttribute('data-desc'), getComputedStyle(e).webkitLineClamp]); })()""")
    check(dsc and dsc[0] == "closed" and dsc[1] == "2" and dsc[2] == "open" and dsc[3] in ("none", ""), f"Missions: the description is two lines and opens on click ({dsc})")
    # offers tab
    await p.click_el("document.querySelector('[data-missions-tab=offers]')"); await asyncio.sleep(0.8)
    of = await p.eval("""(() => ({ sel: document.querySelector('[data-missions-tab=offers]').getAttribute('aria-selected'), rows: document.querySelectorAll('[data-missions-list=offers] [data-mission-row]').length,
        groups: [...document.querySelectorAll('[data-mission-group]')].map((e) => e.getAttribute('data-mission-group')), n: S_n() }))()""".replace("S_n()", "window.__x4c.offers.length"))
    check(of["sel"] == "true" and of["rows"] > 0 and all(g in ("plot", "guild", "other") for g in of["groups"]),
          f"Missions: the offers tab lists the offers in the game's offer groups ({of})")
    await p.click_el("document.querySelector('[data-missions-tab=accepted]')"); await asyncio.sleep(0.4)
    await b.close_page(p)

    # ---- Logbook: tabs with counts, time groups, colours by meaning, search, open on the map
    p = await fresh(b, w=1600, h=1000)
    await p.eval(JS_LIB)
    await p.eval("window.__x4ui.setView('log'); true"); await asyncio.sleep(1.5)
    lg = await p.eval("""(() => { const tabs = [...document.querySelectorAll('[data-log-tab]')].map((e) => e.getAttribute('data-log-tab'));
        const heads = [...document.querySelectorAll('[data-log-group]')].map((e) => e.getAttribute('data-log-group'));
        const col = (sel) => [...document.querySelectorAll(sel)].slice(0, 3).map((e) => window.__st.parse(getComputedStyle(e).color).slice(0, 3).join(','));
        return { tabs, heads, mission: col('[data-log-mark=mission]'), alert: col('[data-log-mark=alert]'), tip: col('[data-log-mark=tip]'),
                 hlTitle: col('[data-log-hl] [data-log-title]'), money: [...document.querySelectorAll('[data-log-money]')].slice(0, 3).map((e) => [e.textContent.trim()[0], window.__st.parse(getComputedStyle(e).color).slice(0, 3).join(',')]) }; })()""")
    s3 = lambda c: ",".join(map(str, c))
    allc = lambda arr, c: bool(arr) and all(x == s3(c) for x in arr)
    money_ok = all((sign == "+" and c == "0,255,0") or (sign != "+" and c == "255,0,0") for sign, c in lg["money"])
    check(lg["tabs"][:9] == ["all", "general", "missions", "news", "diplomacy", "alerts", "upkeep", "tips", "ticker"] and lg["heads"]
          and allc(lg["mission"], MISSION) and allc(lg["alert"], LOGHL) and allc(lg["tip"], TIP) and allc(lg["hlTitle"], LOGHL) and money_ok,
          f"Logbook: tabs in the game's order, time groups {lg['heads']}, colours by meaning: mission amber, alert / highlighted title red, tip azure, money green / red ({lg})")
    n0 = await p.eval("document.querySelectorAll('[data-log-list] [data-key]').length")
    word = await p.eval("(() => { const e = window.__x4c.log[window.__x4c.log.length - 1]; return e ? String(e.ti).split(/\\s+/)[0] : ''; })()")
    await p.click_el("document.querySelector('[data-log-search]')")
    await p.call("Input.insertText", {"text": word}); await asyncio.sleep(0.6)
    n1 = await p.eval("document.querySelectorAll('[data-log-list] [data-key]').length")
    await p.call("Input.insertText", {"text": " zzqqxx"}); await asyncio.sleep(0.6)
    nm = await p.eval("!!document.querySelector('[data-log-nomatch]')")
    check(word and 0 < n1 <= n0 and nm, f"Logbook: the search narrows the list ('{word}': {n0} -> {n1}) and says so when nothing matches ({nm})")
    await p.eval("(() => { const i = document.querySelector('[data-log-search]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()")
    await asyncio.sleep(0.5)
    clicked = await p.click_el("document.querySelector('[data-log-map]')"); await asyncio.sleep(1.0)
    mv = await p.eval("[window.__x4ui.getUI().view, window.__x4c.selected && window.__x4c.selected.kind]")
    check(clicked and mv[0] == "map" and mv[1] in ("obj", "sector"), f"Logbook: 'Show on map' on an entry opens the map on its object ({clicked}, {mv})")
    await b.close_page(p)

    # ---- value changes: the credits count up and flash once when they change; with reduced motion no animation
    p = await fresh(b, w=1600, h=1000)
    res = {}
    for pref in ("no-preference", "reduce"):
        await p.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-reduced-motion", "value": pref}]})
        n0 = await p.eval("(() => { const c = document.querySelector('[data-credits] [data-flash]'); return c ? +c.getAttribute('data-flash') : 0; })()")
        fl = await p.wait_for(f"(() => {{ const c = document.querySelector('[data-credits] [data-flash]'); return c && +c.getAttribute('data-flash') > {n0} ? c.getAttribute('data-flash') : null; }})()", 25)
        res[pref] = [fl, await p.eval("(() => { const c = document.querySelector('[data-credits] .x4-flash'); return c ? getComputedStyle(c).animationName : null; })()"),
                     await p.eval("!!document.querySelector('[data-credits] [data-countup]')")]
    await p.call("Emulation.setEmulatedMedia", {"features": []})
    check(res["no-preference"][0] and res["no-preference"][1] == "x4-flash-kf" and res["no-preference"][2] and res["reduce"][0] and res["reduce"][1] == "none",
          f"value changes: the credits count up and flash once when they change, no animation with prefers-reduced-motion ({res})")
    await b.close_page(p)

    # ---- panel states: no game (state as the server reports it, data emptied) and empty
    p = await fresh(b, w=1920, h=1040)
    await p.eval("window.__x4ui.applyPreset('all'); true"); await asyncio.sleep(1.5)
    ps = await p.eval("""(async () => { const S = window.__x4c, bus = window.__x4map.c.bus;
        const run = (game) => { S.status = Object.assign({}, S.status, { game }); S.missions = []; S.offers = []; S.log.length = 0; S.ticker.length = 0;
          bus.emit('missions'); bus.emit('log', { items: [] }); bus.emit('status', S.status); };
        run('live'); let iv = setInterval(() => run('live'), 100); await new Promise((r) => setTimeout(r, 1500)); clearInterval(iv);
        const live = ['missions', 'log'].map((id) => { const e = document.querySelector('section[data-panel=' + id + '] [data-panel-state]'); return e && e.getAttribute('data-panel-state'); });
        run('disconnected'); iv = setInterval(() => run('disconnected'), 100); await new Promise((r) => setTimeout(r, 1500)); clearInterval(iv);
        const off = ['missions', 'log'].map((id) => { const e = document.querySelector('section[data-panel=' + id + '] [data-panel-state]'); return e && e.getAttribute('data-panel-state'); });
        return { live, off }; })()""")
    check(ps["live"] == ["empty", "empty"] and ps["off"] == ["nogame", "nogame"], f"panel states: Missions and Logbook show a designed empty state, and 'no game' without a game ({ps})")
    await b.close_page(p)
