// X4 Phone - portrait controller page (phone.html).
//
// Game buttons go through the server like the main cockpit (core/binder.js data-action / data-hold / data-if).
// The throttle lever (left half) is the shared module phone/throttle.js (also used by the custom tablet cockpit):
// the game's mouse-wheel throttle through the PC helper, per-ship step model, CAL.
// The button grid (right half) is built from the phone layout saved with the on-device editor (PC helper
// GET /layout?device=phone; catalog cockpits/custom/catalog.json); while no save is loaded the page shows the
// layout editor, in "map only" mode it shows only the Companion map while playing (cockpits/custom/ckshell.js).
// Every press's click sound goes to the separate PC helper on port 8790:
//   GET /beep                 click sound on the PC
//   GET /health               polled every 5 s - "helper offline" indicator
// All helper calls are fire-and-forget (no-cors); the page works without the helper.

import * as state from "../core/state.js";
import { connect } from "../core/connection.js";
import * as input from "../core/input.js";
import { bind } from "../core/binder.js";
import { fillSymbol } from "../core/engine/symbols.js";
import { HELPER, helperGet, scheduleHealth, initThrottle, bindThrottleButtons, setThrottle, getValue } from "./throttle.caltest.js";
import { startShell, fetchCatalog, fetchSaved, putLayout } from "../cockpits/custom/ckshell.js";
import { catalogIndex, normalize } from "../cockpits/custom/layoutgen.js";

const body = document.body;


// Press feedback: click sound on the PC + short haptic on the phone (no sound on the phone)
function feedback() {
    helperGet("/beep");
    // only after a real tap (Chrome logs an error for vibrate() before the first user gesture)
    try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(10); } catch { /* not supported */ }
}

// ------------------------------------------------------------------ button grid (saved layout)

const LAYOUT_KEY = "x4phone.layout";          // last layout from the helper (used while the helper is offline)
const grid = document.getElementById("grid");

function cachedLayout() {
    try { return JSON.parse(localStorage.getItem(LAYOUT_KEY) || "null"); } catch { return null; }
}

// one catalog item -> a button with the binder's data-* attributes (same markup as the former static grid)
function gridButton(item, wide) {
    const def = { ...(item.def || {}), ...(item.phone || {}) };
    const throttle = item.phone?.throttle ?? item.throttle;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pb " + (throttle === 0 ? "stop" : throttle !== undefined ? "hbtn" : "gbtn") + (wide ? " wide" : "");
    if (def.symbol && !item.svg) b.dataset.sym = def.symbol;
    if (throttle !== undefined) b.dataset.throttle = String(throttle);
    if (def.action) b.dataset.action = def.action;
    else if (def.hold) {
        b.dataset.hold = def.hold;
        if (def.latch) b.dataset.latch = def.latch;
    }
    if (def.state) b.dataset.if = def.state;
    if (def.blocked) b.setAttribute("data-class-is-blocked", def.blocked);
    if (def.show) b.dataset.show = def.show;
    for (const [cls, cond] of Object.entries(def.classes || {})) b.setAttribute(`data-class-${cls}`, cond);
    const sym = document.createElement("span");
    sym.className = "sym";
    if (item.svg) sym.innerHTML = item.svg;          // catalog.json (own file): full ahead / full back arrows
    const lbl = document.createElement("span");
    lbl.className = "lbl";
    lbl.textContent = item.text || item.name || item.id;
    b.append(sym, lbl);
    return b;
}

// a composite (4 narrow weapon-group buttons): one full-width row with its caption
function gridSet(item) {
    const set = document.createElement("div");
    set.className = "pb-set wide";
    if (item.show) set.dataset.show = item.show;
    const cap = document.createElement("span");
    cap.className = "pb-set-cap";
    cap.textContent = item.text || item.name;
    const row = document.createElement("div");
    row.className = "pb-set-row";
    item.parts.forEach((p, k) => {
        const b = gridButton({ id: p.id, def: p.def, text: String(k + 1) }, false);
        b.classList.add("mini");
        row.append(b);
    });
    set.append(cap, row);
    return set;
}

function renderGrid(cfg, catalog) {
    const index = catalogIndex(catalog);
    grid.textContent = "";
    const rows = [];
    let col = 0;
    for (const g of cfg.groups) {
        if (g.name) {
            const head = document.createElement("div");
            head.className = "pg-head";
            head.textContent = g.name;
            grid.append(head);
            rows.push("auto");
            col = 0;
        }
        for (const e of g.items) {
            const item = index.get(e.id);
            if (!item) continue;
            const wide = !!e.wide || item.span === 2;
            if (wide) {
                rows.push("minmax(var(--row-min), 1fr)");
                col = 0;
                grid.append(item.span === 2 ? gridSet(item) : gridButton(item, true));
                continue;
            }
            const el = item.spacer ? Object.assign(document.createElement("div"), { className: "pb-gap" }) : gridButton(item, false);
            if (col === 0) {
                rows.push("minmax(var(--row-min), 1fr)");
                el.style.gridColumnStart = "1";        // a new row (also after a group that ended half-way)
            }
            grid.append(el);
            col = (col + 1) % 2;
        }
        col = 0;                                       // the next group starts on a new row
    }
    grid.style.gridTemplateRows = rows.join(" ") || "minmax(var(--row-min), 1fr)";
    for (const el of grid.querySelectorAll("[data-sym]")) {
        fillSymbol(el.querySelector(".sym"), el.dataset.sym);
    }
}


// ------------------------------------------------------------------ connection state

const stLabel = document.getElementById("st-label");

function updateStatus() {
    const server = !!state.get("server.connected");
    const x4 = !!state.get("server.x4Connected");
    const ingame = state.get("pl_ingame") === true;
    const game = server && x4 && ingame;
    body.classList.toggle("server-on", server);
    body.classList.toggle("server-off", !server);
    body.classList.toggle("game-off", !game);
    stLabel.textContent = !server ? "No server" : !x4 ? "Waiting for X4" : !ingame ? "No game loaded" : "X4 online";
}
state.subscribe("server.connected", updateStatus);
state.subscribe("server.x4Connected", updateStatus);
state.subscribe("pl_ingame", updateStatus);

// ------------------------------------------------------------------ full screen + screen stays on

const fsBtn = document.getElementById("btn-fs");
const fsSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const standalone = () => navigator.standalone === true ||
    ["fullscreen", "standalone"].some((m) => matchMedia(`(display-mode: ${m})`).matches);

function lockPortrait() {
    try { screen.orientation?.lock?.("portrait").catch(() => {}); } catch { /* not supported */ }
}

function refreshFs() {
    fsBtn.hidden = !fsSupported || standalone() || !!(document.fullscreenElement || document.webkitFullscreenElement);
}

fsBtn.addEventListener("click", async () => {
    const html = document.documentElement;
    try {
        if (html.requestFullscreen) await html.requestFullscreen({ navigationUI: "hide" });
        else html.webkitRequestFullscreen?.();
    } catch { /* refused */ }
    lockPortrait();
    refreshFs();
});
document.addEventListener("fullscreenchange", refreshFs);
document.addEventListener("webkitfullscreenchange", refreshFs);

// Wake Lock needs HTTPS; on plain http (LAN) a muted looping video keeps the screen on (same as the cockpit)
let wakeLock = null;
let video = null;
async function keepAwake() {
    if (document.visibilityState !== "visible") return;
    if (window.isSecureContext && navigator.wakeLock) {
        try {
            if (!wakeLock || wakeLock.released) wakeLock = await navigator.wakeLock.request("screen");
            return;
        } catch { /* fall back to the video */ }
    }
    if (!video) {
        video = document.createElement("video");
        video.src = "assets/keepawake.mp4";
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute("playsinline", "");
        video.setAttribute("muted", "");
        video.setAttribute("aria-hidden", "true");
        video.className = "keepawake";
        body.appendChild(video);
    }
    if (video.paused) video.play().catch(() => { /* needs a gesture - retried on the next tap */ });
}
document.addEventListener("pointerup", keepAwake, { passive: true });
document.addEventListener("visibilitychange", keepAwake);

// ------------------------------------------------------------------ start

initThrottle({ feedback });
updateStatus();
refreshFs();
if (standalone()) lockPortrait();
connect({ pauseWhenHidden: true });
scheduleHealth();

// for debugging from the console
window.x4phone = { setThrottle, get value() { return getValue(); }, helper: HELPER, input };

// button grid: saved phone layout (helper) -> last known layout (this phone) -> factory layout (catalog)
let catalog = null;
let layoutCfg = null;
try {
    catalog = await fetchCatalog();
    const saved = await fetchSaved("phone");
    let raw = saved.config;
    if (saved.ok) {
        try { if (raw) localStorage.setItem(LAYOUT_KEY, JSON.stringify(raw)); else localStorage.removeItem(LAYOUT_KEY); } catch { /* private mode */ }
    } else {
        raw = cachedLayout();
    }
    layoutCfg = normalize(raw || catalog.defaults.phone, catalog, "phone").config;
    renderGrid(layoutCfg, catalog);
} catch (e) {
    console.error("phone layout", e);
}
bind(grid);
bindThrottleButtons(grid);
// Every control press -> click sound on the PC (the throttle does it on drag start)
for (const el of grid.querySelectorAll(".pb")) {
    el.addEventListener("pointerdown", feedback);
}

if (catalog) {
    startShell({
        device: "phone",
        mode: layoutCfg?.mode || "cockpit",
        async loadState() {
            const saved = await fetchSaved("phone");
            return { catalog, config: saved.ok ? saved.config : layoutCfg, saved };
        },
        async save(config) {
            await putLayout("phone", { config });
            try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(config)); } catch { /* private mode */ }
            setTimeout(() => location.reload(), 700);
        },
    });
}
