// Layout shell shared by the custom tablet cockpit (ckapp.js) and the phone page (phone/phone.js):
//   * while NO save is loaded (game not connected / main menu / loading) the device shows the layout editor
//     (editor.js); while playing it opens only from the "Edit layout" button in the top bar (Save reloads the page,
//     so the new layout applies at once).
//   * "map only" mode: while playing, the device shows only the Companion map (http://<host>:8788/) full screen.
//   * the layouts are stored on the PC by the cockpit helper (port 8790): GET / PUT /layout?device=tablet|phone,
//     one layout per device type (every tablet shares the tablet layout, every phone the phone layout).
// Testing: ?ckgame=off forces the "no save loaded" state (editor), ?ckgame=on forces "playing".

import * as state from "../../core/state.js";
import { HELPER } from "./helper.js";

export { HELPER };
export const MAP_URL = `${location.protocol}//${location.hostname}:8788/`;
const FORCE = new URLSearchParams(location.search).get("ckgame");
const CATALOG_URL = "cockpits/custom/catalog.json";

export function cssOnce(href) {
    const had = document.querySelector(`link[data-ck-css="${href}"]`);
    if (had) return had;
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = href;
    l.dataset.ckCss = href;
    document.head.appendChild(l);
    return l;
}

export async function fetchCatalog() {
    const r = await fetch(CATALOG_URL, { cache: "no-store" });
    if (!r.ok) throw new Error(`catalog.json: HTTP ${r.status}`);
    return r.json();
}

// www/version.json = the ONE place the page versions are written ({tablet, phone, admin, skin}; CHANGELOG.md): shown by
// the admin top bar and in the header of the device editor (tablet / phone, while no game is loaded or "Edit layout")
export async function fetchVersions() {
    const r = await fetch(new URL("../../version.json", import.meta.url), { cache: "no-store" });
    if (!r.ok) throw new Error(`version.json: HTTP ${r.status}`);
    return r.json();
}

async function withTimeout(url, opts, ms) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : 0;
    try {
        return await fetch(url, { ...opts, signal: ctrl?.signal });
    } finally {
        clearTimeout(timer);
    }
}

// { ok: helper answered, config: saved config or null }
export async function fetchSaved(device, ms = 2500) {
    try {
        const r = await withTimeout(`${HELPER}/layout?device=${device}`, { cache: "no-store" }, ms);
        if (!r.ok) return { ok: false, config: null, error: `HTTP ${r.status}` };
        const j = await r.json();
        return { ok: true, config: j.config || null, savedAt: j.saved_at || null };
    } catch (e) {
        return { ok: false, config: null, error: "PC helper not reachable" };
    }
}

export async function putLayout(device, body) {
    let r;
    try {
        r = await withTimeout(`${HELPER}/layout?device=${device}`, {
            method: "PUT", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        }, 8000);
    } catch (e) {
        throw new Error("PC helper not reachable (port 8790)");
    }
    let j = null;
    try { j = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
    return j;
}

// Saves one device's config through the helper. Tablet: also the complete layout.json, generated from the config, the
// catalog and the current layout.json on disk. Stored as layoutgen.js storedConfig() (phone: the form the helper
// accepts; both: the old list form beside the cell grids for an older page). Used by the admin page (admin.html) and the
// tablet cockpit (ckapp.js).
export async function saveLayout(device, config, catalog) {
    const { buildTabletLayout, checkLayout, storedConfig } = await import("./layoutgen.js");
    if (device !== "tablet") return putLayout(device, { config: storedConfig(config) });
    const r = await fetch(new URL("layout.json", import.meta.url), { cache: "no-store" });
    if (!r.ok) throw new Error(`layout.json: HTTP ${r.status}`);
    const layout = buildTabletLayout(config, catalog, await r.json());
    const errs = checkLayout(layout);
    if (errs.length) throw new Error(errs.slice(0, 3).join("; "));
    return putLayout("tablet", { config: storedConfig(config), layout });
}

// true = no save loaded (editor allowed)
export function gameOff() {
    if (FORCE === "off") return true;
    if (FORCE === "on") return false;
    return state.get("server.x4Connected") !== true || state.get("pl_ingame") !== true;
}

// cb(off): "off" is reported once it has lasted delayMs (a page reload in game is briefly "off"), "on" at once
export function watchGame(cb, delayMs = 1500) {
    let timer = 0, cur = null;
    const check = () => {
        if (gameOff()) {
            if (cur === true) return;
            clearTimeout(timer);
            timer = setTimeout(() => { if (gameOff() && cur !== true) { cur = true; cb(true); } }, delayMs);
        } else {
            clearTimeout(timer);
            if (cur !== false) { cur = false; cb(false); }
        }
    };
    state.subscribe("server.connected", check);
    state.subscribe("server.x4Connected", check);
    state.subscribe("pl_ingame", check);
    check();
}

// ------------------------------------------------------------------ map only
let mapEl = null;
export function showMap(on) {
    if (on && !mapEl) {
        mapEl = document.createElement("div");
        mapEl.className = "ck-mapview";
        const f = document.createElement("iframe");
        f.src = MAP_URL;
        f.title = "Companion map";
        f.setAttribute("allow", "fullscreen");
        mapEl.appendChild(f);
        document.body.appendChild(mapEl);
    }
    if (mapEl) mapEl.hidden = !on;
    document.body.classList.toggle("ck-map-on", !!on);
}

// ------------------------------------------------------------------ shell
// opts: { device, mode, loadState: async () => ({ catalog, config, saved }), save: async (config, catalog) => {} }
export function startShell(opts) {
    const editorCss = cssOnce("cockpits/custom/editor.css");
    let editor = null;
    let opening = null;
    let off = false;
    let userHidden = false;
    let pill = null;

    // While playing the pill sits where it covers no control: tablet = centred over the middle column (Target), just above
    // its title row (the screen centre stays clear of the iPad status bar's clock and battery); phone = in the #status
    // header row. In "map only" mode and with no save loaded it floats (bottom right, above the map).
    const placeTop = () => {
        const cv = document.querySelector(".ck2-canvas");
        if (!pill || !cv || !pill.classList.contains("at-top")) return;
        const r = cv.getBoundingClientRect();
        // the info panels' frames start at canvas y 24; scale by the height (1200): the canvas may be wider than 1800 (ckwide.js)
        const frameTop = r.top + 24 * (r.height / 1200);
        pill.style.left = `${r.left + r.width / 2}px`;
        pill.style.top = `${Math.max(2, frameTop - pill.offsetHeight - 3)}px`;
    };
    window.addEventListener("resize", placeTop);
    editorCss.addEventListener("load", placeTop);                  // the pill's height comes with editor.css (+ its imports)
    window.addEventListener("ck-canvas-width", placeTop);          // the canvas changed width (ckwide.js)
    window.addEventListener("orientationchange", () => setTimeout(placeTop, 300));
    const setPill = (on) => {
        if (on && !pill) {
            pill = document.createElement("button");
            pill.type = "button";
            pill.className = "cked-pill";
            pill.textContent = "Edit layout";
            pill.addEventListener("click", () => { userHidden = false; setPill(false); openEditor(true); });
        }
        if (!pill) return;
        const playing = !off && opts.mode !== "map";
        const tablet = playing && document.querySelector(".ck2-canvas");
        const host = playing && document.getElementById("status");
        if (tablet) {
            if (pill.parentNode !== document.body) document.body.appendChild(pill);
            pill.classList.add("is-inline", "at-top");
        } else if (host) {
            const before = host.querySelector("#btn-cal") || host.firstChild;
            if (pill.parentNode !== host) host.insertBefore(pill, before);
            pill.classList.add("is-inline");
            pill.classList.remove("at-top");
        } else {
            if (pill.parentNode !== document.body) document.body.appendChild(pill);
            pill.classList.remove("is-inline", "at-top");
            pill.style.left = pill.style.top = "";
        }
        pill.hidden = !on;
        placeTop();
    };

    // the open editor covers the whole page (editor.css .cked: fixed, z-index 10000), so no cockpit control can be
    // pressed behind it; body.ck-editing also stops custom.js swipes from changing the cockpit underneath
    const editing = (on) => document.body.classList.toggle("ck-editing", !!on);

    async function openEditor(explicit = false) {
        if (editor) { editor.show(); editing(true); return; }
        if (opening) return opening;
        opening = (async () => {
            const [{ createEditor }, st] = await Promise.all([import("./editor.js"), opts.loadState()]);
            editor = createEditor({
                device: opts.device, catalog: st.catalog, config: st.config, helperOk: st.saved?.ok !== false,
                variant: "device", savedText: "Saved - reloading…",
                save: (cfg) => opts.save(cfg, st.catalog),
                onHide: () => { userHidden = true; editor.hide(); editing(false); setPill(true); },
            });
            document.body.appendChild(editor.el);
            fetchVersions().then((v) => {                                   // "v<version>" beside the editor title
                const t = editor.el.querySelector(".cked-title");
                if (t) t.append(Object.assign(document.createElement("span"), { className: "cked-ver", textContent: `v${v[opts.device] || "?"}` }));
            }).catch((e) => console.error("version", e));
            // opened by the pill (also while playing) = stays open; opened automatically = only while no save is loaded
            if (!explicit && (!off || userHidden)) editor.hide(); else editing(true);
        })().catch((e) => console.error("layout editor", e)).finally(() => { opening = null; });
        return opening;
    }

    watchGame((isOff) => {
        off = isOff;
        if (isOff) {
            showMap(false);
            if (!userHidden) openEditor(); else setPill(true);
        } else {
            userHidden = false;
            if (editor) editor.hide();
            editing(false);
            showMap(opts.mode === "map");
            setPill(true);                             // "Edit layout" stays available while playing (opens on tap only)
        }
    });

    // A layout saved elsewhere (admin page, another device of the same type) applies here by itself: the helper's
    // saved_at is polled and the page reloads when it changes - not while this device's editor is open or the page is
    // in the background (then on the next poll after that).
    let seenAt;                                        // undefined = not read yet
    const watchSaved = async () => {
        const s = await fetchSaved(opts.device, 3000);
        if (!s.ok) return;                             // helper offline: next poll
        const at = s.savedAt || "";
        if (seenAt === undefined) { seenAt = at; return; }
        if (at === seenAt || document.body.classList.contains("ck-editing") || document.visibilityState !== "visible") return;
        console.info(`layout saved elsewhere (${at}) - reloading`);
        location.reload();
    };
    watchSaved();
    setInterval(watchSaved, 4000);

    // Keys the telemetry server cannot inject: X4 ignores its scan-code Pause press, a virtual-key press works
    // (measured 2026-12-03). A button whose action is one of these goes to the PC helper (GET /key) instead; the
    // listener runs in the capture phase, before the binder's click handler, and stops it.
    const HELPER_KEYS = { INPUT_ACTION_PAUSE: "pause" };
    document.addEventListener("click", (e) => {
        if (document.body.classList.contains("ck-editing")) return;
        const el = e.target.closest?.("[data-action]");
        const key = el && HELPER_KEYS[el.dataset.action];
        if (!key || el.closest(".cked")) return;
        e.stopImmediatePropagation();
        fetch(`${HELPER}/key?name=${key}`, { cache: "no-store" })
            .then((r) => { if (!r.ok) console.warn(`helper /key ${key}: HTTP ${r.status} (X4 not in front?)`); })
            .catch((err) => console.error(`helper /key ${key}`, err));
    }, true);

    window.ckLayout = { openEditor, showMap, gameOff, get editor() { return editor; } };   // for checking from the console
}
