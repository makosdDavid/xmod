// X4 Companion — canvas map, modelled on the game's own map (M):
//   sector view: the game's icons (exported from the user's catalogs, see export_icons.py) tinted with
//   the game map's colours (GetHoloMapColors via the bridge), constant icon size at every zoom, hull
//   bar above the icon, names only when zoomed in / selected / hovered, own radar coverage lit on a
//   dark "not seen" background with a hex-stepped edge, plotted course, target line and the order
//   lines of a selected own ship. Ship icons point where the ship is heading. Stations are drawn above
//   ships, the player's marker above everything; hit-testing follows the drawing order.
//   galaxy view: one hexagon per cluster with the owner-coloured "system edge", the sectors inside it
//   as smaller hexagons (mapstyle.clusterLayout), gate / superhighway connections, the plotted route,
//   where your ships and stations are.
// Camera modes: follow (your ship, default) | focus (a selected object) | fit (whole sector / galaxy)
// | manual (after dragging; returns to follow after the configured idle time).
// World coordinates: X4 metres, x = east, z = north (drawn up), height ignored.
// Public API: web/MAP-API.md (stable, additions only).
"use strict";
import { loadSettings, saveSettings, factionColor } from "./util.js";
import { clampScale, wheelFactor, applyBias, zoomAt, fitScale, pinchFactor } from "./camera.js";
import { iconEl } from "./icons.js";
import { objColor, holo, rgb, INACTIVE_GATE, iconFor, iconSize, isShip, drawIcon, hexCellsInRange, radarCell, route,
         headingFromYaw, galaxyGeometry, staticClusterIndex, insideHex, overlayModes, sectorMarkerSpots, isOwnerlessShip, OWNERLESS_COLOR, sectorHexApothem, hexRadiusOfApothem, hexPoints, RESOURCE_COLOR, resourceCategory, CLUSTER_R,
         guidanceModel, guidanceRuns, LabelField, LABEL_PRI, edgePoint, MotionTracker, INACTIVE_MISSION, UNKNOWN_OBJECT } from "./mapstyle.js";
import { withFallback } from "./map-strings.js";

const HEX = CLUSTER_R;           // cluster grid edge length (vanilla menu_mapeditor.lua:163)
const DRAW_R = HEX * 0.97;       // drawn cluster radius (a thin gap between neighbouring clusters)
const GRID_STEPS = [500, 1000, 2000, 5000, 10000, 20000, 25000, 50000, 100000, 200000, 500000, 1e6, 2e6, 5e6, 1e7, 2e7, 5e7];
const DEFAULT_FONT = '"Segoe UI", "Inter", system-ui, sans-serif';
// canvas label font; a host may set the CSS custom property --x4map-font (MAP-API.md "Look")
let FONT = DEFAULT_FONT;
// mini galaxy frame (fill, stroke, corner radius); CSS --x4map-mini-fill / -stroke / -radius
const DEFAULT_MINI = { fill: "rgba(6,12,24,0.86)", stroke: "rgba(120,170,230,0.25)", radius: 8 };
// the v1.1 defaults, unchanged (stored settings are not migrated)
const DEFAULTS = { labels: "auto", npc: true, grid: true, mini: true, radar: true, lines: true, hull: true,
                   factioncol: false, rotate: false, iconscale: 1, mode: "sector", ret: 8, legend: false, ownerless: true, resources: true, highways: true,
                   // v1.4 quick filters (the column at the map's left edge): kinds and relations, all shown by default
                   qf_station: true, qf_ship: true, qf_deploy: true, qf_own: true, qf_hostile: true, qf_other: true, visitors: false,
                   // "Smooth motion": glide even when the system asks for reduced motion (default: follow the system)
                   glide: false };
// Quick filter column (v1.4). The game map's object list has the tabs All / Stations / Ships / Deployables
// (menu_map.lua:1134-1137); its own / enemy split is the relation colour. Icons: the game's mapst_ol_* tab
// icons are not in the exported icon set (map object + ship icons only), so each button shows a map icon
// of its kind / a ship in its relation colour.
export const QUICK_FILTERS = [
  { key: "qf_station", group: "kind", icon: "mapob_factory", color: null },
  { key: "qf_ship", group: "kind", icon: "ship_s_fight_01", color: null },
  { key: "qf_deploy", group: "kind", icon: "mapob_satellite_01", color: null },
  { key: "qf_own", group: "rel", icon: "ship_m_fight_01", color: "playercolor" },
  { key: "qf_hostile", group: "rel", icon: "ship_m_fight_01", color: "hostilecolor" },
  { key: "qf_other", group: "rel", icon: "ship_m_fight_01", color: "friendcolor" },
];
// selection emphasis: how much of the others remains (the game's holomap_lowlight is grey_64 = 25 %; a
// little more here so relation colours stay readable on a second screen), and how fast it fades
const DIM_ALPHA = 0.32, DIM_MS = 160;
const ALERT_MS = 20000;          // a log alert pulses this long (renewed by every further alert)
const FRESH_MS = 1400;           // one-time discovery highlight

export function migrateMapSettings(raw) {
  const cfg = Object.assign({}, DEFAULTS, raw || {});
  delete cfg.autozoom;            // stale key from an older build; no code ever read it
  if (typeof cfg.labels === "boolean") cfg.labels = cfg.labels ? "auto" : "off";
  return cfg;
}

// draw layer of a sector-view object (bottom -> top); the player's marker is drawn after all of them
export function drawLayer(o) {
  const c = (o && (o.c || o.class)) || "";
  if (c === "station") return 4;
  if (c === "gate" || c === "highwayentrygate") return 3;
  if (isOwnerlessShip(o)) return 2.5;          // abandoned ships: above ordinary ships, below gates/stations
  if (isShip(o)) return o.pl ? 2 : 1;
  return 0;
}

export class MapView {
  constructor(root, ctx = {}) {
    this.root = root;
    this.c = ctx;
    this.S = ctx.S;
    this.doc = root.ownerDocument || document;
    this.win = this.doc.defaultView || window;
    this.t = withFallback(ctx.t);
    this.settingsKey = ctx.settingsKey || "map";
    this.cfg = migrateMapSettings(loadSettings(this.settingsKey, {}));
    saveSettings(this.settingsKey, this.cfg);
    this.view = { cx: 0, cz: 0, scale: 0.002 };
    this.gview = { cx: 0, cz: 0, scale: 2e-6 };
    this.viewSector = null;           // null = the player's sector
    this.cam = "follow";              // follow | focus | fit | manual
    this.manualUntil = 0;
    this.zoomBias = 1;
    this.lastInteract = 0;
    this.focusObj = null;
    this.hover = null;
    this.alerts = new Map();          // object id -> { until, since, sid, text } (under attack / log alert)
    this.fresh = new Map();           // object id -> first-seen time (one-time discovery highlight)
    this.freshSectors = new Map();    // sector id -> first-seen time
    this.seenObjs = new Map();        // sector id -> { ids: Set of gate / station ids, at }
    this.seenSectors = null;          // Set of sector ids the galaxy data has reported
    this.hl = null;                   // highlightSectors: { ids: Set, label }
    this.motion = new MotionTracker();
    this._mp = { x: 0, z: 0, yaw: 0 };
    this._now = performance.now();
    this._moving = false;
    this.dimK = 1;                    // selection emphasis: drawn alpha of everything else (eased)
    this.frameMs = 0;                 // smoothed cost of a drawn frame (ms), frameMax = worst of the last second
    this.dirty = true;
    this.radarCache = { key: "", cells: null, cell: 0 };
    this.staticIdx = null;
    this.geoCache = { src: undefined, st: undefined, geo: null };
    this._unsub = [];
    this._added = [];
    this._dead = false;
    this.w = 0; this.h = 0;
    this.build();
    this.restoreCam();
    this.bind();
    this.raf = this.win.requestAnimationFrame((t) => { this.raf = 0; this.frame(t); });
  }
  // legacy name (v1.1-v1.3): the alerts' pulse table
  get pulses() { return this.alerts; }

  // ---------------------------------------------------------------- small helpers
  mk(tag, attrs = {}, ...kids) {
    const e = this.doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false || kid === "") continue;
      e.appendChild(typeof kid === "string" || typeof kid === "number" ? this.doc.createTextNode(String(kid)) : kid);
    }
    return e;
  }
  on(name, fn) {
    const guarded = (d) => { if (!this._dead) fn(d); };
    const r = this.c.bus.on(name, guarded);
    if (typeof r === "function") this._unsub.push(r);
    else if (typeof this.c.bus.off === "function") this._unsub.push(() => this.c.bus.off(name, guarded));
  }
  emit(name, d) { if (this.c.bus && this.c.bus.emit) this.c.bus.emit(name, d); }
  sectorName(id) {
    if (this.c.sectorName) return this.c.sectorName(id);
    if (!id) return this.t("map.none");
    const s = this.S.sectors && this.S.sectors.get(String(id));
    if (s) return s.name;
    const p = this.S.player;
    if (p && p.sector && String(p.sector.id) === String(id) && p.sector.name) return p.sector.name;
    return this.t("map.unknown");
  }
  factionName(id) {
    if (this.c.factionName) return this.c.factionName(id);
    if (!id) return this.t("map.none");
    const f = this.S.factions && this.S.factions[id];
    return f ? f.n : id;
  }
  whereText(w) {
    if (this.c.whereText) return this.c.whereText(w);
    if (!w) return "";
    const name = w.name || "?";
    const docked = w.docked ? this.t("map.where.docked", { name: w.docked }) : "";
    const k = { pilot: 1, passenger: 1, station: 1, aboard: 1, spacesuit: 1 }[w.mode] ? "map.where." + w.mode : null;
    return k ? this.t(k, { name, docked }) : name;
  }
  heading(yaw) { return (this.c.headingOf || headingFromYaw)(yaw); }
  select(sel) {
    if (this.c.select) this.c.select(sel);
    else { this.S.selected = sel; this.emit("select", sel); }
  }
  watch(sid) { if (this.c.watchSector) this.c.watchSector(sid); }
  className(c) { const k = "map.class." + c; const s = this.t(k); return s === k ? "" : s; }
  fmtNum(v) { return (v === null || v === undefined || Number.isNaN(+v)) ? this.t("map.none") : new Intl.NumberFormat(this.t("map.locale"), { maximumFractionDigits: 0 }).format(+v); }
  fmtDist(m) {
    if (m === null || m === undefined) return this.t("map.none");
    const loc = this.t("map.locale");
    return m >= 10000 ? new Intl.NumberFormat(loc, { maximumFractionDigits: 1 }).format(m / 1000) + " km" : new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }).format(m) + " m";
  }
  fmtKm(m) {
    const a = Math.abs(m);
    if (a >= 1000) return (m / 1000).toLocaleString(this.t("map.locale"), { maximumFractionDigits: a >= 10000 ? 0 : 1 }) + " km";
    return Math.round(m) + " m";
  }

  // ---------------------------------------------------------------- DOM
  build() {
    const r = this.root;
    const T = this.t;
    // legacy dock module (.ptitle/.ptools/.pbody) or any container
    let body = r.querySelector(":scope > .pbody") || r.querySelector(".pbody");
    this.ownsBody = !body;
    if (!body) {
      body = this.mk("div", { class: "x4map-body" });
      Object.assign(body.style, { position: "relative", flex: "1 1 auto", width: "100%", height: "100%", minHeight: "0", overflow: "hidden" });
      r.appendChild(body); this._added.push(body);
    }
    this.body = body;
    this.title = this.c.titleEl || r.querySelector(".ptitle");
    let tools = this.c.toolsEl || r.querySelector(".ptools");
    // header tools: Sector/Galaxy switch + ship follow; layoutTools() fits them to the header width
    const segBtn = (cls, icon, fn) => {
      const b = this.mk("button", { class: cls, onclick: fn });
      b._ic = iconEl(icon, 14); b._ic.style.display = "none"; b._ic.style.verticalAlign = "-2px";
      b._lbl = this.mk("span", {});
      b.append(b._ic, b._lbl);
      Object.assign(b.style, { flex: "0 0 auto", whiteSpace: "nowrap" });
      return b;
    };
    this.segSector = segBtn("seg on", "map", () => this.setMode("sector"));
    this.segGalaxy = segBtn("seg", "galaxy", () => this.setMode("galaxy"));
    this.selRet = this.mk("select", { class: "small", onchange: () => { this.cfg.ret = +this.selRet.value; this.save(); this.layoutTools(); } },
      ...[5, 8, 15, 30, 0].map((v) => this.mk("option", { value: v, selected: (this.cfg.ret ?? 8) === v })));
    this.segs = this.mk("span", { class: "segs" }, this.segSector, this.segGalaxy);
    this.retLbl = this.mk("span", { class: "muted small retlbl" });
    this.followBtn = this.mk("button", { class: "followbtn", hidden: true, onclick: (e) => { e.stopPropagation(); this.toggleFollowMenu(); } });
    this.followBtn.appendChild(iconEl("auto", 15));
    Object.assign(this.segs.style, { flex: "0 0 auto", display: "inline-flex" });
    Object.assign(this.retLbl.style, { flex: "0 0 auto", whiteSpace: "nowrap" });
    Object.assign(this.selRet.style, { flex: "0 0 auto", minWidth: "0", textOverflow: "ellipsis" });
    Object.assign(this.followBtn.style, { flex: "0 0 auto", display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "0 6px" });
    this.toolsMode = "full";
    this.ownTools = !tools;
    if (!tools) {
      tools = this.mk("div", { class: "x4map-tools" });
      Object.assign(tools.style, { position: "absolute", left: "50%", top: "10px", transform: "translateX(-50%)", zIndex: "4", display: "flex", gap: "6px", alignItems: "center", whiteSpace: "nowrap" });
      body.appendChild(tools);
      this.toolsBar = tools;
    }
    tools.prepend(this.segs, this.retLbl, this.selRet, this.followBtn);
    this._added.push(this.segs, this.retLbl, this.selRet, this.followBtn);
    this.toolsEl = tools;

    this.canvas = this.mk("canvas", { class: "mapcanvas", tabindex: "-1" });
    Object.assign(this.canvas.style, { position: "absolute", left: "0", top: "0", display: "block", touchAction: "none" });
    this.info = this.mk("div", { class: "mapinfo" });
    const zbtn = (icon, fn) => { const b = this.mk("button", { class: "zbtn", onclick: fn }); b.appendChild(iconEl(icon, 18)); return b; };
    this.zIn = zbtn("plus", () => this.zoom(1.5));
    this.zOut = zbtn("minus", () => this.zoom(1 / 1.5));
    this.zFit = zbtn("fit", () => this.fit());
    this.backIcon = zbtn("ship", () => this.auto());          // compact containers: back-to-ship as a round button
    this.backIcon.hidden = true;
    this.zoomBox = this.mk("div", { class: "zoombox" }, this.backIcon, this.zIn, this.zOut, this.zFit);
    // compact containers: legend / mini galaxy on demand
    this.legendBtn = this.mk("button", { class: "zbtn mapmini-btn", hidden: true, onclick: () => this.togglePop("legend") });
    this.legendBtn.appendChild(iconEl("info", 16));
    this.miniBtn = this.mk("button", { class: "zbtn mapmini-btn", hidden: true, onclick: () => this.togglePop("mini") });
    this.miniBtn.appendChild(iconEl("galaxy", 16));
    for (const b of [this.legendBtn, this.miniBtn]) Object.assign(b.style, { position: "absolute", zIndex: "4" });
    this.legendOpen = false; this.miniOpen = false;
    this.chips = {};
    const chip = (key) => {
      const b = this.mk("button", { class: "chip" + (this.cfg[key] ? " on" : ""), onclick: () => {
        this.cfg[key] = !this.cfg[key]; b.classList.toggle("on", !!this.cfg[key]); this.save(); this.dirty = true;
        if (key.startsWith("qf_")) this.syncQuick();
        if (key === "legend" || key === "mini") { this.legendOpen = this.legendOpen && !!this.cfg.legend; this.renderLegend(); }
      } });
      this.chips[key] = b;
      return b;
    };
    this.lblBtn = this.mk("button", { class: "chip", onclick: () => {
      this.cfg.labels = { auto: "all", all: "off", off: "auto" }[this.cfg.labels] || "auto";
      this.lblBtn.textContent = T("map.labels." + this.cfg.labels); this.save(); this.dirty = true;
    } });
    this.layersBtn = this.mk("button", { class: "chip layers-btn", onclick: () => this.togglePop("layers") });
    this.layers = this.mk("div", { class: "layers", hidden: true },
      chip("radar"), chip("resources"), chip("highways"), chip("lines"), chip("npc"), chip("ownerless"), chip("hull"), chip("factioncol"), chip("visitors"), chip("glide"), chip("rotate"), chip("grid"), chip("mini"),
      this.lblBtn, chip("legend"), ...QUICK_FILTERS.map((q) => chip(q.key)));
    for (const q of QUICK_FILTERS) { this.chips[q.key].hidden = true; this.chips[q.key].classList.add("qfchip"); }
    this.chips.visitors.hidden = true;                 // offered once the bridge flags visitors (1.40)
    // quick filter column (left edge): one square button per kind / relation; Shift- or Alt-click = only this one
    this.qfBtns = {};
    this.qfBox = this.mk("div", { class: "qfbox", role: "group" });
    Object.assign(this.qfBox.style, { position: "absolute", display: "flex", flexDirection: "column", zIndex: "3" });
    for (const q of QUICK_FILTERS) {
      const b = this.mk("button", { class: "zbtn qf", type: "button", "data-qf": q.key,
        onclick: (e) => { e.stopPropagation(); this.setQuick(q.key, undefined, e.shiftKey || e.altKey); } });
      b._cv = this.mk("canvas", { width: 40, height: 40 });
      Object.assign(b._cv.style, { width: "70%", height: "70%", pointerEvents: "none" });
      Object.assign(b.style, { padding: "0", display: "inline-flex", alignItems: "center", justifyContent: "center", flex: "0 0 auto" });
      b.appendChild(b._cv);
      this.qfBtns[q.key] = b;
      this.qfBox.appendChild(b);
    }
    this.legendBox = this.mk("div", { class: "maplegend2", hidden: true });
    this.followBadge = this.mk("div", { class: "followbadge" });
    this.backBtn = this.mk("button", { class: "backbtn", onclick: () => this.auto() });
    this.backLbl = this.mk("span", {});
    this.backBtn.append(iconEl("ship", 18), this.backLbl);
    this.tip = this.mk("div", { class: "maptip", hidden: true });
    this.bodyHadClass = body.classList.contains("mapbody");
    body.classList.add("mapbody");
    if (!body.style.position && this.win.getComputedStyle && this.win.getComputedStyle(body).position === "static") body.style.position = "relative";
    this.layerBox = this.mk("div", { class: "layerbox" }, this.layersBtn, this.layers);
    this.readLook();
    const kids = [this.canvas, this.info, this.layerBox, this.legendBox, this.zoomBox, this.qfBox, this.legendBtn, this.miniBtn, this.followBadge, this.backBtn, this.tip];
    body.prepend(...kids);
    this._added.push(...kids);
    this.ctx2d = this.canvas.getContext("2d");
    this.syncQuick(); this.drawQuickIcons();
    this.applyTexts();
    this.setMode(this.cfg.mode || "sector");
  }

  save() { saveSettings(this.settingsKey, this.cfg); }

  // optional host look (MAP-API.md "Look"): CSS custom properties on the container or an ancestor;
  // without them the built-in defaults (unchanged since v1.1) apply. Read once, when the map is built.
  readLook() {
    let cs = null;
    try { cs = this.win.getComputedStyle ? this.win.getComputedStyle(this.body) : null; } catch { cs = null; }
    const v = (name) => (cs && cs.getPropertyValue(name) || "").trim();
    FONT = v("--x4map-font") || DEFAULT_FONT;
    const r = parseFloat(v("--x4map-mini-radius"));
    this.miniLook = { fill: v("--x4map-mini-fill") || DEFAULT_MINI.fill, stroke: v("--x4map-mini-stroke") || DEFAULT_MINI.stroke,
                      radius: Number.isFinite(r) ? Math.max(0, r) : DEFAULT_MINI.radius };
    // canvas chrome a skin may restyle: label background plate, selection colour (brackets, edge indicator)
    this.look = { labelBg: v("--x4map-label-bg") || "rgba(2,6,14,0.7)", select: v("--x4map-select") || "#ffffff" };
    // a web font that loads after the first frame: draw again once it is there
    const fonts = this.doc && this.doc.fonts;
    if (fonts && fonts.load && FONT !== DEFAULT_FONT && !this._fontWait) {
      this._fontWait = true;
      Promise.all([fonts.load(`12px ${FONT}`), fonts.load(`bold 9px ${FONT}`)]).then(() => { this.dirty = true; }, () => {});
    }
  }

  // every user-facing text of the chrome (re-run by setTranslator)
  applyTexts() {
    const T = this.t;
    const set = (e, text, tip) => { if (text !== undefined) e.textContent = text; if (tip !== undefined) { e.title = tip; e.setAttribute("aria-label", tip); } };
    this.segSector._lbl.textContent = T("map.seg.sector"); set(this.segSector, undefined, T("map.seg.sector.tip"));
    this.segGalaxy._lbl.textContent = T("map.seg.galaxy"); set(this.segGalaxy, undefined, T("map.seg.galaxy.tip"));
    set(this.followBtn, undefined, T("map.ret.tip"));
    this.selRet.title = T("map.ret.tip");
    this.selRet.setAttribute("aria-label", T("map.ret"));
    this.retLbl.textContent = T("map.ret");
    this.retLbl.title = T("map.ret.tip");
    set(this.backIcon, undefined, T("map.back.tip"));
    set(this.legendBtn, undefined, T("map.chip.legend"));
    set(this.miniBtn, undefined, T("map.chip.mini"));
    for (const o of this.selRet.options) o.textContent = +o.value ? T("map.ret.sec", { n: o.value }) : T("map.ret.manual");
    this.canvas.setAttribute("aria-label", T("map.aria"));
    set(this.zIn, undefined, T("map.zoom.in")); set(this.zOut, undefined, T("map.zoom.out")); set(this.zFit, undefined, T("map.zoom.fit"));
    for (const [k, b] of Object.entries(this.chips)) set(b, T("map.chip." + k), T("map.chip." + k + ".tip"));
    set(this.lblBtn, T("map.labels." + (this.cfg.labels || "auto")), T("map.labels.tip"));
    set(this.layersBtn, T("map.layers"), T("map.layers.tip"));
    this.qfBox.setAttribute("aria-label", T("map.qf.title"));
    for (const q of QUICK_FILTERS) set(this.qfBtns[q.key], undefined, T("map.chip." + q.key) + T("map.qf.tip"));
    this.backBtn.title = T("map.back.tip");
    this.backLbl.textContent = T("map.back");
    this._fbText = null; this._infoKey = null; this._title = null;
    this.renderLegend();
    this.layoutTools();
    this.dirty = true;
  }

  // ---------------------------------------------------------------- header tools fit the header width
  // Modes, largest first: full (label + switch + select) -> nolabel (select shrinks, ellipsis) -> icon
  // (follow select becomes a button with a menu) -> compact (switch shows icons). The first mode in
  // which no control is clipped by the header / tools slot and none overlaps another wins.
  toolsClip() {
    const t = this.toolsEl;
    if (!t || !t.isConnected) return null;
    let clip = null;
    const cut = (r) => { clip = clip ? { l: Math.max(clip.l, r.left), t: Math.max(clip.t, r.top), r: Math.min(clip.r, r.right), b: Math.min(clip.b, r.bottom) } : { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
    let e = t, depth = 0;
    while (e && depth < 4) {
      const st = this.win.getComputedStyle(e);
      if (e === t.parentElement || e === this.root || st.overflowX !== "visible" || (t === this.toolsBar && e === this.body)) cut(e.getBoundingClientRect());
      if (this.toolsBar ? e === this.body : (e.tagName === "HEADER" || e.classList.contains("phead"))) { cut(e.getBoundingClientRect()); break; }
      e = e.parentElement; depth++;
    }
    return clip && clip.r - clip.l > 0 ? clip : null;
  }
  toolControls() {
    return [this.segSector, this.segGalaxy, this.retLbl, this.selRet, this.followBtn].filter((c) => !c.hidden && c.getClientRects().length);
  }
  toolsFit(clip) {
    const rs = this.toolControls().map((c) => c.getBoundingClientRect());
    for (let i = 0; i < rs.length; i++) {
      const a = rs[i];
      if (a.width < 1 || a.left < clip.l - 0.5 || a.right > clip.r + 0.5) return false;
      for (let j = i + 1; j < rs.length; j++) {
        const b = rs[j];
        if (a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5) return false;
      }
    }
    return true;
  }
  applyToolsMode(m) {
    this.toolsMode = m;
    this.retLbl.hidden = m !== "full";
    this.selRet.hidden = m === "icon" || m === "compact";
    this.followBtn.hidden = !this.selRet.hidden;
    this.selRet.style.maxWidth = "";
    for (const b of [this.segSector, this.segGalaxy]) {
      b._ic.style.display = m === "compact" ? "inline-block" : "none";
      b._lbl.style.display = m === "compact" ? "none" : "";
    }
    if (this.selRet.hidden) this.closeFollowMenu();
  }
  // the header row that holds the tools (React shell <header>, legacy .phead): the width left for the
  // title + tools after everything else in it (grip, icon, window buttons, gaps, padding)
  toolsHeader() {
    const t = this.toolsEl;
    if (!t || this.toolsBar) return null;
    let hdr = t.parentElement, depth = 0;
    while (hdr && depth < 4 && !(hdr.tagName === "HEADER" || hdr.classList.contains("phead"))) { hdr = hdr.parentElement; depth++; }
    if (!hdr || depth >= 4) return null;
    const branch = (e) => { while (e && e.parentElement !== hdr) e = e.parentElement; return e; };
    const toolsB = branch(t), titleB = this.title ? branch(this.title) : null;
    return {
      titleB,
      room: () => {
        const st = this.win.getComputedStyle(hdr);
        const kids = [...hdr.children].filter((k) => k.getClientRects().length);
        const gap = parseFloat(st.columnGap) || 0;
        let used = (parseFloat(st.paddingLeft) || 0) + (parseFloat(st.paddingRight) || 0) + gap * Math.max(0, kids.length - 1);
        for (const k of kids) if (k !== toolsB && k !== titleB) used += k.getBoundingClientRect().width;
        return hdr.clientWidth - used;
      },
    };
  }
  layoutTools() {
    if (this._dead || !this.toolsEl) return;
    const clip0 = this.toolsClip();
    if (!clip0) return;                          // parked / not laid out: keep the last mode
    const hdr = this.toolsHeader();
    const titleEl = hdr && hdr.titleB ? this.title : null;
    const MIN_TITLE = 64;
    for (const m of ["full", "nolabel", "icon", "compact"]) {
      this.applyToolsMode(m);
      if (hdr) {
        // the tools never get squeezed by the flex row: the title gives way (ellipsis) first
        let need = this.toolsEl.scrollWidth;
        let titleMax = hdr.room() - need - 2;
        if (m === "nolabel" && titleMax < MIN_TITLE) {      // the select shrinks (ellipsis) before it turns into a button
          const sw = this.selRet.getBoundingClientRect().width, want = Math.floor(sw - (MIN_TITLE - titleMax));
          if (want >= 96) { this.selRet.style.maxWidth = want + "px"; need = this.toolsEl.scrollWidth; titleMax = hdr.room() - need - 2; }
        }
        if (m !== "compact" && titleMax < MIN_TITLE) continue;
        if (titleEl) { titleEl.style.maxWidth = Math.max(0, Math.floor(titleMax)) + "px"; titleEl.style.overflow = "hidden"; titleEl.style.textOverflow = "ellipsis"; }
      }
      const clip = this.toolsClip();
      if (clip && this.toolsFit(clip)) return;
    }
  }
  toggleFollowMenu() {
    if (this.followMenu) { this.closeFollowMenu(); return; }
    const r = this.followBtn.getBoundingClientRect();
    const menu = this.mk("div", { class: "x4map-followmenu", role: "menu" });
    Object.assign(menu.style, { position: "fixed", zIndex: "1000", top: Math.round(r.bottom + 4) + "px", minWidth: "12rem",
      background: "rgba(6,12,24,0.97)", border: "1px solid rgba(120,170,230,0.35)", borderRadius: "6px", padding: "4px",
      boxShadow: "0 8px 24px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", gap: "2px" });
    menu.append(this.mk("div", { style: { padding: "2px 8px", fontSize: "0.75rem", opacity: "0.7" } }, this.t("map.ret")));
    for (const o of this.selRet.options) {
      const on = o.value === this.selRet.value;
      menu.append(this.mk("button", { role: "menuitemradio", "aria-checked": on ? "true" : "false",
        style: { textAlign: "left", whiteSpace: "nowrap", padding: "4px 8px", fontWeight: on ? "600" : "" },
        onclick: () => { this.selRet.value = o.value; this.selRet.dispatchEvent(new Event("change")); this.closeFollowMenu(); } },
        (on ? "✓ " : "   ") + o.textContent));
    }
    this.doc.body.appendChild(menu);
    const vw = this.win.innerWidth;
    menu.style.left = Math.round(Math.max(4, Math.min(r.right - menu.offsetWidth, vw - menu.offsetWidth - 4))) + "px";
    this.followMenu = menu;
    this._menuAway = (e) => { if (!menu.contains(e.target) && e.target !== this.followBtn && !this.followBtn.contains(e.target)) this.closeFollowMenu(); };
    this.doc.addEventListener("pointerdown", this._menuAway, true);
  }
  closeFollowMenu() {
    if (!this.followMenu) return;
    this.followMenu.remove(); this.followMenu = null;
    this.doc.removeEventListener("pointerdown", this._menuAway, true);
  }

  setTranslator(t) { this.t = withFallback(t); this.applyTexts(); }

  setStaticMap(json) {
    this.staticIdx = json ? staticClusterIndex(json) : null;
    this.dirty = true;
  }

  setTitle(text) {
    if (text === this._title) return;
    this._title = text;
    if (this.title) this.title.textContent = text;
    if (this.c.onTitle) this.c.onTitle(text);
  }

  // ---------------------------------------------------------------- responsive overlays (M10)
  // layers list, legend and (compact) mini galaxy are popovers; in compact containers only one is open
  togglePop(which) {
    const compact = this.ov && this.ov.size !== "full";
    if (which === "layers") {
      this.layers.hidden = !this.layers.hidden;
      if (!this.layers.hidden && compact) this.legendOpen = false;
    } else if (which === "legend") {
      this.legendOpen = !this.legendOpen;
      if (this.legendOpen && compact) this.layers.hidden = true;
    } else if (which === "mini") {
      this.miniOpen = !this.miniOpen;
      if (this.miniOpen && compact) { this.legendOpen = false; }
    }
    this.layersBtn.classList.toggle("on", !this.layers.hidden);
    this.renderLegend();
    this.dirty = true;
  }

  // places every overlay for the current container size; nothing overlaps, nothing leaves the container
  layoutOverlays() {
    const W = this.w, H = this.h;
    if (!W || !H) return;
    const ov = overlayModes(W, H);
    const prevSize = this.ov && this.ov.size;
    this.ov = ov;
    if (prevSize && prevSize !== ov.size) { this.legendOpen = false; this.miniOpen = false; }
    const px = (n) => Math.round(n) + "px";
    const st = (e, o) => Object.assign(e.style, o);
    const M = 10, zb = this.zoomSize || ov.zoomBtn;
    const E = this.edges();                 // host insets + safe area (setInsets)
    const rel = (e) => { const r = e.getBoundingClientRect(), b = this.body.getBoundingClientRect(); return { l: r.left - b.left, t: r.top - b.top, r: r.right - b.left, b: r.bottom - b.top }; };
    // tools bar of a plain container (top centre)
    let top0 = M + E.t;
    if (this.toolsBar) { st(this.toolsBar, { top: px(M + E.t) }); top0 = M + E.t + this.toolsBar.offsetHeight + 6; }
    // info: full box or one-line pill (top left)
    const pill = ov.info === "pill";
    this.info.classList.toggle("pill", pill);
    if (pill !== this._pill) { this._pill = pill; this._infoKey = null; }
    // layers button (top right)
    st(this.layerBox, { top: px(top0), right: px(M + E.r) });
    const lb = rel(this.layersBtn);
    // B7: the info line and the follow banner size to their content and are never cut mid-word. The pill
    // may use the whole row up to the Layers button and drops its least important parts until it fits
    // (fitInfo); the banner takes the gap that is left, in its longest variant that fits, else its own row.
    const rowW = Math.max(60, lb.l - 8 - M - E.l);
    st(this.info, { top: px(top0), left: px(M + E.l), maxWidth: px(pill ? rowW : Math.min(280, W * 0.42)),
                    whiteSpace: pill ? "nowrap" : "", overflow: "", textOverflow: "",
                    padding: pill ? "3px 10px" : "", borderRadius: pill ? "999px" : "" });
    if (pill) this.fitInfo(rowW);
    const ib = rel(this.info);
    const row2 = this.fitBanner(ib, lb, top0, W, M, zb);
    // bottom-left: mini galaxy (canvas) or its button
    this.miniBtn.hidden = !(ov.mini === "button" && this.cfg.mini && this.mode === "sector");
    {
      const mb = this.clearOfReserved({ l: M + E.l, t: H - M - E.b - zb, r: M + E.l + zb, b: H - M - E.b });
      st(this.miniBtn, { left: px(mb.l), bottom: px(H - mb.b), width: px(zb), height: px(zb) });
    }
    const miniShown = this.cfg.mini && this.mode === "sector" && (ov.mini !== "button" || this.miniOpen);
    const miniY = H - E.b - ov.miniH - (ov.mini === "button" ? zb + M + 6 : 12);
    this.miniRect = miniShown ? this.clearOfReserved({ l: 12 + E.l, t: miniY, r: 12 + E.l + ov.miniW, b: miniY + ov.miniH }) : null;
    // back to the ship (centred at the bottom): above the safe area and clear of reserved rectangles
    if (!this.backBtn.hidden) {
      const bw = this.backBtn.offsetWidth || 160, bh = this.backBtn.offsetHeight || 40;
      const br = this.clearOfReserved({ l: W / 2 - bw / 2, t: H - 16 - E.b - bh, r: W / 2 + bw / 2, b: H - 16 - E.b });
      st(this.backBtn, { bottom: px(H - br.b) });
    }
    // legend: panel (full) or button + popover (compact), right of centre, above the scale bar
    const legendOn = !!this.cfg.legend;
    this.legendBtn.hidden = !(legendOn && ov.legend === "button");
    st(this.legendBtn, { right: px(12 + E.r), bottom: px(40 + E.b), width: px(zb), height: px(zb) });
    const showLegend = legendOn && (ov.legend === "panel" || this.legendOpen);
    this.legendBox.hidden = !showLegend;
    // zoom column (right edge), vertically centred between the top row and the bottom row
    const nz = this.backIcon.hidden ? 3 : 4;
    for (const b of [this.zIn, this.zOut, this.zFit, this.backIcon]) st(b, { width: px(zb), height: px(zb) });
    const colH = nz * zb + (nz - 1) * 6;
    let zBot = H - 40 - E.b - (this.legendBtn.hidden ? 0 : zb + 8);
    for (const q of this.reserved || []) if (q.l < W - 12 - E.r && q.r > W - 12 - E.r - zb && q.b > lb.b) zBot = Math.min(zBot, q.t - 8);
    const zTop = lb.b + 8;
    const zt = Math.max(zTop, Math.min(zBot - colH, (zTop + zBot) / 2 - colH / 2));
    this.zoomBox.hidden = !!this.zoomHidden;
    st(this.zoomBox, { top: px(zt), right: px(12 + E.r), transform: "none" });
    const zCol = this.zoomHidden ? { l: W, t: H, r: W, b: H } : { l: W - 12 - E.r - zb, t: zt, r: W - 12 - E.r, b: zt + colH };
    // scale bar keeps the bottom-right corner (drawn on the canvas: x up to W-64, y H-30..H-10)
    const scaleTop = H - 34 - E.b;
    // legend popover / panel
    if (showLegend) {
      if (ov.legend === "panel") st(this.legendBox, { right: px(60 + E.r), bottom: px(44 + E.b), maxHeight: px(Math.max(60, H - 44 - E.b - (lb.b + 8))), maxWidth: px(W - 70 - M - E.l - E.r), overflow: "auto" });
      else {
        const lim = Math.max(row2, lb.b) + 8;
        st(this.legendBox, { right: px(zb + 24 + E.r), bottom: px(40 + E.b), maxHeight: px(Math.max(60, H - 40 - E.b - lim)), maxWidth: px(W - zb - 24 - M - E.l - E.r), overflow: "auto" });
      }
    }
    // layers popover: under its button if it ends above the zoom column, else left of the column
    const popTop = Math.max(lb.b + 6, row2 ? row2 + 6 : 0);
    // Always an explicit px max-height: a host stylesheet's percentage max-height (the React shell has
    // `.layers { max-height: calc(100% - 3.5rem) }`) would resolve against the layer box, which is only
    // as tall as the Layers button because the list is absolutely positioned -> a ~10 px sliver.
    st(this.layers, { position: "absolute", right: "0px", top: px(popTop - top0), maxHeight: "none", overflowY: "auto", width: "max-content", whiteSpace: "nowrap", maxWidth: px(W - zb - 34 - M) });
    if (!this.layers.hidden) {
      const nat = this.layers.scrollHeight;
      const lgR = showLegend ? rel(this.legendBox) : null;
      if (popTop + nat <= zCol.t - 8 && !row2) {
        st(this.layers, { right: "0px", maxHeight: px(zCol.t - 8 - popTop) });
      } else {
        let limit = scaleTop;
        if (lgR) limit = Math.min(limit, lgR.t);
        if (this.backBtn && !this.backBtn.hidden) limit = Math.min(limit, rel(this.backBtn).t);
        const mr = this.miniRect;
        const popL = W - (zb + 24) - (this.layers.offsetWidth || 180);
        if (mr && popL < mr.r) limit = Math.min(limit, mr.t);
        st(this.layers, { right: px(zb + 24 - M), maxHeight: px(Math.max(60, limit - 8 - popTop)), overflowY: "auto" });
      }
    }
    // a compact legend popover hides an overlapping mini galaxy while it is open
    if (showLegend && ov.legend === "button" && this.miniRect) {
      const L = rel(this.legendBox), m = this.miniRect;
      if (L.l < m.r && L.r > m.l && L.t < m.b && L.b > m.t) this.miniRect = null;
    }
    // quick filter column (sector view): left edge, centred between the top row(s) and the mini galaxy /
    // its button; smaller buttons when the room is short; no room at all (or a popover lies over it) -> the
    // same six filters are offered as chips in the Layers popover instead
    {
      const n = QUICK_FILTERS.length, gap = 4, grp = 8;
      const top = Math.max(ib.b, row2) + 8;
      let bot = (this.miniRect ? this.miniRect.t : this.miniBtn.hidden ? H - M - E.b : H - M - E.b - zb - 6) - 8;
      for (const q of this.reserved || []) if (q.l < M + E.l + 38 && q.r > M + E.l && q.b > top) bot = Math.min(bot, q.t - 8);
      let sz = Math.min(zb, 30);
      const need = (k) => n * k + (n - 2) * gap + grp;
      while (sz > 22 && need(sz) > bot - top) sz -= 2;
      let show = this.mode === "sector" && need(sz) <= bot - top;
      const colT = Math.max(top, Math.min(bot - need(sz), (top + bot) / 2 - need(sz) / 2));
      if (show) {
        const C = { l: M + E.l, t: colT, r: M + E.l + sz, b: colT + need(sz) };
        const hit = (e) => { if (!e || e.hidden) return false; const r = rel(e); return r.r > r.l && r.l < C.r + 4 && r.r > C.l - 4 && r.t < C.b + 4 && r.b > C.t - 4; };
        if (hit(this.legendBox) || (!this.layers.hidden && hit(this.layers))) show = false;
      }
      this.qfBox.hidden = !show;
      this.qfBox.style.display = show ? "flex" : "none";
      if (show) {
        st(this.qfBox, { left: px(M + E.l), top: px(colT), gap: px(gap) });
        let first = true, prevGroup = null;
        for (const q of QUICK_FILTERS) {
          const b = this.qfBtns[q.key];
          st(b, { width: px(sz), height: px(sz), marginTop: !first && q.group !== prevGroup ? px(grp - gap) : "0px" });
          first = false; prevGroup = q.group;
        }
      }
      const chipsOn = !show && this.mode === "sector";
      for (const q of QUICK_FILTERS) this.chips[q.key].hidden = !chipsOn;
      this.chips.visitors.hidden = !this.bridge140();
    }
    this.dirty = true;
  }

  // B7: the one-line info pill in the widest form that fits `maxW`: parts are dropped whole, least
  // important first (drawInfo sets the order); if even the name alone is wider, it wraps - never "…".
  fitInfo(maxW) {
    const P = this._infoPill, e = this.info;
    if (!P || !this._pill) return;
    e.style.whiteSpace = "nowrap"; e.style.maxWidth = "none";
    let ok = false, drop = 0;
    for (; drop <= P.max; drop++) { P.render(drop); if (e.getBoundingClientRect().width <= maxW) { ok = true; break; } }
    this._infoDrop = ok ? drop : P.max;
    e.style.maxWidth = Math.round(maxW) + "px";
    if (!ok) e.style.whiteSpace = "normal";
  }
  // B7: the follow banner in its longest variant that fits - in the top row between the info box and the
  // Layers button (centred on the map where possible), else in its own row below; if even the shortest
  // variant is wider than that row it wraps. Returns the bottom of the second row (0 = top row).
  fitBanner(ib, lb, top0, W, M, zb) {
    const b = this.followBadge, px = (n) => Math.round(n) + "px";
    const vars = this._fbVariants && this._fbVariants.length ? this._fbVariants : [b.textContent || ""];
    Object.assign(b.style, { whiteSpace: "nowrap", maxWidth: "none", left: "0px", top: px(top0), transform: "none" });
    // a host stylesheet may push the banner down with a margin (the mobile shell did, for its top bar): the
    // second row is measured from the boxes above, which already include that offset - subtract it once
    let mt = 0;
    try { mt = parseFloat(this.win.getComputedStyle(b).marginTop) || 0; } catch (e) { mt = 0; }
    const E = this.edges();
    const widths = vars.map((v) => { b.textContent = v; return b.getBoundingClientRect().width; });
    const show = (i, o) => { b.textContent = vars[i]; this._fbShown = vars[i]; Object.assign(b.style, o); };
    const gapL = ib.r + 10, gapR = lb.l - 10;
    if (!this.toolsBar) {
      for (let i = 0; i < vars.length; i++) {
        if (widths[i] > gapR - gapL) continue;
        show(i, { top: px(top0), left: px(Math.max(gapL, Math.min(gapR - widths[i], W / 2 - widths[i] / 2))) });
        return 0;
      }
    }
    const t = Math.max(ib.b, lb.b) + 6, avail = Math.max(60, W - M - E.l - E.r - (this.zoomHidden ? M : zb + 24));
    const i = widths.findIndex((w) => w <= avail);
    if (i >= 0) show(i, { top: px(t - mt), left: px(M + E.l) });
    else show(vars.length - 1, { top: px(t - mt), left: px(M + E.l), maxWidth: px(avail), whiteSpace: "normal" });
    return t + (b.offsetHeight || 24);
  }

  // The scale bar's geometry (bottom right), known before it is drawn so that labels keep clear of it.
  scaleGeom(g) {
    const v = this.view;
    let step = GRID_STEPS[GRID_STEPS.length - 1];
    for (const s of GRID_STEPS) if (s * v.scale >= 80) { step = s; break; }
    const pxl = step * v.scale;
    const E = this.edges();
    let x1 = this.w - 64 - E.r, y = this.h - 18 - E.b;
    if (this.reserved && this.reserved.length) {
      const R = this.clearOfReserved({ l: x1 - pxl - 4, t: y - 20, r: x1 + 4, b: y + 4 }, "left");
      x1 = R.r - 4;
    }
    const x0 = x1 - pxl;
    const t = this.fmtKm(step);
    g.font = `11px ${FONT}`;
    const tw = g.measureText(t).width, tx = x0 + pxl / 2 - tw / 2;
    return { step, x0, x1, y, t, tx, rect: { l: Math.min(x0, tx) - 2, t: y - 19, r: Math.max(x1, tx + tw) + 2, b: y + 3 } };
  }

  // B3: the collision field of a frame, holding every overlay rectangle a canvas label must not touch
  // (the same rectangles as overlayRects, padded; the mini galaxy and the scale bar from this frame's layout)
  labelField(g) {
    const F = new LabelField(this.w, this.h);
    const R = this.overlayRects().rects, pad = 3;
    const E = this.edges();               // host insets: whole bands
    if (E.t) F.add([-10, -10, this.w + 10, E.t], "overlay", "inset");
    if (E.b) F.add([-10, this.h - E.b, this.w + 10, this.h + 10], "overlay", "inset");
    if (E.l) F.add([-10, -10, E.l, this.h + 10], "overlay", "inset");
    if (E.r) F.add([this.w - E.r, -10, this.w + 10, this.h + 10], "overlay", "inset");
    for (const [k, r] of Object.entries(R)) {
      if (k === "mini" || k === "scale") continue;
      F.add([r.l - pad, r.t - pad, r.r + pad, r.b + pad], "overlay", k);
    }
    if (this.mode === "sector") {
      const mr = this.miniWillDraw ? this.miniRect : null;
      if (mr) F.add([mr.l - pad, mr.t - pad, mr.r + pad, mr.b + pad], "overlay", "mini");
      const sr = this.scaleGeom(g).rect;
      F.add([sr.l - pad, sr.t - pad, sr.r + pad, sr.b + pad], "overlay", "scale");
    }
    return F;
  }

  // named rectangles of every visible overlay, in container px (used by tests / host layouts)
  overlayRects() {
    const b = this.body.getBoundingClientRect();
    const out = {};
    const add = (name, e) => {
      if (!e || e.hidden || !e.isConnected) return;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) return;
      out[name] = { l: r.left - b.left, t: r.top - b.top, r: r.right - b.left, b: r.bottom - b.top };
    };
    add("info", this.info); add("layersBtn", this.layersBtn);
    if (!this.layers.hidden) add("layers", this.layers);
    add("legend", this.legendBox); add("legendBtn", this.legendBtn); add("miniBtn", this.miniBtn);
    add("zoom", this.zoomBox); add("follow", this.followBadge); add("back", this.backBtn); add("tools", this.toolsBar);
    add("quick", this.qfBox);
    (this.reserved || []).forEach((q, i) => { out["reserved" + i] = { ...q }; });
    if (this.mode === "sector" && this.miniRect && this.miniDrawn) out.mini = { ...this.miniRect };
    if (this.mode === "sector" && this.scaleRect) out.scale = { ...this.scaleRect };
    return { w: this.w, h: this.h, rects: out };
  }

  renderLegend() {
    if (this.cfg.legend) this.buildLegend();
    if (this.w) this.layoutOverlays(); else this.legendBox.hidden = !this.cfg.legend;
  }

  buildLegend() {
    const th = this.S.theme;
    const T = this.t;
    const rows = [
      ["ship_s_fight_01", "playercolor", "own"], ["ship_s_fight_01", "friendcolor", "neutral"],
      ["ship_s_fight_01", "enemycolor", "enemy"], ["ship_s_fight_01", "hostilecolor", "hostile"],
      ["ship_s_fight_01", "missioncolor", "mission"], ["mapob_jumpgate", "gatecolor", "gate"],
      ["mapob_superhighway", "highwaygatecolor", "highwaygate"], ["mapob_shipyard", "friendcolor", "shipyard"],
      ["mapob_tradestation", "friendcolor", "tradestation"], ["mapob_satellite_01", "playercolor", "satellite"],
    ];
    const box = this.mk("div", { class: "lgrid" });
    for (const [ic, ck, label] of rows) {
      const cv = this.mk("canvas", { width: 22, height: 22 });
      drawIcon(cv.getContext("2d"), ic, 11, 11, 20, holo(th, ck));
      box.append(this.mk("span", { class: "lgi" }, cv, this.mk("span", {}, T("map.legend." + label))));
    }
    {
      const cv = this.mk("canvas", { width: 34, height: 34 });
      cv.style.width = "22px"; cv.style.height = "22px";
      const g2 = cv.getContext("2d");
      g2.scale(34 / 30, 34 / 30);
      drawIcon(g2, "ship_s_trade_01", 15, 15, 11, holo(th, "friendcolor"));
      ownerlessMark(g2, 15, 15, 11, 0, null, true);
      box.append(this.mk("span", { class: "lgi" }, cv, this.mk("span", { style: { color: rgb(OWNERLESS_COLOR) } }, T("map.legend.ownerless"))));
    }
    for (const cat of ["mineral", "gas", "scrap"]) {
      const cv = this.mk("canvas", { width: 20, height: 14 });
      const g2 = cv.getContext("2d"), col = RESOURCE_COLOR[cat];
      g2.fillStyle = rgb(col, 0.25); g2.fillRect(0, 0, 20, 14);
      g2.fillStyle = rgb(col); g2.strokeStyle = rgb(col);
      if (cat === "scrap") { for (let k = -14; k < 20; k += 5) { g2.beginPath(); g2.moveTo(k, 14); g2.lineTo(k + 14, 0); g2.stroke(); } }
      else for (let x = 2; x < 20; x += 5) for (let y = 2; y < 14; y += 5) { g2.beginPath(); g2.arc(x, y, 1.1, 0, Math.PI * 2); g2.fill(); }
      box.append(this.mk("span", { class: "lgi" }, cv, this.mk("span", {}, T("map.legend.res_" + cat))));
    }
    {
      const cv = this.mk("canvas", { width: 20, height: 14 });
      const g2 = cv.getContext("2d"), col = holo(th, "highwaycolor");
      g2.strokeStyle = rgb(col); g2.lineWidth = 1.4;
      for (const y of [5, 9]) { g2.beginPath(); g2.moveTo(1, y); g2.quadraticCurveTo(10, y - 4, 19, y); g2.stroke(); }
      box.append(this.mk("span", { class: "lgi" }, cv, this.mk("span", {}, T("map.legend.highways"))));
    }
    {
      const cv = this.mk("canvas", { width: 22, height: 14 });
      const g2 = cv.getContext("2d"), col = holo(th, "missioncolor");
      g2.strokeStyle = rgb(col); g2.lineWidth = 2; g2.lineCap = "round";
      g2.beginPath(); g2.moveTo(1, 11); g2.lineTo(9, 5); g2.lineTo(14, 7); g2.stroke();
      missionMarker(g2, 17, 7, 4, col);
      box.append(this.mk("span", { class: "lgi" }, cv, this.mk("span", {}, T("map.legend.guidance"))));
    }
    {
      const cv = this.mk("canvas", { width: 22, height: 22 });
      alertRing(cv.getContext("2d"), 11, 11, 7, holo(th, "hostilecolor"), 0, true);
      box.append(this.mk("span", { class: "lgi" }, cv, this.mk("span", {}, T("map.legend.alert"))));
    }
    box.append(this.mk("span", { class: "lgi" }, this.mk("span", { class: "swatch radar" }), this.mk("span", {}, T("map.legend.radar"))));
    this.legendBox.replaceChildren(this.mk("div", { class: "lgtitle" }, T("map.legend.title") + (th && !th.sim ? T("map.legend.gameColors") : T("map.legend.approx"))), box);
  }

  bind() {
    const cv = this.canvas;
    const pointers = new Map();
    let drag = null, pinch = null;
    cv.addEventListener("pointerdown", (e) => {
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
        drag = null;
      } else {
        drag = { x: e.clientX, y: e.clientY, moved: false };
        cv.classList.add("dragging");
      }
    });
    cv.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) { this.onHover(e); return; }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const f = pinchFactor(pinch.d, d);
        if (Math.abs(f - 1) > 0.01) {
          const rect = cv.getBoundingClientRect();
          this.zoom(f, (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
          pinch.d = d;
        }
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) <= 4) return;
      drag.moved = true; this.dragging = true;
      drag.x = e.clientX; drag.y = e.clientY;
      this.toManual();
      const v = this.v();
      v.cx -= dx / v.scale; v.cz += dy / v.scale;
      this.dirty = true;
    });
    const end = (e) => {
      if (drag && !drag.moved && !pinch && e.type === "pointerup") this.click(e);
      if (drag && drag.moved) this.saveCam();
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!pointers.size) { drag = null; this.dragging = false; cv.classList.remove("dragging"); }
    };
    cv.addEventListener("pointerup", end);
    cv.addEventListener("pointercancel", end);
    cv.addEventListener("pointerleave", () => { if (this.hover) { this.hover = null; this.tip.hidden = true; this.dirty = true; } });
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      // mouse wheel and touchpad pinch (ctrl+wheel) both zoom, both directions
      const r = cv.getBoundingClientRect();      // client coordinates: independent of offsetX quirks / host scaling
      this.zoom(wheelFactor(e.deltaY, e.deltaMode), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    cv.addEventListener("dblclick", (e) => {
      if (this.mode === "galaxy") {
        const r = cv.getBoundingClientRect();
        const s = this.pickSector(e.clientX - r.left, e.clientY - r.top);
        if (s) this.showSector(s.id);
      } else this.auto();
    });
    const RO = this.win.ResizeObserver || (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
    if (RO) {
      this.ro = new RO(() => this.resize()); this.ro.observe(this.body);
      // overlays / tools change size with the host's font scale (root font-size %) even when the map
      // container does not: re-place them on the next frame (coalesced)
      this.ro2 = new RO(() => {
        if (this._relayout) return;
        this._relayout = this.win.requestAnimationFrame(() => { this._relayout = 0; if (this._dead) return; this.layoutTools(); if (this.w) this.layoutOverlays(); });
      });
      for (const e of [this.layersBtn, this.info, this.followBadge, this.segs, this.legendBox]) this.ro2.observe(e);
    }
    this._onLayout = () => this.win.setTimeout(() => { if (!this._dead) this.resize(); }, 0);
    this.win.addEventListener("x4c-layout", this._onLayout);
    this.win.addEventListener("resize", this._onLayout);
    for (const ev of ["player", "scan", "galaxy", "property", "factions", "status", "details", "icons"]) this.on(ev, () => { this.dirty = true; });
    // phase E: snapshots feed the motion model at the moment they arrive; new objects / sectors are noted
    this.on("scan", (sid) => this.feedScan(sid));
    this.on("player", () => this.feedPlayer());
    this.on("galaxy", () => this.noteSectors());
    this.on("hello", () => { if (this.w) this.layoutOverlays(); this.dirty = true; });      // bridge version: 1.40 options
    this.on("icons", () => this.drawQuickIcons());
    this.on("theme", () => this.drawQuickIcons());
    this.feedScan(null); this.feedPlayer(); this.noteSectors();
    this.on("theme", () => { this.dirty = true; this.renderLegend(); });
    this.on("icons", () => this.renderLegend());
    this.on("hotkey", (m) => {
      if (m.action === "view_toggle") this.toggleMode();
      else if (m.action === "zoom_in") this.zoom(1.6);
      else if (m.action === "zoom_out") this.zoom(1 / 1.6);
      else if (m.action === "zoom_fit") this.fit();
    });
    this.on("auto", () => this.auto());
    // the host's navigation (React shell setView: "map" = sector view, "galaxy" = galaxy view)
    this.on("view", (id) => {
      if (id === "galaxy" && this.mode !== "galaxy") this.setMode("galaxy");
      else if (id === "map" && this.mode !== "sector") this.setMode("sector");
    });
    this.on("select", (sel) => this.onSelect(sel));
    this.on("sectorchange", () => {
      // manual camera (M7): centre and zoom stay exactly where the user left them
      if (this.cam === "manual") { this._infoKey = null; this.dirty = true; return; }
      // the player jumped: go to the new sector and the ship
      this.viewSector = null; this.watch(null); this.cam = "follow"; this.zoomBias = 1;
      this.focusObj = null; this.fitPending = true; this._infoKey = null;
      if (this.mode === "galaxy") this.dirty = true;   // the galaxy view stays, it follows the new sector
      else this.setMode("sector");
    });
    this.on("alert", (items) => {
      for (const e of items || []) if (e && e.ic) this.raiseAlert(String(e.ic), e.is, e.ti || e.tx || "");
    });
    // Esc inside the map: first the sector highlight, then the selection (a host's own Esc handling - the
    // shell clears the selection, then returns to the ship - still runs when the map had nothing to clear)
    this._onKey = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (this.hl) { this.clearHighlight(); e.stopPropagation(); e.preventDefault(); }
      else if (this.S.selected && !this.c.select) { this.select(null); e.stopPropagation(); }
    };
    this.root.addEventListener("keydown", this._onKey);
    this.on("resize", () => this.resize());
  }

  destroy() {
    if (this._dead) return;
    this._dead = true;
    if (this.raf) this.win.cancelAnimationFrame(this.raf);
    if (this._camTimer) this.win.clearTimeout(this._camTimer);
    this.closeFollowMenu();
    if (this.title && this.title.style) this.title.style.maxWidth = "";
    if (this.ro) this.ro.disconnect();
    if (this.ro2) this.ro2.disconnect();
    if (this._relayout) this.win.cancelAnimationFrame(this._relayout);
    this.win.removeEventListener("x4c-layout", this._onLayout);
    if (this._onKey) this.root.removeEventListener("keydown", this._onKey);
    if (this._rmq && this._rmq.removeEventListener) this._rmq.removeEventListener("change", this._onRm);
    this.win.removeEventListener("resize", this._onLayout);
    for (const u of this._unsub) { try { u(); } catch (e) { /* ignore */ } }
    this._unsub = [];
    for (const e of this._added) if (e && e.parentNode) e.parentNode.removeChild(e);
    this._added = [];
    if (this.body && !this.ownsBody && !this.bodyHadClass) this.body.classList.remove("mapbody");
  }

  // ---------------------------------------------------------------- phase E: motion, events, highlight
  // prefers-reduced-motion (a host may force it: map.reduceMotion = true / false, null = the media query):
  // positions still update with every snapshot, nothing glides, pulses and fades are still images
  reducedMotion() {
    if (this.reduceMotion === true || this.reduceMotion === false) return this.reduceMotion;
    if (this.cfg.glide) return false;         // the user's own choice (Layers: "Smooth motion") beats the system setting
    if (this._rmq === undefined) {
      this._rmq = this.win.matchMedia ? this.win.matchMedia("(prefers-reduced-motion: reduce)") : null;
      if (this._rmq && this._rmq.addEventListener) { this._onRm = () => { this.dirty = true; }; this._rmq.addEventListener("change", this._onRm); }
    }
    return !!(this._rmq && this._rmq.matches);
  }
  bridge140() { const v = this.S.hello && this.S.hello.ver; return v !== undefined && v !== null && +v >= 140; }
  // a sector scan arrived (sid null = all): its ships feed the motion model, new gates / stations are noted
  feedScan(sid) {
    const S = this.S, now = performance.now();
    const ids = sid === null || sid === undefined ? Object.keys(S.scans || {}) : [String(sid)];
    const feed = this._feed || (this._feed = []);
    for (const k of ids) {
      const sc = S.scans && S.scans[k];
      if (!sc) { this.motion.drop(k); continue; }
      const objs = sc.objs || sc.items || [];
      feed.length = 0;
      for (const o of objs) if (isShip(o)) feed.push(o);
      this.motion.snapshot(k, feed, now);
      // discoveries: a gate / station that was not in this sector's previous scan (same session, scans
      // following each other - not the first scan of a sector, not a resync after a pause)
      const prev = this.seenObjs.get(k), cur = new Set();
      for (const o of objs) if (o && (o.c === "station" || o.c === "gate" || o.c === "highwayentrygate")) cur.add(o.id);
      if (prev && now - prev.at < 30000) {
        let n = 0;
        for (const id of cur) if (!prev.ids.has(id)) n++;
        if (n > 0 && n <= 6) for (const id of cur) if (!prev.ids.has(id)) this.fresh.set(id, now);
      }
      this.seenObjs.set(k, { ids: cur, at: now });
    }
    feed.length = 0;
  }
  // the player message arrived: its ship is its own motion group (0.25 s cadence, carries speed + yaw);
  // a sector change, docking / undocking and changing ships start a new track - never glided across
  feedPlayer() {
    const p = this.S.player, o = p && p.object;
    if (!o || typeof o.x !== "number") { this.motion.drop("player"); this._pKey = null; return; }
    const w = p.where || {};
    const key = [p.sector && p.sector.id, w.mode || "", w.docked || "", o.id].join("|");
    if (key !== this._pKey) { this.motion.drop("player"); this._pKey = key; }
    const one = this._pfeed || (this._pfeed = [null]);
    one[0] = o;
    this.motion.snapshot("player", one, performance.now());
    one[0] = null;
  }
  // the galaxy data arrived: a sector it did not have before is a discovery (not the first load)
  noteSectors() {
    const m = this.S.sectors;
    if (!m || !m.size) return;
    const now = performance.now();
    if (this.seenSectors) {
      let n = 0;
      for (const id of m.keys()) if (!this.seenSectors.has(id)) n++;
      if (n > 0 && n <= 6) for (const id of m.keys()) if (!this.seenSectors.has(id)) this.freshSectors.set(String(id), now);
    }
    this.seenSectors = new Set(m.keys());
  }
  // where a scanned object is drawn right now -> this._mp {x, z, yaw} (shared scratch: copy at once)
  mp(group, o) {
    const out = this._mp;
    const r = this.motion.at(group, o.id, this._now, out, o.x, o.z);
    if (!r) { out.x = o.x; out.z = o.z; out.yaw = o.yaw; } else if (r === 2) this._moving = true;
    return out;
  }
  // where the player's ship is drawn right now (its own group; the same object for one frame)
  playerPos() {
    const p = this.S.player && this.S.player.object;
    if (!p || typeof p.x !== "number" || typeof p.z !== "number") return null;
    const c = this._ppos || (this._ppos = { x: 0, z: 0, yaw: 0, at: -1, src: null });
    if (c.at !== this._now || c.src !== p) {
      const r = this.motion.at("player", p.id, this._now, c, p.x, p.z);
      if (!r) { c.x = p.x; c.z = p.z; c.yaw = p.yaw; } else if (r === 2) this._moving = true;
      c.at = this._now; c.src = p;
    }
    return c;
  }
  // events on the map: own property under attack. Sources: the log's alert entries (bus "alert", items
  // with the object "ic"; bridge 1.40 adds the sector "is") and - bridge 1.40 - player.ua, the objects the
  // game reported under attack in the last 120 game seconds. Selecting the object acknowledges it.
  raiseAlert(id, sid, text, ms = ALERT_MS) {
    const now = performance.now(), a = this.alerts.get(id);
    this.alerts.set(id, { since: a ? a.since : now, until: now + ms, sid: sid ? String(sid) : (a && a.sid) || null, text: text || (a && a.text) || "", ua: false });
    this.dirty = true;
  }
  syncAlerts(now) {
    const ua = this.S.player && this.S.player.ua;
    if (Array.isArray(ua)) {
      const ack = this._ack || (this._ack = new Map());
      for (const e of ua) {
        if (!e || e.id === undefined || e.id === null) continue;
        const id = String(e.id), t = +e.t || 0;
        if (ack.has(id) && ack.get(id) >= t) continue;                    // the user has seen this one
        const a = this.alerts.get(id);
        if (a) { a.until = Math.max(a.until, now + 3000); a.ua = true; a.t = t; if (e.s) a.sid = String(e.s); }
        else { this.alerts.set(id, { since: now, until: now + 3000, sid: e.s ? String(e.s) : null, text: "", ua: true, t }); this.dirty = true; }
      }
    }
    for (const [id, a] of this.alerts) if (a.until < now) { this.alerts.delete(id); this.dirty = true; }
    for (const [id, t0] of this.fresh) if (now - t0 > 6000) this.fresh.delete(id);
    for (const [id, t0] of this.freshSectors) if (now - t0 > 6000) this.freshSectors.delete(id);
  }
  ackAlert(id) {
    const a = this.alerts.get(id);
    if (!a) return;
    if (a.ua) (this._ack || (this._ack = new Map())).set(id, a.t || 0);
    this.alerts.delete(id);
    this.dirty = true;
  }
  // the sector an alerted object is in: the alert's own (bridge 1.40 "is" / ua.s), the property list, a scan
  alertSector(id, a) {
    if (a && a.sid) return a.sid;
    const pr = this.S.property && this.S.property.get(id);
    return pr && pr.s ? String(pr.s) : this.findScanSector(id);
  }
  // v1.4 API (MAP-API.md): the galaxy view frames and outlines the given sectors
  highlightSectors(ids, opts = {}) {
    const geo = this.geo(), S = this.S;
    const list = [...new Set((ids || []).map(String))].filter((id) => geo.sectors.has(id) && S.sectors && S.sectors.get(id));
    if (!list.length) { if (!ids || !ids.length) this.clearHighlight(); return 0; }
    this.hl = { ids: new Set(list), label: opts.label ? String(opts.label) : "", fit: opts.fit !== false };
    if (this.mode !== "galaxy") this.setMode("galaxy");
    if (this.hl.fit && this.w) this.fitHighlight();
    this._fbText = null; this.dirty = true;
    this.emit("maphighlight", list);
    return list.length;
  }
  fitHighlight() {
    const hl = this.hl, geo = this.geo();
    if (!hl || !this.w || !this.h) return;
    hl.fit = false;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, rmax = 0;
    for (const id of hl.ids) {
      const gs = geo.sectors.get(id);
      if (!gs) continue;
      x0 = Math.min(x0, gs.x - gs.r); x1 = Math.max(x1, gs.x + gs.r); z0 = Math.min(z0, gs.z - gs.r * 0.87); z1 = Math.max(z1, gs.z + gs.r * 0.87);
      rmax = Math.max(rmax, gs.r);
    }
    if (!Number.isFinite(x0)) return;
    // inside the overlays' frame (info / banner row on top, zoom column right, quick column left), and a
    // single sector is never blown up beyond half the map
    const availW = Math.max(120, this.w - 150), availH = Math.max(100, this.h - 120);
    let sc = Math.min(availW / (x1 - x0), availH / (z1 - z0));
    sc = Math.min(sc, 0.5 * Math.min(this.w, this.h) / (2 * rmax));
    this.gview = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, scale: clampScale(sc, "galaxy") };
    this.autoZoom = this.autoZoom || {}; this.autoZoom.galaxy = false;
    if (this.cam !== "manual") this.prevCam = this.cam;
    this.cam = "manual"; this.manualUntil = Infinity;         // stays put until the highlight is cleared
    this.lastInteract = performance.now();
    this.dirty = true;
  }
  clearHighlight() {
    if (!this.hl) return;
    this.hl = null;
    if (this.cam === "manual" && this.manualUntil === Infinity && (this.cfg.ret ?? 8) > 0) this.toManual();   // the normal timed return again
    this._fbText = null; this.dirty = true;
    this.emit("maphighlight", []);
  }
  // ---------------------------------------------------------------- host layout (v1.4.1, mobile shell)
  // Insets: bands along the container's edges the map keeps its overlays out of (a host's top bar, a side
  // drawer), in container px. Every overlay is placed inside them, labels / edge indicators keep clear of
  // them. The device's own `env(safe-area-inset-bottom)` is added to the bottom band by the map itself.
  setInsets(ins) {
    const n = (v) => (Number.isFinite(+v) && +v > 0 ? +v : 0);
    const i = ins || {};
    this.insets = { top: n(i.top), right: n(i.right), bottom: n(i.bottom), left: n(i.left) };
    this.root.classList.toggle("x4map-insets", !!ins);     // the host's own CSS offsets step aside (map.css)
    if (this.w) this.layoutOverlays();
    this.dirty = true;
  }
  // Reserved rectangles: areas a host draws its own controls over (e.g. a thumb cluster), container px
  // [{x, y, w, h}]. Labels and edge indicators avoid them; the scale bar, back-to-ship button, mini galaxy
  // and zoom column move out of their way; overlayRects() lists them as reserved0, reserved1, ...
  setReserved(rects) {
    this.reserved = (rects || []).filter((r) => r && [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0)
      .map((r) => ({ l: r.x, t: r.y, r: r.x + r.w, b: r.y + r.h }));
    if (this.w) this.layoutOverlays();
    this.dirty = true;
  }
  // The map's own zoom column: false hides it (a host with its own zoom buttons), { show, size } also sets
  // the button size in px (default: by container size, 30-38 px)
  setZoomButtons(opt) {
    const o = typeof opt === "object" && opt !== null ? opt : { show: opt !== false };
    this.zoomHidden = o.show === false;
    this.zoomSize = Number.isFinite(+o.size) && +o.size >= 20 ? +o.size : null;
    if (this.w) this.layoutOverlays();
    this.dirty = true;
  }
  // the bands in effect: host insets + the device's bottom safe area (measured with an env() probe)
  edges() {
    const i = this.insets || { top: 0, right: 0, bottom: 0, left: 0 };
    if (this._safeB === undefined || this._safeAt !== this.h) {
      this._safeAt = this.h;
      let v = 0;
      try {
        const pr = this.doc.createElement("div");
        pr.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;height:0;padding-bottom:env(safe-area-inset-bottom, 0px)";
        this.body.appendChild(pr); v = parseFloat(this.win.getComputedStyle(pr).paddingBottom) || 0; pr.remove();
      } catch (e) { v = 0; }
      this._safeB = v;
    }
    return { t: i.top, r: i.right, b: i.bottom + this._safeB, l: i.left };
  }
  // a rectangle {l,t,r,b} moved up / left until it is clear of the reserved rectangles
  clearOfReserved(R, dir = "up") {
    let r = { ...R };
    for (let k = 0; k < 8; k++) {
      const hit = (this.reserved || []).find((q) => r.l < q.r && r.r > q.l && r.t < q.b && r.b > q.t);
      if (!hit) break;
      if (dir === "up") { const d = r.b - (hit.t - 6); r = { l: r.l, r: r.r, t: r.t - d, b: r.b - d }; }
      else { const d = r.r - (hit.l - 6); r = { l: r.l - d, r: r.r - d, t: r.t, b: r.b }; }
    }
    return r;
  }

  // quick filter column: does an object pass? Gates, the selected object, mission targets and alerted
  // objects are always shown.
  passesQuick(o, ship, gate) {
    const cfg = this.cfg;
    if (gate || o.mt) return true;
    const kind = o.c === "station" ? cfg.qf_station : ship ? cfg.qf_ship : cfg.qf_deploy;
    if (kind === false) return false;
    const rel = (o.pl || o.o === "player") ? cfg.qf_own : (o.h || o.e) ? cfg.qf_hostile : cfg.qf_other;
    return rel !== false;
  }
  setQuick(key, on, solo = false) {
    const def = QUICK_FILTERS.find((q) => q.key === key);
    if (!def) return;
    if (solo) {       // only this one of its group; again = the whole group back
      const grp = QUICK_FILTERS.filter((q) => q.group === def.group);
      const alone = grp.every((q) => (this.cfg[q.key] !== false) === (q.key === key));
      for (const q of grp) this.cfg[q.key] = alone ? true : q.key === key;
    } else this.cfg[key] = on === undefined ? this.cfg[key] === false : !!on;
    this.save(); this.syncQuick(); this.dirty = true;
  }
  syncQuick() {
    for (const q of QUICK_FILTERS) {
      const on = this.cfg[q.key] !== false;
      const b = this.qfBtns && this.qfBtns[q.key];
      if (b) { b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); b.style.opacity = on ? "" : "0.45"; }
      const c = this.chips[q.key];
      if (c) c.classList.toggle("on", on);
    }
  }
  drawQuickIcons() {
    if (!this.qfBtns) return;
    for (const q of QUICK_FILTERS) {
      const cv = this.qfBtns[q.key]._cv, g = cv.getContext("2d");
      g.clearRect(0, 0, cv.width, cv.height);
      g.save(); g.scale(cv.width / 20, cv.height / 20);
      drawIcon(g, q.icon, 10, 10, 17, q.color ? holo(this.S.theme, q.color) : { r: 255, g: 255, b: 255 });
      g.restore();
    }
  }

  v() { return this.mode === "galaxy" ? this.gview : this.view; }

  // ---------------------------------------------------------------- camera control
  toManual() {
    if (this.cam !== "manual") this.prevCam = this.cam;
    this.cam = "manual";
    const ret = this.cfg.ret ?? 8;
    this.manualUntil = ret > 0 ? performance.now() + ret * 1000 : Infinity;
    this.lastInteract = performance.now();
    this.saveCam();
  }
  following() { return this.cam === "follow" && !this.viewSector; }
  // a manual camera survives a reload and opens the same in a pop-out window (localStorage x4c.<key>.cam)
  saveCam() {
    if (this._camTimer) return;
    this._camTimer = this.win.setTimeout(() => {
      this._camTimer = null;
      if (this._dead) return;
      try {
        this.win.localStorage.setItem("x4c." + this.settingsKey + ".cam", JSON.stringify({
          cam: this.cam, view: this.view, gview: this.gview, viewSector: this.viewSector, at: Date.now() }));
      } catch (e) { /* private mode */ }
    }, 250);
  }
  restoreCam() {
    let c = null;
    try { c = JSON.parse(this.win.localStorage.getItem("x4c." + this.settingsKey + ".cam") || "null"); } catch (e) { c = null; }
    if (!c || c.cam !== "manual" || (this.cfg.ret ?? 8) !== 0) return false;
    const ok = (v) => v && [v.cx, v.cz, v.scale].every(Number.isFinite) && v.scale > 0;
    if (ok(c.view)) this.view = { cx: c.view.cx, cz: c.view.cz, scale: clampScale(c.view.scale, "sector") };
    if (ok(c.gview)) this.gview = { cx: c.gview.cx, cz: c.gview.cz, scale: clampScale(c.gview.scale, "galaxy") };
    this.cam = "manual"; this.prevCam = "follow"; this.manualUntil = Infinity;
    this.autoZoom = { sector: false, galaxy: false };
    if (c.viewSector) { this.viewSector = String(c.viewSector); this.watch(this.viewSector); }
    return true;
  }
  auto() {
    if (this.hl) { this.hl = null; this._fbText = null; this.emit("maphighlight", []); }
    this.cam = "follow"; this.manualUntil = 0; this.zoomBias = 1; this.focusObj = null;
    this.viewSector = null; this.watch(null);
    if (this.mode !== "sector") this.setMode("sector");
    this.dirty = true;
    this.saveCam();
  }
  fit() { this.autoZoom = this.autoZoom || {}; this.autoZoom[this.mode] = true; this.lastUserZoom = 0; this.cam = "fit"; this.zoomBias = 1; this.manualUntil = 0; this.lastInteract = performance.now(); this.dirty = true; this.saveCam(); }
  // f > 1 zooms in. Around (sx, sy) in manual mode; auto modes keep their target and change the bias.
  zoom(f, sx, sy) {
    if (!Number.isFinite(f) || f <= 0) return;
    const v = this.v();
    this.lastUserZoom = performance.now();          // the user's zoom: it sticks (see updateCamera)
    this.autoZoom = this.autoZoom || { sector: true, galaxy: true };
    this.autoZoom[this.mode] = false;
    if (this.cam === "manual") {
      const z = zoomAt(v, f, sx ?? this.w / 2, sy ?? this.h / 2, this.w, this.h, this.mode);
      Object.assign(v, z);
      this.toManual();
    } else {
      const base = this.lastBase || v.scale;
      const r = applyBias(base, this.zoomBias * f, this.mode);
      this.zoomBias = r.bias;
      v.scale = clampScale(v.scale * f, this.mode);     // immediate feedback, the camera then settles
    }
    this.lastInteract = performance.now();
    this.dirty = true;
    this.saveCam();
    this.zoomHandover(f, sx, sy);
  }

  // Seamless sector <-> galaxy like the game map: zooming out until the sector's hexagon is small hands
  // the view to the galaxy (its hexagon there exactly where it was on screen, neighbours around it);
  // zooming in on a sector in the galaxy until it fills the view enters that sector the same way.
  // Hysteresis (0.4 / 0.9 of the shorter side) so it never flips back on its own.
  sectorObjs(sid) {
    const sc = this.S.scans && this.S.scans[sid];
    let objs = (sc && (sc.objs || sc.items)) || [];
    const gs = (this.S.gatesBySector && this.S.gatesBySector.get(String(sid))) || [];
    if (!objs.some((o) => o.c === "gate")) objs = objs.concat(gs.map((g) => ({ id: g.id, c: g.hw ? "highwayentrygate" : "gate", x: g.x, z: g.z })));
    return objs;
  }
  sectorHexR(sid) { return this.sectorHexAt(sid).R; }
  sectorHexAt(sid) {
    const ps = this.S.player && this.S.player.sector ? String(this.S.player.sector.id) : null;
    const st = this.sectorHexTarget(String(sid), this.sectorObjs(sid), String(sid) === ps);
    return { R: hexRadiusOfApothem(st.shown || st.target), cx: st.scx || 0, cz: st.scz || 0 };
  }
  zoomHandover(f, sx, sy) {
    if (!this.w || !this.h) return;
    const m = Math.min(this.w, this.h);
    sx = sx ?? this.w / 2; sy = sy ?? this.h / 2;
    const hexNorm = (x, z) => Math.max(Math.abs(z), (Math.sqrt(3) * Math.abs(x) + Math.abs(z)) / 2);
    this.autoZoom = this.autoZoom || {};
    if (this.mode === "sector" && f < 1) {
      const sid = this.currentSid();
      if (!sid) return;
      const H = this.sectorHexAt(sid);
      if (2 * H.R * this.view.scale >= 0.4 * m) return;
      const gs = this.sectorGeo(sid);
      if (!gs || gs.unplaced) return;
      // the sector's effective size for the mapping: its hexagon, grown so that the view centre and the
      // pointer still lie inside it - they then land inside the sector's galaxy hexagon and zooming back
      // in at the same place returns to this sector (not to a neighbour or an empty corner)
      const [px, pz] = this.toWorld(sx, sy);
      let R = H.R;
      for (const [x, z] of [[this.view.cx, this.view.cz], [px, pz]]) R = Math.max(R, hexNorm(x - H.cx, z - H.cz) * 2 / Math.sqrt(3) * 1.08);
      const k = gs.r / R;                         // galaxy metres per sector metre
      this.gview = { cx: gs.x + (this.view.cx - H.cx) * k, cz: gs.z + (this.view.cz - H.cz) * k, scale: clampScale(this.view.scale / k, "galaxy") };
      this.handoverFrom = { sid: String(sid), R };
      this.autoZoom.galaxy = false;
      this.setMode("galaxy");
      this.toManual();
      this.handoverAt = performance.now();
    } else if (this.mode === "galaxy" && f > 1) {
      // which sector: the one under the pointer, else under the centre, else the one we came from if it
      // is still on screen, else the nearest one - so zooming in always ends in a sector, never in a gap
      const geo = this.geo(), v = this.gview;
      const [pwx, pwz] = this.toWorld(sx, sy), [cwx, cwz] = this.toWorld(this.w / 2, this.h / 2);
      const known = [...geo.sectors.entries()].filter(([id]) => this.S.sectors && this.S.sectors.get(id));
      const inside = (wx, wz) => known.find(([, g]) => insideHex(wx, wz, g.x, g.z, g.r));
      const onScreen = ([, g]) => { const [x, y] = this.toScreen(g.x, g.z), r = g.r * v.scale; return x > -r && y > -r && x < this.w + r && y < this.h + r; };
      let pick = inside(pwx, pwz) || inside(cwx, cwz);
      if (!pick && this.handoverFrom) { const e = known.find(([id]) => id === this.handoverFrom.sid); if (e && onScreen(e)) pick = e; }
      if (!pick) {
        let bd = Infinity;
        for (const e of known) { const d = Math.hypot(e[1].x - pwx, e[1].z - pwz) - e[1].r; if (d < bd) { bd = d; pick = e; } }
      }
      if (!pick) return;
      const [sid, gs] = pick;
      if (2 * gs.r * v.scale <= 0.9 * m) return;
      const H = this.sectorHexAt(sid);
      const R = this.handoverFrom && this.handoverFrom.sid === sid ? this.handoverFrom.R : H.R;
      const k = gs.r / R;
      this.view = { cx: H.cx + (v.cx - gs.x) / k, cz: H.cz + (v.cz - gs.z) / k, scale: clampScale(v.scale * k, "sector") };
      const ps = this.S.player && this.S.player.sector ? String(this.S.player.sector.id) : null;
      this.viewSector = sid === ps ? null : sid;
      this.watch(this.viewSector);
      this.autoZoom.sector = false;
      this.setMode("sector");
      this.toManual();
      this.handoverAt = performance.now();
      this.emit("mapsector", this.currentSid());
    }
  }

  setMode(m) {
    m = m === "galaxy" ? "galaxy" : "sector";
    this.mode = m;
    this.cfg.mode = m; this.save();
    this.segSector.classList.toggle("on", m === "sector");
    this.segGalaxy.classList.toggle("on", m === "galaxy");
    this.zoomBias = 1;
    this.fitPending = true;
    this.dirty = true;
    this._infoKey = null;
    if (this.w) this.layoutOverlays();
    this.emit("mapmode", m);
  }
  toggleMode() { this.setMode(this.mode === "galaxy" ? "sector" : "galaxy"); }

  showSector(sid) {
    sid = sid === null || sid === undefined ? null : String(sid);
    const ps = this.S.player && this.S.player.sector ? String(this.S.player.sector.id) : null;
    this.viewSector = !sid || sid === ps ? null : sid;
    this.watch(this.viewSector);
    this.setMode("sector");
    this.cam = this.viewSector ? "fit" : "follow";
    this.autoZoom = this.autoZoom || {};
    if (this.viewSector) { this.autoZoom.sector = true; this.lastUserZoom = 0; }   // opening a sector = an overview
    this.saveCam();
    this.fitPending = true;
    this.lastInteract = performance.now();
    this.dirty = true;
    this.emit("mapsector", this.currentSid());
  }

  onSelect(sel) {
    this.dirty = true;
    if (this.hl) this.clearHighlight();                 // the next selection (or clearing it) ends the highlight
    if (sel && sel.kind === "obj") this.ackAlert(String(sel.id));
    if (!sel) { if (this.cam === "focus") { this.cam = "follow"; this.focusObj = null; this.zoomBias = 1; } return; }
    if (sel.kind === "sector") { if (sel.from !== "galaxy") this.showSector(sel.id); return; }
    if (sel.from === "map") return;          // clicking on the map does not move the map
    const S = this.S;
    const p = S.property && S.property.get(sel.id);
    const sid = sel.sid || (p ? p.s : this.findScanSector(sel.id));
    if (!sid) return;
    const ps = S.player && S.player.sector ? String(S.player.sector.id) : null;
    if (String(sid) !== ps) { this.viewSector = String(sid); this.watch(this.viewSector); } else { this.viewSector = null; this.watch(null); }
    if (this.mode !== "sector") this.setMode("sector");
    this.cam = "focus"; this.focusObj = sel.id; this.manualUntil = 0; this.zoomBias = 1; this.saveCam();
    this.lastInteract = performance.now();
    this.emit("mapsector", String(sid));
  }
  findScanSector(id) {
    for (const [sid, sc] of Object.entries(this.S.scans || {})) if ((sc.objs || sc.items || []).some((o) => o.id === id)) return sid;
    return null;
  }
  centerOn(id) { this.onSelect({ kind: "obj", id, from: "list" }); }

  resize() {
    if (this._dead) return;
    const b = this.body;
    const dpr = this.win.devicePixelRatio || 1;
    const w = b.clientWidth, h = b.clientHeight;
    if (!w || !h) { this.w = 0; this.h = 0; return; }
    this.layoutTools();
    if (w === this.w && h === this.h && this._dpr === dpr) return;
    this.w = w; this.h = h; this._dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.canvas.style.width = w + "px"; this.canvas.style.height = h + "px";
    this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layoutOverlays();
    this.dirty = true;
  }

  toScreen(x, z) { const v = this.v(); return [this.w / 2 + (x - v.cx) * v.scale, this.h / 2 - (z - v.cz) * v.scale]; }
  toWorld(sx, sy) { const v = this.v(); return [v.cx + (sx - this.w / 2) / v.scale, v.cz - (sy - this.h / 2) / v.scale]; }

  // ---------------------------------------------------------------- data for the shown sector
  currentSid() {
    const p = this.S.player;
    return this.viewSector || (p && p.sector ? String(p.sector.id) : null);
  }
  // galaxy geometry (cluster + sector hexagons), cached per live galaxy / static map
  geo() {
    const src = this.S.liveGalaxy, st = this.staticIdx;
    if (this.geoCache.src !== src || this.geoCache.st !== st || !this.geoCache.geo) {
      this.geoCache = { src, st, geo: galaxyGeometry(src, st, DRAW_R) };
    }
    return this.geoCache.geo;
  }
  // The sector record: the galaxy data, or - right after a jump into a sector the galaxy message has
  // not reported yet (the bridge sends it on its slow interval) - what the player message and the
  // scan already tell (name, position estimated from the gates' known destinations). M6.
  sectorRec(sid) {
    if (!sid) return null;
    sid = String(sid);
    const S = this.S;
    const s = S.sectors && S.sectors.get(sid);
    if (s) return s;
    const p = S.player;
    if (!(p && p.sector && String(p.sector.id) === sid)) return null;
    return { id: sid, name: p.sector.name || this.t("map.unknown"), owner: undefined, provisional: true };
  }
  sectorGeo(sid) {
    if (!sid) return null;
    sid = String(sid);
    const g = this.geo().sectors.get(sid);
    if (g) return g;
    if (this._estKey && this._estKey[0] === sid && performance.now() - this._estKey[1] < 1000) return this._est;
    // estimate: each gate with a known destination D points from here towards D
    const geo = this.geo();
    const sc = this.S.scans && this.S.scans[sid];
    const objs = (sc && (sc.objs || sc.items)) || [];
    const gates = objs.filter((o) => (o.c === "gate" || o.c === "highwayentrygate") && o.ds).concat((this.S.gatesBySector && this.S.gatesBySector.get(sid)) || []);
    let sx = 0, sz = 0, n = 0;
    for (const o of gates) {
      const d = geo.sectors.get(String(o.ds));
      const len = Math.hypot(o.x || 0, o.z || 0);
      if (!d || !len) continue;
      sx += d.x - (o.x / len) * HEX * Math.sqrt(3); sz += d.z - (o.z / len) * HEX * Math.sqrt(3); n++;
    }
    let est = null;
    if (n) est = { x: sx / n, z: sz / n, r: HEX * 0.5, cid: null, estimated: true };
    else {
      const pp = this.S.prevPlayer && this.S.prevPlayer.sector ? geo.sectors.get(String(this.S.prevPlayer.sector.id)) : null;
      if (pp) est = { x: pp.x, z: pp.z, r: HEX * 0.5, cid: null, estimated: true, unplaced: true };
    }
    this._estKey = [sid, performance.now()]; this._est = est;
    return est;
  }
  objects() {
    const sid = this.currentSid();
    const sc = sid ? (this.S.scans || {})[sid] : null;
    let objs = sc ? (sc.objs || sc.items || []) : [];
    if (!objs.some((o) => o.c === "gate")) {
      const gs = (this.S.gatesBySector && this.S.gatesBySector.get(String(sid))) || [];
      objs = objs.concat(gs.map((g) => ({ id: g.id, c: g.hw ? "highwayentrygate" : "gate", x: g.x, z: g.z, ds: g.ds, du: g.du, a: g.a, n: g.hw ? this.t("map.highway") : this.t("map.gate") })));
    }
    return { sid, sc, objs };
  }
  // a jump gate that is switched off (the game's "isactive" = false). The gate list carries the flag (a),
  // the sector scan does not, so a scanned gate is looked up in the gate list of its sector.
  gateInactive(o, sid) {
    if (!o || (o.c !== "gate" && o.c !== "highwayentrygate")) return false;
    if (o.a === false) return true;
    if (o.a === true) return false;
    const g = ((this.S.gatesBySector && this.S.gatesBySector.get(String(sid))) || []).find((x) => String(x.id) === String(o.id));
    return !!g && g.a === false;
  }
  colorOf(o) {
    const S = this.S;
    const cur = S.player && S.player.object ? S.player.object.id : null;
    const ui = (S.theme && S.theme.ui) || {};
    // bridge 1.40 (BRIDGE-1.40-CONTRACT.md E): "mta" marks the ACTIVE mission's target, so a mission target
    // without it is an inactive one - the game's holomap_inactivemissiontarget (amber_dark, = text_mission_inactive);
    // "vis" = visitor, drawn in the game's visitor colour only with the visitor filter on (as in the game)
    if (o && o.mt && !o.mta && this.bridge140()) return ui.holomap_inactivemissiontarget || INACTIVE_MISSION;
    if (o && o.vis && this.cfg.visitors && !o.pl) return ui.holomap_visitor || holo(S.theme, "visitorcolor");
    return objColor(o, S.theme, { currentId: cur, factionColors: this.cfg.factioncol, factions: S.factions });
  }
  isLive() { const st = this.S.status; return (this.S.wsOpen === undefined || this.S.wsOpen) && !!st && st.game === "live"; }

  // ---------------------------------------------------------------- animation loop
  frame(t) {
    if (this._dead) return;
    // one pending animation frame at a time: a host / test calling frame() directly must not start a second
    // loop (every direct call used to add one, so N calls drew the map N times per frame)
    if (!this.raf) this.raf = this.win.requestAnimationFrame((tt) => { this.raf = 0; this.frame(tt); });
    if (!this.w || !this.h) { this.resize(); if (!this.w) return; }
    if (this.root.hidden || this.root.classList.contains("collapsed")) return;
    const now = this._now = performance.now();
    const reduced = this.motion.reduced = this.reducedMotion();
    this.motion.setLive(this.isLive(), now);
    this.syncAlerts(now);
    // selection emphasis: everything else fades to DIM_ALPHA (eased, DIM_MS; at once with reduced motion)
    const selId = this.mode === "sector" && this.S.selected && this.S.selected.kind === "obj" ? this.S.selected.id : null;
    const pObj = this.S.player && this.S.player.object;
    const selObj = selId !== null && ((!this.viewSector && pObj && pObj.id === selId) || this.objects().objs.some((o) => o.id === selId));
    const dimTo = selObj ? DIM_ALPHA : 1;
    let fading = false;
    if (this.dimK !== dimTo) {
      // (a fade that starts now starts with one frame's worth, however long the map was idle before)
      const dt = this._dimTo !== dimTo ? 16 : Math.min(100, now - (this._lastFrameAt || now));
      this._dimTo = dimTo;
      this.dimK = reduced ? dimTo : this.dimK + (dimTo - this.dimK) * (1 - Math.exp(-dt / (DIM_MS / 3)));
      if (Math.abs(this.dimK - dimTo) < 0.01) this.dimK = dimTo;
      fading = true;
    }
    this._lastFrameAt = now;
    const anim = this.updateCamera();
    // every frame while something moves or animates: gliding ships, alert pulses, discovery highlights
    const fx = !reduced && (this.alerts.size > 0 || this.fresh.size > 0 || this.freshSectors.size > 0);
    if (!this.dirty && !anim && !fx && !fading && !this._moving) return;
    this.dirty = false; this._moving = false;
    const g = this.ctx2d;
    g.clearRect(0, 0, this.w, this.h);
    if (this.mode === "galaxy") this.drawGalaxy(g, t); else this.drawSector(g, t);
    const ms = performance.now() - now;
    this.frameMs = this.frameMs ? this.frameMs * 0.9 + ms * 0.1 : ms;
    this.frames = (this.frames || 0) + 1;
    if (ms > (this.frameMax || 0) || now - (this._fmAt || 0) > 1000) { this.frameMax = ms; this._fmAt = now; }
  }

  updateCamera() {
    const now = performance.now();
    if (this.cam === "manual" && now >= this.manualUntil) { this.cam = this.prevCam === "fit" ? "fit" : (this.focusObj ? "focus" : "follow"); this.zoomBias = 1; }
    // the 60 s return from a watched sector applies to the automatic camera modes only - never to manual (M7)
    if (this.viewSector && this.cam !== "focus" && this.cam !== "manual" && now - this.lastInteract > 60000 && this.isLive()) this.auto();
    this.updateFollowUi(now);
    if (this.cam === "manual") return false;
    const target = this.mode === "galaxy" ? this.autoGalaxy() : this.autoSector();
    if (!target) return false;
    const v = this.v();
    const k = this.fitPending ? 1 : 0.16;
    this.fitPending = false;
    // Zoom rule (v1.2, task E): the automatic camera moves the centre, never the zoom - except
    //  * the first settle after the map opened and an explicit "fit" / overview / opening a sector,
    //    which may zoom in or out until reached (autoZoom flag);
    //  * "fit" afterwards keeps everything in view by zooming OUT only.
    // Follow, focus, the timed return, a sector change and a hand-over never change the zoom; the
    // user's wheel / + / - / pinch / hotkeys always win (no automatic change within 1.5 s of them).
    this.autoZoom = this.autoZoom || { sector: true, galaxy: true };
    const userRecent = !!this.lastUserZoom && now - this.lastUserZoom < 1500;
    let tscale = v.scale;
    if (this.autoZoom[this.mode] && !userRecent) tscale = target.scale;
    else if (this.cam === "fit" && !userRecent) tscale = Math.min(target.scale, v.scale);
    target.scale = tscale;
    const ds = Math.log(target.scale) - Math.log(v.scale);
    if (this.autoZoom[this.mode] && Math.abs(ds) < 0.003) this.autoZoom[this.mode] = false;
    const moved = Math.abs(target.cx - v.cx) * v.scale > 0.5 || Math.abs(target.cz - v.cz) * v.scale > 0.5 || Math.abs(ds) > 0.003;
    v.cx += (target.cx - v.cx) * k;
    v.cz += (target.cz - v.cz) * k;
    v.scale = Math.exp(Math.log(v.scale) + ds * k);
    if (moved) this.dirty = true;
    return moved;
  }

  updateFollowUi(now) {
    const S = this.S;
    const T = this.t;
    const p = S.player;
    const who = p && p.object ? (p.object.name || T("map.ship")) : T("map.none");
    // B7: the banner's text variants, longest first; each later one drops the least important part
    // (fitBanner shows the longest that fits, so the text is never cut mid-word)
    let vars, cls;
    if (this.hl && this.mode === "galaxy") {
      const n = this.hl.ids.size;
      vars = this.hl.label ? [T("map.hl.label", { label: this.hl.label, n }), T("map.hl.short", { label: this.hl.label })] : [T("map.hl", { n })];
      cls = "focus";
    } else if (this.cam === "follow" && !this.viewSector) {
      if (this.mode === "galaxy") vars = [T("map.follow", { name: p && p.sector ? p.sector.name : "" })];
      else {
        const where = p && p.where ? this.whereText(p.where) : "";
        vars = [T("map.follow", { name: who + (where ? " · " + where : "") }), T("map.follow", { name: who })];
      }
      cls = "on";
    } else if (this.cam === "focus") {
      const gm = guidanceModel(S);
      const gt = gm && gm.target && gm.target.id === this.focusObj ? { n: gm.target.n || gm.ob } : null;
      const o = this.objects().objs.find((x) => x.id === this.focusObj) || (S.property && S.property.get(this.focusObj)) || gt || {};
      vars = [T("map.selected", { name: (o.n || this.focusObj) + (this.viewSector ? " · " + this.sectorName(this.viewSector) : "") }),
              T("map.selected", { name: o.n || this.focusObj })];
      cls = "focus";
    } else if (this.cam === "fit") {
      vars = [this.viewSector ? T("map.overviewOf", { name: this.sectorName(this.viewSector) }) : T("map.overview")];
      cls = "focus";
    } else {
      const left = this.manualUntil === Infinity ? null : Math.max(0, Math.ceil((this.manualUntil - now) / 1000));
      vars = left !== null ? [T("map.manual") + T("map.manual.in", { n: left }), T("map.manual") + T("map.manual.short", { n: left }), T("map.manual")]
        : [T("map.manual") + T("map.manual.off"), T("map.manual")];
      cls = "off";
    }
    vars = vars.filter((s, i) => i === 0 || s !== vars[i - 1]);
    const fbKey = vars.join("\u0001");
    if (this._fbText !== fbKey) {
      this._fbText = fbKey; this._fbVariants = vars;
      if (this.w) this.layoutOverlays(); else this.followBadge.textContent = vars[0];
    }
    this.followBadge.className = "followbadge " + cls;
    const following = this.cam === "follow" && !this.viewSector && this.mode === "sector";
    const icon = this.ov && this.ov.back === "icon";
    const bh = following || icon, ih = following || !icon;
    if (this.backBtn.hidden !== bh || this.backIcon.hidden !== ih) { this.backBtn.hidden = bh; this.backIcon.hidden = ih; this.layoutOverlays(); }
  }

  autoSector() {
    const S = this.S;
    const { sid, objs } = this.objects();
    const p = S.player && S.player.object;
    const pts = [];
    let center = null;
    const has = (o) => o && o.x !== null && o.x !== undefined;
    if (this.cam === "fit") {
      for (const o of objs) if (has(o)) pts.push([o.x, o.z]);
      // "fit whole sector" frames the sector's hexagon border
      if (sid) {
        const st = this.sectorHexTarget(String(sid), objs, !this.viewSector);
        for (const [x, z] of hexPoints(st.cx || 0, st.cz || 0, hexRadiusOfApothem(st.target))) pts.push([x, z]);
      }
      if (!this.viewSector && has(p)) pts.push([p.x, p.z]);
    } else if (this.cam === "focus") {
      const f = objs.find((o) => o.id === this.focusObj && has(o));
      const gf = f ? null : this.guidanceFocus(this.focusObj, sid);     // the guidance target ("show on map")
      if (f) { const fm = isShip(f) ? this.mp(String(sid), f) : f; center = [fm.x, fm.z]; pts.push(center); }
      else if (gf) { center = gf; pts.push(center); }
      else return null;
    } else if (!this.viewSector && has(p)) {
      const pmo = this.playerPos() || p;                  // follow what is drawn (the ship glides between snapshots)
      center = [pmo.x, pmo.z];
      pts.push(center);
      const near = (cls) => {
        let best = null, bd = Infinity;
        for (const o of objs) if (cls(o) && has(o)) {
          const d = Math.hypot(o.x - p.x, o.z - p.z);
          if (d < bd) { bd = d; best = o; }
        }
        return best;
      };
      for (const o of [near((o) => o.c === "gate" || o.c === "highwayentrygate"), near((o) => o.c === "station")]) if (o) pts.push([o.x, o.z]);
      const tg = S.player.target;
      if (tg && has(tg) && tg.sector === sid) pts.push([tg.x, tg.z]);
    } else {
      for (const o of objs) if (has(o) && (o.pl || o.c === "gate" || o.c === "station")) pts.push([o.x, o.z]);
    }
    if (!pts.length) return null;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    let cx, cz, half;
    if (center) {
      [cx, cz] = center;
      half = Math.max(Math.abs(x0 - cx), Math.abs(x1 - cx), Math.abs(z0 - cz), Math.abs(z1 - cz));
      half = this.cam === "focus" ? 15000 : Math.max(8000, Math.min(500000, half * 1.2));
    } else {
      cx = (x0 + x1) / 2; cz = (z0 + z1) / 2;
      half = Math.max(8000, Math.max(x1 - x0, z1 - z0) / 2 * 1.1);
    }
    const base = fitScale(half, this.w, this.h, "sector", 1);
    this.lastBase = base;
    const r = applyBias(base, this.zoomBias, "sector");
    this.zoomBias = r.bias;
    return { cx, cz, scale: r.scale };
  }

  autoGalaxy() {
    const S = this.S;
    const geo = this.geo();
    if (!geo.clusters.size) return null;
    const ps = S.player && S.player.sector ? this.sectorGeo(S.player.sector.id) : null;
    let cx, cz, half;
    if (ps && this.cam !== "fit") {
      cx = ps.x; cz = ps.z; half = HEX * 7;
    } else {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const c of geo.clusters.values()) { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); z0 = Math.min(z0, c.z); z1 = Math.max(z1, c.z); }
      cx = (x0 + x1) / 2; cz = (z0 + z1) / 2; half = Math.max(x1 - x0, z1 - z0) / 2 + HEX;
    }
    const base = fitScale(half, this.w, this.h, "galaxy", 1);
    this.lastBase = base;
    const r = applyBias(base, this.zoomBias, "galaxy");
    this.zoomBias = r.bias;
    return { cx, cz, scale: r.scale };
  }

  // ---------------------------------------------------------------- background (game map: deep blue)
  drawBackground(g) {
    const gr = g.createRadialGradient(this.w / 2, this.h / 2, 0, this.w / 2, this.h / 2, Math.hypot(this.w, this.h) / 1.6);
    gr.addColorStop(0, "#0b1a33"); gr.addColorStop(1, "#040a16");
    g.fillStyle = gr; g.fillRect(0, 0, this.w, this.h);
  }

  // ---------------------------------------------------------------- radar coverage
  // own radar circles; `drawn` = at the positions the objects are drawn at right now (motion model)
  radarSources(objs, inPlayer, drawn = false) {
    const src = [];
    const grp = drawn ? String(this.currentSid()) : null;
    for (const o of objs) if (o.pl && o.rr > 0 && o.x !== null && o.x !== undefined) {
      if (drawn && isShip(o)) { const m = this.mp(grp, o); src.push({ x: m.x, z: m.z, r: o.rr }); }
      else src.push({ x: o.x, z: o.z, r: o.rr });
    }
    const p = this.S.player && this.S.player.object;
    if (inPlayer && p && p.rr > 0 && p.x !== undefined && p.x !== null) {
      const m = drawn ? this.playerPos() : p;
      src.push({ x: m.x, z: m.z, r: p.rr });
    }
    return src;
  }
  drawRadar(g, objs, inPlayer) {
    const src = this.radarSources(objs, inPlayer, true);
    // "not seen": darker everywhere
    g.fillStyle = "rgba(0,3,10,0.55)";
    g.fillRect(0, 0, this.w, this.h);
    if (!src.length) return 0;
    const cell = radarCell(src);
    // recompute the lit cells only when a source moved by more than half a cell (the coverage's own resolution;
    // with gliding ships a finer key rebuilt the layer several times a second)
    const key = cell + "|" + src.map((s) => Math.round(s.x / (cell / 2)) + "," + Math.round(s.z / (cell / 2)) + "," + s.r).sort().join(";");
    if (key !== this.radarCache.key) this.radarCache = { key, cells: hexCellsInRange(src, cell), cell };
    const { cells } = this.radarCache;
    const v = this.view;
    const rpx = (cell / Math.sqrt(3)) * v.scale * 1.02;      // pointy-top hex circumradius in px
    const col = holo(this.S.theme, "radarcolor");
    const fill = rgb({ r: Math.min(255, col.r + 30), g: Math.min(255, col.g + 50), b: Math.min(255, col.b + 70) }, 0.26);
    const line = rgb(col, 0.25);
    // Phase E: the lit cells are rendered once into an offscreen layer (world-aligned) and only drawn with a
    // transform per frame - thousands of hexagons per frame were 30-40 ms at 60 fps with gliding ships. The
    // layer is rebuilt when the cells change, the colour changes or the zoom asks for a sharper resolution.
    const want = Math.max(2, Math.min(24, Math.ceil(rpx * 1.25)));   // layer px per hex radius (screen px x 1.25)
    let L = this._radarL;
    const okRes = L && L.ppr >= Math.min(want, L.maxPpr) && L.ppr <= want * 3;
    if (!L || L.key !== this.radarCache.key || L.fill !== fill || !okRes || L.stroke !== (rpx > 5)) {
      const r0 = cell / Math.sqrt(3);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [cx, cz] of cells.values()) { if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cz < z0) z0 = cz; if (cz > z1) z1 = cz; }
      x0 -= r0 * 1.1; x1 += r0 * 1.1; z0 -= r0 * 1.1; z1 += r0 * 1.1;
      const maxPpr = Math.max(1, Math.floor(2048 / Math.max((x1 - x0) / r0, (z1 - z0) / r0)));   // the layer stays <= 2048 px
      const ppr = Math.min(want, maxPpr), k = ppr / r0;                                           // layer px per metre
      const doc = this.canvas.ownerDocument;
      const off = (L && L.off) || doc.createElement("canvas");
      off.width = Math.max(1, Math.ceil((x1 - x0) * k)); off.height = Math.max(1, Math.ceil((z1 - z0) * k));
      const o = off.getContext("2d");
      o.clearRect(0, 0, off.width, off.height);
      const path = new Path2D(), rr = r0 * 1.02 * k;
      for (const [cx, cz] of cells.values()) {
        const x = (cx - x0) * k, y = (z1 - cz) * k;
        if (rr < 1.2) { path.rect(x - 1, y - 1, 2, 2); continue; }
        for (let q = 0; q < 6; q++) { const an = Math.PI / 3 * q + Math.PI / 6; const px = x + rr * Math.cos(an), py = y + rr * Math.sin(an); if (q) path.lineTo(px, py); else path.moveTo(px, py); }
        path.closePath();
      }
      o.fillStyle = fill; o.fill(path);
      if (rpx > 5) { o.strokeStyle = line; o.lineWidth = Math.max(1, ppr / Math.max(1, rpx)); o.stroke(path); }
      L = this._radarL = { key: this.radarCache.key, fill, stroke: rpx > 5, ppr, maxPpr, k, x0, z1, off, n: cells.size };
    }
    const [sx, sy] = this.toScreen(L.x0, L.z1), f = v.scale / L.k;
    g.drawImage(L.off, sx, sy, L.off.width * f, L.off.height * f);
    // the number of lit cells in view (tests / diagnostics)
    const [wx0, wz1] = this.toWorld(-rpx * 2, -rpx * 2), [wx1, wz0] = this.toWorld(this.w + rpx * 2, this.h + rpx * 2);
    let n = 0;
    for (const [cx, cz] of cells.values()) if (cx >= wx0 && cx <= wx1 && cz >= wz0 && cz <= wz1) n++;
    return n;
  }

  // ---------------------------------------------------------------- sector view
  drawSector(g, t) {
    const S = this.S;
    const T = this.t;
    const { sid, sc, objs } = this.objects();
    const sec = this.sectorRec(sid);
    const v = this.view;
    const p = S.player && S.player.object;
    const inPlayer = !this.viewSector;
    const th = S.theme;
    this.setTitle(T("map.title", { name: sec ? sec.name : (S.player && S.player.sector ? S.player.sector.name : T("map.title.sector")) }) +
      (this.viewSector ? T("map.title.watched") : ""));
    this.drawBackground(g);
    if (this.cfg.radar) this.drawRadar(g, objs, inPlayer);
    if (this.cfg.grid) this.drawGrid(g);
    this.drawSectorBorder(g, sid, sec, objs, inPlayer);
    // sector centre (subtle cross, as the game's ecliptic centre)
    const [ox, oy] = this.toScreen(0, 0);
    g.strokeStyle = "rgba(140,190,255,0.35)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(ox - 8, oy); g.lineTo(ox + 8, oy); g.moveTo(ox, oy - 8); g.lineTo(ox, oy + 8); g.stroke();

    const sel = S.selected && S.selected.kind === "obj" ? S.selected.id : null;
    const tg = S.player && S.player.target;
    const now = performance.now();
    const grp = String(sid);                          // this sector's motion group
    const pm = inPlayer && p ? this.playerPos() : null;        // where the player's ship is drawn right now
    // selection emphasis: the selected object, what its orders point at, mission targets, alerted objects
    // and the player stay lit; everything else is drawn at dimK (eased in frame())
    const selObj = sel ? (objs.find((o) => o.id === sel) || (inPlayer && p && p.id === sel ? p : null)) : null;
    this._selHere = !!selObj;
    const dim = selObj ? this.dimK : 1;
    let lit = null;
    if (selObj) {
      lit = new Set([sel]);
      const det = S.details && S.details[sel];
      for (const ord of (det && det.orders) || []) if (ord && ord.pt && ord.pt.id) lit.add(String(ord.pt.id));
      if (det && det.tg) lit.add(String(det.tg));
      if (tg && tg.id && p && p.id === sel) lit.add(tg.id);
    }
    const visW = this.w / v.scale;                   // visible width in metres
    const lblMode = this.cfg.labels;
    const nameZoom = visW < 70000, stationZoom = visW < 400000;
    const scale = this.cfg.iconscale || 1;

    // lines below the icons; their labels (route, orders, distances) are requests for the label pass
    this._lineBoxes = [];
    this._labelReq = [];
    this.lastResources = 0; this.lastHighways = 0;
    this.gdHit = null; this.lastGuidance = null; this._gdEdge = null;
    if (this.cfg.resources !== false) this.drawResources(g, sid);
    if (this.cfg.highways !== false) this.drawHighways(g, sid);
    if (this.cfg.lines) this.drawLines(g, sid, objs, inPlayer);

    // draw order (M1): misc < NPC ships < own ships < gates < stations; the player marker last
    const sorted = objs.filter((o) => o.x !== null && o.x !== undefined)
      .map((o, i) => [o, drawLayer(o), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
    this.hit = [];
    this.lastInactiveGates = 0;
    const labels = this._labelReq;
    let nNpc = 0, nOwn = 0, nHostile = 0, nOwnerless = 0;
    const many = sorted.length > 250;
    const still = this.reducedMotion();
    this.lastOwnerless = [];
    this.lastAlerts = []; this.lastFresh = []; this.lastDimmed = 0;
    const P = LABEL_PRI;
    const hostileCol = holo(th, "hostilecolor");
    const edgeAlerts = [];
    const sw = this.w, sh = this.h;
    for (const o of sorted) {
      if (p && inPlayer && o.id === p.id) continue;
      const ship = isShip(o);
      const ownerless = isOwnerlessShip(o);
      const mark = ownerless && this.cfg.ownerless !== false;
      const alert = this.alerts.size ? this.alerts.get(o.id) : undefined;
      if (ship && !o.pl && !this.cfg.npc && o.id !== sel && !mark) continue;
      const gate = o.c === "gate" || o.c === "highwayentrygate";
      // quick filters (kind / relation column); the selected and alerted objects are always drawn
      if (o.id !== sel && !alert && !this.passesQuick(o, ship, gate)) continue;
      // where it is drawn: ships glide between snapshots (motion model). Far off screen: not interpolated.
      let x = (o.x - v.cx) * v.scale + sw / 2, y = sh / 2 - (o.z - v.cz) * v.scale;
      let wyaw = o.yaw;
      if (x < -160 || y < -160 || x > sw + 160 || y > sh + 160) {
        if (alert) edgeAlerts.push({ o, x, y, a: alert });
        continue;
      }
      if (ship) {
        const m = this.mp(grp, o);
        x = (m.x - v.cx) * v.scale + sw / 2; y = sh / 2 - (m.z - v.cz) * v.scale; wyaw = m.yaw;
      }
      if (x < -40 || y < -40 || x > sw + 40 || y > sh + 40) {
        if (alert) edgeAlerts.push({ o, x, y, a: alert });
        continue;
      }
      if (ship) { if (o.pl) nOwn++; else nNpc++; if (o.h) nHostile++; }
      if (ownerless) nOwnerless++;
      // inactive jump gates in the game map's own inactive colour (holomap_inactivejumpgate)
      const gateOff = this.gateInactive(o, sid);
      if (gateOff) this.lastInactiveGates++;
      const col = gateOff ? INACTIVE_GATE : this.colorOf(o);
      const size = iconSize(o, scale);
      const rot = this.cfg.rotate && ship && typeof wyaw === "number" ? this.heading(wyaw) : 0;
      const dimmed = dim < 1 && !lit.has(o.id) && !alert && !o.mt;
      if (dimmed) { g.globalAlpha = dim; this.lastDimmed++; }
      drawIcon(g, iconFor(o), x, y, size, col, rot);
      const fresh = this.fresh.size ? this.fresh.get(o.id) : undefined;
      const important = o.id === sel || (tg && tg.id === o.id) || (this.hover && this.hover.id === o.id) || !!alert || fresh !== undefined;
      // the object's priority for labels and for its icon (a label never covers a more important icon)
      const pri = important ? P.selected : o.mt ? P.mission : gate ? P.gate : mark ? P.ownerless : o.pl ? P.own : o.c === "station" ? P.station : ship ? P.ship : P.other;
      if (mark) {
        // the ring here; the "abandoned" badge is a label of its own (right of the ring, else left, else none)
        const ring = ownerlessMark(g, x, y, size, now, null, still);
        const rec = { id: o.id, x, y, badge: ring };
        this.lastOwnerless.push(rec);
        const bt = T("map.ownerless.badge"), rr = size / 2 + 9;
        labels.push({ kind: "badge", o: o.id, x, y, text: bt, size: 9, bold: true, pri: P.badge, near: true, exact: true,
          boxAt: (lx, ly, w) => [lx - 1, ly - 1, lx + w + 9, ly + 13],
          cands: (w) => [[x + rr + 3, y - 6], [x - rr - 3 - w - 8, y - 6]],
          draw: (gg, pos, box, txt, w) => {
            gg.save();
            gg.fillStyle = rgb(OWNERLESS_COLOR); roundRect(gg, pos[0], pos[1], w + 8, 12, 6); gg.fill();
            gg.strokeStyle = "rgba(0,0,0,0.85)"; gg.lineWidth = 1; gg.stroke();
            gg.font = `bold 9px ${FONT}`; gg.fillStyle = "#0b1600"; gg.fillText(txt, pos[0] + 4, pos[1] + 9);
            gg.restore();
          },
          alpha: dimmed ? dim : 1, onPlace: (r) => { rec.badge = r.box; } });
      }
      if (this.cfg.hull && o.hull !== undefined && o.hull !== null && (ship || o.c === "station") && (important || nameZoom || (!many && o.pl))) {
        hullBar(g, x, y - size / 2 - 5, Math.max(14, size * 0.9), o.hull, o.shield, th);
      }
      if (dimmed) g.globalAlpha = 1;
      if (alert) {
        alertRing(g, x, y, size / 2 + 5, hostileCol, now - alert.since, still);
        drawIcon(g, "mapob_alert", x + size / 2 + 3, y - size / 2 - 3, 13, hostileCol);
        this.lastAlerts.push({ id: o.id, x, y });
        if (x < 6 || y < 6 || x > sw - 6 || y > sh - 6) edgeAlerts.push({ o, x, y, a: alert });
      }
      if (fresh !== undefined) {
        const age = now - fresh;
        if (age < FRESH_MS) { freshRing(g, x, y, size / 2 + 4, this.look.select, age / FRESH_MS, still); this.lastFresh.push({ id: o.id, x, y, k: age / FRESH_MS }); }
      }
      this.hit.push({ x, y, r: size / 2 + (mark ? 9 : 3), o, pri, dim: dimmed });
      // name candidates (rule: see placeLabels)
      if (mark) {
        labels.push({ o: o.id, x, y, isz: size + 14, always: true, ownerless: true, col: OWNERLESS_COLOR, pri: important ? P.selected : P.ownerless,
                      text: o.n || this.className(o.c) || T("map.unknown"), alpha: dimmed ? dim : 1 });
      } else if (gate && !gateOff) {
        // M8: jump gate / accelerator / superhighway names (= destination sector) at every zoom level;
        // an inactive gate has no destination: it is named like any other object (below), never "Unknown sector"
        const dn = o.ds ? this.sectorName(o.ds) : null;
        labels.push({ o: o.id, x, y, isz: size, always: true, gate: true, col, pri: important ? P.selected : P.gate,
                      text: dn && dn !== T("map.unknown") && dn !== "?" ? dn : T("map.gate.unknownDest"), alpha: dimmed ? dim : 1 });
      } else if (lblMode !== "off" || important) {
        const txt = o.n || this.className(o.c) || "";
        // an inactive gate's name: the game's inactive text colour (the icon's grey_32 is too dark to read)
        // (bridge 1.40 "nl": the name is not unlocked - the game lists it in text_inactive as well)
        const lcol = gateOff || o.nl ? ((th && th.ui && th.ui.text_inactive) || UNKNOWN_OBJECT) : col;
        if (txt) labels.push({ o: o.id, x, y, isz: size, col: lcol, text: txt, important, pri, alpha: dimmed ? dim : 1 });
      }
    }
    const pAt = pm ? this.toScreen(pm.x, pm.z) : null;
    // the info box first (it may change size), then this frame's collision field: overlays, icons, markers
    this.drawInfo(sec, sc, nOwn, nNpc, nHostile, nOwnerless);
    this.miniWillDraw = !!(this.cfg.mini && this.miniRect && sec);
    const F = this.labelField(g);
    for (const h of this.hit) F.add([h.x - h.r + 2, h.y - h.r + 2, h.x + h.r - 2, h.y + h.r - 2], "icon", h.o && h.o.id, h.pri);
    if (pAt) F.add([pAt[0] - 16, pAt[1] - 16, pAt[0] + 16, pAt[1] + 16], "icon", p.id, P.player);
    const gm = this.lastGuidance && this.lastGuidance.marker;
    if (gm) F.add([gm.x - gm.r, gm.y - gm.r, gm.x + gm.r, gm.y + gm.r], "icon", this.gdHit && this.gdHit.target ? this.gdHit.target.id : null, P.mission);
    if (pAt) {
      const sub = S.player.where && S.player.where.mode !== "pilot" ? this.whereText(S.player.where) : null;
      labels.push({ kind: "player", o: p.id, x: pAt[0], y: pAt[1], isz: 32, text: T("map.you", { name: p.name || "" }), sub, size: 13, col: "#ffffff",
                    pri: P.player, forced: true, exact: true, noLeader: true,
                    cands: (w) => [[pAt[0] + 22, pAt[1] - 6], [pAt[0] - 22 - w, pAt[1] - 6], [pAt[0] - w / 2, pAt[1] + 38], [pAt[0] - w / 2, pAt[1] - 26 - (sub ? 15 : 0)],
                                   [pAt[0] + 22, pAt[1] + 30], [pAt[0] - 22 - w, pAt[1] + 30], [pAt[0] + 22, pAt[1] - 30], [pAt[0] - 22 - w, pAt[1] - 30]] });
    }
    // edge indicators: the guidance end / target and the selected object when they are off screen
    const edges = [];
    if (this._gdEdge) edges.push(this._gdEdge);
    if (sel && !(this._gdEdge && this._gdEdge.id === sel)) {
      const so = objs.find((o) => o.id === sel && o.x !== null && o.x !== undefined) || (inPlayer && p && p.id === sel && pAt ? p : null);
      if (so) {
        const sm = so === p ? pm : isShip(so) ? this.mp(grp, so) : so;
        const smx = sm.x, smz = sm.z;
        const [sx, sy] = this.toScreen(smx, smz);
        const nm = so.n || so.name || this.className(so.c || so.class) || T("map.unknown");
        const d = pm && so !== p ? Math.hypot(smx - pm.x, smz - pm.z) : null;
        edges.push({ key: "sel", id: sel, sx, sy, col: this.look.select, text: d !== null ? T("map.edge.label", { name: nm, dist: this.fmtKmAlways(d) }) : nm,
                     tip: nm + T("map.edge.tip"), go: () => this.panTo(sel, so.x, so.z) });
      }
    }
    // own property under attack, off screen: an indicator in the hostile colour (nearest three)
    if (edgeAlerts.length) {
      const cxs = sw / 2, cys = sh / 2;
      edgeAlerts.sort((a, b) => Math.hypot(a.x - cxs, a.y - cys) - Math.hypot(b.x - cxs, b.y - cys));
      for (const ea of edgeAlerts.slice(0, 3)) {
        const o = ea.o, nm = o.n || this.className(o.c) || T("map.unknown");
        const wx = v.cx + (ea.x - sw / 2) / v.scale, wz = v.cz - (ea.y - sh / 2) / v.scale;
        const d = pm ? Math.hypot(wx - pm.x, wz - pm.z) : null;
        const txt = T("map.alert.edge", { name: nm });
        edges.push({ key: "alert:" + o.id, id: o.id, sx: ea.x, sy: ea.y, col: rgb(hostileCol), text: d !== null ? T("map.edge.label", { name: txt, dist: this.fmtKmAlways(d) }) : txt,
                     tip: txt + T("map.edge.tip"), go: () => { this.panTo(o.id, wx, wz); this.select({ kind: "obj", id: o.id, from: "map", obj: o, sid: this.currentSid() }); } });
      }
    }
    for (const L of this.edgeIndicators(g, F, edges)) labels.push(L);
    const placed = this.placeLabels(g, F, labels, lblMode);
    this._lineBoxes = placed.filter((l) => l.kind === "line" || l.kind === "route").map((l) => l.box);
    // player (always on top)
    if (pAt) {
      const [px, py] = pAt;
      const col = holo(th, "currentplayershipcolor");
      const ph = still ? 0 : (performance.now() % 1800) / 1800;
      if (!still) {
        g.strokeStyle = `rgba(255,255,255,${0.75 - ph * 0.6})`; g.lineWidth = 2;
        g.beginPath(); g.arc(px, py, 17 + ph * 12, 0, Math.PI * 2); g.stroke();
      }
      g.strokeStyle = "rgba(255,255,255,0.95)"; g.lineWidth = 1.5; g.beginPath(); g.arc(px, py, 16, 0, Math.PI * 2); g.stroke();
      const mode = S.player.where ? S.player.where.mode : "pilot";
      const pobj = { c: p.class, ic: p.ic, pl: true, id: p.id, p: null };
      if (mode === "station" || mode === "aboard" || mode === "spacesuit") { g.fillStyle = rgb(col); g.beginPath(); g.arc(px, py, 6, 0, Math.PI * 2); g.fill(); }
      else drawIcon(g, iconFor(pobj), px, py, 24 * scale, col, typeof pm.yaw === "number" && this.cfg.rotate ? this.heading(pm.yaw) : 0);
      const pal = this.alerts.size ? this.alerts.get(p.id) : undefined;       // the player's own ship under attack
      if (pal) { alertRing(g, px, py, 21, hostileCol, now - pal.since, still); this.lastAlerts.push({ id: p.id, x: px, y: py }); }
      if (this.cfg.hull && p.hull !== undefined) hullBar(g, px, py - 24, 26, p.hull, p.shield, th);
      this.hit.push({ x: px, y: py, r: 16, o: { ...p, c: p.class, n: p.name, pl: true }, pri: P.player });
      if (!still) this.dirty = true;   // pulse animation (none with reduced motion)
    }
    // selection: the game's corner brackets
    if (sel) {
      const h = this.hit.find((q) => q.o.id === sel);
      if (h) brackets(g, h.x, h.y, Math.max(12, h.r + 5), this.look.select);
    }
    this.drawScale(g);
    if (this.cfg.mini) this.drawMini(g, sid);
    if (this.lastOwnerless.length && !still) this.dirty = true;     // the marker's slow pulse
  }

  // Resource areas (v1.2 bridge: S.resources[sid] = {cell, areas:[{w, pts:[x_km, z_km, amount, ...]}]}):
  // hex cells in the game map's category colour (mineral orange, gas cyan, scrap grey) with the game's
  // dotted fill (scrap: striped), under lines / ships / stations. Nothing without the new bridge.
  resPattern(cat) {
    this._resPat = this._resPat || {};
    if (this._resPat[cat]) return this._resPat[cat];
    const c = this.doc.createElement("canvas");
    c.width = c.height = 7;
    const x = c.getContext("2d"), col = RESOURCE_COLOR[cat];
    x.fillStyle = rgb(col, 0.95); x.strokeStyle = rgb(col, 0.85); x.lineWidth = 1.2;
    if (cat === "scrap") { x.beginPath(); x.moveTo(-1, 8); x.lineTo(8, -1); x.stroke(); }
    else { x.beginPath(); x.arc(3.5, 3.5, 1.15, 0, Math.PI * 2); x.fill(); }
    return (this._resPat[cat] = this.ctx2d.createPattern(c, "repeat"));
  }
  drawResources(g, sid) {
    const R = this.S.resources && this.S.resources[String(sid)];
    this.lastResources = 0;
    if (!R || !R.areas || !R.areas.length) return;
    const v = this.view, cell = R.cell || 10000;
    const rpx = (cell / Math.sqrt(3)) * v.scale * 1.01;      // pointy-top cell circumradius in px
    const paths = {};
    let n = 0;
    for (const a of R.areas) {
      const cat = resourceCategory(a.w);
      const path = paths[cat] || (paths[cat] = new Path2D());
      const pts = a.pts || [];
      for (let i = 0; i + 2 < pts.length; i += 3) {
        const [x, y] = this.toScreen(pts[i] * 1000, pts[i + 1] * 1000);
        if (x < -rpx || y < -rpx || x > this.w + rpx || y > this.h + rpx) continue;
        n++;
        if (rpx < 1.5) { path.rect(x - 1, y - 1, 2, 2); continue; }
        for (let k = 0; k < 6; k++) {
          const ang = Math.PI / 3 * k + Math.PI / 6;
          const px = x + rpx * Math.cos(ang), py = y + rpx * Math.sin(ang);
          if (k === 0) path.moveTo(px, py); else path.lineTo(px, py);
        }
        path.closePath();
      }
    }
    for (const [cat, path] of Object.entries(paths)) {
      g.fillStyle = rgb(RESOURCE_COLOR[cat], 0.14); g.fill(path);
      if (rpx >= 3) { g.fillStyle = this.resPattern(cat); g.fill(path); }
    }
    this.lastResources = n;
  }
  // Local highways (v1.2 bridge: S.highways[sid] = [[x_km, z_km, ...] per lane], sampled from the game's
  // own spline): thin blue curves like the game map, each lane nudged 1.5 px to its right so the two
  // directions of a highway show as a double line; entry / exit marked with small rings.
  drawHighways(g, sid) {
    const lanes = this.S.highways && this.S.highways[String(sid)];
    if (!lanes || !lanes.length) return;
    const col = holo(this.S.theme, "highwaycolor");
    g.save();
    g.lineWidth = 1.6; g.strokeStyle = rgb(col, 0.9); g.lineJoin = "round";
    let n = 0;
    for (const pts of lanes) {
      if (!pts || pts.length < 4) continue;
      const sp = [];
      for (let i = 0; i + 1 < pts.length; i += 2) sp.push(this.toScreen(pts[i] * 1000, pts[i + 1] * 1000));
      g.beginPath();
      for (let i = 0; i < sp.length; i++) {
        const a = sp[Math.max(0, i - 1)], b = sp[Math.min(sp.length - 1, i + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
        const x = sp[i][0] - dy / d * 1.5, y = sp[i][1] + dx / d * 1.5;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      for (const [x, y] of [sp[0], sp[sp.length - 1]]) { g.beginPath(); g.arc(x, y, 3.2, 0, Math.PI * 2); g.stroke(); }
      n++;
    }
    g.restore();
    this.lastHighways = n;
  }
  // the resources under a world point (hover): [{w, a}] of the cells within one cell of it
  resourcesAt(sid, wx, wz) {
    const R = this.S.resources && this.S.resources[String(sid)];
    if (!R || !R.areas) return [];
    if (this._resIdx && this._resIdx.src === R) {} else {
      const cell = R.cell || 10000, b = new Map();
      for (const a of R.areas) for (let i = 0; i + 2 < (a.pts || []).length; i += 3) {
        const x = a.pts[i] * 1000, z = a.pts[i + 1] * 1000, k = Math.floor(x / cell) + "," + Math.floor(z / cell);
        let l = b.get(k); if (!l) b.set(k, (l = [])); l.push([x, z, a.w, a.pts[i + 2]]);
      }
      this._resIdx = { src: R, cell, b };
    }
    const { cell, b } = this._resIdx, out = new Map();
    const bx = Math.floor(wx / cell), bz = Math.floor(wz / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [x, z, w, a] of b.get((bx + i) + "," + (bz + j)) || []) {
      if (Math.hypot(x - wx, z - wz) <= cell * 0.6) out.set(w, Math.max(out.get(w) || 0, a));
    }
    return [...out.entries()].map(([w, a]) => ({ w, a }));
  }
  // the gate in sector sid that leads to sector ds (scan first - it is the freshest - then the gate list)
  gateOf(sid, ds) {
    const sc = this.S.scans && this.S.scans[String(sid)];
    const fromScan = ((sc && sc.objs) || []).find((o) => (o.c === "gate" || o.c === "highwayentrygate") && String(o.ds) === String(ds));
    if (fromScan) return fromScan;
    return ((this.S.gatesBySector && this.S.gatesBySector.get(String(sid))) || []).find((g) => !g.hw && String(g.ds) === String(ds)) || null;
  }
  // a gate's sector position mapped into its sector's galaxy hexagon (kept inside it)
  gateGalaxyPos(sid, gate) {
    const gs = this.geo().sectors.get(String(sid));
    if (!gs) return [0, 0];
    const H = this.sectorHexAt(String(sid)), k = gs.r / H.R;
    let fx = ((+gate.x || 0) - H.cx) * k, fz = ((+gate.z || 0) - H.cz) * k;
    for (let i = 0; i < 20 && !insideHex(gs.x + fx, gs.z + fz, gs.x, gs.z, gs.r * 0.94); i++) { fx *= 0.9; fz *= 0.9; }
    return [gs.x + fx, gs.z + fz];
  }
  wareName(w) { const k = "map.ware." + w; const s = this.t(k); return s === k ? w : s; }

  // Labels on the canvas - ONE collision system for all of them (B3): object names, the player's label,
  // "abandoned" badges, route / order / distance labels, edge indicators, galaxy sector names.
  // Order of placement = priority (mapstyle.LABEL_PRI): player, edge indicators, selected / targeted /
  // hovered, mission target and guidance, gates, abandoned ships, own property, stations, ships, others;
  // nearest to the screen centre first. A label is placed where its box
  //   * lies fully inside the canvas (B7: near an edge it flips to the inside),
  //   * touches no overlay (labelField: info box, Layers, legend, mini galaxy, zoom column, scale bar,
  //     follow banner, back-to-ship button), no marker and no label placed before it,
  //   * touches no icon of a more important object - and, where a spot exists, no other icon at all.
  // A label that fits nowhere is dropped: the object stays, its name shows on hover.
  // "Names" modes, meaning unchanged: "never" = only the always-on names (gates, abandoned ships, selected /
  // targeted / hovered, player, routes); "when zoomed in" = every other object is a candidate with the
  // spots right next to its icon, clear of every other icon - so names appear as the icons move apart;
  // "always" = every object also tries the wider search of the always-on names (stepped below ->
  // abbreviated -> further out with a leader line) and may cover icons of less important objects.
  placeLabels(g, F, labels, mode) {
    const cx = this.w / 2, cy = this.h / 2;
    labels.sort((a, b) => a.pri - b.pri || Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
    const placed = [];
    let dropped = 0;
    const abbrev = (s) => (s.length > 12 ? s.slice(0, 10) + "…" : s);
    const width = (s, z, bold) => { g.font = `${bold ? "bold " : ""}${z}px ${FONT}`; return g.measureText(s).width; };
    for (const L of labels) {
      const size = L.size || 12;
      const forced = L.forced || L.always || L.important || (mode === "all" && (L.kind || "obj") === "obj");
      let txt = L.text, w = width(txt, size, L.bold);
      const sw = L.sub ? width(L.sub, 11) : 0;
      const boxAt = L.boxAt ? (lx, ly) => L.boxAt(lx, ly, w) : (lx, ly) => [lx - 3, ly - size, lx + Math.max(w, sw) + 3, ly + 4 + (L.sub ? 15 : 0)];
      const h2 = (L.isz || 0) / 2;
      const cands = () => (L.cands ? L.cands(Math.max(w, sw)) : [
        [L.x - w / 2, L.y + h2 + 12], [L.x - w / 2, L.y - h2 - 8], [L.x + h2 + 6, L.y + 4], [L.x - h2 - 6 - w, L.y + 4],
        [L.x - h2, L.y + h2 + 12], [L.x + h2 - w, L.y + h2 + 12], [L.x - h2, L.y - h2 - 8], [L.x + h2 - w, L.y - h2 - 8]]);
      const free = (p, icons) => F.free(boxAt(p[0], p[1]), L.o === undefined ? null : L.o, L.pri, icons);
      let pos = cands().find((p) => free(p, "all")), leader = false;
      if (!pos && forced) pos = cands().find((p) => free(p, "higher"));
      if (!pos && forced && !L.near) {
        for (let k = 1; !pos && k <= 3; k++) { const c = [L.x - w / 2, L.y + h2 + 12 + 16 * k]; if (free(c, "higher")) pos = c; }
        if (!pos && !L.exact && txt.length > 12) { txt = abbrev(txt); w = width(txt, size, L.bold); pos = cands().find((p) => free(p, "higher")); }
        for (let r = 46; !pos && r <= 220; r += 30) {
          for (let k = 0; k < 12 && !pos; k++) {
            const a = Math.PI / 6 * k + Math.PI / 12;
            const c = [L.x + Math.cos(a) * r - w / 2, L.y + Math.sin(a) * r + 4];
            if (free(c, "higher")) { pos = c; leader = !L.noLeader; }
          }
        }
      }
      if (!pos) { dropped++; if (L.onDrop) L.onDrop(); continue; }      // no room: no label
      const box = boxAt(pos[0], pos[1]);
      F.add(box, "label", L.o === undefined ? null : L.o, L.pri);
      if (leader) {
        g.strokeStyle = "rgba(220,232,245,0.55)"; g.lineWidth = 1;
        g.beginPath(); g.moveTo(L.x, L.y); g.lineTo(Math.max(box[0], Math.min(box[2], L.x)), Math.max(box[1], Math.min(box[3], L.y))); g.stroke();
      }
      const la = L.alpha !== undefined && L.alpha < 1;
      if (la) g.globalAlpha = L.alpha;
      if (L.draw) L.draw(g, pos, box, txt, w);
      else {
        if (L.always || L.bg) {
          g.fillStyle = L.bg ? this.look.labelBg : "rgba(2,6,14,0.62)";
          roundRect(g, box[0], box[1], box[2] - box[0], box[3] - box[1], 3); g.fill();
        }
        text(g, txt, pos[0], pos[1], typeof L.col === "string" ? L.col : rgb(L.col), size, true);
        if (L.sub) text(g, L.sub, pos[0], pos[1] + 15, L.subCol || "#e8eef7", 11, true);
      }
      if (la) g.globalAlpha = 1;
      const rec = { text: txt, full: L.text, x: pos[0], y: pos[1], box, leader, id: L.o === undefined ? null : L.o, kind: L.kind || "obj", pri: L.pri,
                    gate: !!L.gate, ownerless: !!L.ownerless, always: !!L.always || (L.kind || "obj") !== "obj" };
      placed.push(rec);
      if (L.onPlace) L.onPlace(rec);
    }
    this.lastLabels = placed;
    this.lastDropped = dropped;
    return placed;
  }

  // B7: edge indicators - for a guidance target (or the route's next hop) and a selected object that are
  // off screen: an arrow at the canvas border pointing to it, with name + distance, clickable to centre
  // the map on it (camera only: the zoom is left alone). Each item: {sx, sy (screen position, off screen),
  // text, col, tip, go: () => void, key}. Arrows keep clear of the overlays (moved inwards along their ray);
  // their labels go through placeLabels like every other label. Returns the label requests.
  edgeIndicators(g, F, items) {
    const labels = [];
    this.edgeHits = [];
    for (const it of items) {
      const e = edgePoint(this.w, this.h, it.sx, it.sy, 18, 6);
      if (!e) continue;
      let { x, y } = e;
      const ab = () => [x - 10, y - 10, x + 10, y + 10];
      for (let k = 0; k < 60 && F.hits(ab(), null, 0, "none", ["overlay", "reserved"]); k++) { x -= e.ux * 8; y -= e.uy * 8; }
      if (F.hits(ab(), null, 0, "none", ["overlay", "reserved"]) || !F.inside(ab())) continue;
      // the arrow: a triangle pointing at the target, dark edge underneath
      const tip = [x + e.ux * 9, y + e.uy * 9], bx = x - e.ux * 6, by = y - e.uy * 6, nx = -e.uy * 7, ny = e.ux * 7;
      g.save(); g.lineJoin = "round";
      g.beginPath(); g.moveTo(tip[0], tip[1]); g.lineTo(bx + nx, by + ny); g.lineTo(bx - nx, by - ny); g.closePath();
      g.strokeStyle = "rgba(0,0,0,0.7)"; g.lineWidth = 3.5; g.stroke();
      g.fillStyle = it.col; g.fill();
      g.restore();
      F.add(ab(), "reserved", null, 0);
      const hit = { key: it.key, arrow: ab(), label: null, x, y, ux: e.ux, uy: e.uy, text: it.text, tip: it.tip || it.text, go: it.go };
      this.edgeHits.push(hit);
      labels.push({ kind: "edge", o: "edge:" + it.key, x, y, isz: 20, text: it.text, col: it.col, pri: LABEL_PRI.edge, forced: true, bg: true, exact: true, noLeader: true,
        // on the inner side of the arrow first, then above / below it, always clamped into the canvas
        cands: (w) => {
          const clampX = (lx) => Math.max(6, Math.min(this.w - w - 6, lx));
          const inner = e.ux > 0 ? x - 16 - w : x + 16;
          const out = [[inner, y + 4], [clampX(x - w / 2), e.uy > 0 ? y - 16 : y + 26], [clampX(x - w / 2), e.uy > 0 ? y + 26 : y - 16],
                       [clampX(inner), y - 16], [clampX(inner), y + 26]];
          for (let k = 2; k <= 6; k++) out.push([clampX(inner), y + 4 - 18 * k], [clampX(inner), y + 4 + 18 * k]);
          return out;
        },
        onPlace: (rec) => { hit.label = rec.box; } });
    }
    return labels;
  }
  // an edge indicator under a screen point
  edgeAt(sx, sy) {
    const inb = (b) => b && sx >= b[0] - 2 && sx <= b[2] + 2 && sy >= b[1] - 2 && sy <= b[3] + 2;
    return (this.edgeHits || []).find((h) => inb(h.arrow) || inb(h.label)) || null;
  }
  // centre the sector view on a point / object without touching the zoom: the focus camera when it is an
  // object of the shown sector (or the guidance target), else the manual camera moved there
  panTo(id, x, z) {
    const sid = this.currentSid();
    const p = this.S.player && this.S.player.object;
    this.lastInteract = performance.now();
    if (id && p && p.id === id && !this.viewSector) { this.auto(); return; }
    const has = id && (this.objects().objs.some((o) => o.id === id && o.x !== null && o.x !== undefined) || this.guidanceFocus(id, sid));
    this.autoZoom = this.autoZoom || {}; this.autoZoom.sector = false;      // camera only: the zoom stays as it is
    if (has) { this.cam = "focus"; this.focusObj = id; this.manualUntil = 0; this.zoomBias = 1; this.saveCam(); }
    else { this.toManual(); this.view.cx = x; this.view.cz = z; }
    this.dirty = true;
  }

  // The sector's hexagon border: the approximation of mapstyle.sectorHexApothem around the sector origin,
  // circumscribing every known object, the player, own radar circles and the resource areas (with a
  // margin), which only grows. Hotfix 1.31: the bridge's MD sector.coresize / coreposition is NOT the
  // frame the game draws (live data: objects up to 200 km outside that hexagon), so it is not used for
  // the border any more; only its "contested" flag is. The shown hexagon eases towards the target and
  // holds still while the user drags.
  sectorHexTarget(sid, objs, inPlayer) {
    this.secHex = this.secHex || new Map();
    const st = this.secHex.get(sid) || { target: 0, shown: 0, cx: 0, cz: 0, scx: 0, scz: 0, source: "approx" };
    const si = this.S.sectorInfo && this.S.sectorInfo[sid];
    const pts = objs.filter((o) => o.x !== null && o.x !== undefined).map((o) => ({ x: +o.x, z: +o.z }));
    const p = this.S.player && this.S.player.object;
    if (inPlayer && p && p.x !== null && p.x !== undefined) pts.push({ x: +p.x, z: +p.z });
    const R = this.S.resources && this.S.resources[sid];
    if (st.resOf !== R) {           // resource cells (centre +- half a cell), recomputed only when they change
      st.resOf = R; st.resA = 0;
      const half = R ? (R.cell || 10000) / 2 : 0, rp = [];
      for (const ar of (R && R.areas) || []) {
        const q = ar.pts || [];
        for (let i = 0; i + 1 < q.length; i += 3) rp.push({ x: q[i] * 1000 + Math.sign(q[i]) * half, z: q[i + 1] * 1000 + Math.sign(q[i + 1]) * half });
      }
      if (rp.length) st.resA = sectorHexApothem(rp, [], 0);
    }
    const a = Math.max(sectorHexApothem(pts, this.radarSources(objs, inPlayer)), st.resA || 0);
    st.target = st.source === "approx" ? Math.max(st.target, a) : a;
    st.cx = 0; st.cz = 0; st.source = "approx";
    // contested: MD sector.iscontested (sector info) or, bridge 1.40, the player message's sector.ct
    const pl = this.S.player;
    st.contested = !!(si && si.contested) || !!(pl && pl.sector && String(pl.sector.id) === sid && pl.sector.ct);
    if (!st.shown) { st.shown = st.target; st.scx = st.cx; st.scz = st.cz; }
    this.secHex.set(sid, st);
    return st;
  }
  drawSectorBorder(g, sid, sec, objs, inPlayer) {
    if (!sid) return;
    const st = this.sectorHexTarget(String(sid), objs, inPlayer);
    if (!this.dragging && (Math.abs(st.shown - st.target) > 1 || Math.abs(st.scx - st.cx) > 1 || Math.abs(st.scz - st.cz) > 1)) {
      const k = 0.15;
      st.shown += (st.target - st.shown) * k; st.scx += (st.cx - st.scx) * k; st.scz += (st.cz - st.scz) * k;
      if (Math.abs(st.shown - st.target) <= 1) st.shown = st.target;
      if (Math.abs(st.scx - st.cx) <= 1) st.scx = st.cx;
      if (Math.abs(st.scz - st.cz) <= 1) st.scz = st.cz;
      this.dirty = true;
    }
    const R = hexRadiusOfApothem(st.shown);
    const pts = hexPoints(st.scx, st.scz, R).map(([x, z]) => this.toScreen(x, z));
    const owner = sec && !sec.provisional ? sec.owner : null;
    // owner colour: the player's map colour for own sectors, a light grey for unowned (ownerless) ones
    const col = owner === "player" ? rgb(holo(this.S.theme, "playercolor"))
      : (!owner || owner === "ownerless") ? "rgb(170,180,192)" : factionColor(owner, this.S.factions);
    const path = new Path2D();
    pts.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
    // outside the sector: black (like the game)
    g.save();
    const out = new Path2D();
    out.rect(-10, -10, this.w + 20, this.h + 20);
    out.addPath(path);
    g.fillStyle = "rgba(0,0,0,0.72)";
    g.fill(out, "evenodd");
    // soft inner glow + a constant-width bright border in the owner's colour
    g.save(); g.clip(path);
    g.strokeStyle = col;
    for (const [w, a] of [[22, 0.07], [12, 0.12], [6, 0.22]]) { g.globalAlpha = a; g.lineWidth = w; g.stroke(path); }
    g.restore();
    g.globalAlpha = 1; g.lineWidth = 3; g.strokeStyle = col; g.lineJoin = "round"; g.stroke(path);
    if (st.contested) {     // contested (MD sector.iscontested): hostile-coloured dashes over the owner's line
      g.setLineDash([10, 8]); g.lineWidth = 3; g.strokeStyle = rgb(holo(this.S.theme, "hostilecolor")); g.stroke(path); g.setLineDash([]);
    }
    g.restore();
    this.lastSectorHex = { sid: String(sid), apothem: st.shown, target: st.target, R, color: col, owner, cx: st.scx, cz: st.scz,
                           source: st.source, contested: !!st.contested };
  }
  drawInfo(sec, sc, nOwn, nNpc, nHostile, nOwnerless = 0) {
    const T = this.t;
    const res = sec && sec.res ? sec.res.map((r) => r.w).join(", ") : "";
    const pending = sec && sec.provisional;
    const owner = sec && !pending ? this.factionName(sec.owner) : T("map.none");
    const key = [sec && sec.id, sec && sec.name, pending, owner, nOwn, nNpc, nHostile, nOwnerless, sc && sc.hidden, res, sc && Math.round(Date.now() / 5000)].join("|");
    if (key === this._infoKey) return;
    this._infoKey = key;
    let counts = T("map.info.counts", { own: nOwn, npc: nNpc });
    if (nHostile) counts += T("map.info.hostile", { n: nHostile });
    if (nOwnerless) counts += T("map.info.ownerless", { n: nOwnerless });
    if (sc && sc.hidden) counts += T("map.info.hidden", { n: sc.hidden });
    if (this._pill) {              // compact container: one line, the full text as tooltip
      const full = [sec ? sec.name : T("map.none"), pending ? T("map.info.pending") : owner, counts, res ? T("map.info.res", { list: res }) : ""].filter(Boolean).join(" · ");
      this.info.title = full;
      // B7: whole parts in reading order; when the line is too long the least important are dropped
      // first (objects not visible, ownerless, ship counts, owner, hostile) - see fitInfo
      const strip = (s) => s.replace(/^\s*·\s*/, "");
      const segs = [["owner", pending ? T("map.info.pending") : owner], ["counts", T("map.info.counts", { own: nOwn, npc: nNpc })]];
      if (nHostile) segs.push(["hostile", strip(T("map.info.hostile", { n: nHostile }))]);
      if (nOwnerless) segs.push(["ownerless", strip(T("map.info.ownerless", { n: nOwnerless }))]);
      if (sc && sc.hidden) segs.push(["hidden", strip(T("map.info.hidden", { n: sc.hidden }))]);
      const order = ["hidden", "ownerless", "counts", "owner", "hostile"].filter((k) => segs.some((s) => s[0] === k));
      const render = (drop) => {
        const gone = new Set(order.slice(0, drop));
        const rest = segs.filter((s) => !gone.has(s[0])).map((s) => s[1]).join(" · ");
        this.info.replaceChildren(this.mk("b", {}, sec ? sec.name : T("map.none")), rest ? " " : "",
          pending || gone.has("owner") ? "" : this.mk("span", { class: "dot", style: { background: factionColor(sec && sec.owner, this.S.factions) } }),
          rest ? this.mk("span", { class: "muted" }, " " + rest) : "");
      };
      this._infoPill = { render, max: order.length };
      this.layoutOverlays();       // fits the pill (fitInfo) and the banner beside it
      return;
    }
    this._infoPill = null;
    this.info.title = "";
    this.info.replaceChildren(
      this.mk("div", { class: "mi-title" }, sec ? sec.name : T("map.none"), this.mk("span", { class: "muted" }, sec && sec.cname && sec.cname !== sec.name ? "  " + sec.cname : "")),
      pending ? this.mk("div", { class: "muted" }, T("map.info.pending")) :
        this.mk("div", {}, this.mk("span", { class: "dot", style: { background: factionColor(sec && sec.owner, this.S.factions) } }), " " + owner),
      this.mk("div", { class: "muted" }, counts),
      res ? this.mk("div", { class: "muted" }, T("map.info.res", { list: res })) : "",
      sc ? "" : this.mk("div", { class: "muted" }, T("map.info.noscan")));
    this.layoutOverlays();         // the box may have grown: the banner beside it is placed again
  }

  // plotted course, target line, order lines of the selected own ship
  drawLines(g, sid, objs, inPlayer) {
    const S = this.S;
    const T = this.t;
    const p = S.player && S.player.object;
    const th = S.theme;
    const pmo = inPlayer && p ? this.playerPos() : null;      // drawn (gliding) position
    const pp = pmo ? this.toScreen(pmo.x, pmo.z) : null;
    // route / order / distance labels are placed with all other labels (placeLabels): next to their point,
    // flipped to the other side near an edge / an overlay, dropped when there is no room
    const req = this._labelReq || (this._labelReq = []);
    const lineLabel = (s, x, y, col, pri) => req.push({ kind: "line", o: null, x, y, isz: 8, text: s, size: 11, col, pri, forced: true, near: true, exact: true,
      cands: (w) => [[x + 7, y - 6], [x - 7 - w, y - 6], [x + 7, y + 14], [x - 7 - w, y + 14], [x - w / 2, y - 12], [x - w / 2, y + 20]] });
    // order queue of the selected own ship (details command, refreshed while selected)
    const sel = S.selected && S.selected.kind === "obj" ? S.selected.id : null;
    const det = sel && S.details ? S.details[sel] : null;
    if (det && det.orders && det.orders.length) {
      const o = objs.find((x) => x.id === sel) || (p && p.id === sel ? p : null);
      if (o && o.x !== undefined && o.x !== null) {
        const col = holo(th, "playercolor");
        const om = o === p ? (pmo || o) : isShip(o) ? this.mp(String(sid), o) : o;
        let [lx, ly] = this.toScreen(om.x, om.z);
        g.save(); g.setLineDash([6, 4]); g.lineWidth = 1.6;
        det.orders.forEach((ord, i) => {
          if (!ord.pt || ord.pt.s !== String(sid)) return;
          const [x, y] = this.toScreen(ord.pt.x, ord.pt.z);
          g.strokeStyle = rgb(col, 0.85); g.beginPath(); g.moveTo(lx, ly); g.lineTo(x, y); g.stroke();
          g.setLineDash([]); g.fillStyle = rgb(col); g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill(); g.setLineDash([6, 4]);
          lineLabel(`${i + 1}. ${ord.n || ord.d || ""}`, x, y, rgb(col), LABEL_PRI.selected + 0.5 + i * 0.01);
          [lx, ly] = [x, y];
        });
        g.restore();
      }
    }
    // mission guidance / plotted course (v1.3): the game's route, see drawGuidance
    this.drawGuidance(g, sid, objs, inPlayer);
    if (!pp) return;
    // soft target
    const tg = S.player.target;
    if (tg && tg.x !== undefined && tg.x !== null && tg.sector === sid) {
      const to = objs.find((o) => o.id === tg.id);              // the target glides with its scan object
      const tm = to && isShip(to) ? this.mp(String(sid), to) : tg;
      const [tx, ty] = this.toScreen(tm.x, tm.z);
      g.save(); g.strokeStyle = "rgba(255,255,255,0.55)"; g.lineWidth = 1.2; g.setLineDash([3, 4]);
      g.beginPath(); g.moveTo(pp[0], pp[1]); g.lineTo(tx, ty); g.stroke(); g.restore();
      lineLabel(this.fmtDist(tg.dist), (pp[0] + tx) / 2, (pp[1] + ty) / 2, "rgba(255,255,255,0.85)", LABEL_PRI.selected + 0.7);
    }
  }

  // Mission guidance / plotted course (v1.3, model: mapstyle.guidanceModel). Like the game map: the route the
  // game's path finder computed (bridge "gd": gates, local highway entry / exit), not a straight line - from
  // the player's drawn position (redrawn every frame with the marker) through this sector's route points to
  // the target or to the next hop's gate; one solid line of constant 2 px screen width in the game map's
  // mission colour (GetHoloMapColors missioncolor; the game has no separate guidance colour - colors.xml
  // holomap_missiontarget = amber, the same value), above the sector background / resource areas / local
  // highways, below the object icons. A mission-target marker at the target, a label at the end: the
  // objective and the remaining distance, or "→ next sector · target sector, N jumps" at the next hop.
  drawGuidance(g, sid, objs, inPlayer) {
    const S = this.S;
    const T = this.t;
    const M = guidanceModel(S);
    if (!M || M.off || M.pending) return;
    const p = S.player && S.player.object;
    const pmo = inPlayer && p ? this.playerPos() : null;
    const from = pmo ? [pmo.x, pmo.z] : null;
    const { runs, end } = guidanceRuns(M, sid, from);
    const col = holo(S.theme, "missioncolor");
    const segs = [], screen = [];
    g.save();
    g.lineJoin = "round"; g.lineCap = "round";
    for (const run of runs) {
      const sp = run.map(([x, z]) => this.toScreen(x, z));
      g.beginPath();
      sp.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.strokeStyle = "rgba(0,0,0,0.55)"; g.lineWidth = 4; g.stroke();       // dark edge: readable on any background
      g.strokeStyle = rgb(col); g.lineWidth = 2; g.stroke();
      for (let k = 1; k < sp.length; k++) segs.push([sp[k - 1][0], sp[k - 1][1], sp[k][0], sp[k][1]]);
      screen.push(sp);
    }
    g.restore();
    let dist = null;                                   // along the drawn line, from the player to its end
    if (from && runs.length) {
      dist = 0;
      const r = runs[0];
      for (let k = 1; k < r.length; k++) dist += Math.hypot(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]);
    }
    const t = M.target;
    let marker = null;
    if (t && !M.hidden && t.s === String(sid) && t.x !== null) {
      const [x, y] = this.toScreen(t.x, t.z);
      const ob = objs.find((o) => o.id === t.id || (t.in && o.id === t.in.id));
      const r = Math.max(9, (ob ? iconSize(ob, this.cfg.iconscale || 1) / 2 : 6) + 5);
      missionMarker(g, x, y, r, col);
      marker = { x, y, r: r + 3 };
    }
    let label = null, lx = 0, ly = 0, at = null;       // at: the world point the label belongs to
    const name = M.ob || (t && t.n) || (M.kind === "course" ? T("map.route.plotted") : T("map.gd.mission"));
    if (end) {
      const [ex, ey] = this.toScreen(end.x, end.z);
      lx = ex; ly = ey; at = { x: end.x, z: end.z, id: end.k === "t" ? (t && t.id) : end.id };
      if (end.k === "t") label = dist !== null ? T("map.gd.label", { ob: name, dist: this.fmtKmAlways(dist) }) : name;
      else {
        const gate = objs.find((o) => o.id === end.id);
        const next = end.next || (gate && gate.ds) || null;
        const nextName = next ? this.sectorName(next) : T("map.unknown");
        if (M.hidden || M.cut || !M.targetSid) label = T("map.gd.hop.open", { next: nextName });
        else label = T(M.jumps === 1 ? "map.gd.hop.one" : "map.gd.hop", { next: nextName, target: this.sectorName(M.targetSid), n: M.jumps });
      }
    } else if (marker) {
      label = name; lx = marker.x; ly = marker.y; at = { x: t.x, z: t.z, id: t.id };      // the target in a watched sector, no player line
    }
    const G = { sid: String(sid), runs: screen, world: runs, end, label, labelBox: null, edge: false, dist, marker, color: col, model: M };
    if (label) {
      const off = edgePoint(this.w, this.h, lx, ly, 18, 6);
      if (off) {
        // B7: the end of the line / the target is off screen -> an edge indicator carries the label (+ distance)
        const txt = dist !== null && end && end.k !== "t" ? T("map.edge.label", { name: label, dist: this.fmtKmAlways(dist) }) : label;
        G.edge = true;
        this._gdEdge = { key: "gd", id: at.id || null, sx: lx, sy: ly, col: rgb(col), text: txt, tip: txt + T("map.edge.tip"), go: () => this.panTo(at.id, at.x, at.z) };
      } else {
        // B3 / B7: beside the point, on whichever side it is fully visible and free
        const ex = lx, ey = ly;
        (this._labelReq || (this._labelReq = [])).push({ kind: "route", o: null, x: ex, y: ey, isz: 24, text: label, col, pri: LABEL_PRI.mission, forced: true, bg: true, exact: true,
          cands: (w) => [[ex + 14, ey + 18], [ex - 14 - w, ey + 18], [ex + 14, ey - 10], [ex - 14 - w, ey - 10], [ex - w / 2, ey + 30], [ex - w / 2, ey - 22]],
          onPlace: (rec) => { G.labelBox = rec.box; } });
      }
    }
    const tip = [M.name || (M.kind === "course" ? T("map.route.plotted") : null), M.ob, t && !M.hidden && t.n && t.n !== M.ob ? t.n : null,
                 t && t.in && t.in.n ? T("map.gd.inside", { name: t.in.n }) : null,
                 dist !== null ? this.fmtKmAlways(dist) : null].filter(Boolean).join(" · ");
    this.gdHit = { segs, marker, tip, target: t && !M.hidden ? t : null };
    this.lastGuidance = G;
  }
  fmtKmAlways(m) {
    return new Intl.NumberFormat(this.t("map.locale"), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(m / 1000) + " km";
  }
  // the guidance target (if it is the object to focus on and lies in the shown sector): world position
  guidanceFocus(id, sid) {
    const M = guidanceModel(this.S);
    const t = M && !M.off && !M.hidden ? M.target : null;
    return t && t.id === id && t.s === String(sid) && t.x !== null ? [t.x, t.z] : null;
  }
  // "show on map" for the active guidance (Missions / Details): the target in its sector (focus camera, the
  // zoom stays as it is), or the galaxy view when only the route / the target's sector is known
  showGuidance() {
    const M = guidanceModel(this.S);
    if (!M || M.off) return false;
    const t = M.target;
    const ps = this.S.player && this.S.player.sector ? String(this.S.player.sector.id) : null;
    if (t && !M.hidden && t.x !== null) {
      this.viewSector = t.s === ps ? null : t.s;
      this.watch(this.viewSector);
      if (this.mode !== "sector") this.setMode("sector");
      this.cam = "focus"; this.focusObj = t.id; this.manualUntil = 0; this.zoomBias = 1; this.saveCam();
      this.lastInteract = performance.now(); this.dirty = true;
      this.emit("mapsector", t.s);
      return true;
    }
    if (M.targetSid || M.pts.length) {
      if (this.mode !== "galaxy") this.setMode("galaxy");
      this.viewSector = null; this.watch(null); this.cam = "follow"; this.dirty = true;
      return true;
    }
    return false;
  }
  // galaxy-view polyline of the guidance (galaxy coordinates): the player, then every route point mapped
  // into its sector's hexagon (gateGalaxyPos), so the line runs through the actual gate positions
  galaxyGuidance(M) {
    if (!M || M.off || M.pending) return null;
    const S = this.S;
    const p = S.player && S.player.object;
    const ps = M.sectors[0] || null;
    const line = [];
    if (ps && p && typeof p.x === "number" && this.geo().sectors.get(ps)) line.push(this.gateGalaxyPos(ps, p));
    for (const q of M.pts) if (this.geo().sectors.get(q.s)) line.push(this.gateGalaxyPos(q.s, q));
    return line;
  }
  drawGalaxyGuidance(g, M, tx, ty, lw, mini = false) {
    const line = this.galaxyGuidance(M);
    const col = holo(this.S.theme, "missioncolor");
    const out = { line: [], target: null };
    if (!line) return out;
    if (line.length > 1) {
      const sp = line.map(([x, z]) => [tx(x), ty(z)]);
      g.save(); g.lineJoin = "round"; g.lineCap = "round";
      g.beginPath(); sp.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (!mini) { g.strokeStyle = "rgba(0,0,0,0.55)"; g.lineWidth = lw + 2; g.stroke(); }
      g.strokeStyle = rgb(col); g.lineWidth = lw; g.stroke();
      g.restore();
      out.line = sp;
    }
    const ts = M.hidden ? null : M.targetSid;
    const gs = ts ? this.geo().sectors.get(ts) : null;
    if (gs) {
      const k = Math.abs(tx(gs.x + gs.r) - tx(gs.x));
      g.save(); g.strokeStyle = rgb(col); g.lineWidth = mini ? 1.5 : 2.5; hexPath(g, tx(gs.x), ty(gs.z), k * 0.94); g.stroke(); g.restore();
      if (M.target && M.target.x !== null) {
        const [wx, wz] = this.gateGalaxyPos(ts, M.target);
        missionMarker(g, tx(wx), ty(wz), mini ? 4 : 7, col);
        out.target = [tx(wx), ty(wz)];
      }
    }
    return out;
  }

  drawGrid(g) {
    const step = this.scaleGeom(g).step;
    const [wx0, wz1] = this.toWorld(0, 0), [wx1, wz0] = this.toWorld(this.w, this.h);
    g.strokeStyle = "rgba(110,160,230,0.10)"; g.lineWidth = 1;
    g.beginPath();
    for (let x = Math.ceil(wx0 / step) * step; x <= wx1; x += step) { const [sx] = this.toScreen(x, 0); g.moveTo(Math.round(sx) + 0.5, 0); g.lineTo(Math.round(sx) + 0.5, this.h); }
    for (let z = Math.ceil(wz0 / step) * step; z <= wz1; z += step) { const [, sy] = this.toScreen(0, z); g.moveTo(0, Math.round(sy) + 0.5); g.lineTo(this.w, Math.round(sy) + 0.5); }
    g.stroke();
    this.gridStep = step;
  }

  drawScale(g) {
    // the step always follows the zoom (also with the km grid layer off)
    const { step, x0, x1, y, t, tx, rect } = this.scaleGeom(g);
    this.gridStep = step;
    g.strokeStyle = "rgba(220,235,255,0.85)"; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x0, y - 5); g.lineTo(x0, y); g.lineTo(x1, y); g.lineTo(x1, y - 5); g.stroke(); g.lineWidth = 1;
    text(g, t, tx, y - 7, "rgba(220,235,255,0.9)", 11, true);
    this.scaleRect = rect;
  }

  // mini galaxy (bottom left): drawn from whatever is known - never absent because a slow channel lags
  drawMini(g, sid) {
    const S = this.S;
    const geo = this.geo();
    const cur = this.sectorRec(sid);
    const cg = this.sectorGeo(sid);
    this.miniDrawn = false;
    const mr = this.miniRect;
    if (!cur || !mr) return;
    const W = mr.r - mr.l, H = mr.b - mr.t, X = mr.l, Y = mr.t;
    g.save();
    const look = this.miniLook || DEFAULT_MINI;
    roundRect(g, X, Y, W, H, look.radius);
    g.fillStyle = look.fill; g.fill(); g.strokeStyle = look.stroke; g.stroke();
    g.clip();
    const sc = (Math.min(W, H) / 2) / (HEX * 3.2);
    const ox = cg ? cg.x : 0, oz = cg ? cg.z : 0;
    const tx = (x) => X + W / 2 + (x - ox) * sc, ty = (z) => Y + H / 2 - (z - oz) * sc;
    const inView = (x, z, m = 30) => { const a = tx(x), b = ty(z); return a > X - m && a < X + W + m && b > Y - m && b < Y + H + m; };
    for (const c of geo.clusters.values()) {
      if (!inView(c.x, c.z, c.r * sc)) continue;
      g.fillStyle = "rgba(0,0,0,0.6)"; hexPath(g, tx(c.x), ty(c.z), c.r * sc); g.fill();
    }
    for (const l of S.links || []) {
      const a = geo.sectors.get(l.a), b = geo.sectors.get(l.b);
      if (!a || !b) continue;
      if (Math.hypot(a.x - ox, a.z - oz) > HEX * 6 && Math.hypot(b.x - ox, b.z - oz) > HEX * 6) continue;
      g.strokeStyle = l.kind === "hw" ? rgb(holo(S.theme, "superhighwaycolor"), 0.7) : "rgba(255,255,255,0.4)";
      g.beginPath(); g.moveTo(tx(a.x), ty(a.z)); g.lineTo(tx(b.x), ty(b.z)); g.stroke();
    }
    const ps = S.player && S.player.sector ? String(S.player.sector.id) : null;
    for (const [id, gs] of geo.sectors) {
      if (!inView(gs.x, gs.z)) continue;
      const s = S.sectors && S.sectors.get(id);
      const x = tx(gs.x), y = ty(gs.z), r = gs.r * sc * 0.94;
      g.fillStyle = factionColor(s && s.owner, S.factions); g.globalAlpha = 0.35; hexPath(g, x, y, r); g.fill(); g.globalAlpha = 1;
      if (id === String(sid)) { g.strokeStyle = "#ffffff"; g.lineWidth = 2; hexPath(g, x, y, r); g.stroke(); g.lineWidth = 1; }
      if (id === ps) { g.fillStyle = "#ffffff"; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); }
    }
    if (cg && cg.estimated && !cg.unplaced) {         // a sector the galaxy data has not reported yet (M6)
      const x = tx(cg.x), y = ty(cg.z);
      g.save(); g.setLineDash([3, 3]); g.strokeStyle = "#ffffff"; g.lineWidth = 2; hexPath(g, x, y, cg.r * sc); g.stroke(); g.restore();
      if (String(sid) === ps) { g.fillStyle = "#ffffff"; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); }
    }
    // v1.3: the guidance route, the same as in the galaxy view
    this.lastMiniGuidance = null;
    if (this.cfg.lines) {
      const M = guidanceModel(S);
      if (M && !M.off) this.lastMiniGuidance = this.drawGalaxyGuidance(g, M, tx, ty, 1.6, true);
    }
    g.restore();
    // the sector's name inside the frame: smaller first, shortened only when even that is too wide (B7)
    let fs = 11, nm = cur.name || "";
    const fits = () => { g.font = `${fs}px ${FONT}`; return g.measureText(nm).width <= W - 16; };
    while (!fits() && fs > 9) fs -= 0.5;
    if (!fits()) { while (nm.length > 2 && !fits()) nm = nm.slice(0, -2) + "…"; }
    text(g, nm, X + 8, Y + 15, "rgba(220,232,245,0.9)", fs, true);
    this.miniDrawn = true;
  }

  // ---------------------------------------------------------------- galaxy view
  drawGalaxy(g, t) {
    const S = this.S;
    const T = this.t;
    const geo = this.geo();
    const nsec = geo.sectors.size;
    this.setTitle(nsec ? T("map.title.galaxyCount", { n: nsec }) : T("map.title.galaxy"));
    this.drawBackground(g);
    const v = this.gview;
    const P = LABEL_PRI, labels = [];
    const nGate = (S.links || []).filter((l) => l.kind === "gate").length, nHw = (S.links || []).filter((l) => l.kind === "hw").length;
    const key = ["g", nsec, nGate, nHw, this.t("map.locale")].join("|");
    if (key !== this._infoKey) {
      this._infoKey = key;
      if (this._pill) {
        this.info.title = T("map.galaxy.known");
        const render = (drop) => this.info.replaceChildren(this.mk("b", {}, T("map.title.galaxy")),
          drop ? "" : this.mk("span", { class: "muted" }, " · " + T("map.galaxy.info", { s: nsec, g: nGate, h: nHw })));
        this._infoPill = { render, max: 1 };
      } else {
        this._infoPill = null;
        this.info.title = "";
        this.info.replaceChildren(this.mk("div", { class: "mi-title" }, T("map.title.galaxy")),
          this.mk("div", {}, T("map.galaxy.info", { s: nsec, g: nGate, h: nHw })),
          this.mk("div", { class: "muted" }, S.liveGalaxy && S.liveGalaxy.length ? T("map.galaxy.known") : T("map.galaxy.none")),
          this.mk("div", { class: "muted" }, T("map.galaxy.dbl")));
      }
      this.layoutOverlays();
    }
    const own = new Map(), ownSt = new Map();
    for (const e of (S.property && S.property.values()) || []) {
      if (e.k === "station") ownSt.set(e.s, (ownSt.get(e.s) || 0) + 1); else own.set(e.s, (own.get(e.s) || 0) + 1);
    }
    const sectorOf = (id) => S.sectors && S.sectors.get(id);
    const onScreen = (x, y, r) => !(x < -r || y < -r || x > this.w + r || y > this.h + r);
    // 1. cluster bodies: black (the corners no sector occupies stay black, like the game)
    for (const c of geo.clusters.values()) {
      const [x, y] = this.toScreen(c.x, c.z), r = c.r * v.scale;
      if (!onScreen(x, y, r)) continue;
      g.fillStyle = "rgba(0,0,0,0.88)"; hexPath(g, x, y, r); g.fill();
    }
    // 2. sector hexagons in the owner's colour
    this.ghit = [];
    for (const [id, gs] of geo.sectors) {
      const s = sectorOf(id);
      if (!s) continue;
      const [x, y] = this.toScreen(gs.x, gs.z), r = gs.r * v.scale;
      if (!onScreen(x, y, r)) continue;
      const fc = factionColor(s.owner, S.factions);
      g.fillStyle = fc; g.globalAlpha = 0.24; hexPath(g, x, y, r); g.fill();
      g.globalAlpha = 0.55; g.strokeStyle = fc; g.lineWidth = 1; hexPath(g, x, y, r); g.stroke(); g.globalAlpha = 1;
      this.ghit.push({ x, y, r, s, gx: gs.x, gz: gs.z, wr: gs.r });
    }
    // 3. links: jump gate connections (legend: plain line), superhighways (superhighwaycolor). Gate links are
    //    drawn like the game: a gentle curve between the two gates' actual positions inside the sector
    //    hexagons (sector centre where a gate end is not known); inactive gates dashed grey.
    let gateLinks = 0;
    for (const l of S.links || []) {
      const a = geo.sectors.get(l.a), b = geo.sectors.get(l.b);
      if (!a || !b) continue;
      if (l.kind === "hw") {
        const [x1, y1] = this.toScreen(a.x, a.z), [x2, y2] = this.toScreen(b.x, b.z);
        g.strokeStyle = rgb(holo(S.theme, "superhighwaycolor"), 0.85); g.lineWidth = 2.5;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        continue;
      }
      const ga = this.gateOf(l.a, l.b), gb = this.gateOf(l.b, l.a);
      const pa = ga ? this.gateGalaxyPos(l.a, ga) : [a.x, a.z], pb = gb ? this.gateGalaxyPos(l.b, gb) : [b.x, b.z];
      const [x1, y1] = this.toScreen(pa[0], pa[1]), [x2, y2] = this.toScreen(pb[0], pb[1]);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
      const sgn = String(l.a) < String(l.b) ? 1 : -1;            // the same bend whichever end is listed first
      const cx = mx - dy * 0.12 * sgn, cy = my + dx * 0.12 * sgn;
      const inactive = (ga && ga.a === false) || (gb && gb.a === false);
      g.strokeStyle = inactive ? "rgba(150,158,170,0.6)" : "rgba(235,242,255,0.6)"; g.lineWidth = 1.4;
      if (inactive) g.setLineDash([5, 4]);
      g.beginPath(); g.moveTo(x1, y1); g.quadraticCurveTo(cx, cy, x2, y2); g.stroke(); g.setLineDash([]);
      for (const [x, y] of [[x1, y1], [x2, y2]]) { g.fillStyle = "rgba(235,242,255,0.8)"; g.beginPath(); g.arc(x, y, 1.8, 0, Math.PI * 2); g.fill(); }
      gateLinks++;
    }
    this.lastGateLinks = gateLinks;
    g.lineWidth = 1;
    for (const st of S.stubs || []) {
      const a = geo.sectors.get(st.s);
      if (!a) continue;
      // a known gate into an unknown sector: a short dashed stub from the gate outwards, "?" at its end
      const [gx, gz] = this.gateGalaxyPos(st.s, st);
      const dx0 = gx - a.x, dz0 = gz - a.z, d = Math.hypot(dx0, dz0) || 1;
      const ex = gx + dx0 / d * a.r * 0.45, ez = gz + dz0 / d * a.r * 0.45;
      const [x1, y1] = this.toScreen(gx, gz), [x2, y2] = this.toScreen(ex, ez);
      g.strokeStyle = "rgba(235,242,255,0.35)"; g.setLineDash([2, 4]);
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
      labels.push({ kind: "stub", o: null, x: x2, y: y2, text: "?", size: 13, col: "rgba(235,242,255,0.8)", pri: P.other, exact: true, cands: () => [[x2 - 3, y2 + 4]] });
    }
    // 4. mission guidance / plotted course (v1.3): the game's route through the actual gate positions of each
    //    hop, the target sector outlined, the target marked (layer "Routes and orders")
    const ps = S.player && S.player.sector ? String(S.player.sector.id) : null;
    this.lastGalaxyGuidance = null;
    if (this.cfg.lines) {
      const M = guidanceModel(S);
      if (M && !M.off) {
        const r = this.drawGalaxyGuidance(g, M, (x) => this.toScreen(x, 0)[0], (z) => this.toScreen(0, z)[1], 2.5);
        this.lastGalaxyGuidance = { line: r.line, target: r.target, targetSid: M.hidden ? null : M.targetSid, sectors: M.sectors };
      }
    }
    // 5. system edge: the cluster outline in the owner's colour (majority of its known sectors)
    for (const c of geo.clusters.values()) {
      const [x, y] = this.toScreen(c.x, c.z), r = c.r * v.scale;
      if (!onScreen(x, y, r)) continue;
      const cnt = new Map();
      for (const [id, gs] of geo.sectors) if (gs.cid === c.id) { const s = sectorOf(id); const o = s ? s.owner || "" : ""; cnt.set(o, (cnt.get(o) || 0) + 1); }
      let owner = "", best = -1;
      for (const [o, n] of cnt) if (n > best) { best = n; owner = o; }
      g.strokeStyle = factionColor(owner || null, S.factions); g.lineWidth = 2.2; g.globalAlpha = 0.95;
      hexPath(g, x, y, r); g.stroke(); g.globalAlpha = 1; g.lineWidth = 1;
    }
    // 6. markers and names, all inside their own sector hexagon
    const pc = holo(S.theme, "playercolor");
    if (this.hl && this.hl.fit) this.fitHighlight();
    const gnow = this._now, still = this.reducedMotion(), hostileCol = holo(S.theme, "hostilecolor");
    // sectors with own property under attack (the alert's sector, the property list or a scan tells where)
    let alertSecs = null;
    if (this.alerts.size) {
      alertSecs = new Map();
      for (const [id, a] of this.alerts) { const sid = this.alertSector(id, a); if (sid) alertSecs.set(sid, Math.min(alertSecs.get(sid) ?? Infinity, a.since)); }
    }
    this.lastHighlight = []; this.lastAlertSectors = []; this.lastFreshSectors = [];
    for (const h of this.ghit) {
      const { x, y, r, s } = h;
      if (this.hl && this.hl.ids.has(s.id)) {            // highlightSectors: outlined in the selection colour
        g.save(); g.fillStyle = this.look.select; g.globalAlpha = 0.1; hexPath(g, x, y, r * 0.96); g.fill();
        g.globalAlpha = 1; g.strokeStyle = this.look.select; g.lineWidth = 3; hexPath(g, x, y, r * 0.96); g.stroke(); g.restore();
        this.lastHighlight.push({ id: s.id, x, y, r });
      }
      if (alertSecs && alertSecs.has(s.id)) {
        g.save(); g.strokeStyle = rgb(hostileCol); g.lineWidth = 3; hexPath(g, x, y, r * 0.9); g.stroke();
        if (!still) { const ph = ((gnow - alertSecs.get(s.id)) % 1000 + 1000) % 1000 / 1000; g.globalAlpha = 1 - ph; g.lineWidth = 2; hexPath(g, x, y, r * (0.9 + 0.14 * (1 - (1 - ph) * (1 - ph)))); g.stroke(); }
        g.restore();
        if (r > 16) drawIcon(g, "mapob_alert", x, y + r * 0.42, Math.max(11, Math.min(18, r * 0.4)), hostileCol);
        this.lastAlertSectors.push({ id: s.id, x, y, r });
      }
      const fr = this.freshSectors.size ? this.freshSectors.get(s.id) : undefined;
      if (fr !== undefined && gnow - fr < FRESH_MS) {
        freshRing(g, x, y, r, this.look.select, (gnow - fr) / FRESH_MS, still, true);
        this.lastFreshSectors.push({ id: s.id, k: (gnow - fr) / FRESH_MS });
      }
      const spot = sectorMarkerSpots(r);
      const n = own.get(s.id) || 0, ns = ownSt.get(s.id) || 0;
      if ((n || ns) && r > 18) {
        drawIcon(g, "ship_s_fight_01", x + spot.count.x, y + spot.count.y, spot.count.size, pc);
        if (r > 22) labels.push({ kind: "count", o: null, x, y, text: String(n + ns), size: 11, col: rgb(pc), pri: P.ship, exact: true,
                                  cands: () => [[x + spot.count.textX, y + spot.count.textY]] });
      }
      if (s.id === ps) {
        const ph = still ? 0 : (performance.now() % 2000) / 2000;
        g.strokeStyle = "#ffffff"; g.lineWidth = 2.5; hexPath(g, x, y, r * (0.95 + 0.04 * Math.sin(ph * Math.PI * 2))); g.stroke(); g.lineWidth = 1;
        drawIcon(g, iconFor({ c: S.player.object && S.player.object.class, ic: S.player.object && S.player.object.ic }), x, y, spot.player.size, holo(S.theme, "currentplayershipcolor"));
        if (!still) this.dirty = true;
      }
      if (this.viewSector === s.id) { g.strokeStyle = "rgba(255,255,255,0.8)"; g.setLineDash([4, 3]); hexPath(g, x, y, r * 0.88); g.stroke(); g.setLineDash([]); }
      const sel = S.selected;
      if (sel && sel.kind === "sector" && sel.id === s.id) { g.strokeStyle = "#ffffff"; g.lineWidth = 2; hexPath(g, x, y, r * 0.9); g.stroke(); g.lineWidth = 1; }
      if (this.cfg.labels !== "off" && r > 20) {
        // the sector's name at the top centre of its hexagon, shrunk to fit the top edge
        let fs = spot.label.fs;
        const maxW = spot.label.maxW;
        g.font = `${fs}px ${FONT}`;
        let tw = g.measureText(s.name).width;
        while (tw > maxW && fs > 9) { fs -= 0.5; g.font = `${fs}px ${FONT}`; tw = g.measureText(s.name).width; }
        let name = s.name;
        if (tw > maxW) { while (name.length > 2 && g.measureText(name + "…").width > maxW) name = name.slice(0, -1); name += "…"; tw = g.measureText(name).width; }
        const gsel = S.selected && S.selected.kind === "sector" && S.selected.id === s.id;
        const gtarget = this.lastGalaxyGuidance && this.lastGalaxyGuidance.targetSid === s.id;
        const lx0 = x - tw / 2, ly0 = y + spot.label.y;
        labels.push({ kind: "sector", o: "s" + s.id, x, y, text: name, size: fs, col: s.id === ps ? "#ffffff" : "rgba(225,234,246,0.92)",
                      pri: s.id === ps ? P.player : gsel || (this.hl && this.hl.ids.has(s.id)) ? P.selected : gtarget ? P.mission : P.station, exact: true, cands: () => [[lx0, ly0]] });
      }
    }
    // the player's sector before the galaxy message reports it (M6): estimated, dashed
    if (ps && !geo.sectors.has(ps)) {
      const est = this.sectorGeo(ps);
      if (est && !est.unplaced) {
        const [x, y] = this.toScreen(est.x, est.z), r = est.r * v.scale;
        g.save(); g.setLineDash([5, 4]); g.strokeStyle = "#ffffff"; g.lineWidth = 2; hexPath(g, x, y, r); g.stroke(); g.restore();
        drawIcon(g, iconFor({ c: S.player.object && S.player.object.class, ic: S.player.object && S.player.object.ic }), x, y, Math.max(10, Math.min(20, r * 0.5)), holo(S.theme, "currentplayershipcolor"));
        if (r > 20) {
          const nm = S.player.sector.name || "?"; g.font = `12px ${FONT}`;
          const nx = x - g.measureText(nm).width / 2, ny = y - r * 0.866 + 16;
          labels.push({ kind: "sector", o: "s" + ps, x, y, text: nm, size: 12, col: "#ffffff", pri: P.player, exact: true, cands: () => [[nx, ny]] });
        }
        this.dirty = true;
      }
    }
    // 7. labels: one collision pass (sector names, counts, "?" stubs) clear of the overlays and of each
    //    other; edge indicators for the guidance target's sector and the selected sector when off screen
    const F = this.labelField(g);
    const edges = [];
    const centre = (gs) => () => { this.toManual(); this.gview.cx = gs.x; this.gview.cz = gs.z; this.dirty = true; };
    const GG = this.lastGalaxyGuidance;
    if (GG && GG.targetSid && geo.sectors.get(GG.targetSid)) {
      const gs = geo.sectors.get(GG.targetSid), M = guidanceModel(S);
      const [sx, sy] = GG.target || this.toScreen(gs.x, gs.z);
      const nm = this.sectorName(GG.targetSid);
      const txt = M && M.jumps > 0 ? T(M.jumps === 1 ? "map.edge.jump1" : "map.edge.jumps", { name: nm, n: M.jumps }) : nm;
      edges.push({ key: "gd", id: GG.targetSid, sx, sy, col: rgb(holo(S.theme, "missioncolor")), text: txt, tip: txt + T("map.edge.tip"), go: centre(gs) });
    }
    const gsel = S.selected && S.selected.kind === "sector" ? geo.sectors.get(String(S.selected.id)) : null;
    if (gsel && !(GG && GG.targetSid === String(S.selected.id))) {
      const [sx, sy] = this.toScreen(gsel.x, gsel.z), nm = this.sectorName(S.selected.id);
      edges.push({ key: "sel", id: String(S.selected.id), sx, sy, col: this.look.select, text: nm, tip: nm + T("map.edge.tip"), go: centre(gsel) });
    }
    if (alertSecs) {
      let k = 0;
      for (const sid of alertSecs.keys()) {
        const gs = geo.sectors.get(sid);
        if (!gs || k >= 3) continue;
        k++;
        const [sx, sy] = this.toScreen(gs.x, gs.z), txt = T("map.alert.sector", { name: this.sectorName(sid) });
        edges.push({ key: "alert:" + sid, id: sid, sx, sy, col: rgb(hostileCol), text: txt, tip: txt + T("map.edge.tip"), go: centre(gs) });
      }
    }
    for (const L of this.edgeIndicators(g, F, edges)) labels.push(L);
    this.placeLabels(g, F, labels, "galaxy");
  }

  pickSector(sx, sy) {
    const [wx, wz] = this.toWorld(sx, sy);
    const hs = this.ghit || [];
    for (let i = hs.length - 1; i >= 0; i--) if (insideHex(wx, wz, hs[i].gx, hs[i].gz, hs[i].wr)) return hs[i].s;
    return null;
  }

  // topmost drawn object first (the hit list is in drawing order, the player marker last)
  pick(sx, sy) {
    const hs = this.hit || [];
    for (let i = hs.length - 1; i >= 0; i--) {
      const h = hs[i];
      if (Math.hypot(h.x - sx, h.y - sy) < Math.max(10, h.r)) return h.o;
    }
    return null;
  }

  onHover(e) {
    const T = this.t;
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    let o = null, label = "";
    const eh = this.edgeAt(sx, sy);                    // B7: an edge indicator (clickable)
    this.canvas.style.cursor = eh ? "pointer" : "";
    if (eh) { o = { id: "x4c-edge:" + eh.key }; label = eh.tip; }
    else if (this.mode === "galaxy") {
      const s = this.pickSector(sx, sy);
      if (s) { o = { id: "s" + s.id }; label = s.name + " · " + this.factionName(s.owner); }
    } else {
      o = this.pick(sx, sy);
      if (o) label = (o.n || this.className(o.c) || "?") + (o.code ? ` (${o.code})` : "") + (o.pl ? T("map.tip.own") : isOwnerlessShip(o) ? T("map.tip.ownerless") : o.o ? " · " + this.factionName(o.o) : "") +
        (o.hull !== undefined && o.hull !== null ? T("map.tip.hull", { n: this.fmtNum(o.hull) }) : "");
      if (!o && this.guidanceAt(sx, sy)) { o = { id: "x4c-guidance" }; label = this.gdHit.tip; }
      if (!o && this.cfg.resources !== false) {
        const [wx, wz] = this.toWorld(sx, sy);
        const rs = this.resourcesAt(this.currentSid(), wx, wz);
        if (rs.length) {
          o = { id: "res:" + rs.map((r) => r.w).join(",") };
          label = T("map.res.tip", { list: rs.sort((a, b) => b.a - a.a).map((r) => this.wareName(r.w) + " " + this.fmtNum(r.a)).join(" · ") });
        }
      }
    }
    const id = o ? o.id : null;
    if (id !== (this.hover && this.hover.id)) { this.hover = o; this.dirty = true; }
    this.tip.hidden = !o;
    if (o) {
      this.tip.textContent = label; this.tip.style.left = (sx + 14) + "px"; this.tip.style.top = (sy + 12) + "px";
      // B7: near the right / bottom edge the tooltip flips to the other side of the pointer
      const tw = this.tip.offsetWidth, thh = this.tip.offsetHeight;
      if (tw && sx + 14 + tw > this.w - 4) this.tip.style.left = Math.max(4, sx - 10 - tw) + "px";
      if (thh && sy + 12 + thh > this.h - 4) this.tip.style.top = Math.max(4, sy - 8 - thh) + "px";
    }
  }

  click(e) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (sx < 0 || sy < 0 || sx > this.w || sy > this.h) return;
    this.lastInteract = performance.now();
    const eh = this.edgeAt(sx, sy);                    // B7: an edge indicator centres the map on its target
    if (eh) { eh.go(); this.lastEdgeClick = eh.key; return; }
    if (this.mode === "galaxy") {
      const s = this.pickSector(sx, sy);
      if (s) this.select({ kind: "sector", id: s.id, from: "galaxy" });
      return;
    }
    const best = this.pick(sx, sy);
    if (best) { this.select({ kind: "obj", id: best.id, from: "map", obj: best, sid: this.currentSid() }); return; }
    // the guidance target marker: select the target (Details shows it)
    const gt = this.guidanceAt(sx, sy) === "marker" ? this.gdHit.target : null;
    if (!gt && this.S.selected && this.S.selected.kind === "obj") { this.select(null); return; }     // empty space: selection off
    if (gt && gt.id) {
      const M = guidanceModel(this.S);
      this.select({ kind: "obj", id: gt.id, from: "map", sid: gt.s,
                    obj: { id: gt.id, c: gt.c || "object", n: gt.n || (M && M.ob) || this.t("map.gd.target"), x: gt.x, z: gt.z, mt: true, s: gt.s } });
    }
  }
  // what of the guidance is under a screen point: "marker" / "line" / null
  guidanceAt(sx, sy) {
    const h = this.gdHit;
    if (!h) return null;
    if (h.marker && Math.hypot(h.marker.x - sx, h.marker.y - sy) <= h.marker.r + 2) return "marker";
    for (const [x1, y1, x2, y2] of h.segs) {
      const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
      const k = L ? Math.max(0, Math.min(1, ((sx - x1) * dx + (sy - y1) * dy) / L)) : 0;
      if (Math.hypot(x1 + k * dx - sx, y1 + k * dy - sy) <= 5) return "line";
    }
    return null;
  }
}

// ---------------------------------------------------------------- drawing helpers
// Mission guidance target marker: a diamond in the mission colour around the target (dark edge underneath),
// a dot in the middle. (The game's own holomap marker is drawn natively and not readable from the UI Lua;
// this keeps its colour - holomap_missiontarget = missioncolor - and stays clear of the object's icon.)
export function missionMarker(g, x, y, r, col) {
  g.save();
  const dia = () => { g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); };
  dia(); g.strokeStyle = "rgba(0,0,0,0.6)"; g.lineWidth = 4; g.stroke();
  dia(); g.strokeStyle = rgb(col); g.lineWidth = 2; g.stroke();
  g.fillStyle = rgb(col); g.beginPath(); g.arc(x, y, Math.max(1.5, r * 0.18), 0, Math.PI * 2); g.fill();
  g.restore();
}
// Own property under attack (phase E): a steady ring in the game's hostile colour plus one that expands and
// fades once a second - the map's alert pulse. Reduced motion: the steady ring alone.
export function alertRing(g, x, y, r, col, age, still = false) {
  g.save();
  g.lineWidth = 4; g.strokeStyle = "rgba(0,0,0,0.6)"; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2; g.strokeStyle = rgb(col); g.stroke();
  if (!still) {
    const ph = ((age % 1000) + 1000) % 1000 / 1000, e = 1 - (1 - ph) * (1 - ph);      // ease-out
    g.globalAlpha = 1 - ph; g.lineWidth = 2;
    g.beginPath(); g.arc(x, y, r + 3 + e * 20, 0, Math.PI * 2); g.stroke();
  }
  g.restore();
}
// A new discovery (gate / station; hexagon for a sector): ONE ring that grows a little and fades (k 0..1).
// Reduced motion: the ring keeps its size and only fades.
export function freshRing(g, x, y, r, col, k, still = false, hex = false) {
  const e = 1 - (1 - k) * (1 - k) * (1 - k);
  const rr = still ? r + 4 : r + 4 + e * (hex ? r * 0.12 : 18);
  g.save();
  g.globalAlpha = Math.max(0, 1 - k) * 0.9; g.strokeStyle = col; g.lineWidth = 2.5;
  if (hex) hexPath(g, x, y, rr); else { g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); }
  g.stroke();
  g.restore();
}
// Abandoned (ownerless) ship marker: a dark halo + dashed chartreuse ring that slowly turns and
// breathes (still with prefers-reduced-motion) and an "abandoned" badge right of it. Unlike the
// player's solid white rings, the white selection brackets and amber mission colour. Returns the
// badge box [x0, y0, x1, y1] so labels keep clear of it.
export function ownerlessMark(g, x, y, size, t, badge, still = false, avoid = []) {
  const r = size / 2 + 7 + (still ? 0 : 1.5 * Math.sin(t / 450));
  g.save();
  g.lineWidth = 4.5; g.strokeStyle = "rgba(0,0,0,0.75)";
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  g.setLineDash([5, 3.5]); g.lineDashOffset = still ? 0 : -((t / 110) % 17);
  g.lineWidth = 2.2; g.strokeStyle = rgb(OWNERLESS_COLOR); g.stroke();
  g.setLineDash([]);
  let box = [x + r + 2, y - 7, x + r + 2, y + 7];
  if (badge) {
    g.font = `bold 9px ${FONT}`;
    const w = g.measureText(badge).width + 8, by = y - 6;
    // right of the ring, else left of it; never on top of another badge (then the ring alone marks it)
    const clash = (b) => avoid.some((a) => b[0] < a[2] && b[2] > a[0] && b[1] < a[3] && b[3] > a[1]);
    const bx = [x + r + 3, x - r - 3 - w].find((c) => !clash([c - 1, by - 1, c + w + 1, by + 13]));
    if (bx !== undefined) {
      g.fillStyle = rgb(OWNERLESS_COLOR); roundRect(g, bx, by, w, 12, 6); g.fill();
      g.strokeStyle = "rgba(0,0,0,0.85)"; g.lineWidth = 1; g.stroke();
      g.fillStyle = "#0b1600"; g.fillText(badge, bx + 4, by + 9);
      box = [bx - 1, by - 1, bx + w + 1, by + 13];
    }
  }
  g.restore();
  return box;
}
function text(g, s, x, y, color, size = 11, shadow = false) {
  g.font = `${size}px ${FONT}`;
  if (shadow) { g.fillStyle = "rgba(0,0,0,0.85)"; g.fillText(s, x + 1, y + 1); }
  g.fillStyle = color; g.fillText(s, x, y);
}
function hexPath(g, x, y, r) {      // flat-top hex (vanilla cluster grid: q axis along x)
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 3 * i;
    const px = x + r * Math.cos(a), py = y + r * Math.sin(a);
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function brackets(g, x, y, r, color) {
  const k = r * 0.45;
  g.strokeStyle = color; g.lineWidth = 2;
  g.beginPath();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    g.moveTo(x + sx * r, y + sy * (r - k)); g.lineTo(x + sx * r, y + sy * r); g.lineTo(x + sx * (r - k), y + sy * r);
  }
  g.stroke(); g.lineWidth = 1;
}
// hull (and shield) bar above the icon, colours of the game's shield/hull bar (Color shieldhullbar_*)
function hullBar(g, x, y, w, hull, shield, theme) {
  const ui = (theme && theme.ui) || {};
  const hc = ui.shieldhullbar_hull ? rgb(ui.shieldhullbar_hull) : "#f2f5f8";
  const sc = ui.shieldhullbar_shield ? rgb(ui.shieldhullbar_shield) : "#3fa0ff";
  const x0 = Math.round(x - w / 2), yy = Math.round(y);
  g.fillStyle = "rgba(0,0,0,0.7)"; g.fillRect(x0 - 1, yy - 1, w + 2, shield !== undefined && shield !== null ? 6 : 4);
  const hp = Math.max(0, Math.min(100, +hull || 0)) / 100;
  g.fillStyle = hp < 0.35 ? "#ff5a4a" : hc; g.fillRect(x0, yy, w * hp, 2);
  if (shield !== undefined && shield !== null) { g.fillStyle = sc; g.fillRect(x0, yy + 3, w * Math.max(0, Math.min(100, +shield)) / 100, 2); }
}
