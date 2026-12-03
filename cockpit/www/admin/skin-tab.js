// Admin page - "Skin" tab (admin.html?device=skin): the one skin of every device (tablet cockpit, phone page, this page),
// stored by the PC helper (GET / PUT /skin, live through /skin/events - assets/skin/skin.js does the talking).
// Left: the settings in the game's menu idiom (section titles with the 3px title line, label left / control right rows,
// kit buttons / segments / tiles from assets/ui/x4kit.css). Right: a live preview = the real device page in a frame at the
// device's real proportions (tablet 1180 x 820, phone 412 x 915), scaled to fit (as the layout tabs' preview); the
// unsaved skin goes to the frame with postMessage (the frame's skin.js runs with skinpreview=1: it shows, never stores).
// Precedence (helper skin.py): an accent the GAME reports wins for every surface; Save here changes only the web pages.
// States: loading, helper offline (controls disabled + the reason), unsaved changes (leave guard: admin.js asks before
// another tab, the browser before leaving), saving, saved, save failed (+ the helper's reason), and "changed elsewhere
// while you had unsaved edits" (game accent or another save: shown, the edits are kept until the user picks).

import { DEFAULTS, OPTIONS, EDITABLE, HELPER as SKIN_HELPER, fonts as loadFonts, loadFontCss, put, on } from "../assets/skin/skin.js";
import { cssOnce } from "../cockpits/custom/ckshell.js";

export const SKIN_TAB = { id: "skin", kind: "skin", name: "Skin", hint: "Accent, font, look - every device", open: "./?cockpit=custom&style=ven", openText: "Open tablet page" };

const ACCENT_NAMES = { blue: "Blue", purple: "Purple", yellow: "Yellow", red: "Red", green: "Green" };
const LABELS = {
    glow: { off: "Off", soft: "Soft", strong: "Strong" },
    corners: { square: "Square", cut: "Cut", round: "Round" },
    panel: { solid: "Solid", glass: "Glass", grid: "Grid" },
    density: { compact: "Compact", normal: "Normal", comfortable: "Comfortable" },
    scale: { 0.9: "90%", 1: "100%", 1.1: "110%", 1.2: "120%" },
};
const ROWS = [
    ["glow", "Glow", "Halo of selected buttons, rows and the throttle handle"],
    ["corners", "Corners", "Buttons, tabs and panels"],
    ["panel", "Panels", "Background of the info panels and lists"],
    ["density", "Density", "Gaps on the phone, in the editor and here. The tablet grid keeps its size."],
    ["scale", "Text size", "Info panels, phone buttons, editor and admin text"],
];
const SAMPLE = "Shield 87%  Hull 100%  Árvíztűrő tükörfúrógép 0123456789";
const DEVICES = {
    tablet: { name: "Tablet", w: 1180, h: 820, url: "./?cockpit=custom&style=ven&ckgame=on&skinpreview=1" },
    phone: { name: "Phone", w: 412, h: 915, url: "./phone.html?ckgame=on&skinpreview=1" },
};
const PV_KEY = "x4.admin.skinpv";

function el(tag, cls, attrs = {}) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const [k, v] of Object.entries(attrs)) {
        if (k === "text") e.textContent = v;
        else if (v !== undefined && v !== null) e.setAttribute(k, v);
    }
    return e;
}
const same = (a, b) => (typeof a === "number" || typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b);
const pick = (st) => Object.fromEntries(EDITABLE.map((k) => [k, st[k]]));
const differs = (a, b) => EDITABLE.some((k) => !same(a[k], b[k]));
const TIME = (() => { try { return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }); } catch { return null; } })();
const DAY = (() => { try { return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return null; } })();
function when(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || isNaN(d)) return "";
    const today = new Date().toDateString() === d.toDateString();
    return (today ? TIME : DAY)?.format(d) || d.toLocaleString();
}

// onInfo({ ok, savedAt }, helperUrl): the admin header's helper / saved line
export function createSkinTab({ onInfo } = {}) {
    cssOnce("admin/skin-tab.css");
    const x = window.x4skin;
    let saved = x.state;                       // the helper's state (cache until the helper answered)
    let status = x.status;
    let draft = pick(saved);
    let loaded = status.ok === true && status.source === "helper";
    let busy = false;
    let result = null;                         // { ok, text } of the last save
    let notice = null;                         // { text, act: [label, fn] }
    let fontList = null, fontError = "";
    let device = (() => { try { return localStorage.getItem(PV_KEY) === "phone" ? "phone" : "tablet"; } catch { return "tablet"; } })();

    const root = el("div", "skn");
    // ---- header bar
    const top = el("div", "skn-top");
    const titles = el("div", "skn-titles");
    titles.append(el("div", "skn-title", { text: "Skin" }),
        el("div", "skn-note", { text: "One look for the tablet, the phone and this page - stored by the PC helper" }));
    const stateEl = el("div", "skn-state", { role: "status", "aria-live": "polite" });
    const bDefaults = el("button", "x4-btn", { type: "button", text: "Defaults", title: "Today's look: blue, Titillium, soft glow, square, solid, normal, 100% (not saved until Save)" });
    const bRevert = el("button", "x4-btn", { type: "button", text: "Revert", title: "Back to the last saved skin" });
    const bSave = el("button", "x4-btn x4-btn--primary skn-save", { type: "button", text: "Save", title: "Store this skin for every device" });
    top.append(titles, el("div", "skn-spacer"), stateEl, bDefaults, bRevert, bSave);

    // ---- settings column
    const body = el("div", "skn-body");
    const set = el("div", "skn-set", { role: "region", "aria-label": "Skin settings" });
    const banner = el("div", "skn-banner", { role: "alert" });
    banner.hidden = true;

    const sec = (id, title) => {
        const s = el("section", "skn-sec", { "aria-labelledby": `skn-h-${id}` });
        s.append(el("h2", "skn-h", { id: `skn-h-${id}`, text: title }));
        return s;
    };
    const controls = [];                       // every button that edits the draft: [button, key, value]

    const sGame = sec("game", "Game link");
    const gameRow = el("div", "skn-row");
    const gameVal = el("span", "skn-val");
    gameRow.append(el("span", "skn-label", { text: "Game accent" }), gameVal);
    sGame.append(gameRow, el("p", "skn-hint", { text: "Changing the accent in the game changes it here. Changing it here does not change the game." }));

    const sAccent = sec("accent", "Accent");
    const swatches = el("div", "skn-swatches", { role: "group", "aria-labelledby": "skn-h-accent" });
    for (const id of OPTIONS.accent) {
        const b = el("button", "x4-tile skn-swatch", { type: "button", "aria-pressed": "false", title: `${ACCENT_NAMES[id]} accent` });
        const ramp = el("span", "skin-ramp skn-ramp", { "data-skin-accent": id, "aria-hidden": "true" });
        for (const k of ["r1", "r2", "r3", "r4"]) ramp.append(el("i", k));
        const name = el("span", "skn-swname", { text: ACCENT_NAMES[id] });
        if (id === "blue") name.append(el("small", "", { text: "game default" }));
        b.append(ramp, name);
        controls.push([b, "accent", id]);
        swatches.append(b);
    }
    sAccent.append(swatches);

    const sFont = sec("font", "Font");
    const fontBox = el("div", "skn-fonts", { role: "group", "aria-labelledby": "skn-h-font" });
    fontBox.append(el("div", "skn-hint", { text: "Loading the font list…" }));
    sFont.append(fontBox);

    const sLook = sec("look", "Look");
    for (const [key, label, sub] of ROWS) {
        const row = el("div", "skn-row");
        const lab = el("div", "skn-labels");
        lab.append(el("span", "skn-label", { id: `skn-l-${key}`, text: label }), el("span", "skn-sub", { text: sub }));
        const seg = el("div", "x4-seg skn-seg", { role: "group", "aria-labelledby": `skn-l-${key}` });
        for (const v of OPTIONS[key]) {
            const b = el("button", "", { type: "button", "aria-pressed": "false", text: LABELS[key][v] });
            controls.push([b, key, v]);
            seg.append(b);
        }
        row.append(lab, seg);
        sLook.append(row);
    }
    set.append(banner, sGame, sAccent, sFont, sLook);

    // ---- preview column
    const pv = el("div", "skn-pv", { role: "region", "aria-label": "Preview" });
    const pvHead = el("div", "skn-pvhead");
    const pvSeg = el("div", "x4-seg skn-seg", { role: "group", "aria-label": "Preview device" });
    const pvBtns = {};
    for (const [id, d] of Object.entries(DEVICES)) {
        const b = el("button", "", { type: "button", "aria-pressed": "false", text: d.name });
        b.addEventListener("click", () => { if (device !== id) { device = id; try { localStorage.setItem(PV_KEY, id); } catch { /* private */ } loadFrame(); } });
        pvBtns[id] = b;
        pvSeg.append(b);
    }
    const pvNote = el("span", "skn-pvnote", { text: "Unsaved changes show here only" });
    pvHead.append(el("h2", "skn-h skn-pvtitle", { text: "Preview" }), pvSeg, pvNote);
    const host = el("div", "cked-pvhost skn-pvhost");
    const box = el("div", "cked-pvbox skn-pvbox");
    const frame = el("iframe", "skn-frame", { tabindex: "-1", "aria-hidden": "true", inert: "" });
    box.append(frame);
    host.append(box);
    pv.append(pvHead, host);
    body.append(set, pv);
    root.append(top, body);

    // ---- behaviour
    const editable = () => loaded && status.ok === true && !busy;
    const dirty = () => loaded && differs(draft, saved);

    function previewState() { return { ...saved, ...draft, game: { ...saved.game } }; }
    function sendPreview() {
        try { frame.contentWindow?.postMessage({ type: "x4skin:preview", state: previewState() }, location.origin); } catch { /* frame not ready */ }
    }

    function loadFrame() {
        const d = DEVICES[device];
        for (const [id, b] of Object.entries(pvBtns)) { b.classList.toggle("is-on", id === device); b.setAttribute("aria-pressed", id === device ? "true" : "false"); }
        frame.title = `${d.name} page preview (not interactive)`;
        frame.style.width = `${d.w}px`;
        frame.style.height = `${d.h}px`;
        frame.src = d.url;
        fit();
    }

    function fit() {
        const d = DEVICES[device];
        const r = host.getBoundingClientRect();
        const k = Math.max(0.05, Math.min((r.width - 16) / d.w, (r.height - 16) / d.h) || 0.05);
        box.style.width = `${Math.max(1, d.w * k)}px`;
        box.style.height = `${Math.max(1, d.h * k)}px`;
        frame.style.transform = `scale(${k})`;
    }
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(host);
    const onWinResize = () => fit();
    window.addEventListener("resize", onWinResize);
    const onMessage = (e) => {
        if (e.origin === location.origin && e.source === frame.contentWindow && e.data?.type === "x4skin:ready") sendPreview();
    };
    window.addEventListener("message", onMessage);

    function renderFonts() {
        fontBox.textContent = "";
        if (fontError) fontBox.append(el("div", "skn-hint is-err", { text: `Font list not readable: ${fontError}` }));
        const list = fontList || [{ id: draft.font, name: draft.font, family: "" }];
        for (const f of list) {
            const b = el("button", "x4-tile skn-font", { type: "button", "aria-pressed": "false" });
            const sample = el("span", "skn-fsample", { text: SAMPLE });
            if (f.family) sample.style.fontFamily = f.family;
            loadFontCss(f);
            b.append(el("span", "skn-fname", { text: f.name || f.id }), sample);
            controls.push([b, "font", f.id]);
            b.addEventListener("click", () => choose("font", f.id));
            fontBox.append(b);
        }
        render();
    }

    function choose(key, v) {
        if (!editable()) return;
        draft = { ...draft, [key]: v };
        result = null;
        render();
        sendPreview();
    }
    for (const [b, key, v] of controls) b.addEventListener("click", () => choose(key, v));

    function gameText() {
        const g = saved.game || {};
        const acc = g.accent ? (ACCENT_NAMES[g.accent] || g.accent) : "";
        const t = when(g.at);
        if (g.connected && acc) return `Game accent: ${acc}${t ? `, reported ${t}` : ""}`;
        if (g.connected) return "Game connected, no accent reported yet";
        if (acc) return `Game not connected (last accent ${acc}${t ? `, reported ${t}` : ""})`;
        return "Game not connected";
    }

    function setNotice(n) { notice = n; render(); }

    function render() {
        const can = editable();
        const isDirty = dirty();
        for (const [b, key, v] of controls) {
            const onNow = same(draft[key], v);
            b.setAttribute("aria-pressed", onNow ? "true" : "false");
            b.classList.toggle(b.classList.contains("x4-tile") ? "is-sel" : "is-on", onNow);
            b.disabled = !can;
        }
        gameVal.textContent = gameText();
        gameVal.classList.toggle("is-off", !saved.game?.connected);

        // banner: offline reason, else a change made elsewhere while there were unsaved edits
        banner.textContent = "";
        if (status.ok === false) {
            banner.className = "skn-banner is-err";
            banner.append(el("b", "", { text: "PC helper offline. " }),
                document.createTextNode(`${status.error || `not reachable at ${SKIN_HELPER}`}. The settings cannot be loaded or saved; every page keeps its last skin.`));
            banner.hidden = false;
        } else if (notice) {
            banner.className = "skn-banner is-warn";
            banner.append(el("span", "skn-btext", { text: notice.text }));
            const acts = el("span", "skn-bacts");
            for (const [label, fn, primary] of notice.acts) {
                const b = el("button", `x4-btn x4-btn--sm${primary ? " x4-btn--primary" : ""}`, { type: "button", text: label });
                b.addEventListener("click", fn);
                acts.append(b);
            }
            banner.append(acts);
            banner.hidden = false;
        } else banner.hidden = true;

        // header state + actions
        let text = "", cls = "";
        if (!loaded && status.ok !== false) text = "Loading the skin from the PC helper…";
        else if (!loaded) { text = "PC helper offline"; cls = "is-err"; }
        else if (busy) text = "Saving…";
        else if (result && !result.ok) { text = `NOT saved: ${result.text}`; cls = "is-err"; }
        else if (isDirty) { text = "Unsaved changes"; cls = "is-dirty"; }
        else if (result?.ok) { text = "Saved - every device follows now"; cls = "is-ok"; }
        else text = saved.rev ? `Saved ${when(saved.savedAt)}` : "Defaults - nothing saved yet";
        stateEl.textContent = text;
        stateEl.className = `skn-state ${cls}`;
        bSave.disabled = !can || !isDirty;
        bSave.classList.toggle("is-dirty", isDirty && can);
        bRevert.disabled = !can || !isDirty;
        bDefaults.disabled = !can || !differs(draft, DEFAULTS);
        onInfo?.({ ok: status.ok === true, savedAt: saved.rev ? saved.savedAt : null }, SKIN_HELPER);
    }

    async function save() {
        if (!editable() || !dirty()) return;
        busy = true;
        result = null;
        render();
        try {
            const st = await put(draft);
            saved = st;
            draft = pick(st);
            notice = null;
            result = { ok: true };
        } catch (e) {
            result = { ok: false, text: e.message || String(e) };
        } finally {
            busy = false;
            render();
            sendPreview();
        }
    }
    bSave.addEventListener("click", save);
    bRevert.addEventListener("click", () => { if (!editable()) return; draft = pick(saved); notice = null; result = null; render(); sendPreview(); });
    bDefaults.addEventListener("click", () => { if (!editable()) return; draft = pick(DEFAULTS); result = null; render(); sendPreview(); });

    // the helper's state changed (SSE, a save here, the game) or skin.js's status changed
    const off = on(({ state: st, status: s }) => {
        const prev = saved;
        status = s;
        if (s.source === "preview") return;
        if (busy) { saved = st; loaded = true; return; }          // the echo of this tab's own save (save() renders)
        const fromHelper = s.ok === true;
        if (!fromHelper) { render(); return; }
        const first = !loaded;
        loaded = true;
        const wasDirty = !first && differs(draft, prev);
        saved = st;
        if (first || !wasDirty) {
            draft = pick(st);
            if (!first && st.rev !== prev.rev) notice = null;
        } else if (st.rev !== prev.rev && differs(pick(st), pick(prev))) {
            // changed elsewhere while this tab holds unsaved edits: say so, keep the edits
            const byGame = st.game?.at && st.game.at !== prev.game?.at && st.accent !== prev.accent;
            const mine = ACCENT_NAMES[draft.accent] || draft.accent;
            notice = byGame ? {
                text: `The game changed the accent to ${ACCENT_NAMES[st.accent] || st.accent} at ${when(st.game.at)} while you had unsaved edits. Your edits are kept: Save stores your accent (${mine}) for the web pages only, the game keeps ${ACCENT_NAMES[st.accent] || st.accent}.`,
                acts: [["Use the game accent", () => { draft = { ...draft, accent: saved.accent }; notice = null; render(); sendPreview(); }, true],
                    ["Keep my edits", () => setNotice(null)]],
            } : {
                text: `The skin was saved somewhere else at ${when(st.savedAt)} while you had unsaved edits. Your edits are kept; Save replaces that skin.`,
                acts: [["Load the saved skin", () => { draft = pick(saved); notice = null; render(); sendPreview(); }, true],
                    ["Keep my edits", () => setNotice(null)]],
            };
        }
        render();
        sendPreview();
    });

    loadFonts().then((list) => { fontList = list; }).catch((e) => { fontError = e.message || String(e); }).finally(renderFonts);
    render();

    return {
        el: root,
        get dirty() { return dirty(); },
        show() { loadFrame(); },
        destroy() {
            off();
            ro?.disconnect();
            window.removeEventListener("resize", onWinResize);
            window.removeEventListener("message", onMessage);
            frame.src = "about:blank";
        },
    };
}
