// custom tablet cockpit - "wider canvas" (loaded by ckapp.js).
// On a screen wider than 3:2 (e.g. an iPad in full screen, where iOS keeps the status bar / home indicator safe areas
// as stage padding) the canvas grows in WIDTH instead of leaving empty bands left and right. The engine does the
// scaling (core/engine/engine.js canvas.ck2SetWidthHook: height stays 1200 canvas px, scale = stage height / 1200) and
// calls back here with the new canvas width; this module spreads the layout over it:
//   * the three columns (frames x 24 / 613 / 1203, 573 wide - layoutgen.js FRAME_X / FRAME_W) share the extra width
//     equally: their content area (frame + 26 .. frame + 547) is stretched horizontally; the 24 px outer margins, the
//     16 px gaps between the columns and the 26 px frame insets stay. Every element's x and w follow that mapping;
//     y, h, fonts and symbols do not change (a symbol keeps its size and moves with its button; labels get the wider
//     box and are fitted again - engine fitLabels).
//   * small controls (⛶ / ✕ / sound / page dots: html elements narrower than 100 px) keep their size and their
//     distance to the nearer edge of their column.
//   * the canvas positions hard-coded for the expanded block / maximized panel (cockpit.css, ckmodules.css, custom.js)
//     read CSS variables set here on <html> (--ck-dw, --ck-dc, --ck-pitch, --ck-full-w, --ck-maxmfd-w, --ck-tab-l0,
//     --ck-tab-step, --ck-tg-l0, --ck-tg-step); without them the rules fall back to the 1800 px values.
// Stage of 3:2 or narrower: the engine keeps the 1800 px canvas, the original inline geometry is restored exactly and
// the variables are removed - the cockpit is as before.

import { fitLabels } from "../../core/engine/engine.js";

const BASE_W = 1800;
const COLS = [[24, 597], [613, 1186], [1203, 1776]];       // column frames (layoutgen.js FRAME_X, FRAME_W)
const STRETCH = [[50, 571], [639, 1160], [1229, 1750]];    // their content areas: these get the extra width
const SMALL = 100;                                         // html controls narrower than this keep their size
const VARS = ["--ck-dw", "--ck-dc", "--ck-pitch", "--ck-full-w", "--ck-maxmfd-w", "--ck-tab-l0", "--ck-tab-step", "--ck-tg-l0", "--ck-tg-step"];

const px = (v) => `${Math.round(v)}px`;

// x on the 1800 px canvas -> x on the wider canvas (e = extra width per column)
function mapper(e) {
    return (x) => {
        let d = 0;
        for (const [p, q] of STRETCH) d += e * Math.min(1, Math.max(0, (x - p) / (q - p)));
        return x + d;
    };
}

// the original inline left / width of a node (stored on first use, restored as the same strings)
function orig(n) {
    if (n.dataset.ckwL === undefined) {
        n.dataset.ckwL = n.style.left;
        n.dataset.ckwW = n.style.width;
    }
    return { l: n.dataset.ckwL, w: n.dataset.ckwW, x: parseFloat(n.dataset.ckwL), wd: parseFloat(n.dataset.ckwW) };
}

function restore(n) {
    if (n.dataset.ckwL === undefined) return;
    n.style.left = n.dataset.ckwL;
    n.style.width = n.dataset.ckwW;
}

// the engine's own positioned parts of an element (elements.js shell / addSymbol / addGuard)
function parts(el) {
    const out = [];
    for (const c of el.children) {
        if (c.classList.contains("ck2-face") || c.classList.contains("ck2-guard") || c.classList.contains("ck2-label")) out.push(c);
        if (c.classList.contains("ck2-face")) {
            for (const g of c.children) if (g.classList.contains("ck2-label") || g.classList.contains("ck2-sym")) out.push(g);
        }
    }
    return out.filter((n) => /px$/.test(n.style.width));
}

function placeElement(el, f) {
    const o = orig(el);
    if (!isFinite(o.x) || !isFinite(o.wd)) return;
    if (el.classList.contains("t-html") && o.wd < SMALL) {
        // small control: same size, same distance to the nearer edge of its column
        const cx = o.x + o.wd / 2;
        const col = COLS.find(([a, b]) => cx >= a && cx < b);
        let nx;
        if (!col) nx = f(cx) - o.wd / 2;
        else {
            const [a, b] = col;
            const dl = o.x - a, dr = b - (o.x + o.wd);
            nx = dl <= dr ? f(a) + dl : f(b) - dr - o.wd;
        }
        el.style.left = px(nx);
        el.style.width = o.w;
        return;
    }
    let nl = Math.round(f(o.x));
    const nr = Math.round(f(o.x + o.wd));
    if (el.classList.contains("thrpage")) {
        // a throttle-column page (layoutgen.js THRCOL_SIDE) stands beside the lever, which keeps its width: its left
        // edge keeps its distance to the column's content start, the whole extra width goes to the grid
        const s = STRETCH.find(([p, q]) => o.x >= p && o.x < q);
        if (s) nl = Math.round(f(s[0]) + (o.x - s[0]));
    }
    el.style.left = `${nl}px`;
    el.style.width = `${nr - nl}px`;
    const delta = (nr - nl) - o.wd;
    const k = (nr - nl) / o.wd;
    for (const n of parts(el)) {
        const p = orig(n);
        if (!isFinite(p.wd)) continue;
        const l = isFinite(p.x) ? p.x : 0;
        if (n.classList.contains("ck2-sym")) {
            // symbol: same size, its centre moves with the button
            n.style.left = px((l + p.wd / 2) * k - p.wd / 2);
            n.style.width = p.w;
        } else if (n.classList.contains("ck2-label")) {
            // label: the right padding stays, a label beside a symbol starts proportionally further right
            const nl2 = l <= 8 ? l : Math.round(l * k);
            n.style.left = px(nl2);
            n.style.width = px(l + p.wd + delta - nl2);
        } else {
            // face / safety cover: the full element width
            n.style.width = px(p.wd + delta);
        }
    }
}

function apply(canvas, cw) {
    const wide = cw > BASE_W + 0.01;
    const root = document.documentElement.style;
    for (const el of canvas.children) {
        if (!el.classList.contains("ck2-el")) continue;
        if (!wide) {
            restore(el);
            for (const n of parts(el)) restore(n);
            continue;
        }
        placeElement(el, mapper((cw - BASE_W) / 3));
    }
    if (!wide) {
        for (const v of VARS) root.removeProperty(v);
    } else {
        const dw = cw - BASE_W, e = dw / 3, k = (521 + e) / 521;
        const tab = 168 * k, tg = 256 * k;                    // page buttons (layoutgen.js TAB_W) / target buttons
        root.setProperty("--ck-dw", px(dw));
        root.setProperty("--ck-dc", px(e));
        root.setProperty("--ck-pitch", px(589 + e));          // column to column (expanded block: groups side by side)
        root.setProperty("--ck-full-w", px(1752 + dw));       // expanded block / maximized panel frame
        root.setProperty("--ck-maxmfd-w", px(1700 + dw));     // maximized panel screen
        // maximized panel: its page buttons in one centred row at the bottom (8 px apart, as at 1800 px)
        root.setProperty("--ck-tab-l0", px((cw - (6 * tab + 5 * 8)) / 2));
        root.setProperty("--ck-tab-step", px(tab + 8));
        root.setProperty("--ck-tg-l0", px((cw - (4 * tg + 3 * 8)) / 2));
        root.setProperty("--ck-tg-step", px(tg + 8));
    }
    // labels got a different box: fit them again (once per frame while a window is being resized)
    cancelAnimationFrame(apply.raf);
    apply.raf = requestAnimationFrame(() => fitLabels(canvas));
    window.dispatchEvent(new CustomEvent("ck-canvas-width", { detail: { width: cw } }));
}

function attach(canvas) {
    if (!canvas || canvas.ckWide || typeof canvas.ck2SetWidthHook !== "function") return;
    canvas.ckWide = true;
    canvas.ck2SetWidthHook((cw) => apply(canvas, cw));
}

export function initWideCanvas() {
    const canvas = document.querySelector(".ck2-stage > .ck2-canvas");
    attach(canvas);
    // a cockpit mounted again (new stage in the same root): hook its canvas too
    const host = canvas?.parentElement?.parentElement;
    if (host && typeof MutationObserver !== "undefined") {
        new MutationObserver(() => attach(host.querySelector(":scope > .ck2-stage > .ck2-canvas"))).observe(host, { childList: true });
    }
}
