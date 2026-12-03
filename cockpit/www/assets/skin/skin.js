// Skin layer of the cockpit web pages (tablet cockpit, phone page, admin page): one look for every device, stored on the
// PC helper (cockpit/helper/skin.py: GET / PUT /skin, Server-Sent Events /skin/events). ES module, no dependencies.
//
// What it does on every page that includes it:
//   1. at once (synchronously, before the first fetch): applies the skin cached in localStorage ("x4.skin") - no flash
//   2. fetches GET <helper>/skin and applies it, then subscribes to <helper>/skin/events (no polling); a lost stream
//      reconnects with backoff (1 s doubling to 30 s, at once when the page becomes visible again)
//   3. applies a state as attributes / variables on <html>: data-skin-accent / -glow / -corners / -panel / -density /
//      -font, --x4-font (only for a non-default font), --skin-scale + data-skin-scaled (only for a scale other than 1).
//      The default skin sets nothing but the attributes whose rules repeat today's values, so it looks exactly as before.
//   4. a change after the first one fades the colours (skin.css html.skin-fading, ~200 ms; none with reduced motion)
// Helper unreachable = the last applied skin stays; the reason is in window.x4skin.status.error (also console.error).
//
// URL parameters:  skinhelper=<port> | <http(s)://host:port>  - another helper (staging: skinhelper=8796), like ckgame=
//                  skinpreview=1  - preview frame of the admin Skin tab: nothing is fetched, cached or subscribed; the
//                                   parent page sends states with postMessage({type: "x4skin:preview", state}) (same origin)
// API: window.x4skin = { status, state, helper, fonts(), put(partial), preview(state), on(fn) -> off }; every change also
// fires a "x4skin" event on window (detail: { state, status }).

export const DEFAULTS = Object.freeze({ v: 1, accent: "blue", font: "titillium", glow: "soft", corners: "square", panel: "solid", density: "normal", scale: 1 });
export const OPTIONS = Object.freeze({
    accent: ["blue", "purple", "yellow", "red", "green"],
    glow: ["off", "soft", "strong"],
    corners: ["square", "cut", "round"],
    panel: ["solid", "glass", "grid"],
    density: ["compact", "normal", "comfortable"],
    scale: [0.9, 1, 1.1, 1.2],
});
export const EDITABLE = ["accent", "font", "glow", "corners", "panel", "density", "scale"];
const CACHE_KEY = "x4.skin";
const FONTS_URL = new URL("fonts.json", import.meta.url).href;
const root = document.documentElement;
const params = new URLSearchParams(location.search);
const PREVIEW = params.get("skinpreview") === "1";

function helperUrl(p) {
    const proto = location.protocol === "https:" ? "https:" : "http:";
    if (p && /^\d{2,5}$/.test(p)) return `${proto}//${location.hostname}:${p}`;
    if (p && /^https?:\/\/[^/?#]+$/.test(p)) return p.replace(/\/$/, "");
    if (p) console.error(`skin: ignoring bad skinhelper=${p} (a port or http://host:port expected)`);
    return `${proto}//${location.hostname}:8790`;
}
export const HELPER = helperUrl(params.get("skinhelper"));

const status = { ok: null, error: null, at: null, source: "default", live: false };
let state = { ...DEFAULTS, game: { accent: null, at: null, connected: false }, rev: 0, savedAt: null };
let applied = false;
let fadeTimer = 0;
const subs = new Set();

function emit() {
    const detail = { state: { ...state, game: { ...state.game } }, status: { ...status } };
    for (const fn of subs) { try { fn(detail); } catch (e) { console.error("skin listener", e); } }
    try { window.dispatchEvent(new CustomEvent("x4skin", { detail })); } catch { /* very old browser */ }
}

function setError(msg) {
    if (status.error !== msg) console.error(`skin: ${msg}`);
    Object.assign(status, { ok: false, error: msg, at: new Date().toISOString(), live: false });
    emit();
}

function setOk(live) {
    Object.assign(status, { ok: true, error: null, at: new Date().toISOString(), live: !!live });
}

// a state from the helper / the cache / the admin preview -> null when a value is unknown (the reason is reported)
function check(st) {
    if (!st || typeof st !== "object") return "not an object";
    for (const k of ["accent", "glow", "corners", "panel", "density"]) if (!OPTIONS[k].includes(st[k])) return `${k}=${JSON.stringify(st[k])}`;
    if (!OPTIONS.scale.some((s) => Math.abs(s - st.scale) < 1e-9)) return `scale=${JSON.stringify(st.scale)}`;
    if (typeof st.font !== "string" || !st.font) return `font=${JSON.stringify(st.font)}`;
    return "";
}

// ------------------------------------------------------------------ fonts (registry assets/skin/fonts.json)
let fontsP = null;
export function fonts() {
    if (!fontsP) {
        fontsP = fetch(FONTS_URL, { cache: "no-store" })
            .then((r) => { if (!r.ok) throw new Error(`fonts.json: HTTP ${r.status}`); return r.json(); })
            .then((j) => (Array.isArray(j.fonts) ? j.fonts.filter((f) => f && typeof f.id === "string") : []))
            .catch((e) => { fontsP = null; throw e; });
    }
    return fontsP;
}

export function loadFontCss(font) {
    if (!font || !font.css) return;
    const href = new URL(font.css, FONTS_URL).href;
    if (document.querySelector(`link[data-skin-font="${font.id}"]`)) return;
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = href;
    l.dataset.skinFont = font.id;
    document.head.appendChild(l);
}

// ------------------------------------------------------------------ apply
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function applyFont(id, font) {
    if (id === DEFAULTS.font || !font || !font.family) {
        root.style.removeProperty("--x4-font");
        if (id !== DEFAULTS.font && !font) return false;
    } else {
        loadFontCss(font);
        root.style.setProperty("--x4-font", font.family);
    }
    root.setAttribute("data-skin-font", id);
    return true;
}

function apply(st, font, fade) {
    const before = applied ? `${root.getAttribute("data-skin-font")}|${root.style.getPropertyValue("--skin-scale")}` : "";
    if (fade && applied && !reduced()) {
        root.classList.add("skin-fading");
        clearTimeout(fadeTimer);
        fadeTimer = setTimeout(() => root.classList.remove("skin-fading"), 240);
    }
    root.setAttribute("data-skin-accent", st.accent);
    root.setAttribute("data-skin-glow", st.glow);
    root.setAttribute("data-skin-corners", st.corners);
    root.setAttribute("data-skin-panel", st.panel);
    root.setAttribute("data-skin-density", st.density);
    if (Math.abs(st.scale - 1) > 1e-9) {
        root.style.setProperty("--skin-scale", String(st.scale));
        root.setAttribute("data-skin-scaled", "");
    } else {
        root.style.removeProperty("--skin-scale");
        root.removeAttribute("data-skin-scaled");
    }
    applyFont(st.font, font);
    // text metrics changed: the tablet engine refits its button labels on resize (core/engine fitLabels)
    if (applied && before !== `${root.getAttribute("data-skin-font")}|${root.style.getPropertyValue("--skin-scale")}`) {
        try { window.dispatchEvent(new Event("resize")); } catch { /* old browser */ }
    }
    applied = true;
}

// a font other than the default needs the registry entry (family, css): from the cache, else from fonts.json
async function fontFor(id, cached) {
    if (id === DEFAULTS.font) return null;
    if (cached && cached.id === id) return cached;
    try {
        const f = (await fonts()).find((x) => x.id === id);
        if (!f) setError(`font "${id}" is not in assets/skin/fonts.json - the default font is used`);
        return f || null;
    } catch (e) {
        setError(`font registry not readable (${e.message || e}) - the default font is used`);
        return null;
    }
}

let cachedFont = null;
function readCache() {
    try {
        const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
        if (c && c.state && !check(c.state)) return c;
    } catch { /* private mode / bad JSON */ }
    return null;
}
function writeCache(st, font) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ state: st, font: font || null })); } catch { /* private mode */ }
}

let seq = 0;
async function receive(st, { fade = true, cache = true, source = "helper" } = {}) {
    const bad = check(st);
    if (bad) { setError(`the helper sent an unknown skin value (${bad}) - ignored`); return false; }
    const my = ++seq;
    state = { ...DEFAULTS, ...st, game: { accent: null, at: null, connected: false, ...(st.game || {}) } };
    status.source = source;
    const font = st.font === DEFAULTS.font ? null : (cachedFont && cachedFont.id === st.font ? cachedFont : null);
    apply(state, font, fade);                                  // colours at once ...
    if (st.font !== DEFAULTS.font && !font) {                  // ... the font when the registry answered
        const f = await fontFor(st.font, null);
        if (my !== seq) return true;
        if (f) { cachedFont = f; applyFont(st.font, f); }
    }
    if (cache) writeCache(state, st.font === DEFAULTS.font ? null : cachedFont);
    emit();
    return true;
}

// ------------------------------------------------------------------ helper: fetch, events, save
async function withTimeout(url, opts, ms) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), ms) : 0;
    try { return await fetch(url, { ...opts, signal: ctrl ? ctrl.signal : undefined }); } finally { clearTimeout(t); }
}

async function fetchSkin() {
    let r;
    try { r = await withTimeout(`${HELPER}/skin`, { cache: "no-store" }, 4000); } catch { throw new Error(`PC helper not reachable at ${HELPER}`); }
    if (!r.ok) throw new Error(`GET ${HELPER}/skin: HTTP ${r.status}`);
    return r.json();
}

let es = null;
let backoff = 1000;
let retryTimer = 0;
function openEvents() {
    clearTimeout(retryTimer);
    if (es) return;
    if (typeof EventSource !== "function") { setError("this browser has no EventSource - skin changes need a reload"); return; }
    const src = new EventSource(`${HELPER}/skin/events`);
    es = src;
    src.onmessage = (e) => {
        backoff = 1000;
        let st;
        try { st = JSON.parse(e.data); } catch { setError("bad skin event from the helper (not JSON)"); return; }
        setOk(true);
        receive(st, { fade: true });
    };
    src.onerror = () => {
        src.close();
        if (es === src) es = null;
        const s = Math.round(backoff / 1000);
        setError(`PC helper not reachable at ${HELPER} (skin events; retry in ${s} s) - the last skin stays`);
        retryTimer = setTimeout(openEvents, backoff);
        backoff = Math.min(backoff * 2, 30000);
    };
}

// partial: any of the editable keys -> the stored state; throws Error(<the helper's reason>)
export async function put(partial) {
    let r;
    try {
        r = await withTimeout(`${HELPER}/skin`, {
            method: "PUT", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ v: 1, ...partial }),
        }, 8000);
    } catch {
        throw new Error(`PC helper not reachable at ${HELPER}`);
    }
    let j = null;
    try { j = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw new Error((j && j.error) || `HTTP ${r.status}`);
    if (!PREVIEW) await receive(j, { fade: true });
    return j;
}

// the admin preview frame: show a state without storing it anywhere
export function preview(st) {
    return receive(st, { fade: false, cache: false, source: "preview" });
}

export function on(fn) { subs.add(fn); return () => subs.delete(fn); }

window.x4skin = {
    get status() { return { ...status }; },
    get state() { return { ...state, game: { ...state.game } }; },
    helper: HELPER, isPreviewFrame: PREVIEW, fonts, put, on, preview,
};

// ------------------------------------------------------------------ start
const cached = readCache();
if (cached) {
    cachedFont = cached.font || null;
    state = { ...DEFAULTS, ...cached.state };
    status.source = "cache";
    apply(state, cachedFont, false);
} else {
    apply(state, null, false);
}

if (PREVIEW) {
    window.addEventListener("message", (e) => {
        if (e.origin !== location.origin || e.source !== window.parent) return;
        const d = e.data;
        if (d && d.type === "x4skin:preview") preview(d.state);
    });
    try { window.parent.postMessage({ type: "x4skin:ready" }, location.origin); } catch { /* not framed */ }
} else {
    fetchSkin()
        .then((st) => { setOk(false); return receive(st, { fade: true }); })
        .catch((e) => setError(`${e.message || e} - the last skin stays`))
        .finally(openEvents);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && !es) { backoff = 1000; openEvents(); }
    });
}
