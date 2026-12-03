// Layout editor - the layout side: tablet "Pages" tray + columns (column kind, info-panel page strip, bottom block
// kind, group cards, throttle column grid) or the phone's page chips + the shown page's group cards. Rendered with
// keyed partial updates (dom.js sync): a card / header whose data did not change is kept as it is, so focus and scroll
// inside it survive a commit. Handlers read the live config (ed.cfg) at event time; everything a part shows is in its
// sig. Drag and drop markup: the ui/dnd.js contract (data-k / data-li / data-list / data-rove / data-drop).

import { t } from "../../../core/engine/i18n.js";
import { BLOCK_IDS, BLOCK_NAMES, MAX_CELLS, MAX_PHONE_ITEMS, MAX_PHONE_PAGES, PHONE_PANELS, PANEL_PAGES, MAX_PANEL_PAGES,
    DEFAULT_PANELS, listFlow, THRCOL_H, THRCOL_MAX_ROWS, thrcolHeight, thrcolFreeRows } from "../layoutgen.js";
import { h, btn, seg, tileContent, sync } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";
import { openMenu } from "../ui/menu.js";
import * as M from "./model.js";

// a placed button (data-k="item": pick / drag / drop target), also used by the admin preview. li = an item of a
// list-insert zone (the phone page's group grid in the cards)
export function tileAt(ed, item, b, gi, pos, li) {
    const tile = h("div", "x4-tile cked-tile cked-gtile", { "data-k": "item", "data-b": b, "data-gi": gi, "data-pos": pos, "data-id": item.id,
        "data-li": li ? "" : undefined, role: "button", tabindex: "-1" });
    tileContent(tile, item, ed.isTablet);
    tile.setAttribute("aria-label", ed.nameOf(item.id));
    return tile;
}

// ed: the editor's internal API (editor.js): cfg, index, isTablet, admin, devName, view, page, ctx, tv (texts version),
// commit, say, pushUndo, refreshTools, renderPreview, moveGroup, deleteGroup, addGroup, showPageTab, addPage,
// deletePage(i), showGroup, panelName, nameOf, panel: { place(page, b, idx), remove(page) }
export function createCards(ed) {
    const el = h("div", "cked-cards cked-scroll", { "data-sk": "cards" });
    const isList = (b) => M.isList(ed.ctx, b);
    const J = (o) => JSON.stringify(o);

    // ------------------------------------------------------------ a group card
    // everything a card shows besides its group (thrcol: the free cells it offers)
    const cardExtra = (b, gi, count) => (b === "t" ? [thrcolFreeRows(ed.cfg.thrcol.groups, ed.index), gi === count - 1] : 0);
    const cardSig = (b, g, gi, count) => J([g, gi, count, cardExtra(b, gi, count), ed.tv()]);
    const slotAttrs = (b, gi, pos) => ({ "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": pos, title: "Empty cell", role: "button", tabindex: "-1", "aria-label": "Empty cell" });

    function cellsGrid(b, g, gi) {
        if (!isList(b)) {
            const grid = h("div", "cked-grid", { "data-rove": "" });
            const arr = M.toCells(g.cells, ed.index);
            for (let c = 0; c < MAX_CELLS; c++) {
                const v = arr[c];
                if (v === "cont") continue;
                let cell;
                if (v) {
                    cell = tileAt(ed, ed.index.get(v.id), b, gi, c);
                    cell.style.gridColumn = `${(c % 4) + 1} / span ${v.span}`;
                } else {
                    cell = h("div", "cked-slot", slotAttrs(b, gi, c));
                    cell.style.gridColumn = String((c % 4) + 1);
                }
                cell.style.gridRow = String(Math.floor(c / 4) + 1);
                grid.append(cell);
            }
            return grid;
        }
        // The 2-column flow of the phone page (layoutgen.js listFlow): a wide button starts a new row, so a half row
        // before it (or at the end) is a real empty CELL - shown as a slot you can tap / drop on (data-pos = list index
        // to insert at). The phone page's grid is a list-insert zone: dragging opens a gap between the buttons (the
        // middle of a button = swap with it); the throttle column's grid stays a cell grid (fixed height).
        const phone = b === "p";
        const grid = h("div", "cked-pgrid", { "data-rove": "", "data-list": phone ? "buttons" : undefined, "data-swap": phone ? "" : undefined,
            "data-b": b, "data-gi": gi, "data-len": g.items.length });
        const hole = (pos) => h("div", "cked-slot cked-phole", slotAttrs(b, gi, pos));
        const newRow = () => {
            const s = h("div", "cked-slot cked-pslot", { ...slotAttrs(b, gi, g.items.length), title: undefined, "aria-label": "New row" });
            if (g.items.length) s.append(icon("plus"), h("span", "", { text: "new row" }));
            else s.textContent = "Empty group - drop or place a button here";
            return s;
        };
        const flowOf = listFlow([{ name: "", items: g.items }], ed.index);
        const endHole = flowOf.length && flowOf[flowOf.length - 1].k === "hole" && flowOf[flowOf.length - 1].pos === g.items.length;
        for (const f of flowOf) {
            if (f.k === "hole") { if (f.pos < g.items.length) grid.append(hole(f.pos)); continue; }
            const tile = tileAt(ed, f.item, b, gi, f.pos, phone);
            if (f.wide) tile.classList.add("is-wide");
            if (!f.item.spacer && f.item.span !== 2) {
                // width toggle right on the tile: full width <-> half width
                const wb = btn({ icon: f.wide ? "width-half" : "width-full", size: "xs", cls: "cked-wbtn x4-hit", fk: `w:${b}:${gi}:${f.pos}`,
                    title: f.wide ? "Half width (frees the cell beside it)" : "Full width" });
                wb.tabIndex = -1;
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
        const card = h("div", "cked-group" + (ed.admin && !isList(b) && ed.view[b] === gi ? " is-view" : ""), { "data-gtarget": "", "data-li": "", "data-b": b, "data-gi": gi });
        const head = h("div", "cked-ghead");
        const grip = h("div", "cked-grip", { "data-k": "group", "data-grip": "", "data-b": b, "data-gi": gi, role: "button", tabindex: "0",
            "data-fk": `grip:${key}`, "aria-label": `Group ${gi + 1}: drag to move, Space picks it up`,
            title: "Drag to move (also into another block) · tap, then another group's handle = swap" });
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
        const del = btn({ icon: "trash", size: "sm", variant: "danger", title: "Delete group", fk: `del:${key}` });
        del.addEventListener("click", () => ed.deleteGroup(b, gi));
        head.append(grip, name, del);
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

    // ------------------------------------------------------------ tablet: info-panel pages (tray + column strips)
    // a page chip: data-k="pchip" (tap = its menu, drag = move / reorder / remove); in a column strip also data-li
    function pageChip(page, owner, i, inStrip) {
        const name = ed.panelName(page);
        const where = owner ? `, ${BLOCK_NAMES[owner]} panel${i === 0 ? ", start page" : `, page ${i + 1}`}` : ", in no panel";
        const chip = h("div", "cked-pchip" + (inStrip && i === 0 ? " is-first" : "") + (!inStrip && owner ? " is-used" : ""), {
            "data-k": "pchip", "data-page": page, "data-b": owner || "", "data-i": owner ? i : "", "data-li": inStrip ? "" : undefined,
            "data-tray": inStrip ? undefined : "", role: inStrip ? "listitem" : "button", tabindex: "-1", "aria-haspopup": "menu",
            "aria-label": `${name}${where}`,
            title: inStrip ? "Drag to reorder, to another column or out to remove · tap for options"
                : owner ? `In the ${BLOCK_NAMES[owner]} panel - drag to move · tap for options` : "Drag into a column's info panel · tap for options",
        });
        chip.append(h("span", "cked-pname", { text: name }));
        if (inStrip && i === 0) chip.append(h("span", "cked-badge is-start", { text: "Start" }));
        if (!inStrip && owner) chip.append(h("span", "cked-badge", { text: BLOCK_NAMES[owner] }));
        return chip;
    }

    function pagesTray() {
        const cfg = ed.cfg;
        const tray = h("div", "cked-tray", { "data-drop": "trash", "data-trash": "pchip" });
        const head = h("div", "cked-trayhead");
        head.append(h("span", "cked-bname", { text: "Pages" }), h("span", "cked-hint", { text: "drag into a column's info panel" }));
        const chips = h("div", "cked-traychips", { "data-rove": "", role: "group", "aria-label": "Info panel pages" });
        for (const p of PANEL_PAGES) {
            const owner = M.panelOwner(cfg, p);
            chips.append(pageChip(p, owner, owner ? cfg.panels[owner].indexOf(p) : -1, false));
        }
        const trash = h("div", "cked-trash");
        trash.append(icon("trash"), h("span", "", { text: "Drop here to take it out of its panel" }));
        tray.append(head, chips, trash);
        return tray;
    }

    // the info panel's page strip: chips in order (first = start page) + the overflow menu (Restore default pages)
    function panelRow(b) {
        const cfg = ed.cfg;
        // the whole box is the drop zone (easy to hit); the chips sit in the strip
        const row = h("div", "cked-panels", { "data-list": "pages", "data-list-box": ".cked-pstrip", "data-b": b });
        const list = cfg.panels[b];
        const isDef = M.isDefaultPanel(list, b);
        const head = h("div", "cked-phead");
        const lbl = h("span", "cked-plbl", { text: "Info panel" });
        if (!isDef) lbl.append(icon("dot", { cls: "cked-changed", label: "changed" }));
        const cap = h("span", "cked-pcap" + (list.length >= MAX_PANEL_PAGES ? " is-full" : ""), { text: `${list.length} / ${MAX_PANEL_PAGES}`, title: `Pages: at most ${MAX_PANEL_PAGES}` });
        const more = btn({ icon: "more", size: "sm", variant: "ghost", cls: "cked-more", title: `${BLOCK_NAMES[b]} panel options`, fk: `pmore:${b}` });
        more.setAttribute("aria-haspopup", "menu");
        more.addEventListener("click", () => {
            const taken = DEFAULT_PANELS[b].filter((p) => M.pageOwner(ed.cfg, p, b));
            openMenu(more, [{
                label: "Restore default pages", icon: "reset", disabled: M.isDefaultPanel(ed.cfg.panels[b], b),
                hint: taken.length ? `without ${taken.map(ed.panelName).join(", ")}` : "",
                run: () => ed.commit((d) => M.resetPanelPages(d.panels[b], b, taken),
                    `${BLOCK_NAMES[b]} panel: original pages${taken.length ? ` (without ${taken.map(ed.panelName).join(", ")} - in another panel)` : ""}`),
            }], { label: `${BLOCK_NAMES[b]} panel`, align: "end" });
        });
        head.append(lbl, cap, more);
        const strip = h("div", "cked-pstrip", { "data-rove": "", role: "list", "aria-label": `${BLOCK_NAMES[b]} info panel pages, the first is the start page` });
        list.forEach((p, i) => strip.append(pageChip(p, b, i, true)));
        row.append(head, strip);
        if (b === "c" && list.length > 1) row.append(h("div", "cked-pnote", { text: "With 2+ pages the page tabs take the place of the target buttons under this panel." }));
        return row;
    }

    // tap on a page chip (tray or strip): its menu
    function pageMenu(page, anchor) {
        const cfg = ed.cfg;
        const owner = M.panelOwner(cfg, page);
        const name = ed.panelName(page);
        const cols = BLOCK_IDS.filter((o) => o !== owner && cfg.columns[o] !== "throttle");
        const full = (o) => cfg.panels[o].length >= MAX_PANEL_PAGES;
        const items = [{ head: owner ? `${name} · ${BLOCK_NAMES[owner]} panel` : name }];
        if (owner) {
            const i = cfg.panels[owner].indexOf(page);
            items.push({ label: "Make start page", icon: "start-page", disabled: i === 0, hint: i === 0 ? "already" : "",
                run: () => ed.panel.place(page, owner, 0) });
        }
        cols.forEach((o, k) => items.push({ sep: k === 0 && !!owner, label: `${owner ? "Move" : "Add"} to ${BLOCK_NAMES[o]}`, icon: owner ? "swap" : "plus",
            disabled: full(o), hint: full(o) ? `full (${MAX_PANEL_PAGES})` : "", run: () => ed.panel.place(page, o, cfg.panels[o].length) }));
        if (owner) {
            const last = cfg.panels[owner].length <= 1;
            items.push({ sep: true, label: "Remove", icon: "close", danger: true, disabled: last, hint: last ? "last page" : "",
                run: () => ed.panel.remove(page) });
        }
        openMenu(anchor, items, { label: `${name} page` });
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
                make: () => h("div", "cked-groups cked-thrgroups" + (ed.admin ? "" : " cked-scroll"), { "data-list": "groups", "data-axis": "y", "data-b": "t", "data-sk": "gt" }),
                kids: () => groupItems("t", ed.cfg.thrcol.groups, "Add a group (a group name = a header row)"),
            });
            return items;
        }
        items.push({ key: "panels", sig: J([cfg.panels[b], cfg.columns, ed.tv()]), make: () => panelRow(b) });
        items.push({ key: "bhead", sig: blk.kind, make: () => blockHead(b) });
        if (b === "c") items.push({ key: "lamps", sig: "", make: () => h("div", "cked-lamps", { text: "Warning lamps Attack · Missile · Locking stay in the header row" }) });
        if (blk.kind === "throttle") {
            const text = "Throttle module (fixed): the phone's lever - same wheel-step control, model per ship, CAL, live speed - plus Full ahead / Stop / Full back. The button groups of this block are kept for when you switch back.";
            items.push({ key: "thrblock", sig: "", make: () => thrInfo(text) });
        } else {
            items.push({
                key: `groups-${b}`, sig: b,
                make: () => h("div", "cked-groups" + (ed.admin ? "" : " cked-scroll"), { "data-list": "groups", "data-axis": "y", "data-b": b, "data-sk": `g${b}` }),
                kids: () => groupItems(b, ed.cfg.blocks[b].groups, "Add a group (swipe cycles through the groups)"),
            });
        }
        return items;
    }

    // ------------------------------------------------------------ phone: the page chips (+ Page)
    function pageBar() {
        const cfg = ed.cfg;
        const cur = ed.page();
        const bar = h("div", "cked-pages");
        const row = h("div", "cked-prow");
        const tabs = h("div", "cked-ptabs", { role: "tablist", "aria-label": "Pages", "data-list": "ptabs", "data-rove": "" });
        cfg.pages.forEach((p, i) => {
            const on = i === cur;
            const what = `${p.lever ? "lever" : "no lever"}${p.panel ? `, ${ed.panelName(p.panel)} panel` : ""}`;
            const tab = h("div", "cked-ptab" + (on ? " is-on" : ""), {
                role: "tab", "aria-selected": on ? "true" : "false", tabindex: "-1", "data-k": "ptab", "data-li": "", "data-i": i,
                "data-fk": `tab:${i}`, "aria-haspopup": on ? "menu" : undefined, "aria-label": `Page ${i + 1}: ${what}`,
                title: on ? `Page ${i + 1} (${what}) - tap for its options · drag to reorder` : `Page ${i + 1} (${what}) - tap to show · drop a button here = move it to this page`,
            });
            tab.append(h("span", "cked-ptnum", { text: String(i + 1) }));
            const marks = h("span", "cked-ptmarks");
            if (p.lever) marks.append(icon("lever"));
            if (p.panel) marks.append(icon("panel"));
            if (marks.childNodes.length) tab.append(marks);
            if (on) tab.append(icon("chevron-down", { cls: "cked-ptmenu" }));
            tabs.append(tab);
        });
        const add = btn({ icon: "plus", text: "Page", size: "sm", title: `Add a page (at most ${MAX_PHONE_PAGES}; swipe left / right on the phone)`, fk: "addpage" });
        add.disabled = cfg.pages.length >= MAX_PHONE_PAGES;
        add.addEventListener("click", () => ed.addPage());
        row.append(tabs, add);
        bar.append(row);
        return bar;
    }

    // tap on the shown page's chip: Lever on / off, the panel on top, Delete page
    function phonePageMenu(i, anchor) {
        const p = ed.cfg.pages[i];
        if (!p) return;
        const set = (fn, msg) => ed.commit((d) => fn(d.pages[i]), msg);
        const items = [
            { head: `Page ${i + 1}` },
            { label: "Throttle lever", checked: !!p.lever, hint: p.lever ? "on" : "off",
                run: () => set((q) => { q.lever = !p.lever; }, `Page ${i + 1}: ${p.lever ? "no lever - panel and buttons use the whole width" : "throttle lever on the left half"}`) },
            { sep: true, head: "Panel on top" },
            { label: "None", checked: !p.panel, run: () => { if (p.panel) set((q) => { q.panel = null; }, `Page ${i + 1}: no panel`); } },
            ...PHONE_PANELS.map((id) => ({ label: ed.panelName(id), checked: p.panel === id,
                run: () => { if (p.panel !== id) set((q) => { q.panel = id; }, `Page ${i + 1}: ${ed.panelName(id)} panel on top`); } })),
            { sep: true, label: "Delete page", icon: "trash", danger: true, disabled: ed.cfg.pages.length <= 1,
                hint: ed.cfg.pages.length <= 1 ? "last page" : "", run: () => ed.deletePage(i) },
        ];
        openMenu(anchor, items, { label: `Page ${i + 1} options` });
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
            items.push({ key: "tray", sig: J([cfg.panels, cfg.columns, ed.tv()]), make: pagesTray });
            items.push({
                key: "blocks", sig: "", make: () => h("div", "cked-blocks"),
                kids: () => BLOCK_IDS.map((b) => ({ key: `sec:${b}`, sig: b, make: () => h("section", "cked-block", { "data-b": b }), kids: () => sectionItems(b) })),
            });
        } else {
            items.push({ key: "pagebar", sig: J([cfg.pages.map((p) => [p.lever, p.panel]), ed.page(), ed.tv()]), make: pageBar });
            items.push({
                key: "groups-p", sig: "p", make: () => h("div", "cked-groups", { "data-list": "groups", "data-axis": "y", "data-b": "p" }),
                kids: () => groupItems("p", M.pageOf(ed.ctx, ed.cfg).groups, "Add a group"),
            });
        }
        sync(el, items);
    }

    // the group shown in each block of the admin preview
    function markView() {
        for (const c of el.querySelectorAll(".cked-group")) c.classList.toggle("is-view", ed.admin && !isList(c.dataset.b) && ed.view[c.dataset.b] === +c.dataset.gi);
    }

    return { el, render, markView, pageMenu, phonePageMenu };
}
