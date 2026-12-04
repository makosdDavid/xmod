// Layout editor - the admin page's live preview of the device at its true proportions (scaled to fit). Interactive:
// its cells are tiles / slots / group areas with the same data-* as the cards, so tap-to-place and drop work on it.
// Tablet: the canvas geometry is layoutgen.js TABLET (the generator's own numbers); phone: a 412 x 915 phone.
// A narrow page (NARROW, editor.css: the admin layout stacks) shows the preview only on request: the toggle above it.
// Wider pages put it in its own resizable pane (editor/panes.js: root[data-panes] = "wide" | "mid"): pane = a header bar
// (name, scale, the fold button panes.js adds) + the host, and the canvas scales to fit the host in both directions.

import { t } from "../../../core/engine/i18n.js";
import { BLOCK_IDS, MAX_CELLS, PANEL_MFD, TABLET, THRCOL_ROW, columnOf, panelHidden, panelTabs } from "../layoutgen.js";
import { h, px } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";
import { gridCells, tileAt } from "./cards.js";
import * as M from "./model.js";

const PHONE = { w: 412, h: 915 };
export const NARROW = "(max-width: 899px)";

// ed: the editor's internal API (editor.js); main = the element whose size the preview follows
export function createPreview(ed, main) {
    const host = h("div", "cked-pvhost", { id: `cked-pv-${Math.random().toString(36).slice(2, 8)}` });
    const box = h("div", "cked-pvbox");
    host.append(box);
    // the pane (admin wide / mid): header bar + host
    const pane = h("section", "cked-pvpane", { "aria-label": `${ed.devName} preview` });
    const bar = h("div", "cked-pvbar");
    const scale = h("span", "cked-pvscale", { title: "Preview scale (the device's own pixels = 100 %)" });
    bar.append(h("span", "cked-pvtitle", { text: `${ed.devName} preview` }), scale);
    pane.append(bar, host);
    let inner = null;
    const narrow = typeof matchMedia === "function" ? matchMedia(NARROW) : { matches: false };
    // the toggle (shown on a narrow page only): Preview open / closed; closed by default
    const toggle = h("button", "x4-btn x4-btn--sm cked-pvtoggle", { type: "button", "aria-expanded": "false", "aria-controls": host.id,
        title: "Show or hide the device preview" });
    toggle.append(icon("chevron-down"), document.createTextNode(`${ed.devName} preview`));
    main.classList.add("pv-closed");
    toggle.addEventListener("click", () => {
        const open = main.classList.toggle("pv-closed") === false;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
        fit();
    });

    function render() {
        box.textContent = "";
        inner = ed.isTablet ? previewTablet() : previewPhone();
        box.append(inner);
        if (ed.cfg.mode === "map") box.append(h("div", "ckpv-mapflag", { text: "MAP ONLY while playing - this layout is used in Cockpit mode" }));
        fit();
    }

    function previewTablet() {
        const cfg = ed.cfg;
        const base = ed.base;
        const cv = h("div", "ckpv ckpv-tablet");
        Object.assign(cv.style, { width: `${TABLET.w}px`, height: `${TABLET.h}px` });
        const shown = { frame: 1, mfd: 1, mfdbutton: 1, button: 1, lamp: 1 };
        const mfdCol = Object.fromEntries(BLOCK_IDS.map((b) => [PANEL_MFD[b], b]));
        for (const e of base?.elements || []) {
            if (e.gen || !shown[e.type] || / bframe /.test(` ${e.class || ""} `)) continue;
            if (cfg.columns[columnOf(e)] === "throttle") continue;              // replaced by the throttle column
            if (panelHidden(e, cfg.panels)) continue;                           // replaced by the column's own tabs
            const fix = h("div", `ckpv-fix t-${e.type}`);
            px(fix, e.x, e.y, e.w, e.h);
            if (e.type === "mfd") {
                const list = cfg.panels[mfdCol[e.id]] || [];
                fix.textContent = list.length ? ed.panelName(list[0]) : "MFD";
                if (list.length > 1) fix.append(h("small", "", { text: `${list.length} pages` }));
            } else if (e.type !== "frame") fix.textContent = e.label ? t(e.label) : e.text ? t(e.text) : e.id.replace(/^b_mfd\d_|^lp_/, "");
            cv.append(fix);
            if (e.type === "mfd" && cfg.columns[mfdCol[e.id]] !== "throttle") {
                for (const tb of panelTabs(mfdCol[e.id], cfg.panels, e, base)) {
                    const tab = h("div", "ckpv-fix t-mfdbutton", { text: ed.panelName(tb.page) });
                    px(tab, tb.x, tb.y, tb.w, tb.h);
                    cv.append(tab);
                }
            }
        }
        if (!base) cv.append(Object.assign(h("div", "ckpv-fixnote", { text: "Info panels (fixed)" }), { style: "left:24px;top:24px;width:1752px;height:806px" }));
        for (const b of BLOCK_IDS) {
            if (cfg.columns[b] === "throttle") {                                 // one frame over the whole column
                const frame = h("div", "ckpv-frame");
                px(frame, TABLET.frameX[b], 24, TABLET.frameW, 1152);
                const thr = h("div", "ckpv-thr ckpv-thrcol");
                px(thr, TABLET.frameX[b] + 26, 50, 521, 1100);
                const lever = h("div", "ckpv-tlever");
                lever.append(h("div", "ckpv-lever"), h("div", "ckpv-tcal", { text: "CAL" }));
                const side = h("div", "ckpv-tside");
                // the page shown (view.t; the dots on the tablet = these page buttons here)
                const pages = cfg.thrcol.groups;
                const pi = Math.min(ed.view.t || 0, pages.length - 1);
                const cap = h("div", "ckpv-tcap", { text: pages[pi].name ? t(pages[pi].name) : "Throttle" });
                if (pages.length > 1) {
                    const pgs = h("span", "ckpv-tpgs");
                    pages.forEach((_, k) => {
                        const d = h("button", "ckpv-pg" + (k === pi ? " is-on" : ""), { type: "button", text: String(k + 1), title: `Show page ${k + 1}`, "data-pvg": `t:${k}` });
                        d.addEventListener("click", () => ed.showGroup("t", k));
                        pgs.append(d);
                    });
                    cap.append(pgs);
                }
                const grid = h("div", "ckpv-pgrid ckpv-tgrid", { "data-gtarget": "", "data-b": "t", "data-gi": pi });
                gridCells(ed, grid, M.gridAt(ed.ctx, cfg, "t", pi), "t", pi, { row: `${THRCOL_ROW}px` });
                side.append(cap, grid);
                thr.append(lever, side);
                cv.append(frame, thr);
                continue;
            }
            const frame = h("div", "ckpv-frame");
            px(frame, TABLET.frameX[b], TABLET.frameY, TABLET.frameW, TABLET.frameH);
            cv.append(frame);
            const blk = cfg.blocks[b];
            const x0 = TABLET.frameX[b] + 26;
            if (blk.kind === "throttle") {
                const top = b === "c" ? TABLET.rowY[0] : TABLET.head;
                const thr = h("div", "ckpv-thr");
                px(thr, x0, top, 521, TABLET.bottom - top);
                thr.append(h("div", "ckpv-lever"), h("div", "ckpv-thrside", { text: "THROTTLE\nCAL\nFull ahead\nStop\nFull back" }));
                cv.append(thr);
                continue;
            }
            const gi = Math.min(ed.view[b], blk.groups.length - 1);
            const g = blk.groups[gi];
            const area = h("div", "ckpv-area", { "data-gtarget": "", "data-b": b, "data-gi": gi });
            px(area, x0, TABLET.head, 521, TABLET.bottom - TABLET.head);
            const headRow = h("div", "ckpv-head");
            if (blk.groups.length > 1) {
                blk.groups.forEach((_, k) => {
                    const d = h("button", "ckpv-pg" + (k === gi ? " is-on" : ""), { type: "button", text: String(k + 1), title: `Show group ${k + 1}`, "data-pvg": `${b}:${k}` });
                    d.addEventListener("click", () => ed.showGroup(b, k));
                    headRow.append(d);
                });
            }
            if (b !== "c" && g.name) headRow.append(h("span", "ckpv-cap", { text: t(g.name) }));
            if (b === "c") headRow.classList.add("is-c");
            area.append(headRow);
            const arr = M.toCells(g.cells, ed.index);
            const r2comp = arr.slice(4).some((v) => v && v !== "cont" && v.span === 2);
            if (g.row2 && !r2comp) area.append(Object.assign(h("div", "ckpv-cap ckpv-row2", { text: t(g.row2) }), { style: `top:${TABLET.row2Y - TABLET.head}px` }));
            for (let c = 0; c < MAX_CELLS; c++) {
                const v = arr[c];
                if (v === "cont") continue;
                const col = c % 4, row = Math.floor(c / 4);
                const span = v ? v.span : 1;
                const w = TABLET.cellX[col + span - 1] + TABLET.cellW - TABLET.cellX[col];
                let el;
                if (v) {
                    const it = ed.index.get(v.id);
                    el = tileAt(ed, it, b, gi, c);
                    if (span === 2 && row === 1 && it.caption) {
                        area.append(Object.assign(h("div", "ckpv-cap ckpv-row2", { text: t(it.caption) }), { style: `top:${TABLET.row2Y - TABLET.head}px;left:${TABLET.cellX[col]}px` }));
                    }
                } else el = h("div", "cked-slot", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": c });
                px(el, TABLET.cellX[col], TABLET.rowY[row] - TABLET.head, w, TABLET.rowH);
                area.append(el);
            }
            cv.append(area);
        }
        return cv;
    }

    function previewPhone() {
        const cfg = ed.cfg;
        const cur = ed.page();
        const ph = h("div", "ckpv ckpv-phone");
        Object.assign(ph.style, { width: `${PHONE.w}px`, height: `${PHONE.h}px` });
        const st = h("div", "ckpv-pstatus");
        st.append(h("span", "ckpv-dot"), h("span", "", { text: "X4 online" }), h("span", "ckpv-sp"), h("span", "ckpv-cal", { text: "CAL" }));
        const page = M.pageOf(ed.ctx, cfg);
        const thr = h("div", "ckpv-pthr");
        thr.append(h("div", "ckpv-pscale", { text: "+MAX\n\n0\n\n−MAX" }), h("div", "ckpv-lever"), h("div", "ckpv-pspeed", { text: "max" }));
        if (!page.lever) ph.classList.add("no-lever");
        const panel = h("div", "ckpv-ppanel" + (page.panel ? " has-panel" : ""));
        if (page.panel) panel.append(h("div", "ckpv-pmfd", { text: ed.panelName(page.panel) }));
        // the page's cell grid (portrait: 4 unit columns; a lever page shows 2-unit cells)
        const grid = h("div", "ckpv-pgrid", { "data-gtarget": "", "data-b": "p", "data-gi": 0 });
        panel.append(gridCells(ed, grid, M.gridAt(ed.ctx, cfg, "p", 0), "p", 0, { row: "minmax(64px, 1fr)" }));
        if (cfg.pages.length > 1) {                                   // page dots, as on the phone
            const dots = h("div", "ckpv-pdots");
            cfg.pages.forEach((_, i) => {
                const d = h("button", "ckpv-pdot" + (i === cur ? " is-on" : ""), { type: "button", title: `Show page ${i + 1}`, "data-i": i });
                d.addEventListener("click", () => ed.showPageTab(i));
                dots.append(d);
            });
            panel.append(dots);
        }
        ph.append(st);
        if (page.lever) ph.append(thr);
        ph.append(panel);
        return ph;
    }

    function fit() {
        if (!inner) return;
        const W = ed.isTablet ? TABLET.w : PHONE.w, H = ed.isTablet ? TABLET.h : PHONE.h;
        const panes = main.closest(".cked")?.dataset.panes;
        if (panes === "wide" || panes === "mid") {                    // its own pane: the host's size is the pane's (CSS)
            host.style.width = "";
            host.style.height = "";
            const cw = host.clientWidth, ch = host.clientHeight;
            if (!cw || !ch) return;                                    // folded / not laid out
            const k = Math.max(0.05, Math.min((cw - 16) / W, (ch - 16) / H));
            box.style.width = `${Math.floor(W * k)}px`;
            box.style.height = `${Math.floor(H * k)}px`;
            inner.style.transform = `scale(${k})`;
            scale.textContent = `${Math.round(k * 100)} %`;
            return;
        }
        const mr = main.getBoundingClientRect();
        if (narrow.matches) {                                          // stacked: the preview's own height, full width
            host.style.width = "";
            host.style.height = `${Math.round(Math.max(140, ed.isTablet ? Math.min(mr.width * H / W, mr.height * 0.5) : mr.height * 0.55))}px`;
        } else if (ed.isTablet) { host.style.width = ""; host.style.height = `${Math.max(160, Math.min(mr.height * 0.56, mr.width * H / W))}px`; }
        else { host.style.height = ""; host.style.width = `${Math.max(140, Math.min(mr.width * 0.5, mr.height * W / H))}px`; }
        const hr = host.getBoundingClientRect();
        const k = Math.min(hr.width / W, hr.height / H) || 0.1;
        box.style.width = `${W * k}px`;
        box.style.height = `${H * k}px`;
        inner.style.transform = `scale(${k})`;
    }

    let ro = null;
    if (typeof ResizeObserver === "function") {
        ro = new ResizeObserver(() => fit());
        ro.observe(main);
        ro.observe(host);
    }

    const onNarrow = () => fit();
    narrow.addEventListener?.("change", onNarrow);

    return { host, pane, bar, toggle, render, fit, destroy() { ro?.disconnect(); narrow.removeEventListener?.("change", onNarrow); } };
}
