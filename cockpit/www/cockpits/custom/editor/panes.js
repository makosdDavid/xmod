// Layout editor - the admin page's resizable panes (variant "admin" only; the device editors never load this).
//
//   wide  (window >= WIDE px; the phone layout from NARROW_MAX + 1 up):  Palette | Layout | Preview  (two vertical splitters)
//   mid   (tablet, window NARROW_MAX + 1 .. WIDE - 1):                   Palette | [Preview above Layout] (vertical + horizontal)
//   narrow (window <= NARROW_MAX, editor.css / preview.js NARROW):      today's stacked layout + the preview toggle, no splitters
//
// The mode is root[data-panes]; the sizes are CSS variables on root (--pal-w, --pv-w, --pv-h, px), editor.css places the
// panes with them. A splitter (role="separator", focusable): pointer drag (mouse / touch / pen, pointer capture, live,
// applied once per animation frame), arrow keys +-16 px, Home / End = min / max, Enter or double-click = that pane's
// default. The preview pane's header has a collapse button (the pane folds to a rail / its header bar, its room goes to
// the layout). Sizes are stored per device as fractions of the window (palette, preview width) / of the layout side
// (preview height) in localStorage (every access guarded: the page works without storage) and clamped to the limits
// on every window resize, so no pane can disappear.

import { h, btn } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";

export const NARROW_MAX = 899;
export const WIDE = 1600;
const SPLIT = 12;                 // the splitters' width / height in the flow (= the gap between the panes)
const STEP = 16;                  // arrow-key step
const PAL_MIN = 200, PAL_MAX_F = 0.45;
const PV_MIN = 240, PVH_MIN = 120;
const CARDS_MIN_H = 160;          // mid: the layout under the preview keeps at least this height
const RAIL = 40;                  // wide + collapsed: the preview's rail
const LAY_TARGET = { phone: 820 }; // phone default: the layout pane's width (its cards are phone width)

const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* no storage: the sizes last until reload */ } },
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// o: { root, body, pal, main, cards, preview (preview.js: pane, bar, fit), key (storage id), isTablet }
export function createPanes(o) {
    const { root, body, pal, main, cards, preview } = o;
    const KEY = `ckadmin.panes.${o.key}`;
    const layMin = o.isTablet ? 480 : 360;
    let st = { ...(store.get(KEY) || {}) };       // { pal, pv, pvh: fractions, off: bool }
    const uid = Math.random().toString(36).slice(2, 8);
    if (!pal.id) pal.id = `cked-pal-${uid}`;
    if (!cards.id) cards.id = `cked-cards-${uid}`;
    if (!preview.pane.id) preview.pane.id = `cked-pvpane-${uid}`;

    const mkSplit = (which, label, controls) => {
        const s = h("div", `cked-split cked-split-${which}`, { role: "separator", tabindex: "0", "aria-label": label, "aria-controls": controls,
            title: "Drag to resize · double-click: default size" });
        return s;
    };
    const sPal = mkSplit("pal", "Resize the palette", pal.id);
    const sPv = mkSplit("pv", "Resize the preview", preview.pane.id);
    body.insertBefore(sPal, main);
    main.insertBefore(sPv, cards);

    const bFold = btn({ icon: "chevron-right", size: "sm", variant: "ghost", cls: "cked-pvfold", title: "Hide the preview" });
    preview.bar.append(bFold);

    let mode = "";
    let cur = { pal: 0, pv: 0, pvh: 0 };          // the applied px sizes
    const W = () => window.innerWidth || document.documentElement.clientWidth;
    const bodyW = () => { const cs = getComputedStyle(body); return body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
    const mainH = () => main.clientHeight;
    const pvOn = () => !st.off;

    function modeNow() {
        const w = W();
        if (w <= NARROW_MAX) return "narrow";
        return !o.isTablet || w >= WIDE ? "wide" : "mid";
    }

    // ------------------------------------------------------------ limits + defaults (px)
    function limits() {
        const bw = bodyW(), w = W();
        const pvRoom = mode === "wide" ? (pvOn() ? SPLIT + PV_MIN : RAIL) : 0;
        const pal = [PAL_MIN, Math.max(PAL_MIN, Math.min(w * PAL_MAX_F, bw - SPLIT - layMin - pvRoom))];
        const pv = [PV_MIN, Math.max(PV_MIN, bw - cur.pal - 2 * SPLIT - layMin)];
        const mh = mainH();
        const pvh = [PVH_MIN, Math.max(PVH_MIN, mh - SPLIT - CARDS_MIN_H)];
        return { pal, pv, pvh };
    }
    const barH = () => preview.bar.offsetHeight || 36;
    function defaults() {
        const w = W(), bw = bodyW();
        if (o.isTablet) return { pal: Math.max(280, w * 0.2), pv: w * 0.34, pvh: mainH() * 0.45 };
        // phone: the preview as wide as the phone frame at the pane's height, the layout ~LAY_TARGET, the palette the rest
        const pv = Math.max(PV_MIN, (mainH() - barH() - 18) * 412 / 915 + 18);
        const p = Math.max(280, Math.min(w * PAL_MAX_F, bw - 2 * SPLIT - pv - LAY_TARGET.phone));
        return { pal: p, pv, pvh: mainH() * 0.45 };
    }

    // ------------------------------------------------------------ apply
    function apply() {
        if (!root.isConnected) return;                // not in the page yet: editor.show() applies
        const m = modeNow();
        if (m !== mode) { mode = m; root.dataset.panes = m; }
        root.classList.toggle("pv-off", mode !== "narrow" && !pvOn());
        if (mode === "narrow") {
            for (const p of ["--pal-w", "--pv-w", "--pv-h"]) root.style.removeProperty(p);
            preview.fit();
            return;
        }
        const d = defaults(), w = W(), mh = mainH() || 1;
        cur.pal = st.pal ? st.pal * w : d.pal;
        let L = limits();
        cur.pal = Math.round(clamp(cur.pal, L.pal[0], L.pal[1]));
        root.style.setProperty("--pal-w", `${cur.pal}px`);
        L = limits();
        cur.pv = Math.round(clamp(st.pv ? st.pv * w : d.pv, L.pv[0], L.pv[1]));
        cur.pvh = Math.round(clamp(st.pvh ? st.pvh * mh : d.pvh, L.pvh[0], L.pvh[1]));
        root.style.setProperty("--pv-w", `${cur.pv}px`);
        root.style.setProperty("--pv-h", `${cur.pvh}px`);
        aria();
        preview.fit();
    }

    function aria() {
        const L = limits();
        const pvAxis = mode === "mid" ? "h" : "v";
        sPal.setAttribute("aria-orientation", "vertical");
        sPv.setAttribute("aria-orientation", pvAxis === "h" ? "horizontal" : "vertical");
        sPv.classList.toggle("is-h", pvAxis === "h");
        sPal.classList.remove("is-h");
        const set = (s, v, [lo, hi], text) => {
            s.setAttribute("aria-valuenow", String(v));
            s.setAttribute("aria-valuemin", String(Math.round(lo)));
            s.setAttribute("aria-valuemax", String(Math.round(hi)));
            s.setAttribute("aria-valuetext", text);
        };
        set(sPal, cur.pal, L.pal, `Palette ${cur.pal} px wide`);
        if (pvAxis === "h") set(sPv, cur.pvh, L.pvh, `Preview ${cur.pvh} px high`);
        else set(sPv, cur.pv, L.pv, `Preview ${cur.pv} px wide`);
        // the fold button: points where the pane goes
        const off = !pvOn();
        const name = off ? (mode === "mid" ? "chevron-down" : "chevron-left") : (mode === "mid" ? "chevron-up" : "chevron-right");
        if (bFold.dataset.ic !== name) {
            bFold.dataset.ic = name;
            bFold.textContent = "";
            bFold.append(icon(name));
        }
        const t = off ? "Show the preview" : "Hide the preview";
        bFold.title = t;
        bFold.setAttribute("aria-label", t);
        bFold.setAttribute("aria-expanded", off ? "false" : "true");
        bFold.setAttribute("aria-controls", preview.host.id);
    }

    // a size from a splitter (px) -> stored fraction; applied at once
    function setSize(which, px) {
        const L = limits();
        if (which === "pal") st.pal = clamp(px, L.pal[0], L.pal[1]) / W();
        else if (mode === "mid") st.pvh = clamp(px, L.pvh[0], L.pvh[1]) / (mainH() || 1);
        else st.pv = clamp(px, L.pv[0], L.pv[1]) / W();
        apply();
    }
    const save = () => store.set(KEY, st);
    function reset(which) {
        if (which === "pal") delete st.pal;
        else if (mode === "mid") delete st.pvh;
        else delete st.pv;
        save();
        apply();
    }
    const sizeOf = (which) => (which === "pal" ? cur.pal : mode === "mid" ? cur.pvh : cur.pv);
    // splitter movement d (px, right / down positive) -> the controlled pane's new size
    const sizeFor = (which, start, d) => (which === "pal" ? start + d : mode === "mid" ? start + d : start - d);

    // ------------------------------------------------------------ pointer drag (live, once per frame)
    let drag = null, raf = 0;
    function wire(s, which) {
        s.addEventListener("pointerdown", (e) => {
            if (e.button > 0 || drag || mode === "narrow") return;
            e.preventDefault();
            e.stopPropagation();
            try { s.setPointerCapture(e.pointerId); } catch { /* old browser: window listeners still follow */ }
            const vert = !(which === "pv" && mode === "mid");
            drag = { s, which, id: e.pointerId, p0: vert ? e.clientX : e.clientY, start: sizeOf(which), vert, d: 0 };
            s.classList.add("is-drag");
            root.classList.add("is-resizing", vert ? "resize-v" : "resize-h");
            s.focus({ preventScroll: true });
        });
        s.addEventListener("dblclick", (e) => { e.preventDefault(); reset(which); });
        s.addEventListener("keydown", (e) => {
            if (mode === "narrow") return;
            const vert = !(which === "pv" && mode === "mid");
            const L = limits();
            const lim = which === "pal" ? L.pal : vert ? L.pv : L.pvh;
            let size = null;
            if ((vert && e.key === "ArrowLeft") || (!vert && e.key === "ArrowUp")) size = sizeFor(which, sizeOf(which), -STEP);
            else if ((vert && e.key === "ArrowRight") || (!vert && e.key === "ArrowDown")) size = sizeFor(which, sizeOf(which), STEP);
            else if (e.key === "Home") size = lim[0];
            else if (e.key === "End") size = lim[1];
            else if (e.key === "Enter") { e.preventDefault(); reset(which); return; }
            if (size === null) return;
            e.preventDefault();
            e.stopPropagation();
            setSize(which, size);
            save();
        });
    }
    wire(sPal, "pal");
    wire(sPv, "pv");
    const onMove = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        drag.d = (drag.vert ? e.clientX : e.clientY) - drag.p0;
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (drag) setSize(drag.which, sizeFor(drag.which, drag.start, drag.d)); });
    };
    const onUp = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        cancelAnimationFrame(raf);
        raf = 0;
        if (e.type === "pointerup") setSize(drag.which, sizeFor(drag.which, drag.start, drag.d));
        else apply();
        drag.s.classList.remove("is-drag");
        try { drag.s.releasePointerCapture(drag.id); } catch { /* already released */ }
        root.classList.remove("is-resizing", "resize-v", "resize-h");
        drag = null;
        save();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);

    // ------------------------------------------------------------ fold the preview
    bFold.addEventListener("click", () => {
        st.off = !st.off;
        if (!st.off) delete st.off;
        save();
        apply();
        if (!st.off) preview.fit();
    });

    // ------------------------------------------------------------ window resize: clamp (stored fractions stay)
    let rraf = 0;
    const onResize = () => { if (!rraf) rraf = requestAnimationFrame(() => { rraf = 0; if (!drag) apply(); }); };
    window.addEventListener("resize", onResize);
    // the layout pane's width: narrow columns put the column switch on its own row (editor.css .lay-tight)
    let ro = null;
    if (typeof ResizeObserver === "function") {
        ro = new ResizeObserver(() => root.classList.toggle("lay-tight", o.isTablet && mode !== "narrow" && cards.clientWidth > 0 && cards.clientWidth < 1000));
        ro.observe(cards);
    }

    apply();
    return {
        apply,
        get mode() { return mode; },
        get sizes() { return { ...cur, off: !!st.off }; },
        destroy() {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            window.removeEventListener("resize", onResize);
            cancelAnimationFrame(raf);
            cancelAnimationFrame(rraf);
            ro?.disconnect();
        },
    };
}
