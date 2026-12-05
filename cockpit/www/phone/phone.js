// X4 Phone - controller page (phone.html), portrait and landscape.
//
// Game buttons go through the server like the main cockpit (core/binder.js data-action / data-hold / data-if).
// The throttle lever (left half) is the shared module phone/throttle.js (also used by the custom tablet cockpit):
// the game's mouse-wheel throttle through the PC helper, per-ship step model, CAL.
// The pages (1..8; right half, or the whole width on a page without the lever) are built from the phone layout saved
// with the on-device editor (PC helper GET /layout?device=phone; catalog cockpits/custom/catalog.json; format:
// cockpits/custom/layoutgen.js): each page = an optional MFD panel on top (the tablet's info-panel pages, same engine:
// core/engine/mfd.js, custom overrides cockpits/custom/mfd/) + its button groups. Swipe left / right on the page area =
// next / previous page (the lever is never a swipe area); the dots show the page; the page is remembered on the phone.
// Landscape phone (LANDSCAPE below, the same query as phone.css): the same pages and saved layout, the lever full height
// on the left, two portrait button rows side by side (not when the button area is too narrow, e.g. beside a panel), the
// panel beside the buttons; turning the phone re-flows the shown page's buttons (page and lever value stay).
// The buttons sit in the page's cell grid (layoutgen.js: 4 unit columns x 7+ rows, every button at its own cell; a page
// with the lever uses 2-unit cells). Landscape: two portrait rows side by side (phone/grid.js "paired") when the area is
// wide enough - 4 two-unit columns of >= 110 px, or 8 one-unit columns of >= 96 px when the page has 1-unit buttons -
// else the portrait grid (scrolls if its rows do not fit). Nothing is ever hidden.
// While no save is loaded the page shows the layout editor, in "map only" mode it shows only the Companion map while
// playing (cockpits/custom/ckshell.js).
// Every press's click sound goes to the separate PC helper on port 8790:
//   GET /beep                 click sound on the PC
//   GET /health               polled every 5 s - "helper offline" indicator
// All helper calls are fire-and-forget (no-cors); the page works without the helper.

import * as state from "../core/state.js";
import { connect } from "../core/connection.js";
import * as input from "../core/input.js";
import { bind } from "../core/binder.js";
import { fillSymbol } from "../core/engine/symbols.js";
import { HELPER, helperGet, scheduleHealth, initThrottle, bindThrottleButtons, setThrottle, getValue } from "./throttle.js";
import { startShell, fetchCatalog, fetchSaved, putLayout, cssOnce } from "../cockpits/custom/ckshell.js";
import { catalogIndex, normalize, storedConfig, leverHtml } from "../cockpits/custom/layoutgen.js";
import { renderGrid } from "./grid.js";

const body = document.body;


// Press feedback: click sound on the PC + short haptic on the phone (no sound on the phone)
function feedback() {
    helperGet("/beep");
    // only after a real tap (Chrome logs an error for vibrate() before the first user gesture)
    try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(10); } catch { /* not supported */ }
}

// ------------------------------------------------------------------ pages (saved layout)

const LAYOUT_KEY = "x4phone.layout";          // last layout from the helper (used while the helper is offline)
const PAGE_KEY = "x4phone.page";              // page shown last on this phone
const pagesEl = document.getElementById("pages");
const dotsEl = document.getElementById("pdots");
const panelEl = document.getElementById("panel");

function cachedLayout() {
    try { return JSON.parse(localStorage.getItem(LAYOUT_KEY) || "null"); } catch { return null; }
}

// ---- MFD panel of a page: the tablet's info-panel engine (core/engine/mfd.js), mounted only while its page is shown
// (a hidden page binds nothing; the logbook counts as read only while it is on screen). The panel is laid out at the
// tablet's MFD width (521 canvas px) and scaled to the phone like the tablet canvas, so it looks the same.
const MFD_W = 521;
const MFD_CSS = ["core/engine/engine.css", "core/mfd/mfd.css", "styles/ven/style.css", "cockpits/custom/cockpit.css"];
let mfdDeps = null;
function loadMfdDeps() {
    if (!mfdDeps) {
        MFD_CSS.forEach(cssOnce);                      // cockpit.css last: the custom cockpit's X4 look over the race style
        mfdDeps = Promise.all([import("../core/engine/mfd.js"), import("../core/engine/kit.js"), import("../core/engine/i18n.js")])
            .then(async ([mfd, kitMod, i18n]) => {
                const [kit] = await Promise.all([kitMod.loadKit("ven"), i18n.loadTexts()]);
                return { createMfd: mfd.createMfd, kit };
            });
        mfdDeps.catch(() => { mfdDeps = null; });      // a failed load is retried on the next page change
    }
    return mfdDeps;
}

let shownMfd = null;                                   // { m, owner: the page it is on, ro }
function unmountPanel() {
    if (!shownMfd) return;
    shownMfd.ro?.disconnect();
    try { shownMfd.m.destroy(); } catch (e) { console.error("phone panel", e); }
    shownMfd.m.el.remove();
    shownMfd = null;
}

async function mountPanel(page) {
    unmountPanel();
    if (!page.cfg.panel) return;
    const host = page.panelHost;
    host.textContent = "";
    let deps;
    try {
        deps = await loadMfdDeps();
    } catch (e) {
        console.error("phone panel: MFD engine not loaded", e);
        host.textContent = `Panel not loaded: ${e.message || e}`;
        host.classList.add("is-error");
        return;
    }
    if (pages[cur] !== page || shownMfd) return;      // another page was chosen meanwhile
    host.classList.remove("is-error");
    const def = { id: `phone_p${page.i + 1}`, type: "mfd", x: 0, y: 0, w: MFD_W, h: 618, pages: [page.cfg.panel], page: page.cfg.panel, title: true, frame: "none" };
    const m = deps.createMfd(def, deps.kit, { cockpit: "custom", style: "ven", root: page.el });
    m.el.classList.add("pp-mfd");
    const face = m.el.querySelector(".ck2-face");
    const fit = () => {
        const w = host.clientWidth, hh = host.clientHeight;
        if (!w || !hh) return;
        const k = Math.min(1.25, Math.max(0.6, w / MFD_W));       // tablet look; never tiny on a narrow half
        Object.assign(m.el.style, { left: "0px", top: "0px", width: `${w / k}px`, height: `${hh / k}px`, transform: `scale(${k})` });
        if (face) Object.assign(face.style, { width: "100%", height: "100%" });
    };
    host.append(m.el);
    fit();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(host);
    shownMfd = { m, owner: page, ro };
    m.start();
}

// ---- landscape: two portrait rows side by side (phone.css has the same media query for the rest of the landscape layout)
const LANDSCAPE = matchMedia("(orientation: landscape) and (max-height: 520px)");
// paired when every button column stays wide enough: 4 columns of >= 110 px (+ gaps; every catalog label then fits one
// line in a --row-min row) for half / full buttons, 8 columns of >= 96 px when the page has quarter-width (1-unit)
// buttons; else the portrait grid - in practice the narrower area beside a panel next to the lever
const PAIR_MIN = 4 * 110 + 3 * 8;
const PAIR_MIN_1 = 8 * 96 + 7 * 8;
function pairedFor(page) {
    if (!LANDSCAPE.matches) return false;
    const w = page.grid.clientWidth;                   // the shown page: its width does not depend on the column count
    const odd = (page.cfg.items || []).some((e) => e.head === undefined && (e.w % 2 || e.c % 2));
    return !w || w >= (odd ? PAIR_MIN_1 : PAIR_MIN);
}

// ---- pages
let pages = [];                                        // [{ i, cfg, el, panelHost, grid, paired, unbind }]
let cur = 0;
let pageIndex = null;

// (re)build one page's buttons (paired = landscape, two rows side by side); binder + throttle buttons + press sound
// bound to the new buttons
function renderPageGrid(page, paired) {
    page.unbind?.();
    renderGrid(page.grid, page.cfg, pageIndex, fillSymbol, paired);
    page.paired = paired;
    page.unbind = bind(page.grid);
    bindThrottleButtons(page.grid);
    // Every control press -> click sound on the PC (the throttle does it on drag start)
    for (const b of page.grid.querySelectorAll(".pb")) b.addEventListener("pointerdown", feedback);
}
function fitCols(page) {
    if (page && !page.el.hidden && pairedFor(page) !== page.paired) renderPageGrid(page, pairedFor(page));
}

function buildPages(cfg, catalog) {
    unmountPanel();
    pages.forEach((p) => p.unbind?.());
    const index = pageIndex = catalogIndex(catalog);
    pagesEl.textContent = "";
    pages = cfg.pages.map((pc, i) => {
        const el = document.createElement("div");
        el.className = "ppage" + (pc.panel ? " has-panel" : "");
        el.dataset.page = String(i + 1);
        el.hidden = true;
        let panelHost = null;
        if (pc.panel) {
            panelHost = document.createElement("div");
            panelHost.className = "pp-panel";
            el.append(panelHost);
        }
        const grid = document.createElement("div");
        grid.className = "pgrid";
        el.append(grid);
        const page = { i, cfg: pc, el, panelHost, grid, paired: null, unbind: null };
        pagesEl.append(el);
        renderPageGrid(page, LANDSCAPE.matches);
        return page;
    });
    dotsEl.textContent = "";
    pages.forEach((p, i) => {
        const d = document.createElement("button");
        d.type = "button";
        d.className = "pdot";
        d.setAttribute("aria-label", `Page ${i + 1}`);
        d.addEventListener("click", () => showPage(i));
        dotsEl.append(d);
    });
    dotsEl.hidden = pages.length < 2;
    let start = 0;
    try { start = Number(localStorage.getItem(PAGE_KEY)) || 0; } catch { /* private mode */ }
    showPage(Math.min(Math.max(0, start), pages.length - 1), 0);
}

// dir: +1 came from the right (swipe left), -1 from the left, 0 no animation
function showPage(i, dir = 0) {
    if (!pages.length) return;
    const n = pages.length;
    i = ((i % n) + n) % n;
    cur = i;
    pages.forEach((p, k) => {
        p.el.hidden = k !== i;
        p.el.classList.remove("slide-l", "slide-r");
    });
    const page = pages[i];
    body.classList.toggle("no-lever", page.cfg.lever === false);
    fitCols(page);
    if (dir) { void page.el.offsetWidth; page.el.classList.add(dir > 0 ? "slide-l" : "slide-r"); }
    [...dotsEl.children].forEach((d, k) => { d.classList.toggle("is-on", k === i); d.setAttribute("aria-current", k === i ? "page" : "false"); });
    try { localStorage.setItem(PAGE_KEY, String(i)); } catch { /* private mode */ }
    if (shownMfd?.owner !== page) mountPanel(page).catch((e) => console.error("phone panel", e));
}

// turning the phone (or any resize): the buttons re-flow (the shown page measured, the hidden ones to the default of the
// orientation - checked again when shown); the page and the lever value stay
function fitAll() {
    const def = LANDSCAPE.matches;
    for (const p of pages) {
        if (p === pages[cur]) fitCols(p);
        else if (p.paired !== def) renderPageGrid(p, def);
    }
}
LANDSCAPE.addEventListener?.("change", fitAll);
window.addEventListener("resize", fitAll);

// swipe left / right on the page area (never on the lever: #thr is outside #panel); the click after a swipe is swallowed
let swipe = null;
let swallowClick = false;
panelEl.addEventListener("pointerdown", (e) => {
    if (e.isPrimary === false || body.classList.contains("ck-editing")) { swipe = null; return; }
    swipe = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
    swallowClick = false;
}, true);
panelEl.addEventListener("pointercancel", () => { swipe = null; }, true);
document.addEventListener("pointerup", (e) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, dt = Date.now() - swipe.t;
    swipe = null;
    if (pages.length < 2 || Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5 || dt > 800) return;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 400);
    const dir = dx < 0 ? 1 : -1;                       // swipe left = next page
    showPage(cur + dir, dir);
    feedback();
}, true);
document.addEventListener("click", (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopImmediatePropagation();
    e.preventDefault();
}, true);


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

function refreshFs() {
    fsBtn.hidden = !fsSupported || standalone() || !!(document.fullscreenElement || document.webkitFullscreenElement);
}

fsBtn.addEventListener("click", async () => {
    const html = document.documentElement;
    try {
        if (html.requestFullscreen) await html.requestFullscreen({ navigationUI: "hide" });
        else html.webkitRequestFullscreen?.();
    } catch { /* refused */ }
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

// the lever: the same markup as the tablet's throttle module (layoutgen.js leverHtml) in place of phone.html's placeholder
document.getElementById("thr").outerHTML = leverHtml();
initThrottle({ feedback });
updateStatus();
refreshFs();
connect({ pauseWhenHidden: true });
scheduleHealth();

// button pages: saved phone layout (helper) -> last known layout (this phone) -> factory layout (catalog)
let catalog = null;
let layoutCfg = null;
function applyLayout(raw) {
    layoutCfg = normalize(raw || catalog.defaults.phone, catalog, "phone").config;
    buildPages(layoutCfg, catalog);
    return layoutCfg;
}

// for debugging from the console
window.x4phone = { setThrottle, get value() { return getValue(); }, helper: HELPER, input };

try {
    catalog = await fetchCatalog();
    const saved = await fetchSaved("phone");
    let raw = saved.config;
    if (saved.ok) {
        try { if (raw) localStorage.setItem(LAYOUT_KEY, JSON.stringify(raw)); else localStorage.removeItem(LAYOUT_KEY); } catch { /* private mode */ }
    } else {
        raw = cachedLayout();
    }
    applyLayout(raw);
} catch (e) {
    console.error("phone layout", e);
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
            const stored = storedConfig(config);
            await putLayout("phone", { config: stored });
            try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(stored)); } catch { /* private mode */ }
            setTimeout(() => location.reload(), 700);
        },
    });
}
