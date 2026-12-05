// Browser integration tests of the real map module (web/map.js) with a fake store/bus.
// Run by tests/test_map_browser.py in headless Chromium; results in window.__results.
import { MapView } from "../web/map.js";
import { galaxyIndex, insideHex, hexPoints, takeSectorExtras, MotionTracker } from "../web/mapstyle.js";
import { LIMITS } from "../web/camera.js";
import { createTranslator } from "../web/map-strings.js";
import { BORDER_FIXTURES } from "./fixtures/border_live.js";

const results = [];
const check = (ok, what) => results.push({ ok: !!ok, what });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const host = document.getElementById("host");

function makeBus() {
  const h = {};
  return {
    h,
    on(n, fn) { (h[n] ||= []).push(fn); return () => { h[n] = h[n].filter((f) => f !== fn); }; },
    emit(n, d) { for (const fn of (h[n] || []).slice()) fn(d); },
    count() { return Object.values(h).reduce((a, l) => a + l.length, 0); },
  };
}
function makeS() {
  const liveGalaxy = [
    { id: "c1", name: "Alpha", macro: "cl_a", x: 0, z: 0, sectors: [
      { id: "s1", name: "Alpha I", macro: "sa1", owner: "argon", x: -1e6, z: 1e6 },
      { id: "s2", name: "Alpha II", macro: "sa2", owner: "teladi", x: 1e6, z: -1e6 }] },
    { id: "c2", name: "Beta", macro: "cl_b", x: 15e6, z: 8.66e6, sectors: [{ id: "s3", name: "Beta", macro: "sb", owner: "argon", x: 0, z: 0 }] },
  ];
  const gates = [{ id: "g1", s: "s1", ds: "s3", x: 50000, z: 0 }, { id: "g2", s: "s3", ds: "s1", x: -50000, z: 0 }];
  const scans = { s1: { n: 6, hidden: 2, objs: [
    { id: "st1", c: "station", n: "Station One", o: "argon", x: 10000, z: 10000 },
    { id: "sh1", c: "ship_m", n: "Trader", o: "teladi", x: 10000, z: 10000, yaw: 1 },
    { id: "sh2", c: "ship_s", n: "Mine", pl: true, x: 30000, z: -20000, yaw: 0.5 },
    { id: "g1", c: "gate", n: "Gate", x: 50000, z: 0, ds: "s3" },
  ] } };
  const S = { liveGalaxy, gates, scans, hwlinks: [], property: new Map(), theme: null, factions: {}, selected: null, details: {},
              status: { game: "live" }, wsOpen: true,
              player: { sector: { id: "s1", name: "Alpha I" }, object: { id: "p1", x: -40000, z: -30000, yaw: 0, class: "ship_m", name: "Me" },
                        where: { mode: "pilot", name: "Me" } } };
  Object.assign(S, galaxyIndex(liveGalaxy, gates, scans, []));
  return S;
}
function box(w, h) {
  const b = document.createElement("div");
  b.className = "box";
  b.style.width = w + "px"; b.style.height = h + "px";
  host.appendChild(b);
  return b;
}
const frame = (m) => { m.dirty = true; m.frame(performance.now()); };
const same = (a, b) => Math.abs(a.cx - b.cx) < 1e-6 && Math.abs(a.cz - b.cz) < 1e-6 && Math.abs(a.scale - b.scale) < 1e-12;

async function run() {
  try { localStorage.clear(); } catch (e) { /* file:// */ }

  // ---------------- M4: any container, 0x0 -> real size, destroy
  {
    const S = makeS(), bus = makeBus();
    const b = box(0, 0);
    const n0 = bus.count();
    const m = new MapView(b, { S, bus });
    frame(m);
    check(m.w === 0 && m.h === 0, "M4: mounted in a 0x0 plain container without errors (waits)");
    b.style.width = "800px"; b.style.height = "500px";
    await sleep(150);                        // ResizeObserver, no manual call
    frame(m);
    check(m.w === 800 && m.h === 500 && m.canvas.width >= 800 && m.canvas.height >= 500, `M4: 0x0 -> 800x500 picked up by the ResizeObserver (${m.w}x${m.h})`);
    check(b.querySelector(".x4map-body canvas.mapcanvas") && b.querySelector(".x4map-tools .segs"), "M4: plain container gets its own body + tools bar");
    // half-sized (w>0, h=0) must not be treated as drawable (v1.1 drew into a 0-high canvas forever)
    b.style.height = "0px"; await sleep(150); frame(m);
    check(m.h === 0 && m.w === 0, "M4: width without height counts as not laid out");
    b.style.height = "500px"; await sleep(150); frame(m);
    check(m.h === 500, "M4: comes back after a 0-height phase");
    const nOn = bus.count();
    m.destroy();
    await sleep(50);
    check(bus.count() === n0 && nOn > n0, `M4: destroy() removes every bus handler (${nOn - n0} -> ${bus.count() - n0})`);
    check(b.children.length === 0, "M4: destroy() removes all DOM the map added");
    const rafBefore = m.raf; await sleep(80);
    check(m._dead && m.raf === rafBefore, "M4: animation loop stopped");
    b.remove();
  }

  // ---------------- M5: translator
  {
    const S = makeS(), bus = makeBus();
    const b = box(900, 500);
    const m = new MapView(b, { S, bus });
    frame(m);
    check(m.segSector.textContent === "Sector" && m.title === null, "M5: English is the default without a translator");
    m.setTranslator(createTranslator("hu"));
    check(m.segSector.textContent === "Szektor" && m.retLbl.textContent === "Hajókövetés", "M5: setTranslator(hu) re-renders the texts");
    m.setTranslator((k) => (k === "map.seg.galaxy" ? "GALAXY!" : undefined));
    check(m.segGalaxy.textContent === "GALAXY!" && m.segSector.textContent === "Sector", "M5: a partial host translator falls back to English");
    const opts = [...m.selRet.options].map((o) => o.textContent);
    check(opts.includes("Manual – camera stays put") && opts.includes("Back to ship after 5 s"), "M9: self-explanatory ship-follow options");
    m.destroy(); b.remove();
  }

  // ---------------- M1: stations above ships, player above all; hit-testing in the same order
  {
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.005 });
    frame(m);
    const idx = (id) => m.hit.findIndex((h) => h.o.id === id);
    check(idx("st1") > idx("sh1") && idx("st1") > idx("sh2") && idx("g1") > idx("sh2"), `M1: drawing order ship < gate < station (${idx("sh1")},${idx("sh2")},${idx("g1")},${idx("st1")})`);
    const [sx, sy] = m.toScreen(10000, 10000);
    check(m.pick(sx, sy) && m.pick(sx, sy).id === "st1", "M1: a click on a ship under a station hits the station (topmost)");
    S.player.object.x = 10000; S.player.object.z = 10000;
    frame(m);
    check(m.pick(sx, sy) && m.pick(sx, sy).id === "p1", "M1: the player's marker stays on top of everything");
    check(m.hit[m.hit.length - 1].o.id === "p1", "M1: the player is drawn last");
    m.destroy(); b.remove();
  }

  // ---------------- M8: jump gate names at every zoom
  {
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity;
    m.cfg.labels = "off";
    for (const [nm, sc] of [["min", LIMITS.sector.min], ["max", LIMITS.sector.max]]) {
      Object.assign(m.view, { cx: 50000, cz: 0, scale: sc });
      frame(m);
      const g = (m.lastLabels || []).find((l) => l.gate);
      check(g && g.text === "Beta", `M8: gate label (destination sector) drawn at ${nm} zoom ${sc} ("${g && g.text}")`);
    }
    // collision with the player's label: gate right next to the player
    S.player.object.x = 50000 - 400; S.player.object.z = 0;
    Object.assign(m.view, { cx: 50000, cz: 0, scale: 0.02 });
    frame(m);
    check((m.lastLabels || []).some((l) => l.gate), "M8: gate label kept next to the player's label");
    m.destroy(); b.remove();
  }

  // ---------------- inactive jump gate: the game's own inactive colour, never "Unknown sector"
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    // like the live bridge: the gate list carries the active flag (a), the sector scan does not
    S.gates = S.gates.concat([{ id: "g9", s: "s1", du: true, a: false, x: -50000, z: 40000 }, { id: "g8", s: "s1", du: true, a: true, x: 0, z: 60000 }]);
    S.scans.s1.objs = S.scans.s1.objs.concat([{ id: "g9", c: "gate", n: "Gate", x: -50000, z: 40000, du: true }, { id: "g8", c: "gate", n: "Gate", x: 0, z: 60000, du: true }]);
    Object.assign(S, galaxyIndex(S.liveGalaxy, S.gates, S.scans, []));
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity;
    m.cfg.labels = "all";
    Object.assign(m.view, { cx: 0, cz: 20000, scale: 0.004 });
    frame(m);
    const L = m.lastLabels || [];
    const off = L.find((l) => l.id === "g9"), on = L.find((l) => l.id === "g8");
    check(on && on.full === "Unknown sector", `inactive gate: an ACTIVE gate into an unknown sector keeps "Unknown sector" ("${on && on.full}")`);
    check(!off || off.full !== "Unknown sector", `inactive gate: no "Unknown sector" at an inactive gate ("${off && off.full}")`);
    check(m.lastInactiveGates === 1, `inactive gate: drawn in the game's inactive gate colour (${m.lastInactiveGates} of 3 gates)`);
    check(S.stubs.length === 1, `inactive gate: no "?" stub in the galaxy view, the active one keeps it (${S.stubs.length} stub)`);
    m.destroy(); b.remove();
  }

  // ---------------- task F: gate connections from scan data alone; local highways
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    S.gates = [];                                       // the slow gate list has not arrived yet
    S.scans.s1.objs = S.scans.s1.objs.map((o) => o.id === "g1" ? { ...o, ds: "s3", a: true } : o);
    S.scans.s3 = { objs: [{ id: "g3", c: "gate", x: -60000, z: 20000, ds: "s1" }, { id: "g4", c: "gate", x: 40000, z: 0, du: true, a: false }] };
    Object.assign(S, galaxyIndex(S.liveGalaxy, S.gates, S.scans, []));
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.setMode("galaxy"); m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.gview, { cx: 7e6, cz: 4e6, scale: 2.5e-5 });
    frame(m);
    check(m.lastGateLinks === 1, `F: the gate connection is drawn from the sector scans alone (${m.lastGateLinks} link, no gate list)`);
    const p1 = m.gateGalaxyPos("s1", { x: 50000, z: 0 }), gs1 = m.geo().sectors.get("s1");
    check(insideHex(p1[0], p1[1], gs1.x, gs1.z, gs1.r) && Math.hypot(p1[0] - gs1.x, p1[1] - gs1.z) > 1000, "F: the connection starts at the gate's own position inside the sector hexagon");
    m.setMode("sector"); m.viewSector = null;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.002 }); frame(m);
    check(m.lastHighways === 0, "F: no local highways drawn in a sector without them");
    const lane = []; for (let i = 0; i <= 20; i++) { const t = i / 20; lane.push(-100 + 200 * t, 40 * Math.sin(t * Math.PI)); }
    const back = []; for (let i = lane.length - 2; i >= 0; i -= 2) back.push(lane[i], lane[i + 1]);
    S.scans.s1 = takeSectorExtras(S, { ...S.scans.s1, sid: "s1", objs: S.scans.s1.objs.concat([{ id: "hw:s1:1", c: "x4c_highway", pts: lane }, { id: "hw:s1:2", c: "x4c_highway", pts: back }]) });
    frame(m);
    check(m.lastHighways === 2 && !S.scans.s1.objs.some((o) => o.c === "x4c_highway"), `F: both lanes of a local highway drawn (${m.lastHighways}), taken out of the object list`);
    m.chips.highways.click(); frame(m);
    check(m.lastHighways === 0 && JSON.parse(localStorage.getItem("x4c.map")).highways === false, "F: the 'Local highways' layer toggle hides them and persists");
    m.chips.highways.click();
    m.destroy(); b.remove();
  }

  // ---------------- task E: following never zooms in by itself (the user's zoom sticks)
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const b = box(1000, 650);
    const m = new MapView(b, { S, bus });
    m.cfg.ret = 8;
    for (let i = 0; i < 5; i++) frame(m);           // first settle (allowed)
    m.auto(); for (let i = 0; i < 5; i++) frame(m);
    m.zoom(0.8);                                    // the user zooms out a little (follow stays on, no hand-over)
    for (let i = 0; i < 5; i++) frame(m);
    const userScale = m.view.scale;
    m.lastUserZoom = performance.now() - 2000;      // the user's last wheel is long ago
    let maxScale = 0, sp = 0;
    for (let i = 0; i < 600; i++) {                 // 60 s of snapshots at 10 Hz, speed up and down
      sp = 200 + 2500 * Math.abs(Math.sin(i / 60));
      S.player.object.x += sp / 10; S.player.object.z += sp / 20;
      if (i % 10 === 0) { S.scans.s1.objs.find((o) => o.id === "sh2").x = S.player.object.x + 3000; bus.emit("scan", "s1"); }
      bus.emit("player", S.player); frame(m);
      maxScale = Math.max(maxScale, m.view.scale);
    }
    const p = S.player.object;
    check(m.cam === "follow" && maxScale <= userScale * 1.0001 && Math.hypot(m.view.cx - p.x, m.view.cz - p.z) < 5000,
          `E: follow on, after the user zooms out 60 s of snapshots (speed up/down) never zoom in (max ${maxScale.toExponential(3)} <= ${userScale.toExponential(3)}), centre tracks the ship [${m.cam} ${Math.round(Math.hypot(m.view.cx - p.x, m.view.cz - p.z))} m ${m.mode}]`);
    m.toManual(); m.view.cx += 80000; m.manualUntil = performance.now() - 1;    // timed return to the ship
    for (let i = 0; i < 40; i++) frame(m);
    check(m.cam === "follow" && Math.abs(m.view.scale - userScale) / userScale < 1e-6 && Math.hypot(m.view.cx - p.x, m.view.cz - p.z) < 5000,
          `E: the timed return to the ship recentres without changing the zoom [${m.cam} ${m.view.scale.toExponential(3)} vs ${userScale.toExponential(3)} ${Math.round(Math.hypot(m.view.cx - p.x, m.view.cz - p.z))} m]`);
    const prev = S.player;
    S.prevPlayer = prev; S.player = { ...prev, sector: { id: "s3", name: "Beta" } };
    bus.emit("sectorchange", { from: prev.sector, to: S.player.sector }); bus.emit("player", S.player);
    for (let i = 0; i < 40; i++) frame(m);
    check(Math.abs(m.view.scale - userScale) / userScale < 1e-6, "E: a sector change keeps the zoom");
    m.fit(); for (let i = 0; i < 60; i++) frame(m);
    check(m.view.scale !== userScale && m.cam === "fit", `E: an explicit fit may still change the zoom [${m.cam} ${m.view.scale.toExponential(3)} vs ${userScale.toExponential(3)}]`);
    m.destroy(); b.remove();
  }

  // ---------------- v1.2: names modes (never / when zoomed in / always) at min, mid and max zoom
  {
    try { localStorage.clear(); localStorage.setItem("x4c.map", JSON.stringify({ autozoom: true, labels: "auto" })); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const grid = [];
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) grid.push({ id: "n" + i + "_" + j, c: "ship_s", n: "Ship " + i + "/" + j, o: "argon", x: i * 3000, z: j * 3000 });
    S.scans.s1.objs = S.scans.s1.objs.filter((o) => o.c === "gate").concat(grid, [{ id: "stx", c: "station", n: "Wharf", o: "argon", x: 1500, z: 1500 }]);
    S.player.object.x = 200000; S.player.object.z = 200000;
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    check(!("autozoom" in JSON.parse(localStorage.getItem("x4c.map") || "{}")), "stale 'autozoom' key removed from the stored map settings");
    m.toManual(); m.manualUntil = Infinity;
    const ordinary = () => (m.lastLabels || []).filter((l) => !l.always);
    const onscreen = () => (m.hit || []).filter((h) => !/^g/.test(h.o.id) && h.o.id !== S.player.object.id && h.x >= 0 && h.y >= 0 && h.x <= m.w && h.y <= m.h).length;
    const overlaps = () => {
      const L = (m.lastLabels || []).map((l) => [l.box, l.id, l.always]), bad = [];
      for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
        const a = L[i][0], c = L[j][0];
        if (a[0] < c[2] && a[2] > c[0] && a[1] < c[3] && a[3] > c[1]) bad.push("label/label");
      }
      for (const [a, id, always] of L) for (const h of m.hit || []) {
        if (h.o.id === id || always) continue;           // always-on names may cover icons (never other names)
        const c = [h.x - h.r + 2, h.y - h.r + 2, h.x + h.r - 2, h.y + h.r - 2];
        if (a[0] < c[2] && a[2] > c[0] && a[1] < c[3] && a[3] > c[1]) { bad.push("label/icon"); break; }
      }
      return bad;
    };
    const res = {};
    for (const mode of ["off", "auto", "all"]) {
      m.cfg.labels = mode;
      for (const [zn, sc] of [["min", LIMITS.sector.min], ["mid", 0.0025], ["max", 0.05]]) {
        Object.assign(m.view, { cx: 0, cz: 0, scale: sc }); frame(m);
        res[mode + zn] = { n: ordinary().length, on: onscreen(), bad: mode === "auto" ? overlaps() : [], ll: overlaps().filter((x) => x === "label/label").length };
      }
    }
    check(["min", "mid", "max"].every((z) => res["off" + z].n === 0), `names 'never': no ordinary names at min/mid/max (${["min", "mid", "max"].map((z) => res["off" + z].n)})`);
    check(res.automax.n >= res.automax.on * 0.8 && res.automax.n > 5, `names 'when zoomed in': close up (icons far apart) nearly every object is named (${res.automax.n}/${res.automax.on})`);
    check(res.automin.n <= 2 && res.automid.n < res.automid.on, `names 'when zoomed in': when the icons crowd together the names thin out (min ${res.automin.n}/${res.automin.on}, mid ${res.automid.n}/${res.automid.on})`);
    check(["min", "mid", "max"].every((z) => !res["auto" + z].bad.length), `names 'when zoomed in': names never overlap each other or other icons (${["min", "mid", "max"].map((z) => res["auto" + z].bad.length)})`);
    // B3: 'always' names every object wherever a name fits (wider search than 'when zoomed in'), but never
    // on top of another name - what does not fit is dropped and shows on hover
    check(res.allmax.n === res.allmax.on && ["min", "mid", "max"].every((z) => res["all" + z].n >= res["auto" + z].n) && res.allmid.n > res.automid.n * 1.5
          && ["min", "mid", "max"].every((z) => !res["all" + z].ll),
          `names 'always': every object named where a name fits, more than 'when zoomed in', no name on another (${["min", "mid", "max"].map((z) => res["all" + z].n + "/" + res["all" + z].on + " vs " + res["auto" + z].n)}; overlaps ${["min", "mid", "max"].map((z) => res["all" + z].ll)})`);
    // station ranks before ships: at the crowded mid zoom the station near the centre keeps its name
    S.scans.s1.objs.push({ id: "stz", c: "station", n: "Wharf Two", o: "argon", x: 300000, z: 0 }, { id: "shz", c: "ship_s", n: "Zeta", o: "argon", x: 300250, z: 0 });
    m.cfg.labels = "auto"; Object.assign(m.view, { cx: 300250, cz: 0, scale: 0.05 }); frame(m);
    check((m.lastLabels || []).some((l) => l.text === "Wharf Two"), `names 'when zoomed in': a station ranks before a ship nearer the centre (${(m.lastLabels || []).map((l) => l.text).join(", ")})`);
    m.destroy(); b.remove();
  }

  // ---------------- v1.2: always-on labels never overlap each other or the route label
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const gates = [];
    for (let k = 0; k < 8; k++) gates.push({ id: "gx" + k, c: "gate", x: 50000 + (k % 3) * 300, z: (k - 4) * 250, ds: k % 2 ? "s3" : null, du: !(k % 2) });
    S.scans.s1.objs = S.scans.s1.objs.concat(gates, [{ id: "abx", c: "ship_m", o: "ownerless", n: "Abandoned Long Name Ship", x: 50400, z: 300 }, { id: "abx2", c: "ship_s", o: "ownerless", n: "Second", x: 50480, z: 300 }]);
    S.player.object.x = 49000; S.player.object.z = 0;
    S.player.guidance = { s: "s1", x: 50100, z: 100, n: "Plot course target" };
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity;
    const bad = [];
    for (const sc of [0.0005, 0.002, 0.01]) {
      Object.assign(m.view, { cx: 50000, cz: 0, scale: sc }); frame(m);
      const L = (m.lastLabels || []).filter((l) => l.always && l.kind !== "route" && l.kind !== "line").map((l) => l.box);
      const R = m._lineBoxes || [];             // the placed route / order / distance labels
      for (let i = 0; i < L.length; i++) {
        for (let j = i + 1; j < L.length; j++) { const a = L[i], c = L[j]; if (a[0] < c[2] - 0.5 && a[2] > c[0] + 0.5 && a[1] < c[3] - 0.5 && a[3] > c[1] + 0.5) bad.push(sc + " label/label"); }
        for (const c of R) { const a = L[i]; if (a[0] < c[2] - 0.5 && a[2] > c[0] + 0.5 && a[1] < c[3] - 0.5 && a[3] > c[1] + 0.5) bad.push(sc + " label/route"); }
      }
      if (L.length < 10) bad.push(sc + " only " + L.length + " always-on labels");
      const B = (m.lastOwnerless || []).map((q) => q.badge).filter((q) => q && q[2] - q[0] > 2);
      for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) { const a = B[i], c = B[j]; if (a[0] < c[2] && a[2] > c[0] && a[1] < c[3] && a[3] > c[1]) bad.push(sc + " badge/badge"); }
    }
    check(!bad.length, `10 clustered always-on labels + 2 abandoned-ship badges + route label: none overlaps, all shown (abbreviated / leader line where needed)${bad.length ? " - " + bad.slice(0, 4).join("; ") : ""}`);
    m.destroy(); b.remove();
  }

  // ---------------- v1.2: resource areas + true sector size from the bridge (pseudo objects in the scan)
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.002 });
    frame(m);
    check(m.lastResources === 0 && m.lastSectorHex.source === "approx", "old bridge: no resource areas, border falls back to the approximation");
    const pts = []; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) pts.push(40 + i * 10, 20 + j * 8.66, 50 + i);
    const scan = { ...S.scans.s1, sid: "s1", objs: S.scans.s1.objs.concat([
      { id: "si:s1", c: "x4c_sectorinfo", core: 300000, cx: 20000, cz: 0, contested: true },
      { id: "res:s1:1", c: "x4c_resarea", w: "ore", cell: 10000, gen: 1, pts },
      { id: "res:s1:2", c: "x4c_resarea", w: "rawscrap", cell: 10000, gen: 1, pts: [-80, -40, 30] }]) };
    S.scans.s1 = takeSectorExtras(S, scan);
    check(!S.scans.s1.objs.some((o) => /^x4c_/.test(o.c)) && S.resources.s1.areas.length === 2 && S.sectorInfo.s1.core === 300000,
          "bridge extras are taken out of the object list (resources + sector info stored)");
    bus.emit("scan", "s1");
    for (let i = 0; i < 90; i++) frame(m);
    const hx = m.lastSectorHex;
    // hotfix 1.31: coresize / coreposition is not the game's frame -> the border stays the origin-centred
    // approximation (also around the resource cells: ore up to 70 km east), only "contested" is used
    const hn = (x, z) => Math.max(Math.abs(z), (Math.sqrt(3) * Math.abs(x) + Math.abs(z)) / 2);
    check(hx.source === "approx" && hx.cx === 0 && hx.cz === 0 && hx.apothem >= hn(75000, 46000) && hx.contested,
          `sector info: border stays the origin-centred approximation around objects + resource cells (${Math.round(hx.apothem / 1000)} km), contested shown`);
    check(m.lastResources === 50, `resource areas drawn (${m.lastResources} cells)`);
    const [sx, sy] = m.toScreen(40000, 20000), cr = m.canvas.getBoundingClientRect();
    m.canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: cr.left + sx, clientY: cr.top + sy, pointerId: 9, bubbles: true }));
    check(!m.tip.hidden && /Ore 50/.test(m.tip.textContent), `hovering a resource area names the resource and yield ("${m.tip.textContent}")`);
    m.chips.resources.click(); frame(m);
    check(m.lastResources === 0 && JSON.parse(localStorage.getItem("x4c.map")).resources === false, "the 'Resource areas' layer toggle hides them and persists");
    m.chips.resources.click();
    m.cfg.legend = true; m.renderLegend();
    check(/Minerals/.test(m.legendBox.innerText) && /Scrap/.test(m.legendBox.innerText), "legend lists the resource colours");
    m.destroy(); b.remove();
    try { localStorage.clear(); } catch (e) { /* */ }
  }

  // ---------------- hotfix 1.31 regression: on three live sectors (with the bridge's sector info, which
  // is not the game's frame) every object lies inside the drawn border
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    const hn = (x, z) => Math.max(Math.abs(z), (Math.sqrt(3) * Math.abs(x) + Math.abs(z)) / 2);
    for (const fx of BORDER_FIXTURES) {
      S.scans[fx.sid] = { sid: fx.sid, n: fx.objs.length, objs: fx.objs.map(([id, x, z]) => ({ id, c: "ship_s", o: "argon", x, z })) };
      S.sectorInfo = S.sectorInfo || {}; S.sectorInfo[fx.sid] = fx.sectorinfo;
      m.showSector(fx.sid);
      for (let i = 0; i < 120; i++) frame(m);
      const h = m.lastSectorHex;
      const out = fx.objs.filter(([, x, z]) => hn(x - h.cx, z - h.cz) > h.apothem);
      check(h.sid === fx.sid && !out.length, `live sector ${fx.sid}: all ${fx.objs.length} objects inside the drawn border (apothem ${Math.round(h.apothem / 1000)} km at ${Math.round(h.cx / 1000)},${Math.round(h.cz / 1000)} km; outside: ${out.length})`);
    }
    m.destroy(); b.remove();
    try { localStorage.clear(); } catch (e) { /* */ }
  }

  // ---------------- sector border hexagon (sector view)
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    S.factions = { argon: { n: "Argon", col: { r: 10, g: 200, b: 30 } }, teladi: { n: "Teladi", col: { r: 200, g: 180, b: 20 } } };
    S.scans.s1.objs.find((o) => o.id === "sh2").rr = 40000;
    const b = box(1000, 640);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.002 });
    frame(m);
    const hx = m.lastSectorHex, a = hx && hx.apothem;
    const norm = (x, z) => Math.max(Math.abs(z), (Math.sqrt(3) * Math.abs(x) + Math.abs(z)) / 2);
    const objsIn = [...S.scans.s1.objs, S.player.object].every((o) => norm(o.x, o.z) <= a + 1e-6);
    const cells = [...((m.radarCache && m.radarCache.cells) || new Map()).values()];
    const cellR = (m.radarCache.cell || 0) / Math.sqrt(3);
    const cellsIn = cells.length > 0 && cells.every(([cx, cz]) => norm(cx, cz) + cellR <= a + 1e-6);
    check(hx && objsIn && cellsIn, `sector border: the hexagon (apothem ${Math.round(a / 1000)} km) contains every object and all ${cells.length} known-area cells`);
    check(hx.color === "rgb(10,200,30)", `sector border: owner colour (${hx.color})`);
    S.sectors.get("s1").owner = "teladi"; frame(m);
    check(m.lastSectorHex.color === "rgb(200,180,20)", "sector border: colour follows an owner change");
    m.fit();
    for (let i = 0; i < 4; i++) frame(m);
    const R = m.lastSectorHex.R;
    const vis = hexPoints(0, 0, R).map(([x, z]) => m.toScreen(x, z)).every(([x, y]) => x >= 0 && y >= 0 && x <= m.w && y <= m.h);
    check(vis, "sector border: 'fit' shows all six vertices of the hexagon");
    // growth: never while dragging, then smoothly up to the new size
    m.toManual(); m.manualUntil = Infinity;
    const a0 = m.lastSectorHex.apothem;
    S.scans.s1.objs.push({ id: "far1", c: "station", n: "Far", o: "argon", x: 400000, z: 0 });
    m.dragging = true; frame(m); frame(m);
    const aDrag = m.lastSectorHex.apothem;
    m.dragging = false; frame(m);
    const a1 = m.lastSectorHex.apothem;
    for (let i = 0; i < 80; i++) frame(m);
    const a2 = m.lastSectorHex.apothem, tgt = m.lastSectorHex.target;
    check(aDrag === a0 && a1 > a0 && a1 < tgt && Math.abs(a2 - tgt) < 1 && norm(400000, 0) <= a2,
          `sector border: grows to contain a new far object smoothly (${Math.round(a0 / 1000)} -> ${Math.round(a1 / 1000)} -> ${Math.round(a2 / 1000)} km), not while dragging`);
    S.scans.s1.objs.pop(); frame(m);
    check(m.lastSectorHex.apothem === a2, "sector border: never shrinks back (no jumping)");
    m.destroy(); b.remove();
  }

  // ---------------- abandoned (ownerless) ships: marker + always-on name at every zoom; layer toggle
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    S.scans.s1.objs.push({ id: "ab1", c: "ship_m", o: "ownerless", n: "Baku", x: 20000, z: 5000, ic: "ship_m_transporter_01" },
                         { id: "lb1", c: "lockbox", o: "ownerless", n: "Lockbox", x: 21000, z: 5000 },
                         { id: "sat1", c: "satellite", o: "ownerless", n: "Sat", x: 22000, z: 5000 });
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity; m.cfg.labels = "off"; m.cfg.npc = false;
    for (const [nm, sc] of [["min", LIMITS.sector.min], ["max", LIMITS.sector.max]]) {
      Object.assign(m.view, { cx: 20000, cz: 5000, scale: sc });
      frame(m);
      const mk = m.lastOwnerless || [], lb = (m.lastLabels || []).filter((l) => l.ownerless);
      check(mk.length === 1 && mk[0].id === "ab1" && lb.length === 1 && lb[0].text === "Baku",
            `ownerless: marker + name drawn at ${nm} zoom (names off, other ships off; lockbox/satellite not marked)`);
    }
    Object.assign(m.view, { cx: 20000, cz: 5000, scale: 0.01 });
    frame(m);
    const idx = (id) => m.hit.findIndex((h) => h.o.id === id);
    check(idx("ab1") > idx("sh1") && idx("ab1") < idx("g1") && idx("ab1") < idx("st1"), "ownerless: drawn above ordinary ships, below gates and stations");
    check(/1 ownerless/.test(m.info.innerText), `ownerless: info box counts them ("${m.info.innerText.split("\n").find((l) => /ownerless/.test(l))}")`);
    m.chips.ownerless.click(); frame(m);
    check(m.cfg.ownerless === false && !(m.lastOwnerless || []).length && !(m.lastLabels || []).some((l) => l.ownerless), "ownerless: the layer toggle hides the marker and the always-on name");
    m.chips.ownerless.click();
    m.cfg.legend = true; m.renderLegend();
    check(/Ownerless ship/.test(m.legendBox.innerText), "ownerless: legend entry");
    m.destroy(); b.remove();
    try { localStorage.clear(); } catch (e) { /* */ }
  }

  // ---------------- M7: manual camera is never moved by the app
  {
    const S = makeS(), bus = makeBus();
    const b = box(1000, 650);
    const m = new MapView(b, { S, bus });
    m.cfg.ret = 0; m.save();
    frame(m);
    m.toManual();
    Object.assign(m.view, { cx: 1234, cz: -5678, scale: 0.0123 });
    Object.assign(m.gview, { cx: 7e6, cz: 3e6, scale: 3e-6 });
    const v0 = { ...m.view }, g0 = { ...m.gview };
    for (let i = 0; i < 25; i++) {
      S.player.object.x += 900; S.player.object.z -= 300;
      bus.emit("player", S.player); bus.emit("scan", "s1"); bus.emit("galaxy"); frame(m);
    }
    check(same(m.view, v0), "M7: 25 snapshots (player/scan/galaxy) leave centre and zoom unchanged");
    b.style.width = "700px"; b.style.height = "420px"; await sleep(150); frame(m);
    check(same(m.view, v0), "M7: a container resize leaves centre and zoom unchanged");
    const prev = S.player;
    S.prevPlayer = prev;
    S.player = { ...prev, sector: { id: "s3", name: "Beta" } };
    bus.emit("sectorchange", { from: prev.sector, to: S.player.sector }); bus.emit("player", S.player);
    for (let i = 0; i < 5; i++) frame(m);
    check(same(m.view, v0) && m.cam === "manual", "M7: a player sector change leaves the manual camera where it was");
    m.setStaticMap({ clusters: [] }); frame(m);
    m.setMode("galaxy"); frame(m); frame(m);
    check(same(m.gview, g0), "M7: switching to the galaxy view keeps its own manual camera");
    m.setMode("sector"); frame(m); frame(m);
    check(same(m.view, v0), "M7: static map arrival + view switch back leave the sector camera unchanged");
    m.viewSector = "s2"; m.lastInteract = performance.now() - 120000; frame(m);
    check(same(m.view, v0) && m.viewSector === "s2" && m.cam === "manual", "M7: no automatic 60 s return while manual");
    await sleep(400);                          // saveCam is throttled
    const m2 = new MapView(box(1000, 650), { S, bus, settingsKey: "map" });
    check(m2.cam === "manual" && same(m2.view, m.view), "M7: the manual camera is restored by a new instance (reload / pop-out)");
    m2.destroy(); m.destroy(); b.remove();
    try { localStorage.clear(); } catch (e) { /* */ }
  }

  // ---------------- M6: new sector before the galaxy message: name, owner placeholder, minimap at once
  {
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    frame(m);
    const prev = S.player;
    S.prevPlayer = prev;
    S.player = { ...prev, sector: { id: "s9", name: "Newland" }, object: { ...prev.object, x: -55000, z: 0 } };
    S.scans.s9 = { n: 1, hidden: 0, objs: [{ id: "g9", c: "gate", x: -60000, z: 0, ds: "s1" }] };
    bus.emit("sectorchange", { from: prev.sector, to: S.player.sector }); bus.emit("player", S.player);
    frame(m);
    const txt = m.info.innerText;
    check(txt.startsWith("Newland") && !txt.includes("–\n"), `M6: info box shows the new sector in the same frame ("${txt.split("\n")[0]}")`);
    check(m.miniDrawn, "M6: mini galaxy drawn in the same frame");
    const est = m.sectorGeo("s9");
    const s1 = m.geo().sectors.get("s1");
    check(est && est.estimated && !est.unplaced && est.x > s1.x, "M6: position estimated from the gate's known destination (s1 lies west -> we are east)");
    // the galaxy message arrives -> refined
    S.liveGalaxy = S.liveGalaxy.concat([{ id: "c9", name: "New", macro: "cl_n", x: 30e6, z: 0, sectors: [{ id: "s9", name: "Newland", macro: "sn", owner: "teladi", x: 0, z: 0 }] }]);
    Object.assign(S, galaxyIndex(S.liveGalaxy, S.gates, S.scans, []));
    bus.emit("galaxy"); frame(m);
    check(m.info.innerText.includes("teladi") && !m.sectorGeo("s9").estimated, "M6: refined when the galaxy data arrives");
    m.destroy(); b.remove();
  }

  // ---------------- M2: galaxy view hit test inside the small hexagons
  {
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.setMode("galaxy"); m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.gview, { cx: 0, cz: 0, scale: 2.5e-5 });
    frame(m);
    const g = m.geo();
    const a = g.sectors.get("s1"), c = g.sectors.get("s2"), cl = g.clusters.get("c1");
    check(a.r < cl.r && c.r < cl.r && insideHex(a.x, a.z, cl.x, cl.z, cl.r) && insideHex(c.x, c.z, cl.x, cl.z, cl.r), "M2: two sectors of a cluster are small hexagons inside it");
    const [ax, ay] = m.toScreen(a.x, a.z), [cx, cy] = m.toScreen(c.x, c.z);
    check(m.pickSector(ax, ay) && m.pickSector(ax, ay).id === "s1" && m.pickSector(cx, cy).id === "s2", "M2: click inside a small sector hexagon picks that sector");
    m.destroy(); b.remove();
  }

  // ---------------- header tools in a narrow panel (React shell PanelFrame structure)
  {
    const S = makeS(), bus = makeBus();
    const sec = document.createElement("section");
    sec.style.cssText = "display:flex;flex-direction:column;height:460px;overflow:hidden;border:1px solid #345;margin:4px";
    sec.innerHTML = `<header style="display:flex;height:40px;flex-shrink:0;align-items:center;gap:8px;padding:0 6px 0 8px">
        <span style="width:16px;height:16px;flex-shrink:0;background:#468"></span><span style="width:16px;height:16px;flex-shrink:0;background:#468"></span>
        <span class="ttl" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:600"></span>
        <span class="panel-tools" style="margin-left:auto;display:flex;min-width:0;align-items:center;gap:6px;overflow:hidden"></span>
        <span style="display:flex;flex-shrink:0;align-items:center"><button style="width:28px;height:28px"></button><button style="width:28px;height:28px"></button><button style="width:28px;height:28px"></button><button style="width:28px;height:28px"></button></span>
      </header><div class="bd" style="position:relative;display:flex;flex-direction:column;flex:1;min-height:0"></div>`;
    host.appendChild(sec);
    const title = document.createElement("span"); title.className = "x4map-title";
    const tools = document.createElement("span"); tools.className = "x4map-toolslot";
    const root = document.createElement("div"); root.className = "x4map-root";
    sec.querySelector(".ttl").append(title); sec.querySelector(".panel-tools").append(tools); sec.querySelector(".bd").append(root);
    const m = new MapView(root, { S, bus, titleEl: title, toolsEl: tools });
    const hdr = sec.querySelector("header"), pt = sec.querySelector(".panel-tools");
    for (const lang of ["en", "hu"]) {
      m.setTranslator(lang === "hu" ? createTranslator("hu") : null);
      for (const w of [1100, 512, 360]) {
        sec.style.width = w + "px";
        await sleep(120); m.resize(); frame(m);
        const H = hdr.getBoundingClientRect(), P = pt.getBoundingClientRect();
        const ctl = m.toolControls().map((c) => [c === m.segSector ? "sector" : c === m.segGalaxy ? "galaxy" : c === m.retLbl ? "label" : c === m.selRet ? "select" : "followBtn", c.getBoundingClientRect()]);
        const bad = [];
        for (let i = 0; i < ctl.length; i++) {
          const [n, a] = ctl[i];
          if (a.left < H.left - 0.5 || a.right > H.right + 0.5 || a.left < P.left - 0.5 || a.right > P.right + 0.5) bad.push(n + " clipped/outside");
          for (let j = i + 1; j < ctl.length; j++) {
            const b = ctl[j][1];
            if (a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5) bad.push(n + " x " + ctl[j][0]);
          }
        }
        const g = m.segGalaxy.getBoundingClientRect();
        const hit = document.elementFromPoint(g.left + g.width / 2, g.top + g.height / 2);
        const clickable = hit && (hit === m.segGalaxy || m.segGalaxy.contains(hit));
        const hasFollow = !m.selRet.hidden || !m.followBtn.hidden;
        check(!bad.length && clickable && hasFollow && ctl.some((c) => c[0] === "sector") && ctl.some((c) => c[0] === "galaxy"),
              `tools ${lang} ${w}px (${m.toolsMode}): switch + ship follow inside the header, no overlap, Galaxy clickable${bad.length ? " - " + bad.join("; ") : ""}`);
      }
    }
    // the compact follow button opens a menu and sets the mode
    sec.style.width = "360px"; await sleep(120); m.resize();
    if (!m.followBtn.hidden) {
      m.followBtn.click();
      const items = m.followMenu ? [...m.followMenu.querySelectorAll("button")] : [];
      const manual = items.find((b) => b.textContent.includes("Kézi"));
      if (manual) manual.click();
      check(items.length === 5 && m.cfg.ret === 0 && !m.followMenu, "narrow header: ship follow as a button with a menu (sets the mode)");
    } else check(false, "narrow header: expected the compact follow button at 360 px");
    m.segGalaxy.click();
    check(m.mode === "galaxy", "narrow header: the Galaxy switch works");
    m.destroy(); sec.remove();
  }

  // ---------------- UI font scale (the shell sets the root font-size %): popovers + hit-testing
  for (const [pct, bw, bh] of [80, 90, 100, 110, 125, 150].flatMap((p) => [[p, 900, 560], [p, 1600, 900], [p, 1600, 1150], [p, 300, 640]])) {
    document.documentElement.style.fontSize = pct + "%";
    try { localStorage.clear(); } catch (e) { /* isolation: no camera / settings from earlier tests */ }
    const S = makeS(), bus = makeBus();
    const root = document.createElement("div"); root.className = "x4map-root";
    const b = box(bw, bh); b.append(root);
    const m = new MapView(root, { S, bus });
    m.setMode("sector"); m.cfg.legend = true; m.cfg.mini = true;
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.005 });
    await sleep(60); m.resize(); frame(m); m.renderLegend();
    m.togglePop("layers");
    await sleep(60); frame(m);
    const C = m.body.getBoundingClientRect(), L = m.layers.getBoundingClientRect();
    const full = m.layers.clientHeight >= m.layers.scrollHeight - 1;
    const scrolls = !full && m.win.getComputedStyle(m.layers).overflowY !== "visible" && m.layers.clientHeight >= 60;
    const inside = L.top >= C.top - 0.5 && L.bottom <= C.bottom + 0.5 && L.left >= C.left - 0.5 && L.right <= C.right + 0.5;
    const R = m.overlayRects(), lay = R.rects.layers, clash = [];
    for (const k of ["legend", "mini", "scale", "zoom", "legendBtn", "miniBtn", "info"]) {
      const o = R.rects[k];
      if (lay && o && lay.l < o.r - 0.5 && lay.r > o.l + 0.5 && lay.t < o.b - 0.5 && lay.b > o.t + 0.5) clash.push(k);
    }
    const mh = m.win.getComputedStyle(m.layers).maxHeight;
    check(lay && inside && (full || scrolls) && !clash.length && /px$/.test(mh) && L.height >= Math.min(m.layers.scrollHeight, 60),
          `scale ${pct}% ${bw}x${bh}: Layers popover inside the map, ${Math.round(L.height)} px for ${m.layers.scrollHeight} px of chips${full ? "" : " (scrolls)"}, max-height ${mh}, no clash${clash.length ? " - " + clash.join(",") : ""}`);
    // click / hover / wheel / sharpness
    m.togglePop("layers"); frame(m);
    const [ox, oy] = m.toScreen(30000, -20000);              // the own ship sh2
    const cr = m.canvas.getBoundingClientRect();
    const opt = { clientX: cr.left + ox, clientY: cr.top + oy, pointerId: 7, bubbles: true, button: 0 };
    const diag = JSON.stringify({ n: (m.hit || []).length, mode: m.mode, sid: m.currentSid(), vs: m.viewSector, w: m.w, h: m.h, cam: m.cam, sh2: (m.hit || []).filter((q) => q.o.id === "sh2").map((q) => [Math.round(q.x), Math.round(q.y)]) });
    m.canvas.dispatchEvent(new PointerEvent("pointerdown", opt)); m.canvas.dispatchEvent(new PointerEvent("pointerup", opt));
    m.canvas.dispatchEvent(new PointerEvent("pointermove", { ...opt, pointerId: 8 }));
    const tip = m.tip.getBoundingClientRect();
    const [wx0, wz0] = m.toWorld(ox, oy);
    m.canvas.dispatchEvent(new WheelEvent("wheel", { clientX: cr.left + ox, clientY: cr.top + oy, deltaY: -200, bubbles: true, cancelable: true }));
    const [wx1, wz1] = m.toWorld(ox, oy);
    const dpr = window.devicePixelRatio || 1;
    check(S.selected && S.selected.id === "sh2" && !m.tip.hidden && (Math.abs(tip.left - (cr.left + ox + 14)) < 2 || Math.abs(tip.right - (cr.left + ox - 10)) < 2) && Math.abs(tip.top - (cr.top + oy + 12)) < 2
          && tip.left >= cr.left - 0.5 && tip.right <= cr.right + 0.5      // B7: the tooltip flips to the inside at the map's edge
          && Math.hypot(wx1 - wx0, wz1 - wz0) < 1 && m.canvas.width === Math.round(m.canvas.clientWidth * dpr),
          `scale ${pct}% ${bw}x${bh}: click selects the object under the pointer, tooltip at the pointer, wheel zooms around it, canvas backing store = CSS size x dpr` + ` [sel ${S.selected && S.selected.id} tip ${Math.round(tip.left - cr.left - ox)},${Math.round(tip.top - cr.top - oy)} hidden ${m.tip.hidden} wheel ${Math.round(Math.hypot(wx1 - wx0, wz1 - wz0))} canvas ${m.canvas.width}/${m.canvas.clientWidth} at ${Math.round(ox)},${Math.round(oy)} hits ${diag}]`);
    m.destroy(); b.remove();
  }
  document.documentElement.style.fontSize = "";

  // ---------------- G (v1.3): mission guidance - the game's route, colour, live start point, end, galaxy, interaction
  {
    const S = makeS(), bus = makeBus();
    const MC = { r: 255, g: 191, b: 0, a: 100 };
    S.theme = { holo: { missioncolor: MC, playercolor: { r: 77, g: 255, b: 77 } }, ui: {} };
    const gdCross = { k: "mission", mid: "1738216", n: "Amongst the Argon", ob: "Hack: Repair Terminal",
      r: [{ s: "s1", x: -10000, z: -30000, id: "he1", k: "he" }, { s: "s1", x: 30000, z: -15000, id: "hx1", k: "hx" },
          { s: "s1", x: 50000, z: 0, id: "g1", k: "g" }, { s: "s3", x: -50000, z: 0, id: "g2", k: "g" }],
      t: { id: "tg", s: "s3", x: 30000, z: 20000, n: "Repair Terminal", c: "room", in: { id: "st9", n: "Wharf", c: "station" } } };
    S.player.gd = gdCross;
    try { localStorage.clear(); } catch (e) { /* isolation: no stored camera / watched sector */ }
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.cfg.lines = true; m.cfg.mini = true; m.viewSector = null;
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: -10000, scale: 0.006 });
    frame(m);
    const G = m.lastGuidance;
    const want = [[-40000, -30000], [-10000, -30000], [30000, -15000], [50000, 0]];
    check(G && G.world.length === 1 && JSON.stringify(G.world[0]) === JSON.stringify(want),
          `G: sector polyline = player -> highway entry -> highway exit -> next-hop gate (route waypoints, not a straight line) ${G && JSON.stringify(G.world)}`);
    check(G && G.color === MC, "G: line colour is the game map's missioncolor from the theme message (same object)");
    // the pixel in the middle of a segment has that colour
    const dpr = window.devicePixelRatio || 1;
    const [ax, ay] = m.toScreen(-10000, -30000), [bx2, by2] = m.toScreen(30000, -15000);
    const px = m.ctx2d.getImageData(Math.round((ax + bx2) / 2 * dpr), Math.round((ay + by2) / 2 * dpr), 1, 1).data;
    check(Math.abs(px[0] - 255) < 30 && Math.abs(px[1] - 191) < 30 && px[2] < 40, `G: the drawn line pixel is the mission colour (${[...px].slice(0, 3)})`);
    check(G && /Alpha|Beta/.test(G.label) && G.label.startsWith("→ Beta") && /1 jump/.test(G.label),
          `G: label at the next-hop gate: '→ next sector · target sector, N jumps' (${G && G.label})`);
    // lines are below the icons: drawn before the station / gate icons (hit list built after the lines)
    check(m.hit.some((h) => h.o.id === "g1"), "G: gate icon still drawn (above the line)");
    // live start point: the ship moves -> the next frame starts there, without a new route
    S.player.object.x = -30000; S.player.object.z = -35000;
    frame(m);
    const s0 = m.lastGuidance.runs[0][0], ps = m.toScreen(-30000, -35000);
    check(Math.abs(s0[0] - ps[0]) < 0.01 && Math.abs(s0[1] - ps[1]) < 0.01, "G: the line starts at the player's drawn position every frame");
    // hover the line -> tooltip with mission, objective, distance
    const cr = m.canvas.getBoundingClientRect();
    const mx = (ax + bx2) / 2, my = (ay + by2) / 2;
    m.canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: cr.left + mx, clientY: cr.top + my, pointerId: 31, bubbles: true }));
    check(!m.tip.hidden && /Amongst the Argon/.test(m.tip.textContent) && /Hack: Repair Terminal/.test(m.tip.textContent) && /km/.test(m.tip.textContent),
          `G: hovering the line shows mission, objective and distance (${m.tip.textContent})`);
    // target in this sector: marker + label with objective and km
    S.player.gd = { k: "mission", mid: "1", n: "Local", ob: "Hack: Repair Terminal", r: [], t: { id: "st1", s: "s1", x: 10000, z: 10000, n: "Station One", c: "station" } };
    frame(m);
    const L = m.lastGuidance;
    check(L && L.marker && L.world[0].length === 2 && /^Hack: Repair Terminal · [\d.,]+ km$/.test(L.label),
          `G: target in the player's sector: straight line, marker, label 'objective · N km' (${L && L.label})`);
    const d = Math.hypot(10000 + 30000, 10000 + 35000) / 1000;
    check(L && Math.abs(L.dist / 1000 - d) < 0.01, `G: distance = along the line (${L && (L.dist / 1000).toFixed(2)} km)`);
    // click the marker (no object above it at that point? the station is there -> it selects the station)
    S.player.gd.t = { id: "tz", s: "s1", x: 20000, z: 30000, c: "zone" };
    frame(m);
    const mk = m.lastGuidance.marker;
    m.canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: cr.left + mk.x, clientY: cr.top + mk.y, pointerId: 32, bubbles: true, button: 0 }));
    m.canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: cr.left + mk.x, clientY: cr.top + mk.y, pointerId: 32, bubbles: true, button: 0 }));
    check(S.selected && S.selected.id === "tz" && S.selected.obj && S.selected.obj.mt, `G: clicking the target marker selects the target (${S.selected && S.selected.id})`);
    // guidance ends -> gone in the same frame
    delete S.player.gd;
    frame(m);
    check(m.lastGuidance === null && m.gdHit === null, "G: guidance ended -> line, marker and label gone in the next frame");
    // pending route / disabled / hidden target: nothing drawn
    for (const [nm, gd] of [["pending", { k: "mission", rq: true, t: { id: "x", s: "s1", x: 1, z: 1 } }], ["off", { k: "mission", off: true }],
                            ["hidden", { k: "mission", th: true, cut: true, r: [] }]]) {
      S.player.gd = gd; frame(m);
      check(!m.lastGuidance || (!m.lastGuidance.runs.length && !m.lastGuidance.marker), `G: ${nm} -> no line, no marker`);
    }
    // old bridge: plotted course to another sector -> no guessed line in the sector view
    delete S.player.gd; S.player.guidance = { id: "g2", s: "s3", x: -50000, z: 0, n: "Gate" };
    frame(m);
    check(!m.lastGuidance || !m.lastGuidance.runs.length, "G: old bridge, course into another sector: no stray line in the sector view");
    delete S.player.guidance;
    // galaxy view: the multi-hop route through the actual gate positions, target sector outlined; the mini map too
    S.player.gd = gdCross;
    Object.assign(m.view, { cx: 0, cz: -10000, scale: 0.006 });
    frame(m);
    check(m.lastMiniGuidance && m.lastMiniGuidance.line.length === 6 && m.lastMiniGuidance.target, `G: mini galaxy shows the route (${m.lastMiniGuidance && m.lastMiniGuidance.line.length} points) and the target`);
    m.setMode("galaxy"); frame(m);
    const GG = m.lastGalaxyGuidance;
    const exp = [m.gateGalaxyPos("s1", S.player.object), ...gdCross.r.map((q) => m.gateGalaxyPos(q.s, q)), m.gateGalaxyPos("s3", gdCross.t)]
      .map(([x, z]) => m.toScreen(x, z));
    check(GG && GG.line.length === exp.length && GG.line.every((p, i) => Math.hypot(p[0] - exp[i][0], p[1] - exp[i][1]) < 0.01) && GG.targetSid === "s3",
          `G: galaxy view polyline through player + each hop's gates (gate positions) to the target, target sector s3 outlined (${GG && GG.line.length} points)`);
    // show on map: target in another sector -> that sector, focus on the target, zoom unchanged
    m.setMode("sector"); m.toManual(); m.manualUntil = Infinity; frame(m);
    const sc0 = m.view.scale;
    m.cam = "follow"; m.autoZoom = { sector: false, galaxy: false };     // a map that has settled once (same rule as centerOn)
    const ok = m.showGuidance();
    for (let i = 0; i < 40; i++) frame(m);
    check(ok && m.mode === "sector" && m.viewSector === "s3" && m.cam === "focus" && Math.abs(m.view.cx - 30000) < 300 && Math.abs(m.view.cz - 20000) < 300 && Math.abs(m.view.scale / sc0 - 1) < 1e-9,
          `G: showGuidance() opens the target's sector and centres it, zoom unchanged (${m.viewSector}, ${Math.round(m.view.cx)},${Math.round(m.view.cz)})`);
    // in the watched target sector: arrival gate -> target, marker
    check(m.lastGuidance && m.lastGuidance.marker && m.lastGuidance.world[0].length === 2, "G: target sector shows the arrival gate -> target part and the marker");
    // layer "Routes and orders" off -> nothing
    m.cfg.lines = false; frame(m);
    check(!m.lastGuidance, "G: the 'Routes and orders' layer hides the guidance");
    m.destroy(); b.remove();
  }

  // ---------------- G2 (v1.3.1): the live 1.30 route with back-steps / repeated highway pairs is drawn clean
  {
    const { ROUTE_130_LIVE, ROUTE_130_CLEAN } = await import("./fixture_route130.js");
    const liveGalaxy = [
      { id: "c1", name: "C1", macro: "c1", x: 0, z: 0, sectors: [{ id: "309789", name: "Void", macro: "s1", owner: "argon", x: 0, z: 0 }] },
      { id: "c2", name: "C2", macro: "c2", x: 15e6, z: 8.66e6, sectors: [{ id: "517981", name: "Second", macro: "s2", owner: "argon", x: 0, z: 0 }] },
      { id: "c3", name: "C3", macro: "c3", x: 30e6, z: 0, sectors: [{ id: "538918", name: "Third", macro: "s3", owner: "argon", x: 0, z: 0 }] },
    ];
    const S = { liveGalaxy, gates: [], scans: {}, hwlinks: [], property: new Map(), theme: null, factions: {}, selected: null, details: {},
                status: { game: "live" }, wsOpen: true,
                player: { sector: { id: "309789", name: "Void" }, object: { id: "p1", x: -20000, z: 10000, class: "ship_m", name: "Me" }, where: { mode: "pilot" },
                          gd: { k: "mission", mid: "1", ob: "Deliver", r: ROUTE_130_LIVE, cut: true, th: true } } };
    Object.assign(S, galaxyIndex(liveGalaxy, [], {}, []));
    try { localStorage.clear(); } catch (e) { /* isolation */ }
    const b = box(1000, 650), bus = makeBus();
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.viewSector = null; m.cfg.lines = true; m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.003 });
    frame(m);
    const key = (p) => p[0] + ":" + p[1];
    const uniq = (pts) => new Set(pts.map(key)).size === pts.length;
    const G = m.lastGuidance;
    check(G && G.world.length === 1 && G.world[0].length === 2 && G.world[0][1][0] === 97603 && G.end.id === "310122" && uniq(G.world[0]),
          `G2: 1.30 live route, player's sector: ship -> exit gate only, no back-step (${G && JSON.stringify(G.world)})`);
    m.showSector("517981"); m.toManual(); m.manualUntil = Infinity; Object.assign(m.view, { cx: 0, cz: 0, scale: 0.003 }); frame(m);
    const G2 = m.lastGuidance;
    check(G2 && G2.world.length === 1 && G2.world[0].length === 4 && uniq(G2.world[0]) && G2.end.id === "518878",
          `G2: next sector: arrival gate -> highway entry -> exit -> gate, each once (${G2 && G2.world[0].length} vertices)`);
    m.setMode("galaxy"); frame(m);
    const GG = m.lastGalaxyGuidance;
    check(GG && GG.line.length === 1 + ROUTE_130_CLEAN.length && uniq(GG.line.map((p) => [Math.round(p[0] * 100), Math.round(p[1] * 100)])),
          `G2: galaxy polyline: player + ${ROUTE_130_CLEAN.length} route points, never revisits a point (${GG && GG.line.length})`);
    m.destroy(); b.remove();
  }

  // ---------------- M10: overlays never overlap / leave the container
  for (const [w, h] of [[1900, 950], [940, 510], [480, 360]]) {
    const S = makeS(), bus = makeBus();
    const b = box(w, h);
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.cfg.legend = true; m.cfg.mini = true;
    m.toManual(); m.manualUntil = Infinity;
    frame(m); m.renderLegend();
    const states = [["layers", () => m.togglePop("layers")], ["legend", () => { if (m.ov.size !== "full") m.togglePop("legend"); }],
                    ["mini", () => { if (m.ov.mini === "button") m.togglePop("mini"); }]];
    const bad = [];
    for (const [nm, act] of states) {
      act(); frame(m);
      const R = m.overlayRects(), names = Object.keys(R.rects);
      for (let i = 0; i < names.length; i++) {
        const A = R.rects[names[i]];
        if (A.l < -0.5 || A.t < -0.5 || A.r > R.w + 0.5 || A.b > R.h + 0.5) bad.push(`${nm}: ${names[i]} leaves`);
        for (let j = i + 1; j < names.length; j++) {
          const B = R.rects[names[j]];
          if ((names[i] === "layersBtn" && names[j] === "layers") || (names[i] === "layers" && names[j] === "layersBtn")) continue;
          if (A.l < B.r - 0.5 && A.r > B.l + 0.5 && A.t < B.b - 0.5 && A.b > B.t + 0.5) bad.push(`${nm}: ${names[i]} x ${names[j]}`);
        }
      }
      if (!R.rects.scale) bad.push(`${nm}: scale bar missing`);
    }
    check(!bad.length, `M10: ${w}x${h} (${m.ov.size}): no overlay overlaps another or leaves the map${bad.length ? " - " + bad.join("; ") : ""}`);
    m.destroy(); b.remove();
  }
  // ================= B3 / B7 (redesign plan): one collision system for all labels; nothing truncated
  // Every text the map draws on its canvas in one frame (fillText recorder; shadow copies removed), as tight
  // boxes - independent of the map's own bookkeeping.
  const drawnTexts = (m) => {
    const P = CanvasRenderingContext2D.prototype, orig = P.fillText, out = [];
    P.fillText = function (str, x, y) {
      if (this.canvas === m.canvas) { const mt = this.measureText(str); out.push({ s: String(str), x, y, b: [x, y - mt.actualBoundingBoxAscent, x + mt.width, y + mt.actualBoundingBoxDescent] }); }
      return orig.apply(this, arguments);
    };
    try { m.dirty = true; m.frame(performance.now()); } finally { P.fillText = orig; }
    return out.filter((t) => !out.some((u) => u !== t && u.s === t.s && Math.abs(u.x + 1 - t.x) < 0.01 && Math.abs(u.y + 1 - t.y) < 0.01));
  };
  const X = (a, c, e = 0.5) => a[0] < c[2] - e && a[2] > c[0] + e && a[1] < c[3] - e && a[3] > c[1] + e;
  const IN = (a, c, e = 1) => a[0] >= c[0] - e && a[2] <= c[2] + e && a[1] >= c[1] - e && a[3] <= c[3] + e;
  // what is wrong with the drawn texts: cut at the canvas edge, under / over an overlay, on another text
  const textIssues = (m, texts) => {
    const R = m.overlayRects(), cv = [0, 0, R.w, R.h], bad = [];
    const ov = Object.entries(R.rects).map(([k, r]) => [k, [r.l, r.t, r.r, r.b]]);
    const vis = texts.filter((t) => X(t.b, cv, 0));
    for (const t of vis) {
      if (!IN(t.b, cv)) bad.push("cut at the edge: " + t.s);
      for (const [k, r] of ov) if (X(t.b, r) && !((k === "mini" || k === "scale") && IN(t.b, r, 2))) bad.push(`on ${k}: ${t.s}`);
    }
    const own = (t) => ov.some(([k, r]) => (k === "mini" || k === "scale") && IN(t.b, r, 2));
    for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
      if (own(vis[i]) || own(vis[j])) continue;
      if (X(vis[i].b, vis[j].b)) bad.push(`'${vis[i].s}' x '${vis[j].s}'`);
    }
    return bad;
  };
  // the map's own records: no two label boxes intersect, none touches an overlay, all inside the canvas
  const labelIssues = (m) => {
    const R = m.overlayRects(), cv = [0, 0, R.w, R.h], bad = [], L = m.lastLabels || [];
    for (let i = 0; i < L.length; i++) {
      if (!IN(L[i].box, cv, 0)) bad.push("outside: " + L[i].text);
      for (const [k, r] of Object.entries(R.rects)) if (X(L[i].box, [r.l, r.t, r.r, r.b], 0)) bad.push(`box on ${k}: ${L[i].text}`);
      for (let j = i + 1; j < L.length; j++) if (X(L[i].box, L[j].box, 0)) bad.push(`box '${L[i].text}' x '${L[j].text}'`);
    }
    return bad;
  };
  // a galaxy of 30 clusters and a sector whose objects cover the whole canvas (also under every overlay)
  const bigS = () => {
    const S = makeS();
    let n = 0;
    for (let q = -3; q <= 3; q++) for (let r = -2; r <= 2; r++) {
      if ((q === 0 && r === 0) || (q === 1 && r === 0)) continue;
      const id = `x${q + 3}${r + 2}`;
      S.liveGalaxy.push({ id: "c" + id, name: "Cluster " + id, macro: "cl_" + id, x: q * 15e6, z: r * 17.32e6 + (q & 1 ? 8.66e6 : 0),
                          sectors: [{ id: "s" + id, name: ["Antigone Memorial", "Second Contact II Flashpoint", "The Void", "Grand Exchange IV"][n++ % 4] + " " + id, macro: "sm" + id, owner: n % 2 ? "argon" : "teladi", x: 0, z: 0 }] });
    }
    Object.assign(S, galaxyIndex(S.liveGalaxy, S.gates, S.scans, []));
    S.theme = { holo: { missioncolor: { r: 255, g: 191, b: 0, a: 100 }, playercolor: { r: 77, g: 255, b: 77 } }, ui: {} };
    S.player.object.name = "Nova E"; S.player.where = { mode: "pilot", name: "Nova E" };
    S.scans.s1.hidden = 60;
    return S;
  };
  const fill = (m, S, cols, rows) => {
    const objs = [];
    let k = 0;
    for (let i = 0; i <= cols; i++) for (let j = 0; j <= rows; j++) {
      const [x, z] = m.toWorld(6 + i * (m.w - 12) / cols, 6 + j * (m.h - 12) / rows);
      const id = "d" + k, t = k++ % 13;
      if (t === 3) objs.push({ id, c: "station", n: "PAR Quantum Tube Factory " + k, o: "argon", x, z });
      else if (t === 6) objs.push({ id, c: "gate", n: "Gate", x, z, ds: "s3" });
      else if (t === 9) objs.push({ id, c: "ship_m", o: "ownerless", n: "Abandoned Courier " + k, x, z });
      else if (t === 11) objs.push({ id, c: "ship_s", pl: true, n: "ANT Drone Carrier Cerberus Sentinel " + k, x, z, yaw: 0 });
      else objs.push({ id, c: "ship_s", n: "Intermediates Trader Baldric " + k, o: "teladi", x, z, yaw: 1 });
    }
    S.scans.s1 = { ...S.scans.s1, objs };
    return objs;
  };
  const SIZES = [[1900, 950], [940, 510], [480, 360]];
  for (const lang of ["en", "hu"]) for (const [w, h] of SIZES) {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const b = box(w, h);
    const m = new MapView(b, { S, bus, t: createTranslator(lang) });
    m.setMode("sector"); m.cfg.legend = true; m.cfg.mini = true; m.cfg.lines = true;
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 });
    frame(m); m.renderLegend();
    fill(m, S, w > 1000 ? 16 : 9, w > 1000 ? 9 : 6);
    S.player.object.x = m.toWorld(m.w * 0.5, m.h * 0.55)[0]; S.player.object.z = m.toWorld(m.w * 0.5, m.h * 0.55)[1];
    const bad = [], seen = [];
    for (const mode of ["auto", "all"]) for (const pop of [false, true]) {
      m.cfg.labels = mode;
      if (m.layers.hidden === pop) m.togglePop("layers");
      frame(m); frame(m);
      const T1 = drawnTexts(m);
      const iss = textIssues(m, T1).concat(labelIssues(m));
      if (iss.length) bad.push(`${mode}${pop ? "+layers" : ""}: ${iss.slice(0, 3).join(" | ")} (${iss.length})`);
      seen.push(`${mode}${pop ? "+layers" : ""} ${(m.lastLabels || []).length}/${(m.hit || []).length}`);
    }
    const kinds = new Set((m.lastLabels || []).map((l) => l.kind));
    check(!bad.length && (m.lastLabels || []).length >= 8 && kinds.has("player") && (m.lastLabels || []).some((l) => l.gate),
          `B3 sector ${lang} ${w}x${h}: no label on another label, on an overlay or cut at the edge - labels/objects ${seen.join(", ")}${bad.length ? " - " + bad.join("; ") : ""}`);
    // galaxy view
    if (!m.layers.hidden) m.togglePop("layers");
    m.setMode("galaxy"); m.cfg.labels = "auto"; m.toManual(); m.manualUntil = Infinity;
    const gbad = [];
    let gn = 0;
    for (const sc of [w / 9e7, w / 4e7, w / 1.5e7]) {
      Object.assign(m.gview, { cx: 0, cz: 0, scale: sc }); frame(m); frame(m);
      const iss = textIssues(m, drawnTexts(m)).concat(labelIssues(m));
      if (iss.length) gbad.push(`scale ${sc.toExponential(1)}: ${iss.slice(0, 3).join(" | ")} (${iss.length})`);
      gn = Math.max(gn, (m.lastLabels || []).filter((l) => l.kind === "sector").length);
    }
    check(!gbad.length && gn >= 3, `B3 galaxy ${lang} ${w}x${h}: sector names clear of each other and of the overlays (up to ${gn} names)${gbad.length ? " - " + gbad.join("; ") : ""}`);
    m.destroy(); b.remove();
  }

  // ---------------- B3: priority order - the more important label wins the spot, the other is dropped
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    S.scans.s1.objs = [{ id: "a_st", c: "station", n: "Station Alpha Long Name", o: "argon", x: 0, z: 0 }, { id: "a_sh", c: "ship_s", n: "Ship Beta Long Name", o: "argon", x: 0, z: 6000 },
                       { id: "a_own", c: "ship_s", pl: true, n: "Own Gamma Long Name", x: 0, z: -6000 }];
    S.player.object.x = 300000; S.player.object.z = 300000;
    const b = box(900, 600);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity; m.cfg.labels = "auto";
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.012 }); frame(m);
    const names = (m.lastLabels || []).map((l) => l.id);
    const order = (m.lastLabels || []).map((l) => l.pri);
    check(names.join() === "a_own,a_st,a_sh" && order.every((p, i) => !i || order[i - 1] <= p),
          `B3: labels are placed in priority order (own property before stations before ships): ${names.join(", ")}`);
    S.selected = { kind: "obj", id: "a_sh" }; frame(m);
    check((m.lastLabels || [])[0] && m.lastLabels[0].id === "a_sh", `B3: the selected object's name is placed first (${(m.lastLabels || []).map((l) => l.id).join(", ")})`);
    // a dropped name still shows on hover
    m.cfg.labels = "off"; S.selected = null; frame(m);
    const [hx, hy] = m.toScreen(0, 0), cr = m.canvas.getBoundingClientRect();
    m.canvas.dispatchEvent(new PointerEvent("pointermove", { clientX: cr.left + hx, clientY: cr.top + hy, pointerId: 41, bubbles: true }));
    check(!m.tip.hidden && /Station Alpha Long Name/.test(m.tip.textContent), `B3: an object without a drawn name shows it on hover ("${m.tip.textContent}")`);
    m.destroy(); b.remove();
  }

  // ---------------- B7: follow banner and info line are never cut; they drop whole parts instead
  for (const lang of ["en", "hu"]) for (const [w, h] of SIZES) {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    S.player.sector.name = "Second Contact II Flashpoint"; S.sectors.get("s1").name = "Second Contact II Flashpoint";
    S.sectors.get("s1").owner = "argon"; S.factions = { argon: { n: "Antigone Republic" } };
    const b = box(w, h);
    const m = new MapView(b, { S, bus, t: createTranslator(lang) });
    m.setMode("sector"); m.auto();
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 }); frame(m);
    fill(m, S, 9, 6); frame(m); frame(m);
    const bad = [];
    const clipped = (e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1;
    const states = [["follow", () => m.auto()], ["manual", () => { m.toManual(); m.manualUntil = performance.now() + 8000; }],
                    ["focus", () => { m.cam = "focus"; m.focusObj = "d3"; }], ["galaxy", () => { m.auto(); m.setMode("galaxy"); }]];
    const shown = [];
    for (const [nm, act] of states) {
      act(); frame(m); frame(m);
      const R = m.overlayRects(), cr = m.canvas.getBoundingClientRect();
      for (const [k, e] of [["follow", m.followBadge], ["info", m.info]]) {
        const r = R.rects[k];
        if (!r) { bad.push(`${nm}: ${k} missing`); continue; }
        if (clipped(e)) bad.push(`${nm}: ${k} text cut ("${e.textContent}")`);
        if (/…|\.\.\.$/.test(e.textContent)) bad.push(`${nm}: ${k} ends in an ellipsis`);
        if (r.l < -0.5 || r.t < -0.5 || r.r > R.w + 0.5 || r.b > R.h + 0.5) bad.push(`${nm}: ${k} leaves the map`);
        const cs = getComputedStyle(e);
        if (cs.textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth) bad.push(`${nm}: ${k} ellipsis active`);
      }
      const names = Object.keys(R.rects);
      for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
        const A = R.rects[names[i]], B = R.rects[names[j]];
        if ((names[i] === "layersBtn" && names[j] === "layers") || (names[i] === "layers" && names[j] === "layersBtn")) continue;
        if (A.l < B.r - 0.5 && A.r > B.l + 0.5 && A.t < B.b - 0.5 && A.b > B.t + 0.5) bad.push(`${nm}: ${names[i]} x ${names[j]}`);
      }
      shown.push(`${nm}: "${m.followBadge.textContent}"`);
      void cr;
    }
    check(!bad.length, `B7 ${lang} ${w}x${h}: follow banner and info line fully shown, never cut, no overlay on another [${shown.join("; ")}]${bad.length ? " - " + bad.slice(0, 4).join("; ") : ""}`);
    // whole parts only: the shown banner is one of its variants, the pill holds whole words of the full line
    m.setMode("sector"); m.auto(); frame(m); frame(m);
    const full = m.info.title || m.info.textContent;
    check((m._fbVariants || []).includes(m.followBadge.textContent) && m.info.textContent.split(/\s*·\s*|\s{2,}/).filter(Boolean).every((part) => full.replace(/\s+/g, " ").includes(part.trim())),
          `B7 ${lang} ${w}x${h}: shortened by dropping whole parts (info "${m.info.textContent}")`);
    m.destroy(); b.remove();
  }
  {
    // with room the full texts are shown; in a narrow map the least important parts go first
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const b = box(940, 510);
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.auto(); frame(m); frame(m);
    check(m.followBadge.textContent === "Ship follow: Nova E · Pilot: Nova E" && /own ships/.test(m.info.textContent) && /objects not visible 60/.test(m.info.textContent),
          `B7: 940x510 (the reported panel): banner and info line in full ("${m.followBadge.textContent}" / "${m.info.textContent}")`);
    b.style.width = "330px"; m.resize(); frame(m); frame(m);
    const t330 = m.info.textContent;
    check(!/objects not visible/.test(t330) && /Alpha I/.test(t330) && m.info.scrollWidth <= m.info.clientWidth + 1,
          `B7: 330 px wide: the info line drops 'objects not visible' first and keeps the sector name ("${t330}", banner "${m.followBadge.textContent}")`);
    m.destroy(); b.remove();
  }

  // ---------------- B7: labels near an edge flip to the inside; off-screen guidance target / selected object -> edge indicator
  for (const [w, h] of SIZES) {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const b = box(w, h);
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.cfg.lines = true; m.cfg.labels = "all";
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 }); frame(m);
    // objects hugging every edge and corner
    const edgeObjs = [];
    [[4, 0.5], [m.w - 4, 0.45], [m.w * 0.6, m.h - 4], [m.w - 6, m.h * 0.3], [m.w * 0.45, 5], [8, m.h * 0.75]].forEach(([sx, sy], k) => {
      const [x, z] = m.toWorld(sx, sy < 1 ? sy * m.h : sy);
      edgeObjs.push({ id: "e" + k, c: "station", n: "Edge Station With Name " + k, o: "argon", x, z });
    });
    S.scans.s1 = { ...S.scans.s1, objs: edgeObjs };
    S.player.object.x = m.toWorld(m.w * 0.5, m.h * 0.5)[0]; S.player.object.z = m.toWorld(m.w * 0.5, m.h * 0.5)[1];
    // the route's next hop lies 40 px outside the right edge (the reported "→ Seco")
    const [gx, gz] = m.toWorld(m.w + 40, m.h * 0.62);
    S.player.gd = { k: "mission", mid: "7", n: "Operation Draco", ob: "Deliver: Fully stocked ship", r: [{ s: "s1", x: gx, z: gz, id: "gq", k: "g", next: "s3" }, { s: "s3", x: -50000, z: 0, id: "g2", k: "g" }],
                    t: { id: "tg", s: "s3", x: 30000, z: 20000, n: "Wharf", c: "station" } };
    const T1 = drawnTexts(m);
    const iss = textIssues(m, T1).concat(labelIssues(m));
    const named = (m.lastLabels || []).filter((l) => /^e\d/.test(String(l.id))).length;
    check(!iss.length && named >= 4, `B7 ${w}x${h}: names of objects at the canvas edge are drawn fully inside (${named}/6 named)${iss.length ? " - " + iss.slice(0, 3).join(" | ") : ""}`);
    const G = m.lastGuidance, eh = (m.edgeHits || []).find((e) => e.key === "gd");
    const cvb = [0, 0, m.w, m.h];
    check(G && G.edge && !G.labelBox && eh && eh.label && IN(eh.label, cvb, 0) && IN(eh.arrow, cvb, 0) && /^→ Beta/.test(eh.text) && /km$/.test(eh.text)
          && T1.some((t) => t.s === eh.text && IN(t.b, cvb, 0)),
          `B7 ${w}x${h}: route end off screen -> edge indicator (arrow + '${eh && eh.text}') fully inside the canvas`);
    // the arrow points at the target
    const [tx, ty] = m.toScreen(gx, gz);
    const dot = eh ? (eh.ux * (tx - m.w / 2) + eh.uy * (ty - m.h / 2)) / Math.hypot(tx - m.w / 2, ty - m.h / 2) : 0;
    check(eh && dot > 0.999, `B7 ${w}x${h}: the indicator's arrow points from the map centre to the off-screen point (cos ${dot.toFixed(4)})`);
    // hover: pointer cursor + tooltip; click: the camera centres the point, the zoom stays
    const cr = m.canvas.getBoundingClientRect();
    const at = eh ? { clientX: cr.left + (eh.label[0] + eh.label[2]) / 2, clientY: cr.top + (eh.label[1] + eh.label[3]) / 2, bubbles: true, button: 0 } : {};
    m.canvas.dispatchEvent(new PointerEvent("pointermove", { ...at, pointerId: 51 }));
    const hov = m.canvas.style.cursor === "pointer" && !m.tip.hidden && /click/.test(m.tip.textContent);
    const z0 = m.view.scale;
    m.canvas.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerId: 52 })); m.canvas.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerId: 52 }));
    for (let i = 0; i < 80; i++) frame(m);
    const off = Math.hypot(m.view.cx - gx, m.view.cz - gz) * m.view.scale;
    check(hov && off < 2 && Math.abs(m.view.scale - z0) / z0 < 1e-9 && !(m.edgeHits || []).some((e) => e.key === "gd") && m.lastGuidance.labelBox,
          `B7 ${w}x${h}: hovering the indicator shows a tooltip, clicking it centres the point (${off.toFixed(1)} px off), zoom unchanged, then the normal label is back`);
    // target in this sector, off screen: indicator with objective + distance; click -> focus camera on the target
    m.toManual(); m.manualUntil = Infinity; Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 });
    const [qx, qz] = m.toWorld(-300, -200);
    S.player.gd = { k: "mission", mid: "1", n: "Local", ob: "Hack: Repair Terminal", r: [], t: { id: "tq", s: "s1", x: qx, z: qz, n: "Terminal", c: "zone" } };
    frame(m);
    const e2 = (m.edgeHits || []).find((e) => e.key === "gd");
    const ok2 = e2 && /^Hack: Repair Terminal · [\d.,]+ km$/.test(e2.text) && e2.label && IN(e2.label, cvb, 0);
    if (e2) e2.go();
    for (let i = 0; i < 80; i++) frame(m);
    check(ok2 && m.cam === "focus" && m.focusObj === "tq" && Math.hypot(m.view.cx - qx, m.view.cz - qz) * m.view.scale < 2 && Math.abs(m.view.scale - 0.004) < 1e-12,
          `B7 ${w}x${h}: target off screen in this sector -> indicator 'objective · N km' ('${e2 && e2.text}'); it centres the target with the focus camera, zoom unchanged`);
    // selected object off screen
    delete S.player.gd;
    m.toManual(); m.manualUntil = Infinity; Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 });
    const [ox, oz] = m.toWorld(m.w * 0.4, m.h + 500);
    S.scans.s1.objs.push({ id: "far", c: "station", n: "Far Away Wharf", o: "argon", x: ox, z: oz });
    S.selected = { kind: "obj", id: "far" }; frame(m);
    const e3 = (m.edgeHits || []).find((e) => e.key === "sel");
    const ok3 = e3 && /^Far Away Wharf · [\d.,]+ km$/.test(e3.text) && e3.label && IN(e3.label, cvb, 0) && !textIssues(m, drawnTexts(m)).length;
    if (e3) e3.go();
    for (let i = 0; i < 80; i++) frame(m);
    check(ok3 && Math.hypot(m.view.cx - ox, m.view.cz - oz) * m.view.scale < 2 && !(m.edgeHits || []).length,
          `B7 ${w}x${h}: selected object off screen -> indicator 'name · distance' ('${e3 && e3.text}'), clicking centres it`);
    // galaxy view: the guidance target's sector off screen
    S.selected = null;
    S.player.gd = { k: "mission", mid: "7", n: "Operation Draco", ob: "Deliver", r: [{ s: "s1", x: 50000, z: 0, id: "g1", k: "g" }, { s: "s3", x: -50000, z: 0, id: "g2", k: "g" }],
                    t: { id: "tg", s: "s3", x: 30000, z: 20000, n: "Wharf", c: "station" } };
    m.setMode("galaxy"); m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.gview, { cx: -6e7, cz: -3e7, scale: w / 6e7 }); frame(m);
    const e4 = (m.edgeHits || []).find((e) => e.key === "gd");
    const ok4 = e4 && /^Beta · 1 jump$/.test(e4.text) && e4.label && IN(e4.label, cvb, 0) && !textIssues(m, drawnTexts(m)).length;
    if (e4) e4.go();
    frame(m);
    const gs = m.geo().sectors.get("s3");
    check(ok4 && Math.abs(m.gview.cx - gs.x) < 1 && Math.abs(m.gview.cz - gs.z) < 1 && !(m.edgeHits || []).some((e) => e.key === "gd"),
          `B7 ${w}x${h}: galaxy view, target sector off screen -> indicator ('${e4 && e4.text}'), clicking centres that sector`);
    m.destroy(); b.remove();
  }
  // ================= phase E: continuous motion, events, selection emphasis, quick filters, highlightSectors
  const raf = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
  const hitOf = (m, id) => (m.hit || []).find((h) => h.o.id === id);
  const QUICK = ["qf_station", "qf_ship", "qf_deploy", "qf_own", "qf_hostile", "qf_other"];

  // ---------------- E1: the motion model itself (explicit times)
  {
    const T = new MotionTracker(), o = { x: 0, z: 0, yaw: 0 };
    T.snapshot("a", [{ id: 1, x: 0, z: 0, yaw: 0 }], 0);
    check(T.at("a", 1, 500, o) === 1 && o.x === 0, "E1: one snapshot without speed: the object rests at it");
    T.snapshot("a", [{ id: 1, x: 100, z: 0, yaw: 0 }], 1000);
    const xs = [1000, 1250, 1500, 2000].map((t) => { T.at("a", 1, t, o); return o.x; });
    check(xs[0] === 0 && xs.every((x, k) => !k || x > xs[k - 1]) && Math.abs(xs[3] - 200) < 0.01,
          `E1: second snapshot: no jump at arrival (drawn ${xs[0]}), then it glides on along the measured velocity and has converged one interval later (${xs.map((x) => x.toFixed(1))})`);
    T.at("a", 1, 2500, o); const x25 = o.x; T.at("a", 1, 4000, o);
    check(Math.abs(x25 - 250) < 0.01 && Math.abs(o.x - 250) < 0.01, `E1: never carried further than 1.5 snapshot intervals (${x25} at 1.5, ${o.x} at 3 intervals)`);
    T.snapshot("a", [{ id: 1, x: 200, z: 0, yaw: 0 }], 4000);          // a gap of 3 intervals: velocity unknown again
    T.at("a", 1, 4000, o); const xa = o.x; T.at("a", 1, 4600, o);
    check(Math.abs(xa - 250) < 0.01 && Math.abs(o.x - 200) < 0.5, `E1: a snapshot that disagrees is blended in, not jumped to (${xa} -> ${o.x.toFixed(1)}) and after a long gap nothing is extrapolated`);
    T.snapshot("a", [{ id: 1, x: 90200, z: 0, yaw: 0 }], 5000);        // 90 km in 1 s: a teleport (dock / jump)
    T.at("a", 1, 5000, o);
    check(o.x === 90200, `E1: a teleport is not glided (drawn ${o.x} at once)`);
    T.snapshot("a", [{ id: 2, x: 5, z: 5 }], 6000);
    check(T.at("a", 1, 6000, o) === 0, "E1: an object that left the snapshot (sector change, docked) has no track any more");
    const P = new MotionTracker();
    P.snapshot("p", [{ id: 9, x: 0, z: 0, yaw: Math.PI / 2, speed: 400 }], 0);
    P.at("p", 9, 250, o);
    check(Math.abs(o.x - 100) < 0.01 && Math.abs(o.z) < 0.01, `E1: speed + yaw of a first snapshot start the glide at once (${o.x.toFixed(1)}, ${o.z.toFixed(1)} after 250 ms at 400 m/s east)`);
    P.setLive(false, 300); P.at("p", 9, 5000, o); const held = o.x;
    P.snapshot("p", [{ id: 9, x: 130, z: 0, yaw: Math.PI / 2, speed: 400 }], 5100); P.at("p", 9, 9000, o);
    check(Math.abs(held - 100) < 0.01 && Math.abs(o.x - 100) < 0.01, `E1: paused / stale: drawn positions hold exactly (${held}, ${o.x}), also when snapshots keep arriving`);
    P.setLive(true, 9000); P.at("p", 9, 9000, o); const r0 = o.x; P.at("p", 9, 9500, o);
    check(Math.abs(r0 - 100) < 0.01 && Math.abs(o.x - 130) < 0.5, `E1: resume: no jump (${r0}), then it settles on the data (${o.x.toFixed(1)})`);
    P.reduced = true; P.snapshot("p", [{ id: 9, x: 400, z: 0, yaw: 0, speed: 400 }], 9600); P.at("p", 9, 9900, o);
    check(o.x === 400, `E1: reduced motion: the snapshot position itself, no glide (${o.x})`);
  }

  // ---------------- E1: the map glides ships and the player between snapshots (real time, 60 fps)
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const SC = 0.02, V = 600, IV = 200;                    // 600 m/s = 12 px/s... snapshots every 200 ms
    const ships = (t) => [{ id: "mv1", c: "ship_m", n: "Mover", o: "argon", x: -8000 + V * t, z: 3000, yaw: Math.PI / 2 },
                          { id: "mv2", c: "ship_s", pl: true, n: "Own mover", x: 2000, z: -6000 + V * 2 * t, yaw: 0, rr: 20000 },
                          { id: "st1", c: "station", n: "Station One", o: "argon", x: 10000, z: 10000 }];
    S.player.object = { id: "p1", x: -3000, z: -3000, yaw: Math.PI / 2, speed: V, class: "ship_m", name: "Me" };
    S.scans.s1 = { sid: "s1", n: 3, objs: ships(0) };
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.reduceMotion = false;
    m.toManual(); m.manualUntil = Infinity; m.cfg.rotate = true;
    Object.assign(m.view, { cx: 0, cz: 0, scale: SC });
    bus.emit("scan", "s1"); bus.emit("player");
    const t0 = performance.now();
    let lastFeed = t0, n = 0, maxJump = 0, maxJumpP = 0, back = 0, prev = null, prevP = null, maxErr = 0, frames = 0, st1move = 0, arrivalJump = 0;
    frame(m);
    const st1a = m.toScreen(10000, 10000);
    while (performance.now() - t0 < 2600) {
      const now = await raf();
      let fed = false;
      if (now - lastFeed >= IV) {
        lastFeed = now; n++;
        const t = (now - t0) / 1000;
        S.scans.s1 = { sid: "s1", n: 3, objs: ships(t) };
        S.player = { ...S.player, object: { ...S.player.object, x: -3000 + V * t } };
        bus.emit("scan", "s1"); bus.emit("player");
        fed = true;
      }
      frame(m); frames++;
      const h = hitOf(m, "mv1"), hp = (m.hit || []).find((q) => q.o.id === "p1"), hs = hitOf(m, "st1");
      if (!h || !hp) continue;
      const t = (performance.now() - t0) / 1000;
      if (prev) {
        const d = h.x - prev.x;
        maxJump = Math.max(maxJump, Math.abs(d)); if (d < -0.05) back++;
        maxJumpP = Math.max(maxJumpP, Math.abs(hp.x - prevP.x));
        if (fed) arrivalJump = Math.max(arrivalJump, Math.abs(d));
      }
      if (n >= 3) maxErr = Math.max(maxErr, Math.abs(h.x - m.toScreen(-8000 + V * t, 3000)[0]));
      if (hs) st1move = Math.max(st1move, Math.hypot(hs.x - st1a[0], hs.y - st1a[1]));
      prev = { x: h.x }; prevP = { x: hp.x };
    }
    const pxPerFrame = V * SC / 60;
    check(frames > 60 && n >= 8 && maxJump < 3 && maxJumpP < 3 && arrivalJump < 3 && back === 0,
          `E1 map: a ship at ${V} m/s (${(V * SC).toFixed(0)} px/s) glides between ${IV} ms snapshots: largest step ${maxJump.toFixed(2)} px (player ${maxJumpP.toFixed(2)} px, at a snapshot's arrival ${arrivalJump.toFixed(2)} px; ${pxPerFrame.toFixed(2)} px expected per 60 fps frame), never backwards, ${frames} frames / ${n} snapshots`);
    check(maxErr < 4, `E1 map: the drawn position stays on the real track (largest distance to the true position ${maxErr.toFixed(2)} px)`);
    check(st1move < 0.01 && m._moving === true, `E1 map: stations do not move (${st1move.toFixed(3)} px); the map keeps drawing while something moves`);
    // labels, brackets, radar circle and the order line follow the drawn position
    S.selected = { kind: "obj", id: "mv2" };
    S.details.mv2 = { orders: [{ d: "MoveWait", n: "Fly", pt: { s: "s1", x: 9000, z: 9000 } }] };
    S.scans.s1 = { sid: "s1", n: 3, objs: ships((performance.now() - t0) / 1000) }; bus.emit("scan", "s1");
    await sleep(110);                                     // 110 ms after a snapshot: 132 m = 2.6 px ahead of it
    const texts = drawnTexts(m);
    const h2 = hitOf(m, "mv2"), lb = (m.lastLabels || []).find((l) => l.id === "mv2");
    const raw2 = m.toScreen(S.scans.s1.objs[1].x, S.scans.s1.objs[1].z);
    const rs = m.radarSources(S.scans.s1.objs, true, true).find((q) => q.r === 20000), rsS = rs ? m.toScreen(rs.x, rs.z) : [0, 0];
    check(h2 && Math.abs(h2.y - raw2[1]) > 0.3 && lb && Math.abs((lb.box[0] + lb.box[2]) / 2 - h2.x) < 60 && Math.abs(lb.box[1] - h2.y) < 40 && Math.hypot(rsS[0] - h2.x, rsS[1] - h2.y) < 0.6,
          `E1 map: label and radar circle sit at the gliding position, not at the snapshot (icon ${h2 && h2.y.toFixed(1)} vs snapshot ${raw2[1].toFixed(1)} px; radar centre ${Math.hypot(rsS[0] - (h2 ? h2.x : 0), rsS[1] - (h2 ? h2.y : 0)).toFixed(2)} px off)`);
    void texts;
    // paused: nothing moves while frames go on
    S.status = { game: "paused" };
    frame(m); const pa = hitOf(m, "mv1").x, pp = (m.hit || []).find((q) => q.o.id === "p1").x;
    let pmax = 0;
    for (let k = 0; k < 20; k++) { await raf(); if (k === 8) { bus.emit("scan", "s1"); bus.emit("player"); } frame(m); pmax = Math.max(pmax, Math.abs(hitOf(m, "mv1").x - pa), Math.abs((m.hit || []).find((q) => q.o.id === "p1").x - pp)); }
    check(pmax < 0.001 && m._moving === false, `E1 map: paused game: no object moves in 20 frames (${pmax.toFixed(4)} px), the map stops redrawing for motion`);
    // stale: live again but no data any more -> it stops within 1.5 intervals
    S.status = { game: "live" };
    bus.emit("scan", "s1"); await sleep(IV); S.scans.s1 = { sid: "s1", n: 3, objs: ships((performance.now() - t0) / 1000) }; bus.emit("scan", "s1");
    await sleep(m.motion.interval("s1") * 1.5 + 420); frame(m); const sa = hitOf(m, "mv1").x; await sleep(250); frame(m); const sb = hitOf(m, "mv1").x;
    check(Math.abs(sb - sa) < 0.01, `E1 map: no data for more than 1.5 intervals: the ship holds (${Math.abs(sb - sa).toFixed(3)} px in 250 ms)`);
    // reduced motion: positions still update with the data, but nothing glides
    m.reduceMotion = true;
    S.scans.s1 = { sid: "s1", n: 3, objs: ships(1.0) }; bus.emit("scan", "s1"); frame(m);
    const ra = hitOf(m, "mv1").x; await sleep(120); frame(m); const rb = hitOf(m, "mv1").x;
    S.scans.s1 = { sid: "s1", n: 3, objs: ships(1.5) }; bus.emit("scan", "s1"); frame(m); const rc = hitOf(m, "mv1").x;
    check(Math.abs(ra - m.toScreen(-8000 + V, 3000)[0]) < 0.01 && rb === ra && Math.abs(rc - m.toScreen(-8000 + V * 1.5, 3000)[0]) < 0.01,
          `E1 map: reduced motion: exactly the snapshot positions (${ra.toFixed(1)} = ${rb.toFixed(1)}, next snapshot ${rc.toFixed(1)})`);
    m.reduceMotion = false;
    // the player changes sector / docks: a new track, no glide across
    S.player = { ...S.player, sector: { id: "s3", name: "Beta" }, object: { ...S.player.object, x: 40000, z: 40000 } };
    bus.emit("player");
    const c = { x: 0, z: 0, yaw: 0 };
    const r = m.motion.at("player", "p1", performance.now() + 10, c, 40000, 40000);
    check(r !== 0 && Math.abs(c.x - 40000) < 20 && Math.abs(c.z - 40000) < 20, `E1 map: after a sector change the player's ship is at its new position at once (${c.x.toFixed(0)}, ${c.z.toFixed(0)}), not glided there`);
    m.destroy(); b.remove();
  }

  // ---------------- E1: frame cost with 320 objects at 1920x1040 (200 of them moving ships)
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const b = box(1920, 1040);
    const m = new MapView(b, { S, bus });
    m.reduceMotion = false;
    m.setMode("sector"); m.cfg.labels = "auto"; m.cfg.mini = true; m.cfg.radar = true;
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 }); frame(m);
    const base = fill(m, S, 19, 15);                      // 320 objects over the whole canvas
    const mk = (t) => base.map((o, k) => (o.c.startsWith("ship") ? { ...o, x: o.x + (k % 7 - 3) * 150 * t, z: o.z + (k % 5 - 2) * 150 * t, yaw: k } : o));
    S.scans.s1 = { ...S.scans.s1, objs: mk(0) }; bus.emit("scan", "s1");
    const t0 = performance.now();
    let lastFeed = t0, cost = [], drawn = 0;
    while (performance.now() - t0 < 2500) {
      const now = await raf();
      if (now - lastFeed >= 500) { lastFeed = now; S.scans.s1 = { ...S.scans.s1, objs: mk((now - t0) / 1000) }; bus.emit("scan", "s1"); }
      const a = performance.now(); frame(m); cost.push(performance.now() - a); drawn = (m.hit || []).length;
    }
    cost.sort((x, y) => x - y);
    const med = cost[Math.floor(cost.length / 2)], p95 = cost[Math.floor(cost.length * 0.95)];
    window.__frameCost = { med, p95, max: cost[cost.length - 1], n: cost.length, drawn, labels: (m.lastLabels || []).length };
    check(drawn >= 300 && med < 8 && p95 < 14,
          `E1 cost: ${drawn} objects (${base.filter((o) => o.c.startsWith("ship")).length} gliding ships, ${(m.lastLabels || []).length} labels) at 1920x1040: ${med.toFixed(2)} ms median, ${p95.toFixed(2)} ms p95, ${cost[cost.length - 1].toFixed(2)} ms worst per frame over ${cost.length} frames (budget: median < 8 ms, p95 < 14 ms; software canvas of the headless browser)`);
    m.destroy(); b.remove();
  }
  // ---------------- E2: own property under attack pulses, gets an edge indicator off screen, and clears
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    S.theme = { holo: { hostilecolor: { r: 255, g: 0, b: 0 }, playercolor: { r: 77, g: 255, b: 77 } }, ui: {} };
    S.scans.s1.objs = S.scans.s1.objs.concat([{ id: "al1", c: "ship_m", pl: true, n: "Asgard 139", x: 5000, z: 5000, yaw: 0 },
                                              { id: "al2", c: "station", pl: true, n: "Far Wharf", x: 400000, z: 100000 }]);
    S.property.set("al3", { id: "al3", k: "station", s: "s3", n: "Beta Dock" });
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.reduceMotion = false;
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.01 }); frame(m);
    check((m.lastAlerts || []).length === 0 && !(m.edgeHits || []).length, "E2: no alert -> no pulse, no indicator");
    bus.emit("alert", [{ cat: "alerts", ic: "al1", ti: "Asgard 139 is under attack." }, { cat: "alerts", ic: "al2", ti: "Far Wharf is under attack." }, { cat: "alerts", ti: "no object" }]);
    frame(m);
    const A = (m.lastAlerts || []).find((a) => a.id === "al1"), h = hitOf(m, "al1");
    const dpr = window.devicePixelRatio || 1;
    const ringPx = A ? m.ctx2d.getImageData(Math.round((A.x - (h.r - 3 + 5)) * dpr), Math.round(A.y * dpr), 1, 1).data : [0, 0, 0];
    check(A && ringPx[0] > 110 && ringPx[1] < 50 && ringPx[2] < 50, `E2: a log alert with the object -> a ring in the game's hostile colour around it (pixel ${[...ringPx].slice(0, 3)})`);
    const f1 = m.frames; await raf(); await raf(); await raf();
    check(m.frames > f1, "E2: the pulse animates (the map keeps drawing while an alert is active)");
    const eh = (m.edgeHits || []).find((e) => e.key === "alert:al2");
    check(eh && /^Under attack: Far Wharf · [\d.,]+ km$/.test(eh.text) && eh.label, `E2: attacked property off screen -> edge indicator in the hostile colour ('${eh && eh.text}')`);
    if (eh) eh.go();
    for (let k = 0; k < 80; k++) frame(m);
    check(S.selected && S.selected.id === "al2" && Math.hypot(m.view.cx - 400000, m.view.cz - 100000) * m.view.scale < 2 && !m.alerts.has("al2"),
          `E2: clicking the indicator goes there, selects the object and acknowledges its alert (${S.selected && S.selected.id})`);
    m.alerts.get("al1").until = performance.now() - 1; frame(m);
    S.selected = null; bus.emit("select", null); frame(m);
    check(m.alerts.size === 0 && !(m.lastAlerts || []).length, "E2: an alert clears when its time is over");
    // bridge 1.40: player.ua lists what the game reports under attack (behind a presence check)
    S.player = { ...S.player, ua: [{ id: "al1", s: "s1", t: 100 }, { id: "al3", s: "s3", t: 101 }] };
    m.toManual(); m.manualUntil = Infinity; Object.assign(m.view, { cx: 0, cz: 0, scale: 0.01 });
    frame(m); frame(m);
    check((m.lastAlerts || []).some((a) => a.id === "al1"), "E2: bridge 1.40 player.ua -> the object pulses");
    bus.emit("select", { kind: "obj", id: "al1", from: "map" }); frame(m); frame(m);
    check(!m.alerts.has("al1") && m.alerts.has("al3"), "E2: selecting it acknowledges it - it does not pulse again while the game still lists the same report");
    S.player = { ...S.player, ua: [{ id: "al1", s: "s1", t: 250 }, { id: "al3", s: "s3", t: 101 }] }; frame(m);
    check(m.alerts.has("al1"), "E2: a new report (later game time) raises it again");
    // galaxy view: the sector of attacked property pulses; off screen -> indicator
    S.selected = null; m.setMode("galaxy"); m.toManual(); m.manualUntil = Infinity;
    const gs3 = m.geo().sectors.get("s3");
    Object.assign(m.gview, { cx: gs3.x, cz: gs3.z, scale: 2e-5 }); frame(m);
    check((m.lastAlertSectors || []).some((q) => q.id === "s3"), `E2: galaxy view: the sector with attacked property is ringed (${(m.lastAlertSectors || []).map((q) => q.id)})`);
    Object.assign(m.gview, { cx: gs3.x + 9e7, cz: gs3.z, scale: 2e-5 }); frame(m);
    const eg = (m.edgeHits || []).find((e) => e.key === "alert:s3");
    check(eg && /Under attack in Beta/.test(eg.text), `E2: galaxy view: that sector off screen -> edge indicator ('${eg && eg.text}')`);
    S.player = { ...S.player, ua: [] };
    for (const a of m.alerts.values()) a.until = performance.now() - 1;
    frame(m); frame(m);
    check(m.alerts.size === 0 && !(m.lastAlertSectors || []).length && !(m.edgeHits || []).length, "E2: reports gone -> rings and indicators gone");
    // reduced motion: the ring is there, but nothing animates
    m.setMode("sector"); m.toManual(); m.manualUntil = Infinity; Object.assign(m.view, { cx: 0, cz: 0, scale: 0.01 });
    m.reduceMotion = true; S.player.object.x = 300000;
    bus.emit("alert", [{ cat: "alerts", ic: "al1" }]); frame(m);
    await raf(); await raf(); await raf();                 // let the frames after the layout change pass
    const f2 = m.frames; await raf(); await raf(); await raf(); await raf();
    check((m.lastAlerts || []).some((a) => a.id === "al1") && m.frames === f2, `E2: reduced motion: the ring is drawn, nothing pulses (${m.frames - f2} further frames in 4)`);
    m.destroy(); b.remove();
  }

  // ---------------- E2: a new discovery (gate / station / sector) gets ONE short highlight
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.reduceMotion = false;
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.006 }); frame(m);
    bus.emit("scan", "s1"); frame(m);
    check(m.fresh.size === 0 && !(m.lastFresh || []).length, "E2 discovery: the objects a sector is first seen with are not highlighted");
    S.scans.s1 = { ...S.scans.s1, objs: S.scans.s1.objs.concat([{ id: "newst", c: "station", n: "New Outpost", o: "argon", x: -20000, z: 20000 }, { id: "newsh", c: "ship_s", n: "Passer-by", o: "argon", x: 0, z: -20000 }]) };
    bus.emit("scan", "s1"); frame(m);
    const F1 = (m.lastFresh || []).map((q) => q.id);
    check(F1.join() === "newst" && (m.lastLabels || []).some((l) => l.id === "newst"), `E2 discovery: a station that appears later is highlighted and named, a passing ship is not (${F1})`);
    bus.emit("scan", "s1"); frame(m);
    await sleep(1500); frame(m);
    bus.emit("scan", "s1"); frame(m);
    check(!(m.lastFresh || []).length, "E2 discovery: the highlight plays once (about 1.4 s) and does not come back with later scans");
    // a sector the galaxy data did not have before
    S.liveGalaxy = S.liveGalaxy.concat([{ id: "c9", name: "Gamma", macro: "cl_g", x: 30e6, z: 0, sectors: [{ id: "s9", name: "Gamma Prime", macro: "sg", owner: "teladi", x: 0, z: 0 }] }]);
    Object.assign(S, galaxyIndex(S.liveGalaxy, S.gates, S.scans, []));
    bus.emit("galaxy");
    m.setMode("galaxy"); m.fit(); m.fitPending = true; frame(m); frame(m);
    check((m.lastFreshSectors || []).some((q) => q.id === "s9") && m.freshSectors.size === 1, `E2 discovery: a newly discovered sector is highlighted once in the galaxy view (${(m.lastFreshSectors || []).map((q) => q.id)})`);
    await sleep(1500); frame(m);
    check(!(m.lastFreshSectors || []).length, "E2 discovery: ... and the highlight ends");
    m.destroy(); b.remove();
  }

  // ---------------- E3: selection emphasis - the selected object stays lit, the rest dims; Esc / empty click clear
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const b = box(1100, 700);
    let selCalls = 0;
    const m = new MapView(b, { S, bus });
    m.reduceMotion = false;
    bus.on("select", () => { selCalls++; });
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 20000, cz: 0, scale: 0.01 }); frame(m);
    check(m.dimK === 1 && m.lastDimmed === 0, "E3: nothing selected -> nothing dimmed");
    S.details.sh2 = { orders: [{ d: "MoveWait", n: "Fly and wait", pt: { s: "s1", x: 45000, z: -10000 } }] };
    S.selected = { kind: "obj", id: "sh2", from: "map" }; bus.emit("select", S.selected);
    frame(m); const k0 = m.dimK;
    for (let k = 0; k < 40; k++) { await raf(); frame(m); }
    const dimIds = (m.hit || []).filter((h) => h.dim).map((h) => h.o.id), litIds = (m.hit || []).filter((h) => !h.dim).map((h) => h.o.id);
    check(k0 > 0.4 && k0 < 1 && Math.abs(m.dimK - 0.32) < 0.001, `E3: the others fade out (first frame ${k0.toFixed(2)}, settled at ${m.dimK.toFixed(2)})`);
    check(litIds.includes("sh2") && litIds.includes("p1") && dimIds.includes("st1") && dimIds.includes("g1") && m.lastDimmed === dimIds.length,
          `E3: selected object and the player stay lit, the rest is dimmed (lit ${litIds}, dimmed ${dimIds})`);
    check((m.lastLabels || []).some((l) => l.kind === "line" && /Fly and wait/.test(l.text)), "E3: the selected ship's order line and its label are shown");
    // a dimmed icon really is fainter: the station's pixel before / after
    const hs = hitOf(m, "st1");
    const lum = () => { const d = m.ctx2d.getImageData(Math.round(hs.x - 8), Math.round(hs.y - 8), 16, 16).data; let s2 = 0; for (let q = 0; q < d.length; q += 4) s2 += d[q] + d[q + 1] + d[q + 2]; return s2; };
    const lDim = lum();
    // click on empty space clears the selection
    const cr = m.canvas.getBoundingClientRect(), ex = cr.left + 60, ey = cr.top + 620;
    m.canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: ex, clientY: ey, pointerId: 61, bubbles: true, button: 0 }));
    m.canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: ex, clientY: ey, pointerId: 61, bubbles: true, button: 0 }));
    for (let k = 0; k < 40; k++) { await raf(); frame(m); }
    const lLit = lum();
    check(S.selected === null && m.dimK === 1 && m.lastDimmed === 0 && lLit > lDim * 1.3, `E3: a click on empty space clears the selection, everything is lit again (station pixels ${lDim} -> ${lLit})`);
    // Esc in the map (a host without its own select handler)
    S.selected = { kind: "obj", id: "st1", from: "map" }; bus.emit("select", S.selected); frame(m);
    m.root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    frame(m);
    check(S.selected === null, "E3: Esc clears the selection");
    // reduced motion: dimmed at once, no fade
    m.reduceMotion = true; S.selected = { kind: "obj", id: "sh2", from: "map" }; bus.emit("select", S.selected); frame(m); frame(m);
    check(Math.abs(m.dimK - 0.32) < 0.001, `E3: reduced motion: dimmed without a fade (${m.dimK})`);
    void selCalls;
    m.destroy(); b.remove();
  }

  // ---------------- E4: quick filter column
  for (const [w, h] of SIZES) {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const b = box(w, h);
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.cfg.legend = true; m.cfg.mini = true; m.cfg.labels = "all";
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 }); frame(m); m.renderLegend();
    fill(m, S, 9, 6);
    S.player.object.x = m.toWorld(m.w * 0.5, m.h * 0.55)[0]; S.player.object.z = m.toWorld(m.w * 0.5, m.h * 0.55)[1];
    frame(m); frame(m);
    const R = m.overlayRects().rects, btns = [...m.qfBox.querySelectorAll("button")];
    const kinds = () => { const c = { station: 0, ship: 0, deploy: 0, own: 0, hostile: 0 }; for (const q of m.hit || []) { const o = q.o; if (o.id === "p1") continue; if (o.c === "station") c.station++; else if (/^ship/.test(o.c)) c.ship++; if (o.pl) c.own++; } return c; };
    const all = kinds();
    check(R.quick && btns.length === 6 && btns.every((x) => x.getAttribute("aria-pressed") === "true" && x.title) && R.quick.l >= 0 && R.quick.b <= m.h,
          `E4 ${w}x${h}: quick filter column at the left edge, six buttons, all on (${R.quick ? [R.quick.l, R.quick.t, R.quick.r, R.quick.b].map(Math.round) : "missing"})`);
    const iss0 = textIssues(m, drawnTexts(m)).concat(labelIssues(m));
    const names = Object.keys(R);
    const ovBad = names.filter((k) => k !== "quick" && R[k].l < R.quick.r - 0.5 && R[k].r > R.quick.l + 0.5 && R[k].t < R.quick.b - 0.5 && R[k].b > R.quick.t + 0.5);
    check(!iss0.length && !ovBad.length, `E4 ${w}x${h}: the column is part of overlayRects: no label on it, no overlay over it${iss0.length ? " - " + iss0.slice(0, 2).join(" | ") : ""}${ovBad.length ? " - overlaps " + ovBad : ""}`);
    // real clicks on the buttons
    const click = (key, mod = {}) => m.qfBtns[key].dispatchEvent(new MouseEvent("click", { bubbles: true, ...mod }));
    click("qf_station"); frame(m);
    const noSt = kinds();
    check(all.station > 0 && noSt.station === 0 && noSt.ship === all.ship && m.qfBtns.qf_station.getAttribute("aria-pressed") === "false"
          && JSON.parse(localStorage.getItem("x4c.map")).qf_station === false && (m.hit || []).some((q) => q.o.c === "gate"),
          `E4 ${w}x${h}: 'Stations' off hides the stations only (${all.station} -> ${noSt.station}, ships ${noSt.ship}, gates stay), persisted`);
    click("qf_station"); click("qf_own"); frame(m);
    const noOwn = kinds();
    check(all.own > 0 && noOwn.own === 0 && noOwn.station === all.station, `E4 ${w}x${h}: 'Own property' off hides own objects (${all.own} -> ${noOwn.own})`);
    click("qf_own"); click("qf_ship", { shiftKey: true }); frame(m);
    const solo = kinds();
    check(solo.ship === all.ship && solo.station === 0 && m.cfg.qf_deploy === false, `E4 ${w}x${h}: Shift+click = only this kind (ships ${solo.ship}, stations ${solo.station})`);
    click("qf_ship", { shiftKey: true }); frame(m);
    check(JSON.stringify(kinds()) === JSON.stringify(all) && QUICK.every((k) => m.cfg[k] !== false), `E4 ${w}x${h}: Shift+click again brings the whole group back`);
    // persisted: a new map starts with the stored filter
    click("qf_deploy"); m.destroy(); b.remove();
    const b2 = box(w, h), m2 = new MapView(b2, { S, bus: makeBus() });
    frame(m2);
    check(m2.cfg.qf_deploy === false && m2.qfBtns.qf_deploy.getAttribute("aria-pressed") === "false", `E4 ${w}x${h}: the filter state survives a reload`);
    m2.destroy(); b2.remove();
  }
  {
    // no room for the column: the same filters are chips in the Layers popover
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    const b = box(300, 170);
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); frame(m); frame(m);
    const R = m.overlayRects().rects;
    check(!R.quick && !m.chips.qf_station.hidden && m.chips.qf_station.textContent === "Stations", `E4: 300x170: no room for the column -> the six filters are chips in the Layers popover (${m.chips.qf_station.textContent})`);
    m.chips.qf_station.click(); frame(m);
    check(m.cfg.qf_station === false && !(m.hit || []).some((q) => q.o.c === "station"), "E4: ... and they filter the same way");
    m.setMode("galaxy"); frame(m);
    check(m.chips.qf_station.hidden && !m.overlayRects().rects.quick, "E4: galaxy view: no object filters offered");
    m.destroy(); b.remove();
  }

  // ---------------- E5 (B9): colours from the game - ownerless icon, inactive mission target, visitor, name not unlocked
  {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = makeS(), bus = makeBus();
    S.scans.s1.objs = S.scans.s1.objs.concat([{ id: "ab1", c: "ship_m", o: "ownerless", n: "Baku", x: 0, z: 0 }, { id: "mi1", c: "station", o: "argon", n: "Old target", mt: true, x: 5000, z: -5000 },
      { id: "ma1", c: "station", o: "argon", n: "Active target", mt: true, mta: true, x: -5000, z: -5000 }, { id: "vi1", c: "ship_s", o: "argon", n: "Visitor", vis: true, x: -9000, z: 3000 },
      { id: "nl1", c: "ship_s", o: "argon", n: "Unknown ship", nl: true, x: 9000, z: 6000 }]);
    const b = box(1100, 700);
    const m = new MapView(b, { S, bus });
    m.toManual(); m.manualUntil = Infinity; m.cfg.labels = "all";
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.02 }); frame(m);
    const c = (id) => { const k = m.colorOf(S.scans.s1.objs.find((o) => o.id === id)); return [k.r, k.g, k.b].join(","); };
    check(c("ab1") === "192,192,192" && (m.lastOwnerless || []).length === 1, `E5: an abandoned ship's icon has the game's ownerless faction colour grey 192 (${c("ab1")}); ring + badge stay as they were`);
    const ringPx = (() => { const q = m.lastOwnerless[0], d = m.ctx2d.getImageData(Math.round(q.x - 14), Math.round(q.y - 14), 28, 28).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - 206) < 40 && d[k + 1] > 215 && d[k + 2] < 110) n++; return n; })();
    check(ringPx > 8, `E5: the dashed ring around it is still chartreuse - a deliberate deviation from the game (${ringPx} ring pixels)`);
    check(c("mi1") === "255,191,0" && c("ma1") === "255,191,0", `E5: bridge before 1.40: every mission target in the mission colour (${c("mi1")})`);
    S.hello = { ver: "140" };
    check(c("mi1") === "179,134,0" && c("ma1") === "255,191,0", `E5: bridge 1.40: a mission target that is not the active mission's is amber_dark = text_mission_inactive (${c("mi1")}), the active one amber (${c("ma1")})`);
    S.theme = { holo: {}, ui: { holomap_inactivemissiontarget: { r: 170, g: 120, b: 10 } } };
    check(c("mi1") === "170,120,10", `E5: ... taken from the game's theme message when it sends the colour (${c("mi1")})`);
    S.theme = null;
    check(c("vi1") === "0,149,255", `E5: a visitor is drawn like any other object while the visitor filter is off (${c("vi1")})`);
    bus.emit("hello"); frame(m);
    check(!m.chips.visitors.hidden, "E5: bridge 1.40: the 'Highlight visitors' filter is offered in Layers");
    m.chips.visitors.click();
    check(c("vi1") === "255,255,0" && m.cfg.visitors === true, `E5: with the filter on the game's visitor colour #ffff00 (${c("vi1")})`);
    frame(m);
    const nl = (m.lastLabels || []).find((l) => l.id === "nl1");
    const px = nl ? (() => { const d = m.ctx2d.getImageData(Math.round(nl.box[0]), Math.round(nl.box[1]), Math.round(nl.box[2] - nl.box[0]), Math.round(nl.box[3] - nl.box[1])).data; let best = [0, 0, 0]; for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] > best[0] + best[1] + best[2]) best = [d[k], d[k + 1], d[k + 2]]; return best; })() : null;
    check(nl && px && Math.abs(px[0] - 128) < 30 && Math.abs(px[1] - 128) < 30 && Math.abs(px[2] - 128) < 30, `E5: an object whose name is not unlocked: its label in the game's inactive grey #808080 (brightest label pixel ${px})`);
    m.destroy(); b.remove();
  }

  // ---------------- E6: highlightSectors(ids, opts) - the galaxy view frames and outlines the sectors
  for (const [w, h] of SIZES) {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const b = box(w, h);
    const m = new MapView(b, { S, bus });
    const ev = [];
    bus.on("maphighlight", (ids) => ev.push(ids)); bus.on("mapmode", (md) => ev.push("mode:" + md));
    m.setMode("sector"); frame(m);
    const ids = ["s1", "sx02", "sx64", 12345, "nope"];
    const n = m.highlightSectors(ids, { label: "Argon Federation" });
    frame(m); frame(m);
    const H = m.lastHighlight || [];
    const inside = H.every((q) => q.x - q.r >= 0 && q.x + q.r <= m.w && q.y - q.r * 0.87 >= 0 && q.y + q.r * 0.87 <= m.h);
    const R = m.overlayRects().rects;
    check(n === 3 && m.mode === "galaxy" && H.length === 3 && inside && ev.some((e) => e === "mode:galaxy") && ev.some((e) => Array.isArray(e) && e.length === 3),
          `E6 ${w}x${h}: highlightSectors -> ${n} known sectors outlined in the galaxy view, all fully on screen, 'maphighlight' + 'mapmode' emitted (hexagons ${H.map((q) => [Math.round(q.x), Math.round(q.y), Math.round(q.r)].join("/")).join(" ")})`);
    // the outline: selection colour pixels on a highlighted hexagon's edge, none on another sector's
    const edge = (q) => { const d = m.ctx2d.getImageData(Math.round(q.x + q.r * 0.96 * Math.cos(Math.PI / 3 * 0) - 2), Math.round(q.y - 2), 4, 4).data; let mx = 0; for (let k = 0; k < d.length; k += 4) mx = Math.max(mx, Math.min(d[k], d[k + 1], d[k + 2])); return mx; };
    check(H.length && edge(H[0]) > 200, `E6 ${w}x${h}: the outline is drawn in the selection colour (edge pixel ${H.length ? edge(H[0]) : "-"})`);
    check(/Argon Federation/.test(m.followBadge.textContent) && m.followBadge.scrollWidth <= m.followBadge.clientWidth + 1 && R.follow, `E6 ${w}x${h}: the banner names the highlight ("${m.followBadge.textContent}")`);
    const v0 = { ...m.gview };
    await sleep(60); frame(m);
    check(m.cam === "manual" && m.manualUntil === Infinity && same(v0, m.gview), `E6 ${w}x${h}: the framing stays put while the highlight is on`);
    bus.emit("select", { kind: "sector", id: "s3", from: "galaxy" }); frame(m);
    check(m.hl === null && !(m.lastHighlight || []).length && ev[ev.length - 1].length === 0, `E6 ${w}x${h}: the next selection clears it ('maphighlight' [])`);
    m.highlightSectors(["s1"], { fit: false }); const v1 = { ...m.gview }; frame(m);
    m.root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); frame(m);
    check(same(v1, m.gview) && m.hl === null, `E6 ${w}x${h}: fit: false leaves the camera; Esc clears the highlight`);
    check(m.highlightSectors(["nope"]) === 0 && m.hl === null && m.highlightSectors(["s1", "s3"]) === 2 && (m.auto(), m.hl === null) && m.highlightSectors([]) === 0,
          `E6 ${w}x${h}: unknown ids -> 0 and nothing changes; auto() and highlightSectors([]) clear`);
    m.destroy(); b.remove();
  }
  // ---------------- v1.4.1 host layout for the mobile shell: setInsets / setReserved / setZoomButtons
  for (const [w, h] of [[390, 760], [844, 340], [1100, 700]]) {
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const b = box(w, h);
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.cfg.mini = true; m.cfg.labels = "all";
    m.toManual(); m.manualUntil = Infinity;
    Object.assign(m.view, { cx: 0, cz: 0, scale: 0.004 }); frame(m);
    fill(m, S, 9, 8);
    const TOP = 40, Z = { x: w - 12 - 44, y: h - 12 - 44 * 3 - 8, w: 44, h: 44 * 3 + 8 };
    m.setInsets({ top: TOP }); m.setReserved([Z]); m.setZoomButtons(false);
    frame(m); frame(m);
    const R = m.overlayRects().rects, bad = [];
    for (const [k, r] of Object.entries(R)) {
      if (/^reserved/.test(k)) continue;
      if (r.t < TOP - 0.5) bad.push(k + " under the top bar");
      if (r.l < Z.x + Z.w && r.r > Z.x && r.t < Z.y + Z.h && r.b > Z.y) bad.push(k + " on the reserved zoom cluster");
    }
    if (R.zoom) bad.push("map zoom column still shown");
    if (!R.reserved0) bad.push("reserved rect not in overlayRects");
    const iss = textIssues(m, drawnTexts(m)).concat(labelIssues(m));
    check(!bad.length && !iss.length && m.root.classList.contains("x4map-insets"),
          `mobile ${w}x${h}: setInsets({top: 40}) + setReserved(44 px cluster) + setZoomButtons(false): every overlay below the bar and clear of the cluster, no label on either${bad.length ? " - " + bad.join("; ") : ""}${iss.length ? " - " + iss.slice(0, 3).join(" | ") : ""}`);
    // edge indicator for an off-screen selected object stays out of the bar / cluster
    S.scans.s1.objs.push({ id: "farN", c: "station", n: "Far North Station", o: "argon", x: m.toWorld(w / 2, -400)[0], z: m.toWorld(w / 2, -400)[1] });
    S.selected = { kind: "obj", id: "farN" }; frame(m);
    const e = (m.edgeHits || []).find((q) => q.key === "sel");
    check(e && e.arrow[1] >= TOP && e.label && e.label[1] >= TOP, `mobile ${w}x${h}: an edge indicator at the top sits below the bar (arrow y ${e && Math.round(e.arrow[1])}, label y ${e && e.label && Math.round(e.label[1])})`);
    S.selected = null;
    m.setZoomButtons({ show: true, size: 44 }); frame(m);
    const Rz = m.overlayRects().rects.zoom;
    check(Rz && Math.abs(m.zIn.getBoundingClientRect().width - 44) < 1, `mobile ${w}x${h}: setZoomButtons({show: true, size: 44}) brings the column back at 44 px`);
    m.setInsets(null); m.setReserved([]); m.setZoomButtons(true); frame(m);
    check(!m.root.classList.contains("x4map-insets") && !Object.keys(m.overlayRects().rects).some((k) => /^reserved/.test(k)), `mobile ${w}x${h}: setInsets(null) / setReserved([]) restore the desktop layout`);
    m.destroy(); b.remove();
  }
  {
    // bug 3: a host stylesheet margin on the banner (the shell's 40 px bar rule) is not applied twice
    try { localStorage.clear(); } catch (e) { /* */ }
    const S = bigS(), bus = makeBus();
    const st = document.createElement("style");
    st.textContent = ".hostbar .mapinfo, .hostbar .layerbox, .hostbar .followbadge { margin-top: 40px; }";
    document.head.appendChild(st);
    const b = box(390, 760); b.classList.add("hostbar");
    const m = new MapView(b, { S, bus });
    m.setMode("sector"); m.auto(); frame(m); frame(m);
    const R = m.overlayRects().rects;
    const gap = R.follow.t - Math.max(R.info.b, R.layersBtn.b);
    check(R.follow.t > R.info.t && gap >= 2 && gap <= 12, `bug 3: the banner in its own row sits right below the top row (gap ${gap.toFixed(1)} px; it was ~46 px)`);
    m.destroy(); b.remove(); st.remove();
  }
}

run().then(() => { window.__results = results; }, (e) => { results.push({ ok: false, what: "harness crashed: " + (e && e.stack || e) }); window.__results = results; });
