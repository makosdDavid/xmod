// Layout editor - the layout side: tablet "Pages" tray + columns (column kind, info-panel page strip, bottom block
// kind, group cards, throttle column grid) or the phone's page chips + the shown page's group cards. Rendered with
// keyed partial updates (dom.js sync): a card / header whose data did not change is kept as it is, so focus and scroll
// inside it survive a commit. Handlers read the live config (ed.cfg) at event time; everything a part shows is in its
// sig. Drag and drop markup: the ui/dnd.js contract (data-k / data-li / data-list / data-rove / data-drop).

import { t } from "../../../core/engine/i18n.js";
import { BLOCK_IDS, BLOCK_NAMES, MAX_CELLS, MAX_PHONE_PAGES, MAX_THRCOL_PAGES, PHONE_PANELS, PANEL_PAGES, MAX_PANEL_PAGES,
    DEFAULT_PANELS, THRCOL_ROWS } from "../layoutgen.js";
import { h, btn, seg, meter, tileContent, sync } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";
import { openMenu, openPopover } from "../ui/menu.js";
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
// the catalog item a grid entry shows (a header row: a pseudo item with its text)
export const entryItem = (ed, e) => (M.isHead(e) ? { id: "_head", head: true, text: e.head || "Header", name: "Header row" } : ed.index.get(e.id));

// A cell grid (throttle column page / phone page): every entry at its cell (CSS grid-area), every free cell a slot
// (a lever page: 2-unit cells). G = editor/model.js gridAt(). wbtn: the width button on the tiles. pv: preview styling.
export function gridCells(ed, grid, G, b, gi, o = {}) {
    grid.style.setProperty("--cols", String(G.cols));
    grid.style.gridTemplateRows = `repeat(${G.rows}, ${o.row || "var(--cked-row, 52px)"})`;
    const map = new Array(G.cols * G.rows).fill(false);
    for (const e of G.items) {
        for (let k = 0; k < e.w; k++) map[e.r * G.cols + e.c + k] = true;
        const item = entryItem(ed, e);
        if (!item) continue;
        const pos = M.posOf(G, e);
        const tile = tileAt(ed, item, b, gi, pos);
        tile.style.gridArea = `${e.r + 1} / ${e.c + 1} / span 1 / span ${e.w}`;
        if (e.w >= G.cols) tile.classList.add("is-wide");
        if (M.isHead(e)) tile.classList.add("is-head");
        tile.dataset.w = String(e.w);
        const ws = M.widthsFor(ed.ctx, G, e);
        if (o.wbtn && ws.length > 1) {
            // the widths right on the tile, one button each (¼ / ½ / 1, the current one lit): a choice, not a cycle -
            // wider pushes out what is in the way (Undo brings it back), narrower frees cells
            const wsel = h("div", "cked-wsel", { role: "group", "aria-label": "Width" });
            for (const w of ws) {
                const lbl = w >= G.cols ? "1" : G.cols === 4 && w === 1 ? "¼" : "½";
                const wb = h("button", "cked-wopt" + (w === e.w ? " is-on" : ""), { type: "button", text: lbl, tabindex: "-1",
                    title: w === e.w ? `${M.widthName(G, w)} (now)` : `Make it ${M.widthName(G, w)}`, "aria-pressed": w === e.w ? "true" : "false",
                    "data-fk": `w:${b}:${gi}:${pos}:${w}` });
                wb.addEventListener("pointerdown", (ev) => ev.stopPropagation());
                wb.addEventListener("click", (ev) => { ev.stopPropagation(); if (w !== e.w) ed.setWidth({ b, gi, pos, id: e.id || "_head" }, w); });
                wsel.append(wb);
            }
            tile.append(wsel);
        }
        grid.append(tile);
    }
    for (let r = 0; r < G.rows; r++) {
        for (let c = 0; c < G.cols; c += G.step) {
            let freeAll = true;
            for (let k = 0; k < G.step; k++) if (map[r * G.cols + c + k]) freeAll = false;
            if (!freeAll) continue;
            const slot = h("div", "cked-slot cked-phole", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": r * G.cols + c, title: "Empty cell",
                role: "button", tabindex: "-1", "aria-label": `Empty cell, row ${r + 1}, column ${c / G.step + 1}` });
            slot.style.gridArea = `${r + 1} / ${c + 1} / span 1 / span ${G.step}`;
            grid.append(slot);
        }
    }
    return grid;
}

// ed: the editor's internal API (editor.js): cfg, index, isTablet, admin, devName, view, page, ctx, tv (texts version),
// commit, say, pushUndo, refreshTools, renderPreview, moveGroup, deleteGroup, addGroup, showPageTab, addPage,
// deletePage(i), showGroup, setMode(m), panelName, nameOf, panel: { place(page, b, idx), remove(page) }
// A tablet column: ONE compact header (name, Info panel | Throttle lever, overflow: About this column = the long
// explanations in a popover, Bottom block: Buttons | Throttle module, Restore default pages); capacities are meters.
export function createCards(ed) {
    const el = h("div", "cked-cards cked-scroll", { "data-sk": "cards" });
    const isList = (b) => M.isList(ed.ctx, b);
    const J = (o) => JSON.stringify(o);

    // ------------------------------------------------------------ a group card
    // everything a card shows besides its group (a phone page: its lever decides the grid)
    const cardSig = (b, g, gi, count) => J([g, gi, count, b === "p" ? [ed.page(), g.lever] : 0, ed.tv()]);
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
        // a cell grid (throttle column page / phone page): position-based, free cells are slots (editor/model.js)
        const G = M.gridAt(ed.ctx, ed.cfg, b, gi);
        const grid = h("div", "cked-pgrid cked-cgrid" + (b === "p" && G.step === 1 ? " is-4" : ""), { "data-rove": "", "data-b": b, "data-gi": gi });
        return gridCells(ed, grid, G, b, gi, { wbtn: true });
    }

    function groupCard(b, g, gi, count) {
        const key = `${b}:${gi}`;
        const viewable = !isList(b) || b === "t";             // admin preview: shows one group / page of it
        const card = h("div", "cked-group" + (ed.admin && viewable && ed.view[b] === gi ? " is-view" : ""), { "data-gtarget": "", "data-li": "", "data-b": b, "data-gi": gi });
        const head = h("div", "cked-ghead");
        const what = b === "t" ? "Page" : "Group";
        const grip = h("div", "cked-grip", { "data-k": "group", "data-grip": "", "data-b": b, "data-gi": gi, role: "button", tabindex: "0",
            "data-fk": `grip:${key}`, "aria-label": `${what} ${gi + 1}: drag to move, Space picks it up`,
            title: b === "t" ? "Drag to reorder the pages · tap, then another page's handle = swap" : "Drag to move (also into another block) · tap, then another group's handle = swap" });
        grip.append(icon("grip", { cls: "cked-dots" }), h("span", "cked-gnum", { text: String(gi + 1) }));
        const name = h("input", "x4-field cked-gname", {
            type: "text", maxlength: 60, "aria-label": "Group name", enterkeyhint: "done", "data-fk": `name:${key}`,
            placeholder: b === "t" ? "Page caption (empty = Throttle)" : ed.isTablet && b === "c" ? "Name (editor only)" : "Group name",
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
        const del = btn({ icon: "trash", size: "sm", variant: "danger", title: b === "t" ? "Delete page" : "Delete group", fk: `del:${key}` });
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
        if (ed.admin && viewable) card.addEventListener("pointerdown", () => { if (ed.view[b] !== gi) ed.showGroup(b, gi); });
        return card;
    }

    // the group cards of block / column / page b + "Group"
    function groupItems(b, groups, addTitle) {
        const page = isList(b) && b !== "t" ? `p${ed.page()}:` : "";
        const items = groups.map((g, gi) => ({
            key: `g:${page}${b}:${gi}`, sig: cardSig(b, g, gi, groups.length), make: () => groupCard(b, g, gi, groups.length),
        }));
        items.push({ key: `add:${b}`, sig: addTitle, make: () => {
            const add = btn({ icon: "plus", text: b === "t" ? "Page" : "Group", cls: "cked-add", title: addTitle, fk: `add:${b}` });
            add.addEventListener("click", () => ed.addGroup(b));
            return add;
        } });
        return items;
    }

    // ------------------------------------------------------------ tablet: a column
    // the long explanations of a column (behind "About this column" in its overflow menu)
    function columnHelp(b) {
        const cfg = ed.cfg;
        if (cfg.columns[b] === "throttle") {
            return [
                "One full-height throttle lever - the phone's lever: the same wheel-step control, model per ship, live speed - with CAL under it.",
                `Beside it a button grid in the phone's look: pages of ${THRCOL_ROWS} rows x 2 cells - on the tablet a swipe left / right (or the dots) changes the page. Every button stays in the cell you put it in; the arrows on a button switch half / full width (if the cell beside it is free).`,
                "Any palette button fits here, also Full ahead / Full back (category Throttle). A page's caption replaces the word Throttle over it.",
                ...(b === "c" ? ["The warning lamps Attack · Missile · Locking are hidden with this column."] : []),
                { text: "The info panel and the button groups of this column are kept for when you switch back.", dim: true },
            ];
        }
        const lines = [
            `Info panel: its pages in order, the first is the start page - at most ${MAX_PANEL_PAGES}, a page is in one panel only. Drag chips from the Pages tray; tap a chip for its options.`,
        ];
        if (b === "c" && cfg.panels.c.length > 1) lines.push("With 2+ pages the page tabs take the place of the target buttons under this panel.");
        if (b === "c") lines.push("The warning lamps Attack · Missile · Locking stay in the header row.");
        lines.push(cfg.blocks[b].kind === "throttle"
            ? "Bottom block: the fixed throttle module - the phone's lever (wheel-step control, model per ship, CAL, live speed) plus Full ahead / Stop / Full back. Its button groups are kept for when you switch back."
            : "Bottom block: groups of 2 × 4 buttons; on the tablet a swipe cycles through the groups.");
        lines.push({ text: "One throttle lever per layout: a throttle column or a throttle module.", dim: true });
        return lines;
    }

    function setBlockKind(b, v) {
        const cfg = ed.cfg;
        if (cfg.blocks[b].kind === v) return;
        const lostCol = v === "throttle" && BLOCK_IDS.some((o) => cfg.columns[o] === "throttle");
        ed.commit((d) => M.setBlockKind(d, cfg, b, v),
            v === "throttle" ? `${BLOCK_NAMES[b]} block: throttle module${lostCol ? " (the throttle column is back to its info panel - one lever only)" : ""}` : `${BLOCK_NAMES[b]} block: buttons`);
    }

    function colHead(b) {
        const ch = h("div", "cked-bhead cked-colhead");
        const more = btn({ icon: "more", size: "sm", variant: "ghost", cls: "cked-more", title: `${BLOCK_NAMES[b]} column options`, fk: `cmore:${b}` });
        more.setAttribute("aria-haspopup", "menu");
        more.addEventListener("click", () => {
            const cfg = ed.cfg;
            const items = [{ label: "About this column", icon: "info", run: () => openPopover(more, { title: `${BLOCK_NAMES[b]} column`, lines: columnHelp(b), align: "end" }) }];
            if (cfg.columns[b] !== "throttle") {
                const kind = cfg.blocks[b].kind;
                const taken = DEFAULT_PANELS[b].filter((p) => M.pageOwner(cfg, p, b));
                items.push({ sep: true, head: "Bottom block" },
                    { label: "Buttons", checked: kind !== "throttle", run: () => setBlockKind(b, "buttons") },
                    { label: "Throttle module", checked: kind === "throttle", run: () => setBlockKind(b, "throttle") },
                    { sep: true, label: "Restore default pages", icon: "reset", disabled: M.isDefaultPanel(cfg.panels[b], b),
                        hint: taken.length ? `without ${taken.map(ed.panelName).join(", ")}` : "",
                        run: () => ed.commit((d) => M.resetPanelPages(d.panels[b], b, taken),
                            `${BLOCK_NAMES[b]} panel: original pages${taken.length ? ` (without ${taken.map(ed.panelName).join(", ")} - in another panel)` : ""}`) });
            }
            openMenu(more, items, { label: `${BLOCK_NAMES[b]} column`, align: "end" });
        });
        ch.append(h("span", "cked-bname", { text: BLOCK_NAMES[b], title: `${BLOCK_NAMES[b]} column` }),
            seg([["panel", "Info panel"], ["throttle", "Throttle lever"]], ed.cfg.columns[b], (v) => {
                const cfg = ed.cfg;
                const lostBlock = v === "throttle" && BLOCK_IDS.some((o) => cfg.blocks[o].kind === "throttle");
                ed.commit((d) => M.setColumn(d, cfg, b, v),
                    v === "throttle" ? `${BLOCK_NAMES[b]} column: throttle lever${lostBlock ? " (the throttle block is back to buttons - one lever only)" : ""}` : `${BLOCK_NAMES[b]} column: info panel`);
            }, "x4-seg--xs cked-kind", `col:${b}`),
            more);
        return ch;
    }

    // the fixed throttle module of a bottom block: a small card (what it holds; the rest is in "About this column")
    function thrModule() {
        const th = h("div", "cked-thrinfo");
        const tx = h("div", "cked-thrtext");
        tx.append(h("b", "", { text: "Throttle module" }), h("span", "", { text: "Lever · CAL · Full ahead / Stop / Full back" }));
        th.append(h("div", "cked-thrbar"), tx);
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

    // the info panel's page strip: chips in order (first = start page) + its capacity meter
    function panelRow(b) {
        const cfg = ed.cfg;
        // the whole box is the drop zone (easy to hit); the chips sit in the strip
        const row = h("div", "cked-panels", { "data-list": "pages", "data-list-box": ".cked-pstrip", "data-b": b });
        const list = cfg.panels[b];
        const strip = h("div", "cked-pstrip", { "data-rove": "", role: "list", "aria-label": `${BLOCK_NAMES[b]} info panel pages, the first is the start page` });
        list.forEach((p, i) => strip.append(pageChip(p, b, i, true)));
        row.append(strip, meter(list.length, MAX_PANEL_PAGES, "Info panel pages"));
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
            // the pages of the grid beside the lever (each THRCOL_ROWS x 2; swiped on the tablet)
            const n = cfg.thrcol.groups.length;
            items.push({ key: "thrcap", sig: J([n]), make: () => {
                const r = h("div", "cked-thrcap");
                r.append(h("span", "cked-thrcaptext", { text: `Beside the lever: ${n} page${n > 1 ? "s" : ""} of ${THRCOL_ROWS} x 2 - swipe on the tablet` }),
                    meter(n, MAX_THRCOL_PAGES, "Pages of the throttle column's grid"));
                return r;
            } });
            items.push({
                key: "groups-t", sig: "t",
                make: () => h("div", "cked-groups cked-thrgroups" + (ed.admin ? "" : " cked-scroll"), { "data-list": "groups", "data-axis": "y", "data-b": "t", "data-sk": "gt" }),
                kids: () => groupItems("t", ed.cfg.thrcol.groups, "Add a page (swipe left / right on the tablet)"),
            });
            return items;
        }
        items.push({ key: "panels", sig: J([cfg.panels[b], cfg.columns, ed.tv()]), make: () => panelRow(b) });
        if (blk.kind === "throttle") {
            items.push({ key: "thrblock", sig: "", make: thrModule });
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
        // the shown page's lever, right here (also in the page menu): off = a 4 x 7 grid over the whole width
        const p = cfg.pages[cur];
        const lev = h("div", "cked-prow cked-plever");
        lev.append(h("span", "cked-plabel", { text: `Page ${cur + 1}` }), icon("lever"),
            seg([["on", "Lever on"], ["off", "Lever off"]], p.lever !== false ? "on" : "off", (v) => ed.setLever(cur, v === "on"), "x4-seg--xs cked-leverseg", "lever"),
            h("span", "cked-hint", { text: p.lever !== false ? "2 columns" : "4 x 7 cells" }));
        // no lever: one tap turns the ½-wide buttons into ¼ and lays them out 4 per row (only on this tap; Undo)
        if (p.lever === false) {
            const q = btn({ text: "4 per row", size: "xs", cls: "cked-quarter", fk: "quarter",
                title: "Every ½-wide button becomes ¼ wide, laid out 4 per row in the current order (Undo brings it back)" });
            q.addEventListener("click", () => ed.quarterPage(cur));
            lev.append(q);
        }
        bar.append(row, lev);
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
                run: () => ed.setLever(i, !p.lever) },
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
            items.push({ key: "mapnote", sig: ed.devName, make: () => {
                const n = h("div", "cked-mapnote");
                n.append(h("span", "", { text: `Map only: while playing, this ${ed.devName.toLowerCase()} shows just the Companion map. The buttons are kept for Cockpit mode.` }));
                const b = btn({ text: "Use Cockpit", size: "sm", title: "While playing: the buttons (Cockpit mode)", fk: "mapnote" });
                b.addEventListener("click", () => ed.setMode("cockpit"));
                n.append(b);
                return n;
            } });
        }
        if (ed.isTablet) {
            items.push({ key: "tray", sig: J([cfg.panels, cfg.columns, ed.tv()]), make: pagesTray });
            items.push({
                key: "blocks", sig: "", make: () => h("div", "cked-blocks"),
                kids: () => BLOCK_IDS.map((b) => ({ key: `sec:${b}`, sig: b, make: () => h("section", "cked-block", { "data-b": b }), kids: () => sectionItems(b) })),
            });
        } else {
            items.push({ key: "pagebar", sig: J([cfg.pages.map((p) => [p.lever, p.panel]), ed.page(), ed.tv()]), make: pageBar });
            // the shown page: ONE cell grid (no groups: a former group name is a header row in it)
            const page = M.pageOf(ed.ctx, cfg);
            items.push({ key: "pagegrid", sig: J([page, ed.page(), ed.tv()]), make: () => {
                const card = h("div", "cked-group cked-pagecard", { "data-gtarget": "", "data-b": "p", "data-gi": 0 });
                card.append(cellsGrid("p", page, 0));
                return card;
            } });
        }
        sync(el, items);
    }

    // the group shown in each block of the admin preview
    function markView() {
        for (const c of el.querySelectorAll(".cked-group")) c.classList.toggle("is-view", ed.admin && (!isList(c.dataset.b) || c.dataset.b === "t") && ed.view[c.dataset.b] === +c.dataset.gi);
    }

    return { el, render, markView, pageMenu, phonePageMenu };
}
