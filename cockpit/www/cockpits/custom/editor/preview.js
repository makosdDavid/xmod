// Layout editor - the admin page's live preview of the device at its true proportions (scaled to fit). Interactive:
// its cells are tiles / slots / group areas with the same data-* as the cards, so tap-to-place and drop work on it.
// Tablet: the canvas geometry is layoutgen.js TABLET (the generator's own numbers); phone: a 412 x 915 phone.
// A narrow page (NARROW, editor.css: the admin layout stacks) shows the preview only on request: the toggle above it.

import { t } from "../../../core/engine/i18n.js";
import { BLOCK_IDS, MAX_CELLS, PANEL_MFD, TABLET, columnOf, listFlow, panelHidden, panelTabs, thrcolFreeRows } from "../layoutgen.js";
import { h, px } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";
import { tileAt } from "./cards.js";
import * as M from "./model.js";

const PHONE = { w: 412, h: 915 };
export const NARROW = "(max-width: 899px)";

// ed: the editor's internal API (editor.js); main = the element whose size the preview follows
export function createPreview(ed, main) {
    const host = h("div", "cked-pvhost", { id: `cked-pv-${Math.random().toString(36).slice(2, 8)}` });
    const box = h("div", "cked-pvbox");
    host.append(box);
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
                const grid = previewGrid(cfg.thrcol.groups, "t");
                grid.classList.add("ckpv-tgrid");
                side.append(h("div", "ckpv-tcap", { text: "Throttle" }), grid);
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
                    const d = h("button", "ckpv-pg" + (k === gi ? " is-on" : ""), { type: "button", text: String(k + 1), title: `Show group ${k + 1}` });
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

    // a 2-column list grid (phone page / tablet throttle column): layoutgen.js listFlow, as on the device
    function previewGrid(groups, b) {
        const grid = h("div", "ckpv-pgrid");
        const rows = [];
        const row = b === "t" ? "120px" : "minmax(64px, 1fr)";
        const hole = (gi, pos) => h("div", "cked-slot cked-phole", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": pos, title: "Empty cell" });
        for (const f of listFlow(groups, ed.index)) {
            if (f.k === "head") {
                grid.append(h("div", "ckpv-phead", { text: t(f.g.name), "data-gtarget": "", "data-b": b, "data-gi": f.gi }));
                rows.push(b === "t" ? "40px" : "auto");
                continue;
            }
            if (f.k === "hole") { grid.append(hole(f.gi, f.pos)); continue; }   // the empty cell before a full-width button / at a group's end
            const tile = tileAt(ed, f.item, b, f.gi, f.pos);
            if (f.wide) tile.classList.add("is-wide");
            if (f.row0) {
                rows.push(row);
                if (!f.wide) tile.style.gridColumnStart = "1";
            }
            grid.append(tile);
        }
        if (b === "t") {                                              // the free cells down to the bottom of the column
            const gi = groups.length - 1;
            const free = thrcolFreeRows(groups, ed.index);
            for (let k = 0; k < free * 2; k++) {
                const slot = hole(gi, groups[gi].items.length);
                if (k % 2 === 0) { rows.push(row); slot.style.gridColumnStart = "1"; }
                grid.append(slot);
            }
        }
        grid.style.gridTemplateRows = rows.join(" ") || row;
        return grid;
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
        panel.append(previewGrid(page.groups, "p"));
        if (cfg.pages.length > 1) {                                   // page dots, as on the phone
            const dots = h("div", "ckpv-pdots");
            cfg.pages.forEach((_, i) => {
                const d = h("button", "ckpv-pdot" + (i === cur ? " is-on" : ""), { type: "button", title: `Show page ${i + 1}` });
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
    }

    const onNarrow = () => fit();
    narrow.addEventListener?.("change", onNarrow);

    return { host, toggle, render, fit, destroy() { ro?.disconnect(); narrow.removeEventListener?.("change", onNarrow); } };
}
