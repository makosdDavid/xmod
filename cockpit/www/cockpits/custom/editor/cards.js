// Layout editor - the layout side: tablet columns (column kind, info-panel pages, bottom block kind, group cards,
// throttle column grid) or the phone's page bar + the shown page's group cards. Rendered with keyed partial updates
// (dom.js sync): a card / header whose data did not change is kept as it is, so focus and scroll inside it survive a
// commit. Handlers read the live config (ed.cfg) at event time; everything a part shows is in its sig.

import { t } from "../../../core/engine/i18n.js";
import { BLOCK_IDS, BLOCK_NAMES, MAX_CELLS, MAX_PHONE_ITEMS, MAX_PHONE_PAGES, PHONE_PANELS, PANEL_PAGES, MAX_PANEL_PAGES,
    DEFAULT_PANELS, listFlow, THRCOL_H, THRCOL_MAX_ROWS, thrcolHeight, thrcolFreeRows } from "../layoutgen.js";
import { h, btn, seg, tileContent, sync } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";
import * as M from "./model.js";

// a placed button (data-k="item": pick / drag / drop target), also used by the admin preview
export function tileAt(ed, item, b, gi, pos) {
    const tile = h("div", "x4-tile cked-tile cked-gtile", { "data-k": "item", "data-b": b, "data-gi": gi, "data-pos": pos, "data-id": item.id });
    tileContent(tile, item, ed.isTablet);
    return tile;
}

// ed: the editor's internal API (editor.js): cfg, index, isTablet, admin, devName, view, page, ctx, tv (texts version),
// commit, say, pushUndo, refreshTools, renderPreview, moveGroup, deleteGroup, addGroup, showPageTab, addPage, deletePage,
// panelName, nameOf
export function createCards(ed) {
    const el = h("div", "cked-cards cked-scroll", { "data-sk": "cards" });
    const isList = (b) => M.isList(ed.ctx, b);
    const J = (o) => JSON.stringify(o);

    // ------------------------------------------------------------ a group card
    // everything a card shows besides its group (thrcol: the free cells it offers)
    const cardExtra = (b, gi, count) => (b === "t" ? [thrcolFreeRows(ed.cfg.thrcol.groups, ed.index), gi === count - 1] : 0);
    const cardSig = (b, g, gi, count) => J([g, gi, count, cardExtra(b, gi, count), ed.tv()]);

    function cellsGrid(b, g, gi) {
        const grid = h("div", isList(b) ? "cked-pgrid" : "cked-grid");
        if (!isList(b)) {
            const arr = M.toCells(g.cells, ed.index);
            for (let c = 0; c < MAX_CELLS; c++) {
                const v = arr[c];
                if (v === "cont") continue;
                let cell;
                if (v) {
                    cell = tileAt(ed, ed.index.get(v.id), b, gi, c);
                    cell.style.gridColumn = `${(c % 4) + 1} / span ${v.span}`;
                } else {
                    cell = h("div", "cked-slot", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": c, title: "Empty cell" });
                    cell.style.gridColumn = String((c % 4) + 1);
                }
                cell.style.gridRow = String(Math.floor(c / 4) + 1);
                grid.append(cell);
            }
            return grid;
        }
        // The 2-column flow of the phone page (layoutgen.js listFlow): a wide button starts a new row, so a half row
        // before it (or at the end) is a real empty CELL - shown as a slot you can tap / drop on (data-pos = list index
        // to insert at).
        const hole = (pos) => h("div", "cked-slot cked-phole", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": pos, title: "Empty cell" });
        const newRow = () => {
            const s = h("div", "cked-slot cked-pslot", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": g.items.length });
            if (g.items.length) s.append(icon("plus"), h("span", "", { text: "new row" }));
            else s.textContent = "Empty group - pick a button, then tap here";
            return s;
        };
        const flowOf = listFlow([{ name: "", items: g.items }], ed.index);
        const endHole = flowOf.length && flowOf[flowOf.length - 1].k === "hole" && flowOf[flowOf.length - 1].pos === g.items.length;
        for (const f of flowOf) {
            if (f.k === "hole") { if (f.pos < g.items.length) grid.append(hole(f.pos)); continue; }
            const tile = tileAt(ed, f.item, b, gi, f.pos);
            if (f.wide) tile.classList.add("is-wide");
            if (!f.item.spacer && f.item.span !== 2) {
                // width toggle right on the tile: full width <-> half width
                const wb = btn({ icon: f.wide ? "width-half" : "width-full", size: "xs", cls: "cked-wbtn x4-hit", fk: `w:${b}:${gi}:${f.pos}`,
                    title: f.wide ? "Half width (frees the cell beside it)" : "Full width" });
                const pos = f.pos, id = f.e.id, wide = f.wide;
                wb.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    ed.commit((d) => M.toggleWide(ed.ctx, d, b, gi, pos), wide ? `${ed.nameOf(id)}: half width` : `${ed.nameOf(id)}: full width`);
                });
                tile.append(wb);
            }
            grid.append(tile);
        }
        if (b === "t") {
            // throttle column: the free cells up to the column's height (the last group shows all of them)
            const free = thrcolFreeRows(ed.cfg.thrcol.groups, ed.index);
            const last = gi === ed.cfg.thrcol.groups.length - 1;
            if (endHole) grid.append(hole(g.items.length));
            if (last) for (let k = 0; k < free * 2; k++) grid.append(hole(g.items.length));
            else if (free > 0) grid.append(newRow());
            return grid;
        }
        if (endHole && g.items.length < MAX_PHONE_ITEMS) grid.append(hole(g.items.length));
        else if (g.items.length < MAX_PHONE_ITEMS) grid.append(newRow());
        return grid;
    }

    function groupCard(b, g, gi, count) {
        const key = `${b}:${gi}`;
        const card = h("div", "cked-group" + (ed.admin && !isList(b) && ed.view[b] === gi ? " is-view" : ""), { "data-gtarget": "", "data-b": b, "data-gi": gi });
        const head = h("div", "cked-ghead");
        const grip = h("div", "cked-grip", { "data-k": "group", "data-b": b, "data-gi": gi, role: "button",
            title: "Tap, then tap another group's grip = swap · drag = reorder" });
        grip.append(icon("grip", { cls: "cked-dots" }), h("span", "cked-gnum", { text: String(gi + 1) }));
        const name = h("input", "x4-field cked-gname", {
            type: "text", maxlength: 60, "aria-label": "Group name", enterkeyhint: "done", "data-fk": `name:${key}`,
            placeholder: ed.isTablet && b === "c" ? "Name (editor only)" : "Group name",
        });
        name.value = t(g.name || "");
        // typing is one undo step per focus; the card keeps its element (its sig follows the typed name)
        const live = () => M.groupsIn(ed.ctx, ed.cfg, b)[gi];
        const typed = () => { card.dataset.rs = cardSig(b, live(), gi, count); ed.refreshTools(); if (ed.admin) ed.renderPreview(); };
        let snap = false;
        name.addEventListener("focus", () => { snap = false; });
        name.addEventListener("input", () => {
            if (!snap) { ed.pushUndo(); snap = true; }
            live().name = name.value;
            typed();
        });
        name.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
        const up = btn({ icon: "chevron-up", size: "sm", title: "Move up", fk: `up:${key}` });
        const down = btn({ icon: "chevron-down", size: "sm", title: "Move down", fk: `down:${key}` });
        const del = btn({ icon: "close", size: "sm", variant: "danger", title: "Delete group", fk: `del:${key}` });
        up.disabled = gi === 0;
        down.disabled = gi === count - 1;
        up.addEventListener("click", () => ed.moveGroup({ b, gi }, b, gi - 1));
        down.addEventListener("click", () => ed.moveGroup({ b, gi }, b, gi + 2));
        del.addEventListener("click", () => ed.deleteGroup(b, gi));
        head.append(grip, name, up, down, del);
        card.append(head, cellsGrid(b, g, gi));
        if (!isList(b)) {
            const row2 = h("input", "x4-field cked-row2", { type: "text", maxlength: 60, placeholder: "Caption over row 2 (optional)",
                "aria-label": "Caption over row 2", "data-fk": `row2:${key}` });
            row2.value = t(g.row2 || "");
            let snap2 = false;
            row2.addEventListener("focus", () => { snap2 = false; });
            row2.addEventListener("input", () => {
                if (!snap2) { ed.pushUndo(); snap2 = true; }
                live().row2 = row2.value;
                typed();
            });
            card.append(row2);
        }
        if (ed.admin && !isList(b)) card.addEventListener("pointerdown", () => { if (ed.view[b] !== gi) ed.showGroup(b, gi); });
        return card;
    }

    // the group cards of block / column / page b + "Group"
    function groupItems(b, groups, addTitle) {
        const page = isList(b) && b !== "t" ? `p${ed.page()}:` : "";
        const items = groups.map((g, gi) => ({
            key: `g:${page}${b}:${gi}`, sig: cardSig(b, g, gi, groups.length), make: () => groupCard(b, g, gi, groups.length),
        }));
        items.push({ key: `add:${b}`, sig: addTitle, make: () => {
            const add = btn({ icon: "plus", text: "Group", cls: "cked-add", title: addTitle, fk: `add:${b}` });
            add.addEventListener("click", () => ed.addGroup(b));
            return add;
        } });
        return items;
    }

    // ------------------------------------------------------------ tablet: a column
    function colHead(b) {
        const ch = h("div", "cked-bhead cked-colhead");
        ch.append(h("span", "cked-bname", { text: `${BLOCK_NAMES[b]} column` }),
            seg([["panel", "Info panel"], ["throttle", "Throttle lever"]], ed.cfg.columns[b], (v) => {
                const cfg = ed.cfg;
                const lostBlock = v === "throttle" && BLOCK_IDS.some((o) => cfg.blocks[o].kind === "throttle");
                ed.commit((d) => M.setColumn(d, cfg, b, v),
                    v === "throttle" ? `${BLOCK_NAMES[b]} column: throttle lever${lostBlock ? " (the throttle block is back to buttons - one lever only)" : ""}` : `${BLOCK_NAMES[b]} column: info panel`);
            }, "x4-seg--xs cked-kind", `col:${b}`));
        return ch;
    }

    function blockHead(b) {
        const bh = h("div", "cked-bhead");
        bh.append(h("span", "cked-bname", { text: `${BLOCK_NAMES[b]} block` }),
            seg([["buttons", "Buttons"], ["throttle", "Throttle"]], ed.cfg.blocks[b].kind, (v) => {
                const cfg = ed.cfg;
                const lostCol = v === "throttle" && BLOCK_IDS.some((o) => cfg.columns[o] === "throttle");
                ed.commit((d) => M.setBlockKind(d, cfg, b, v),
                    v === "throttle" ? `${BLOCK_NAMES[b]} block: throttle module${lostCol ? " (the throttle column is back to its info panel - one lever only)" : ""}` : `${BLOCK_NAMES[b]} block: buttons`);
            }, "x4-seg--xs cked-kind", `kind:${b}`));
        return bh;
    }

    function thrInfo(text, cls) {
        const th = h("div", `cked-thrinfo${cls ? ` ${cls}` : ""}`);
        th.append(h("div", "cked-thrbar"), h("div", "cked-thrtext", { text }));
        return th;
    }

    // the info panel's page list: chips in order (first = start page), add, back to the original pages
    function panelRow(b) {
        const cfg = ed.cfg;
        const row = h("div", "cked-panels", { title: "Pages of this info panel - the first is shown at start; one page = no tab buttons" });
        const list = cfg.panels[b];
        const isDef = M.isDefaultPanel(list, b);
        const lbl = h("span", "cked-plbl", { text: "Info panel" });
        if (!isDef) lbl.append(icon("dot", { cls: "cked-changed", label: "changed" }));
        row.append(lbl);
        const chips = h("div", "cked-pchips", { role: "list", "aria-label": `${BLOCK_NAMES[b]} info panel pages` });
        const set = (fn, msg) => ed.commit((d) => fn(d.panels[b]), msg);
        list.forEach((p, i) => {
            const chip = h("div", "cked-pchip" + (i === 0 ? " is-first" : ""), { role: "listitem", title: i === 0 ? "Start page" : "" });
            const left = btn({ icon: "chevron-left", size: "xs", title: "Earlier (the first is the start page)", fk: `pl:${b}:${i}` });
            const right = btn({ icon: "chevron-right", size: "xs", title: "Later", fk: `pr:${b}:${i}` });
            const del = btn({ icon: "close", size: "xs", variant: "danger", title: "Remove this page", fk: `px:${b}:${i}` });
            left.disabled = i === 0;
            right.disabled = i === list.length - 1;
            del.disabled = list.length <= 1;
            left.addEventListener("click", () => set((l) => M.movePanelPage(l, i, i - 1), `${BLOCK_NAMES[b]} panel: ${ed.panelName(p)} moved`));
            right.addEventListener("click", () => set((l) => M.movePanelPage(l, i, i + 1), `${BLOCK_NAMES[b]} panel: ${ed.panelName(p)} moved`));
            del.addEventListener("click", () => set((l) => M.removePanelPage(l, i), `${BLOCK_NAMES[b]} panel: ${ed.panelName(p)} removed`));
            chip.append(left, h("span", "cked-pname", { text: ed.panelName(p) }), right, del);
            chips.append(chip);
        });
        const addSel = h("select", "x4-field cked-psel", { "aria-label": "Add a page", title: `Add a page (at most ${MAX_PANEL_PAGES}; a page is in one panel only)`, "data-fk": `psel:${b}` });
        addSel.append(h("option", "", { value: "", text: list.length >= MAX_PANEL_PAGES ? `max ${MAX_PANEL_PAGES}` : "Add page" }));
        for (const p of PANEL_PAGES) {
            if (list.includes(p)) continue;
            const where = M.pageOwner(cfg, p, b);
            addSel.append(h("option", "", { value: p, text: where ? `${ed.panelName(p)} (in ${BLOCK_NAMES[where]})` : ed.panelName(p), disabled: !!where }));
        }
        addSel.disabled = list.length >= MAX_PANEL_PAGES;
        addSel.addEventListener("change", () => {
            const v = addSel.value;
            if (!v) return;
            const where = M.pageOwner(ed.cfg, v, b);
            if (where) { ed.say(`${ed.panelName(v)} is already in the ${BLOCK_NAMES[where]} panel - a page is in one panel only`, "err", 3000); addSel.value = ""; return; }
            set((l) => M.addPanelPage(l, v), `${BLOCK_NAMES[b]} panel: ${ed.panelName(v)} added`);
        });
        const reset = btn({ icon: "reset", size: "sm", title: "Back to this panel's original pages", fk: `preset:${b}` });
        reset.disabled = isDef;
        reset.addEventListener("click", () => {
            const taken = DEFAULT_PANELS[b].filter((p) => M.pageOwner(ed.cfg, p, b));
            set((l) => M.resetPanelPages(l, b, taken),
                `${BLOCK_NAMES[b]} panel: original pages${taken.length ? ` (without ${taken.map(ed.panelName).join(", ")} - in another panel)` : ""}`);
        });
        chips.append(addSel, reset);
        row.append(chips);
        if (b === "c" && list.length > 1) row.append(h("div", "cked-pnote", { text: "With 2+ pages the page tabs take the place of the target buttons under this panel (Scan object, Match speed, Prev / Next surface)." }));
        return row;
    }

    function sectionItems(b) {
        const cfg = ed.cfg;
        const blk = cfg.blocks[b];
        const items = [{ key: "colhead", sig: J([cfg.columns[b]]), make: () => colHead(b) }];
        if (cfg.columns[b] === "throttle") {
            const text = "Throttle column: one full-height lever (the phone's lever - same wheel-step control, model per ship, live speed) with CAL under it, and beside it these buttons in 2 columns, as on the phone (full width: the arrows on a button). Any button of the palette fits here, also Full ahead / Full back (category Throttle)."
                + (b === "c" ? " The warning lamps Attack · Missile · Locking are hidden with this column." : "")
                + " The info panel and the button groups of this column are kept for when you switch back.";
            items.push({ key: "thrinfo", sig: text, make: () => thrInfo(text, "cked-thrnote") });
            const freeRows = thrcolFreeRows(cfg.thrcol.groups, ed.index);
            const over = thrcolHeight(cfg.thrcol.groups, ed.index) > THRCOL_H;
            const cap = over ? "Too many rows for the column - the grid would scroll: remove a button or a group name"
                : `${freeRows ? `${freeRows} free row${freeRows > 1 ? "s" : ""} (${freeRows * 2} buttons)` : "Column full"} · ${THRCOL_MAX_ROWS} rows of 2 fit, a group name takes a third of a row`;
            items.push({ key: "thrcap", sig: J([cap, over]), make: () => h("div", "cked-thrcap" + (over ? " is-over" : ""), { text: cap }) });
            items.push({
                key: "groups-t", sig: "t",
                make: () => h("div", "cked-groups cked-thrgroups" + (ed.admin ? "" : " cked-scroll"), { "data-drop": "groups", "data-b": "t", "data-sk": "gt" }),
                kids: () => groupItems("t", ed.cfg.thrcol.groups, "Add a group (a group name = a header row)"),
            });
            return items;
        }
        items.push({ key: "panels", sig: J([cfg.panels, cfg.columns, ed.tv()]), make: () => panelRow(b) });
        items.push({ key: "bhead", sig: blk.kind, make: () => blockHead(b) });
        if (b === "c") items.push({ key: "lamps", sig: "", make: () => h("div", "cked-lamps", { text: "Warning lamps Attack · Missile · Locking stay in the header row" }) });
        if (blk.kind === "throttle") {
            const text = "Throttle module (fixed): the phone's lever - same wheel-step control, model per ship, CAL, live speed - plus Full ahead / Stop / Full back. The button groups of this block are kept for when you switch back.";
            items.push({ key: "thrblock", sig: "", make: () => thrInfo(text) });
        } else {
            items.push({
                key: `groups-${b}`, sig: b,
                make: () => h("div", "cked-groups" + (ed.admin ? "" : " cked-scroll"), { "data-drop": "groups", "data-b": b, "data-sk": `g${b}` }),
                kids: () => groupItems(b, ed.cfg.blocks[b].groups, "Add a group (swipe cycles through the groups)"),
            });
        }
        return items;
    }

    // ------------------------------------------------------------ phone: the page bar (tabs, add / delete, lever, panel)
    function pageBar() {
        const cfg = ed.cfg;
        const cur = ed.page();
        const bar = h("div", "cked-pages");
        const row = h("div", "cked-prow");
        const tabs = h("div", "cked-ptabs", { role: "tablist", "aria-label": "Pages" });
        cfg.pages.forEach((p, i) => {
            const b = h("button", "x4-btn x4-btn--sm cked-ptab" + (i === cur ? " is-on" : ""), {
                type: "button", role: "tab", "aria-selected": i === cur ? "true" : "false", text: String(i + 1), "data-fk": `tab:${i}`,
                title: `Page ${i + 1}${p.lever ? "" : " - no lever"}${p.panel ? ` - ${ed.panelName(p.panel)} panel` : ""}`,
            });
            b.addEventListener("click", () => ed.showPageTab(i));
            tabs.append(b);
        });
        const add = btn({ icon: "plus", text: "Page", size: "sm", title: `Add a page (at most ${MAX_PHONE_PAGES}; swipe left / right on the phone)`, fk: "addpage" });
        add.disabled = cfg.pages.length >= MAX_PHONE_PAGES;
        add.addEventListener("click", () => ed.addPage());
        const del = btn({ text: "Delete page", size: "sm", variant: "danger", title: "Delete the shown page", fk: "delpage" });
        del.disabled = cfg.pages.length <= 1;
        del.addEventListener("click", () => ed.deletePage());
        row.append(h("span", "cked-plbl", { text: "Page" }), tabs, add, del);
        const page = M.pageOf(ed.ctx, cfg);
        const opts2 = h("div", "cked-prow");
        const lever = seg([[true, "On"], [false, "Off"]], page.lever, (v) => {
            const at = ed.page();
            ed.commit((d) => { d.pages[at].lever = v; }, `Page ${at + 1}: ${v ? "throttle lever on the left half" : "no lever - panel and buttons use the whole width"}`);
        }, "x4-seg--xs cked-kind", "lever");
        const panel = h("select", "x4-field cked-psel", { "aria-label": "Panel on top of this page", title: "MFD page shown on top of this page (the tablet's info-panel pages)", "data-fk": "ppanel" });
        for (const id of ["", ...PHONE_PANELS]) {
            const o = h("option", "", { value: id, text: id ? ed.panelName(id) : "None" });
            if ((page.panel || "") === id) o.selected = true;
            panel.append(o);
        }
        panel.addEventListener("change", () => {
            const at = ed.page(), v = panel.value || null;
            ed.commit((d) => { d.pages[at].panel = v; }, `Page ${at + 1}: ${v ? `${ed.panelName(v)} panel on top` : "no panel"}`);
        });
        opts2.append(h("span", "cked-plbl", { text: "Lever" }), lever, h("span", "cked-plbl", { text: "Panel" }), panel);
        bar.append(row, opts2);
        return bar;
    }

    // ------------------------------------------------------------ render
    function render() {
        const cfg = ed.cfg;
        const items = [];
        if (cfg.mode === "map") {
            const text = `Map only: while playing, this ${ed.devName.toLowerCase()} shows only the Companion map (port 8788) full screen. The buttons below are kept for "Cockpit" mode.`;
            items.push({ key: "mapnote", sig: text, make: () => h("div", "cked-mapnote", { text }) });
        }
        if (ed.isTablet) {
            items.push({
                key: "blocks", sig: "", make: () => h("div", "cked-blocks"),
                kids: () => BLOCK_IDS.map((b) => ({ key: `sec:${b}`, sig: b, make: () => h("section", "cked-block", { "data-b": b }), kids: () => sectionItems(b) })),
            });
        } else {
            items.push({ key: "pagebar", sig: J([cfg.pages.map((p) => [p.lever, p.panel]), ed.page(), ed.tv()]), make: pageBar });
            items.push({
                key: "groups-p", sig: "p", make: () => h("div", "cked-groups", { "data-drop": "groups", "data-b": "p" }),
                kids: () => groupItems("p", M.pageOf(ed.ctx, ed.cfg).groups, "Add a group"),
            });
        }
        sync(el, items);
    }

    // the group shown in each block of the admin preview
    function markView() {
        for (const c of el.querySelectorAll(".cked-group")) c.classList.toggle("is-view", ed.admin && !isList(c.dataset.b) && ed.view[c.dataset.b] === +c.dataset.gi);
    }

    return { el, render, markView };
}
