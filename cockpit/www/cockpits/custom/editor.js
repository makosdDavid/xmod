// Layout editor - ONE module for both places it is used:
//   * on the device itself (variant "device"): tablet cockpit / phone page, opened by ckshell.js while no save is loaded;
//   * the browser admin page admin.html (variant "admin"): the same editor + a live preview of the device at its real
//     proportions (interactive: the preview's cells are drop / tap targets too).
//
// Interaction - the same for touch, mouse and keys:
//   * DRAG (ui/dnd.js): mouse - as soon as it moves; touch - hold ~0.25 s (a plain swipe scrolls, never drags); keys -
//     Space picks the focused thing up, arrows move, Space / Enter drops, Esc cancels. A ghost follows the pointer, the
//     target lights up, lists open a gap where the drop goes. Palette button -> any cell (any group, page, the
//     throttle column grid, the admin preview); a placed button -> another cell (button = swap, empty cell = move), a
//     phone page chip (= onto that page) or the palette (= remove); a group handle -> another place in its list or
//     another block; an info-panel page chip -> a place in a column's strip (reorder / move) or the "Pages" tray /
//     the palette (= remove); a phone page chip -> another place among the chips.
//   * TAP-TO-PLACE (the accessible alternative): tap a button (palette or layout) -> it is selected (glow + the bar
//     under the header says what to do); tap an empty cell -> it goes there; tap another placed button -> the two SWAP
//     (a palette button REPLACES it); tap a group card's free area -> first free cell of that group. Tap the selection
//     again / Cancel / Esc -> nothing selected. The bar has Remove (and in list grids: Full width).
//   * Taps on page chips open their menu (ui/menu.js): info panel - Make start page / Move to ... / Remove; phone -
//     Lever, Panel on top, Delete page. Groups: tap one handle, then another -> swap; delete at once.
//   * Feedback: toasts (ui/toast.js; a refused change says why); deleting a group / page shows "... deleted · Undo";
//     Defaults asks in a sheet (ui/sheet.js).
// Header: title, info (how it works: a popover), Undo / Redo (40 steps; Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y), the
// overflow menu (While playing: Cockpit / Map only, Revert = last saved, Defaults, Hide on a device) and Save - the one
// primary button (a square dot while there are unsaved changes; Saving… -> Saved; Ctrl/Cmd+S on the admin page). While
// something is selected the header shows the selection instead (what it is, what a tap does, Full width / Remove /
// Cancel) - the same height, so nothing below moves.
// Phone on the device: portrait - the palette is a bottom sheet (editor/palette.js; lowered while a button is picked or
// dragged); landscape - a side panel on the right (editor.css).
// Tablet: a group is a fixed 2 x 4 cell grid - positions are kept (an emptied cell stays empty: an "Empty cell" spacer
// in the saved list, trailing ones are dropped). Each column (l / c / r) can be the info panel (+ its bottom block) or
// one full-height throttle lever (at most one lever per layout: a throttle column or a throttle block). An info panel
// has its page list (1..6 pages, first = start page; a page is in one panel only). The throttle column has its own
// button grid beside the lever: PAGES of 8 x 2 cells (b = "t", a group card = a page; swiped on the tablet). Phone:
// 1..8 pages, each one cell grid (b = "p"): 4 columns x 7 rows without the lever (buttons 1, 2 or 4 cells wide), 2
// columns with it (half / full). Cell grids are position-based (editor/model.js): a button stays in the cell it was
// put in, empty cells stay, nothing re-flows; a width that does not fit is refused. A button may be placed more than
// once: the palette counts its uses ("2x") and while one is picked / dragged its other places light up (a page tab /
// preview page button with one gets a mark). The config format is the one of layoutgen.js.
//
// Modules: editor/model.js (the rules, pure), editor/cards.js (layout side, keyed partial re-render),
// editor/palette.js, editor/preview.js + editor/panes.js (admin), editor/dom.js (helpers), ui/dnd.js (drag and drop), ui/toast.js,
// ui/menu.js, ui/sheet.js. Controls: assets/ui/x4kit.css + assets/ui/icons.js.

import { t, loadTexts } from "../../core/engine/i18n.js";
import { BLOCK_NAMES, catalogIndex, forDevice, forThrcol, normalize, spanOf } from "./layoutgen.js";
import { icon } from "../../assets/ui/icons.js";
import { h, btn, tileContent } from "./editor/dom.js";
import * as M from "./editor/model.js";
import { createCards } from "./editor/cards.js";
import { createPalette } from "./editor/palette.js";
import { createPreview } from "./editor/preview.js";
import { createPanes } from "./editor/panes.js";
import { createDnd } from "./ui/dnd.js";
import { createToaster } from "./ui/toast.js";
import { closeMenu, openMenu, openPopover } from "./ui/menu.js";
import { confirmSheet } from "./ui/sheet.js";

const clone = (o) => JSON.parse(JSON.stringify(o));
const UNDO_MAX = 40;
const HOLD_MS = 250;

// opts: { device: "tablet" | "phone", variant: "admin" | "device", catalog, config, deviceName, title, base (admin:
// layout.json for the tablet preview), helperOk, savedText, save: async (config) => {}, onSaved, onHide, headerStart }
export function createEditor(opts) {
    const device = opts.device;                      // layout kind: "tablet" | "phone"
    const admin = opts.variant === "admin";
    const isTablet = device === "tablet";
    // phone: a "Header row" tile in the palette (the old group names are header rows of the page grid); editor only,
    // a placed header is stored as { head: text } (layoutgen.js)
    const HEAD = { id: "_head", cat: "Layout", name: "Header row", text: "Header", head: true, devices: ["phone"] };
    const catalog = isTablet ? opts.catalog : { ...opts.catalog, items: [...(opts.catalog.items || []), HEAD] };
    const index = catalogIndex(catalog);
    const devName = opts.deviceName || (isTablet ? "Tablet" : "Phone");
    const SPACER = (catalog.items || []).find((it) => it.spacer && forDevice(it, device))?.id || "";
    const onPalette = (it) => (isTablet ? forThrcol(it) : forDevice(it, device));
    let saved = normalize(opts.config || opts.catalog.defaults[device], opts.catalog, device).config;
    let cfg = clone(saved);
    let sel = null;                                  // { k: "new", id } | { k: "item", b, gi, pos, id } | { k: "group", b, gi }
    let saving = false;
    const undo = [];
    const redo = [];
    const view = { l: 0, c: 0, r: 0, t: 0 };         // admin preview: the group shown in each tablet block / throttle page
    let curPage = 0;                                 // phone: the page shown (index into cfg.pages)
    let textsVersion = 0;                            // bumped when the texts are loaded: parts showing t() redraw
    const panelName = (id) => { const s = t(`@page_${id}`); return s && s !== `page_${id}` ? s : id.charAt(0).toUpperCase() + id.slice(1); };
    const nameOf = (id) => { const it = index.get(id); return it ? (it.spacer ? "Empty cell" : it.head ? "Header row" : it.text || it.name || id) : id; };
    const ctx = { index, isTablet, spacer: SPACER, page: () => curPage, nameOf };
    const isList = (b) => M.isList(ctx, b);
    const groupsIn = (d, b) => M.groupsIn(ctx, d, b);
    const cleanups = [];
    const listen = (target, type, fn, o) => { target.addEventListener(type, fn, o); cleanups.push(() => target.removeEventListener(type, fn, o)); };

    // ------------------------------------------------------------ DOM
    const root = h("div", "cked", { "data-device": device, "data-variant": admin ? "admin" : "device" });
    const phoneDevice = !isTablet && !admin;
    const top = h("header", "cked-top");
    const titles = h("div", "cked-titles");
    titles.append(h("div", "cked-title", { text: opts.title || `${devName} layout` }),
        h("div", "cked-note", { text: admin ? `One layout for every ${devName.toLowerCase()} - stored by the PC helper` : "Cockpit buttons are off while this is open. Save applies the layout at once." }));
    const bInfo = btn({ icon: "info", variant: "ghost", cls: "cked-info", title: "How the editor works" });
    bInfo.setAttribute("aria-haspopup", "dialog");
    const bUndo = btn({ icon: "undo", title: "Undo (Ctrl+Z)", fk: "undo" });
    const bRedo = btn({ icon: "redo", title: "Redo (Ctrl+Shift+Z)", fk: "redo" });
    const bMore = btn({ icon: "more", title: "More: mode, revert, defaults" + (opts.onHide ? ", hide" : ""), fk: "more" });
    bMore.setAttribute("aria-haspopup", "menu");
    const bSave = btn({ text: "Save", variant: "primary", cls: "cked-save", title: `Save for every ${devName.toLowerCase()}${admin ? " (Ctrl+S)" : ""}` });
    const saveDot = icon("dot", { cls: "cked-dirtydot", label: "unsaved changes" });
    const modeTag = h("span", "cked-modetag", { text: "Map only", title: "While playing this device shows only the map (change: More)" });
    titles.firstChild.append(modeTag);
    const tools = h("div", "cked-tools");
    tools.append(bInfo, bUndo, bRedo, bMore, bSave);
    if (opts.headerStart) top.append(opts.headerStart);
    top.append(titles, h("div", "cked-spacer"), tools);

    // the selection bar: over the header while something is selected (same height: nothing below moves)
    const bar = h("div", "cked-bar", { role: "region", "aria-label": "Selection" });
    const barText = h("div", "cked-bartext");
    const barBtns = h("div", "cked-barbtns");
    bar.append(barText, barBtns);
    top.append(bar);

    const body = h("div", "cked-body");
    const main = h("main", "cked-main");

    // the editor's internal API for its modules (cards, preview)
    const ed = {
        get cfg() { return cfg; }, index, isTablet, admin, devName, view, ctx, page: () => curPage, tv: () => textsVersion,
        get base() { return opts.base; },
        commit, say, pushUndo, refreshTools, renderPreview: () => preview?.render(), panelName, nameOf,
        moveGroup, deleteGroup, addGroup, showPageTab, addPage, deletePage, showGroup, setMode: (m) => setMode(m), setLever,
        setWidth, headEntry, quarterPage,
        panel: { place: placePanel, remove: removePanel },
    };
    const palette = createPalette({ catalog, index, isTablet, onPalette, after: () => { markUsed(); applySel(); dnd?.refresh(); },
        sheet: phoneDevice, onSheet: (open) => root.classList.toggle("pal-open", open) });
    const cards = createCards(ed);
    const preview = admin ? createPreview(ed, main) : null;
    if (preview) main.append(preview.toggle, preview.pane, cards.el); else main.append(cards.el);
    if (isTablet || admin) body.append(palette.el, main); else body.append(main, palette.el);
    root.append(top, body);
    // admin: resizable panes (palette | layout | preview), sizes kept per device (editor/panes.js)
    const panes = preview ? createPanes({ root, body, pal: palette.el, main, cards: cards.el, preview, key: device, isTablet }) : null;

    // ------------------------------------------------------------ toasts + tools
    // phone (device): toasts at the top, under the header (the thumb and the palette are at the bottom)
    const toasts = createToaster({ host: root, place: phoneDevice ? "top" : "bottom", top: () => top.getBoundingClientRect().bottom - root.getBoundingClientRect().top + 6 });
    // a short status: replaces the previous one (one at a time); kind "err" stays until dismissed
    function say(text, kind, ms) {
        if (!text) { toasts.dismiss("say"); return null; }
        return toasts.show(text, { kind: kind || "info", ms, key: "say" });
    }
    if (opts.helperOk === false) toasts.show("PC helper not reachable - Save will fail", { kind: "err", key: "helper" });
    const isDirty = () => JSON.stringify(cfg) !== JSON.stringify(saved);
    function refreshTools() {
        const d = isDirty();
        bSave.classList.toggle("is-dirty", d);
        if (d && !saveDot.isConnected && !saving) bSave.append(saveDot);
        else if (!d && saveDot.isConnected) saveDot.remove();
        bUndo.disabled = !undo.length;
        bRedo.disabled = !redo.length;
        root.classList.toggle("is-dirty", d);
        root.classList.toggle("is-map", cfg.mode === "map");
    }

    // a change: the state before it goes on the undo stack, the redo stack is void
    function pushUndo() {
        undo.push(JSON.stringify(cfg));
        if (undo.length > UNDO_MAX) undo.shift();
        redo.length = 0;
    }

    // every change goes through here: on a copy, refused with a message, undoable
    function commit(fn, okMsg, keepSel) {
        const draft = clone(cfg);
        let res;
        try { res = fn(draft); } catch (e) { res = e.message || String(e); }
        if (typeof res === "string") { say(res, "warn", 3500); return false; }
        if (res === false) return false;
        pushUndo();
        cfg = draft;
        if (!keepSel) sel = null;
        render();
        if (okMsg) say(okMsg, "ok", 1800);
        return true;
    }
    function doUndo() {
        if (!undo.length) { say("Nothing to undo", "", 1500); return; }
        redo.push(JSON.stringify(cfg));
        cfg = JSON.parse(undo.pop());
        sel = null;
        render();
        say("Undone", "ok", 1500);
    }
    function doRedo() {
        if (!redo.length) { say("Nothing to redo", "", 1500); return; }
        undo.push(JSON.stringify(cfg));
        if (undo.length > UNDO_MAX) undo.shift();
        cfg = JSON.parse(redo.pop());
        sel = null;
        render();
        say("Redone", "ok", 1500);
    }
    // a change undone from its own toast ("... deleted · Undo"): only while nothing else has changed since
    function undoToast(text, after) {
        const depth = undo.length, snap = JSON.stringify(cfg);
        toasts.show(text, { kind: "ok", key: "say", action: { label: "Undo", run: () => {
            if (undo.length !== depth || JSON.stringify(cfg) !== snap) { say("Changed since - use Undo in the header", "", 2500); return; }
            after?.();
            doUndo();
        } } });
    }

    // palette: how often each button is placed ("2x")
    function markUsed() { palette.markUsed(M.usedCounts(ctx, cfg)); }

    // "it is already here": every other place of the button that is picked / dragged lights up (.is-dup); a phone page
    // tab / admin preview page button whose page holds it gets a mark (.has-dup). No question, nothing blocked.
    function markDup(src) {
        for (const e of root.querySelectorAll(".is-dup, .has-dup")) e.classList.remove("is-dup", "has-dup");
        const id = src && (src.k === "new" || src.k === "item") ? src.id : null;
        if (!id || id === SPACER || id === "_head") return;
        const places = M.placesOf(ctx, cfg, id);
        if (!places.length) return;
        for (const e of root.querySelectorAll(`[data-k="item"][data-id="${CSS.escape(id)}"]`)) {
            if (src.k === "item" && e.dataset.b === src.b && +e.dataset.gi === src.gi && +e.dataset.pos === src.pos) continue;
            e.classList.add("is-dup");
        }
        for (const pl of places) {
            if (pl.page !== undefined) root.querySelector(`[data-k="ptab"][data-i="${pl.page}"]`)?.classList.toggle("has-dup", pl.page !== curPage);
            root.querySelector(`.ckpv [data-pvg="${pl.b}:${pl.gi}"]`)?.classList.add("has-dup");
        }
        if (!isTablet && places.some((pl) => pl.page !== curPage)) {
            for (const pl of places) if (pl.page !== curPage) root.querySelector(`.ckpv-pdot[data-i="${pl.page}"]`)?.classList.add("has-dup");
        }
    }

    // ------------------------------------------------------------ placing / removing
    function place(src, dst) {
        const what = nameOf(src.id);
        let msg;
        if (dst.k === "item") msg = src.k === "new" ? `${nameOf(dst.id)} replaced by ${what}` : `Swapped ${what} and ${nameOf(dst.id)}`;
        else msg = src.k === "new" ? `${what} added` : `${what} moved`;
        if (isTablet && src.k === "item" && isList(src.b) !== isList(dst.b)) {
            // between a bottom block (cells) and the throttle column's pages: placed as new there, removed here
            if (dst.k === "item") return say("Swap works within the throttle column or within the bottom blocks - tap an empty cell to move it", "warn", 3500), false;
            return commit((d) => {
                const r = isList(dst.b) ? M.gridPlace(ctx, d, { k: "new", id: src.id }, dst) : M.tabletPlace(ctx, d, { k: "new", id: src.id }, dst);
                if (typeof r === "string" || r === false) return r;
                M.removeIn(ctx, d, src);
            }, msg);
        }
        if (dst.k !== "into" && dst.b !== "p") view[dst.b] = dst.gi;
        if (!isList(dst.b)) return commit((d) => M.tabletPlace(ctx, d, src, dst), msg);
        return commit((d) => M.gridPlace(ctx, d, src, dst), msg);
    }

    function removeAt(loc) {
        return commit((d) => M.removeIn(ctx, d, loc), `${nameOf(loc.id)} removed`);
    }

    // a button dropped on a phone page chip: onto that page (the end of its last group)
    function toPage(src, i) {
        return commit((d) => M.moveItemToPage(ctx, d, src, i), `${nameOf(src.id)} ${src.k === "new" ? "added" : "moved"} to page ${i + 1} (its first free cell)`);
    }

    // width of a grid entry (the tile's ¼ / ½ / 1 buttons, the selection bar): wider pushes out what is in the way
    // (removed - the message says what, Undo brings it back), narrower frees cells (editor/model.js setWidth)
    function setWidth(loc, w) {
        const G = M.gridAt(ctx, cfg, loc.b, loc.gi);
        if (!G) return false;
        const out = M.evictedBy(ctx, cfg, loc.b, loc.gi, loc.pos, w).map((x) => (M.isHead(x) ? "a header" : nameOf(x.id)));
        const msg = `${nameOf(loc.id)}: ${M.widthName(G, w)}` + (out.length ? ` - ${out.join(", ")} removed (Undo brings ${out.length > 1 ? "them" : "it"} back)` : "");
        return commit((d) => M.setWidth(ctx, d, loc.b, loc.gi, loc.pos, w), msg, sel && sameLoc(sel, loc));
    }
    // a phone page's lever on / off (page bar toggle, page menu)
    function setLever(i, on) {
        return commit((d) => M.setLever(ctx, d, i, on),
            `Page ${i + 1}: ${on ? "throttle lever on the left half - 2 button columns" : "no lever - a 4 x 7 button grid over the whole width"}`);
    }
    // "4 per row" (page bar, page without the lever): ½-wide buttons -> ¼, laid out again in order (editor/model.js)
    function quarterPage(i) {
        return commit((d) => M.quarterPage(ctx, d, i), `Page ${i + 1}: 4 buttons per row`);
    }
    // the stored entry at a grid location (its width / header text)
    function headEntry(loc) {
        const G = M.gridAt(ctx, cfg, loc.b, loc.gi);
        const i = G ? M.itemAtPos(G, loc.pos) : -1;
        return i >= 0 ? { G, e: G.items[i] } : null;
    }

    // ------------------------------------------------------------ groups
    const groupLabel = (b, gi) => {
        const g = groupsIn(cfg, b)[gi];
        const n = g && g.name ? t(g.name) : "";
        if (b === "t") return `Throttle column page ${gi + 1}${n ? ` "${n}"` : ""}`;
        if (b === "p") return `Page ${curPage + 1}`;
        const where = isTablet ? BLOCK_NAMES[b] + " " : "";
        return `${where}group ${gi + 1}${n ? ` "${n}"` : ""}`;
    };

    function swapGroups(a, z) {
        if (a.b === z.b && a.gi === z.gi) return false;
        return commit((d) => {
            const r = M.swapGroups(ctx, d, a, z);
            if (r !== undefined) return r;
            if (isTablet && !isList(a.b)) { view[a.b] = a.gi; view[z.b] = z.gi; }
        }, "Groups swapped");
    }

    function moveGroup(from, b, idx) {
        return commit((d) => {
            const r = M.moveGroup(ctx, d, from, b, idx);
            if (r !== undefined) return r;
            if (isTablet && !isList(b)) view[b] = from.b === b && idx > from.gi ? idx - 1 : idx;
        }, from.b === b ? "Group moved" : `Group moved to the ${BLOCK_NAMES[b]} block`);
    }

    function addGroup(b) {
        return commit((d) => {
            const r = M.addGroup(ctx, d, b);
            if (r !== undefined) return r;
            if (b !== "p") view[b] = groupsIn(d, b).length - 1;
        }, b === "t" ? "Page added - swipe left / right on the tablet" : "Group added - drop or place buttons into it");
    }

    // at once; the toast offers Undo
    function deleteGroup(b, gi) {
        const label = groupLabel(b, gi);
        const n = M.groupCount(ctx, groupsIn(cfg, b)[gi], b);
        const ok = commit((d) => {
            M.deleteGroup(ctx, d, b, gi);
            if (b !== "p") view[b] = Math.min(view[b], groupsIn(d, b).length - 1);
        });
        if (ok) undoToast(`${label.charAt(0).toUpperCase()}${label.slice(1)} deleted${n ? ` (${n} button${n > 1 ? "s" : ""})` : ""}`);
        if (ok && b === "t") view.t = Math.min(view.t, cfg.thrcol.groups.length - 1);
    }

    // admin preview: show group gi of block b
    function showGroup(b, gi) {
        view[b] = gi;
        cards.markView();
        preview?.render();
        applySel();
    }

    // ------------------------------------------------------------ tablet info-panel pages
    function placePanel(page, b, idx) {
        const from = M.panelOwner(cfg, page);
        const name = panelName(page);
        const msg = from === b ? (idx === 0 ? `${name}: start page of the ${BLOCK_NAMES[b]} panel` : `${BLOCK_NAMES[b]} panel: ${name} moved`)
            : from ? `${name} moved to the ${BLOCK_NAMES[b]} panel` : `${name} added to the ${BLOCK_NAMES[b]} panel`;
        return commit((d) => M.placePanelPage(d, page, b, idx), msg);
    }
    function removePanel(page) {
        const from = M.panelOwner(cfg, page);
        return commit((d) => M.removePanelPageOf(d, page), from ? `${panelName(page)} taken out of the ${BLOCK_NAMES[from]} panel` : "");
    }

    // ------------------------------------------------------------ selection
    const sameLoc = (a, z) => a && z && a.k === z.k && a.b === z.b && a.gi === z.gi && a.pos === z.pos;
    function selector(d) {
        if (!d) return "";
        if (d.k === "new") return `[data-k="new"][data-id="${d.id}"]`;
        if (d.k === "group") return `[data-k="group"][data-b="${d.b}"][data-gi="${d.gi}"]`;
        return `[data-k="item"][data-b="${d.b}"][data-gi="${d.gi}"][data-pos="${d.pos}"]`;
    }
    function setSel(d) { sel = d; applySel(); }
    function applySel() {
        for (const e of root.querySelectorAll(".is-sel")) e.classList.remove("is-sel");
        root.classList.toggle("has-sel", !!sel);
        for (const k of ["new", "item", "group"]) root.classList.toggle(`sel-${k}`, sel?.k === k);
        if (sel) for (const e of root.querySelectorAll(selector(sel))) e.classList.add("is-sel");
        if (!dnd?.active()) markDup(sel);
        renderBar();
    }
    function renderBar() {
        barText.textContent = "";
        barBtns.textContent = "";
        top.classList.toggle("has-sel", !!sel);
        bar.hidden = !sel;
        if (!sel) return;
        const add = (o, fn) => { const b = btn(o); b.addEventListener("click", fn); barBtns.append(b); return b; };
        const hint = (text) => h("span", "cked-barhint", { text });
        if (sel.k === "group") {
            const g = h("span", "cked-barchip cked-bargroup");
            g.append(icon("grip"), h("span", "lbl", { text: groupLabel(sel.b, sel.gi) }));
            barText.append(g, hint("tap another group's handle to swap them"));
        } else {
            const it = index.get(sel.id);
            const chip = h("span", "cked-barchip");
            if (it) tileContent(chip, it, isTablet);
            barText.append(chip, hint(sel.k === "new"
                ? (phoneDevice ? "tap a cell · or a button to replace it" : "tap an empty cell to place it, or a placed button to replace it")
                : (phoneDevice ? "tap a cell = move · a button = swap" : "tap an empty cell to move it, another button to swap")));
            if (sel.k === "item") {
                const he = isList(sel.b) ? headEntry(sel) : null;
                if (he && M.isHead(he.e)) {
                    // a header row: its text
                    const inp = h("input", "x4-field cked-headtext", { type: "text", maxlength: 60, "aria-label": "Header text", "data-fk": "headtext", enterkeyhint: "done" });
                    inp.value = he.e.head;
                    let snap = false;
                    const keep = sel;
                    inp.addEventListener("input", () => {
                        if (!snap) { pushUndo(); snap = true; }
                        const x = headEntry(keep);
                        if (x && M.isHead(x.e)) x.e.head = inp.value.slice(0, 60);
                        for (const tl of root.querySelectorAll(`${selector(keep)} .lbl`)) tl.textContent = inp.value || "Header";
                        refreshTools();
                        preview?.render();
                    });
                    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
                    barBtns.append(inp);
                } else if (he) {
                    // the widths this cell may have (¼ / ½ / full): a chosen one grows in place or is refused
                    const ws = M.widthsFor(ctx, he.G, he.e);
                    if (ws.length > 1) {
                        const sg = h("div", "x4-seg x4-seg--xs cked-wseg", { role: "group", "aria-label": "Width" });
                        for (const w of ws) {
                            const label = w >= he.G.cols ? "Full" : he.G.cols === 4 && w === 1 ? "¼" : "½";
                            const b = h("button", w === he.e.w ? "is-on" : "", { type: "button", text: label, "aria-pressed": w === he.e.w ? "true" : "false",
                                title: M.widthName(he.G, w), "data-fk": `wseg:${w}` });
                            const keep = sel;
                            b.addEventListener("click", () => { if (w !== he.e.w) setWidth(keep, w); });
                            sg.append(b);
                        }
                        barBtns.append(sg);
                    }
                }
                add({ icon: phoneDevice ? "trash" : "", text: phoneDevice ? "" : "Remove", variant: "danger", title: "Remove from the layout (Delete key)" }, () => removeAt(sel));
            }
        }
        add({ icon: "close", text: phoneDevice ? "" : "Cancel", title: "Nothing selected (Esc)" }, () => setSel(null));
    }

    // tap on a [data-k] element (click event, also mouse; Enter on chips)
    function tap(d, el) {
        if (d.k === "pchip") { cards.pageMenu(d.page, el); return; }
        if (d.k === "ptab") {
            if (d.i !== curPage) showPageTab(d.i);
            else cards.phonePageMenu(d.i, el);
            return;
        }
        if (d.k === "slot") {
            if (sel && sel.k !== "group") place(sel, d);
            else say("Pick a button first (palette or layout), then tap this cell - or drag it here", "", 2400);
            return;
        }
        if (d.k === "group") {
            if (sel?.k === "group") { if (sameLoc(sel, d)) setSel(null); else swapGroups(sel, d); }
            else setSel(d);
            return;
        }
        if (d.k === "new") {
            const on = !(sel?.k === "new" && sel.id === d.id);
            setSel(on ? d : null);
            if (on) palette.setOpen(false);                 // phone sheet: down, so the layout's cells are in reach
            return;
        }
        if (d.k === "item") {
            if (!sel || sel.k === "group") setSel(d);
            else if (sameLoc(sel, d)) setSel(null);
            else place(sel, d);
        }
    }

    // ------------------------------------------------------------ phone pages
    function showPageTab(i) {
        if (i === curPage) return;
        curPage = i;
        if (sel && sel.k !== "new") sel = null;               // a palette button stays picked: place it on this page
        render();
    }

    function addPage() {
        commit((d) => {
            const r = M.addPage(d);
            if (r !== undefined) return r;
            curPage = d.pages.length - 1;
        }, "Page added - swipe left / right on the phone");
    }

    // at once (page i, default the shown one); the toast offers Undo
    function deletePage(i = curPage) {
        const p = cfg.pages[i];
        if (!p) return;
        const n = p.items.filter((e) => !M.isHead(e)).length;
        const back = curPage;
        const ok = commit((d) => {
            const r = M.deletePage(d, i);
            if (r !== undefined) return r;
            curPage = Math.min(back > i ? back - 1 : back, d.pages.length - 1);
        });
        // Undo from the toast brings the page back and shows it again
        if (ok) undoToast(`Page ${i + 1} deleted${n ? ` (${n} button${n > 1 ? "s" : ""})` : ""}`, () => { curPage = i; });
    }

    function movePage(from, idx) {
        const at = idx > from ? idx - 1 : idx;
        return commit((d) => {
            const r = M.movePage(d, from, idx);
            if (r !== undefined) return r;
            if (curPage === from) curPage = at;
            else if (from < curPage && at >= curPage) curPage--;
            else if (from > curPage && at <= curPage) curPage++;
        }, `Page ${from + 1} is now page ${at + 1}`);
    }

    // ------------------------------------------------------------ render all
    // Keyed partial render (cards.js): unchanged parts stay; a focused control that was rebuilt gets the focus back
    // (same data-fk), scroll positions of the scroll boxes (data-sk) are kept.
    function render() {
        closeMenu();
        if (!isTablet) curPage = Math.max(0, Math.min(curPage, cfg.pages.length - 1));
        const active = document.activeElement;
        const fk = active && root.contains(active) ? active.closest("[data-fk]")?.dataset.fk : null;
        const scrolls = {};
        for (const e of root.querySelectorAll("[data-sk]")) scrolls[e.dataset.sk] = e.scrollTop;
        cards.render();
        cards.markView();
        preview?.render();
        refreshTools();
        markUsed();
        applySel();
        dnd?.refresh();
        for (const e of root.querySelectorAll("[data-sk]")) if (scrolls[e.dataset.sk] !== undefined) e.scrollTop = scrolls[e.dataset.sk];
        if (fk && !root.contains(document.activeElement)) {
            const again = root.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
            if (again && !again.disabled) again.focus({ preventScroll: true });
        }
    }

    // ------------------------------------------------------------ header actions
    const setMode = (m) => { if ((cfg.mode === "map") !== (m === "map")) commit((d) => { d.mode = m; }, m === "map" ? "Mode: map only (while playing)" : "Mode: cockpit"); };
    bUndo.addEventListener("click", doUndo);
    bRedo.addEventListener("click", doRedo);
    function revert() { if (isDirty()) replaceAll(saved, "Back to the saved layout (Undo goes back)"); }
    async function loadDefaults() {
        const ok = await confirmSheet({
            title: `Load the factory ${devName.toLowerCase()} layout?`,
            text: "It replaces the layout in the editor. Undo goes back; nothing is stored until you Save.",
            confirm: "Load defaults", danger: true,
        });
        if (ok) replaceAll(normalize(clone(catalog.defaults[device]), catalog, device).config, "Factory layout loaded - Save to keep it");
    }
    bMore.addEventListener("click", () => {
        const map = cfg.mode === "map";
        const items = [
            { head: "While playing" },
            { label: "Cockpit", checked: !map, hint: "the buttons", run: () => setMode("cockpit") },
            { label: "Map only", checked: map, hint: "Companion map", run: () => setMode("map") },
            { sep: true, label: "Revert", icon: "revert", disabled: !isDirty(), hint: isDirty() ? "to the saved layout" : "nothing changed", run: revert },
            { label: "Defaults…", icon: "reset", hint: "factory layout", run: loadDefaults },
        ];
        if (opts.onHide) items.push({ sep: true, label: "Hide editor", icon: "hide", hint: "show the cockpit", run: () => opts.onHide?.() });
        openMenu(bMore, items, { label: "Editor options", align: "end" });
    });
    const helpLines = () => [
        "Drag a button from the palette onto a cell. Onto a placed button: swap (a palette button replaces it).",
        phoneDevice || !admin ? "Touch: hold a button briefly, then drag - a plain swipe scrolls." : "Or tap a button, then tap the place it goes.",
        ...(phoneDevice || !admin ? ["Or tap a button, then tap the place it goes."] : []),
        "Every button stays in the cell you put it in; empty cells stay empty. A button may be placed more than once - while you drag it, its other places light up.",
        "Group handles drag too (also into another block); tap two handles to swap the groups.",
        isTablet ? "Info panel pages: drag the chips between the Pages tray and the columns; tap a chip for its options."
            : "Drop a button on a page chip to move it to that page; Lever on / off beside the chips; tap the shown page's chip for its options.",
        "Drop on the palette = remove. Deleting shows Undo.",
        { text: `Keys: Space picks up, arrows move, Space drops, Esc cancels · Ctrl+Z undo, Ctrl+Shift+Z redo${admin ? ", Ctrl+S save" : ""}.`, dim: true },
        ...(admin ? [] : [{ text: "Cockpit buttons are off while this is open. Save applies the layout at once.", dim: true }]),
    ];
    bInfo.addEventListener("click", () => openPopover(bInfo, { title: "How it works", lines: helpLines(), align: "end" }));
    function replaceAll(next, msg) {
        commit((d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, clone(next)); }, msg);
    }
    // the Save button says what happens: Saving… -> Saved (a check), then Save again
    let saveTimer = 0;
    function saveLabel(text, ic) {
        clearTimeout(saveTimer);
        bSave.textContent = "";
        if (ic) bSave.append(icon(ic));
        bSave.append(document.createTextNode(text));
        bSave.classList.toggle("is-busy", text === "Saving…");
        refreshTools();
    }
    async function doSave() {
        if (saving) return;
        saving = true;
        bSave.disabled = true;
        saveLabel("Saving…");
        say("");
        try {
            const { config, warnings } = normalize(cfg, catalog, device);
            await opts.save(config);
            saved = clone(config);
            cfg = clone(config);
            saving = false;
            render();
            saveLabel("Saved", "check");
            saveTimer = setTimeout(() => saveLabel("Save"), 2200);
            // on a device the page reloads now: the toast stays until then
            say(warnings.length ? `Saved (note: ${warnings[0]})` : opts.savedText || "Saved", "ok", admin ? 5000 : 0);
            opts.onSaved?.(config);
        } catch (e) {
            saving = false;
            saveLabel("Save");
            toasts.show(`NOT saved: ${e.message || e}`, { kind: "err", key: "say", action: { label: "Retry", run: doSave } });
        } finally {
            saving = false;
            bSave.disabled = false;
            refreshTools();
        }
    }
    bSave.addEventListener("click", doSave);

    // ------------------------------------------------------------ drag & drop (ui/dnd.js)
    function makeGhost(src, el) {
        if (src.k === "group") {
            const g = h("div", "cked-ghost cked-gghost");
            g.append(icon("grip"), h("span", "", { text: groupLabel(src.b, src.gi) }));
            return g;
        }
        if (src.k === "pchip" || src.k === "ptab") {
            const g = el.cloneNode(true);
            g.removeAttribute("data-k");
            g.classList.remove("is-src", "is-press", "is-on");
            g.classList.add("cked-ghost", "cked-cghost");
            return g;
        }
        const g = h("div", "x4-tile cked-tile cked-ghost");
        const it = index.get(src.id);
        if (it) tileContent(g, it, isTablet);
        const r = el.getBoundingClientRect();
        const span2 = it && spanOf(it) === 2;
        g.style.width = `${Math.round(Math.max(span2 ? 120 : 64, Math.min(r.width, span2 ? 220 : 130)))}px`;
        g.style.height = `${Math.round(Math.max(52, Math.min(r.height, 80)))}px`;
        return g;
    }
    function makeGap(src, list, own) {
        const kind = list.dataset.list;
        const g = h("div", `cked-gap cked-gap-${kind}`);
        const r = own?.getBoundingClientRect();
        if (kind === "groups") g.style.height = `${Math.round(r?.height || 72)}px`;
        else if (kind === "pages" || kind === "ptabs") {
            g.style.width = `${Math.round(r?.width || (src.k === "pchip" ? 96 : 52))}px`;
            if (r?.height) g.style.height = `${Math.round(r.height)}px`;
        }
        return g;
    }
    function describe(el) {
        const d = el.dataset;
        if (d.k === "new") return { k: "new", id: d.id };
        if (d.k === "group") return { k: "group", b: d.b, gi: +d.gi };
        if (d.k === "pchip") return { k: "pchip", page: d.page, b: d.b || null, i: d.i === "" ? -1 : +d.i, tray: "tray" in d };
        if (d.k === "ptab") return { k: "ptab", i: +d.i };
        return { k: d.k, b: d.b, gi: +d.gi, pos: +d.pos, id: d.id };
    }
    const isButton = (src) => src.k === "new" || src.k === "item";
    function accepts(src, w) {
        if (w.k === "trash") {
            const takes = (w.el.dataset.trash || "").split(" ");
            if (!takes.includes(src.k)) return false;
            return src.k === "pchip" ? !!M.panelOwner(cfg, src.page) : src.k === "item";
        }
        if (w.k === "list") {
            if (w.list === "groups") return src.k === "group" && isList(src.b) === isList(w.el.dataset.b) && (!isTablet || src.b === w.el.dataset.b || !isList(src.b));
            if (w.list === "pages") return src.k === "pchip";
            if (w.list === "ptabs") return src.k === "ptab";
            return false;
        }
        if (!isButton(src)) return false;
        if (w.k === "ptab") return !isTablet && (src.k === "new" || w.i !== curPage);
        if (w.k === "item") return !(isTablet && src.k === "item" && isList(src.b) !== isList(w.b));
        return w.k === "slot" || w.k === "into";
    }
    function listTarget(src, list, before) {
        const kind = list.dataset.list;
        const b = list.dataset.b;
        if (kind === "groups") {
            const idx = before ? +before.dataset.gi : groupsIn(cfg, b).length;
            if (src.b === b && (idx === src.gi || idx === src.gi + 1)) return { k: "self" };
            return { k: "gpos", b, idx };
        }
        if (kind === "pages") {
            const idx = before ? +before.dataset.i : cfg.panels[b].length;
            if (src.b === b && (idx === src.i || idx === src.i + 1)) return { k: "self" };
            return { k: "ppos", b, idx };
        }
        if (kind === "ptabs") {
            const idx = before ? +before.dataset.i : cfg.pages.length;
            if (idx === src.i || idx === src.i + 1) return { k: "self" };
            return { k: "tpos", idx };
        }
        return null;
    }
    // the dragged page chip's own chip in a column strip (also when the drag started in the tray)
    const listItemOf = (src, list) => (src.k === "pchip" ? list.querySelector(`[data-li][data-page="${src.page}"]`) : undefined);
    const cardsQ = (s) => cards.el.querySelector(s);
    // keyboard drop: where the focus goes afterwards
    function focusAfter(src, tg) {
        if (tg.k === "gpos") {
            const idx = tg.b === src.b && tg.idx > src.gi ? tg.idx - 1 : tg.idx;
            return cardsQ(`[data-k="group"][data-b="${tg.b}"][data-gi="${idx}"]`);
        }
        if (tg.k === "ppos" || (tg.k === "trash" && src.k === "pchip")) return cardsQ(`[data-k="pchip"][data-page="${src.page}"]`);
        if (tg.k === "tpos") return cardsQ(`[data-k="ptab"][data-i="${curPage}"]`);
        if (tg.k === "ptab") return cardsQ(`[data-k="ptab"][data-i="${tg.i}"]`);
        if (tg.k === "item" || tg.k === "slot") {
            return cardsQ(`[data-k="item"][data-b="${tg.b}"][data-gi="${tg.gi}"][data-pos="${tg.pos}"]`) || cardsQ(`[data-b="${tg.b}"][data-gi="${tg.gi}"][data-pos="${tg.pos}"]`);
        }
        return null;
    }
    function onDrop(src, tg, how) {
        if (src.k === "group") { if (tg.k === "gpos") moveGroup(src, tg.b, tg.idx); }
        else if (src.k === "pchip") {
            if (tg.k === "ppos") placePanel(src.page, tg.b, tg.idx);
            else if (tg.k === "trash") removePanel(src.page);
        } else if (src.k === "ptab") { if (tg.k === "tpos") movePage(src.i, tg.idx); }
        else if (tg.k === "trash") removeAt(src);
        else if (tg.k === "ptab") toPage(src, tg.i);
        else if (tg.k === "item" || tg.k === "slot" || tg.k === "into") place(src, tg);
        return how.keyboard ? focusAfter(src, tg) : undefined;
    }
    // announcements of the keyboard / pointer drag (aria-live)
    function srcLabel(src) {
        if (src.k === "group") return groupLabel(src.b, src.gi);
        if (src.k === "pchip") return `${panelName(src.page)} page`;
        if (src.k === "ptab") return `Page ${src.i + 1}`;
        return nameOf(src.id);
    }
    function targetLabel(src, tg) {
        if (!tg) return "no place";
        switch (tg.k) {
            case "self": return "its own place";
            case "trash": return src.k === "pchip" ? "remove from its panel" : "remove";
            case "item": return `onto ${nameOf(tg.id)} (${src.k === "new" ? "replace" : "swap"}), ${groupLabel(tg.b, tg.gi)}`;
            case "slot": return isList(tg.b) ? `empty cell row ${Math.floor(tg.pos / (M.gridAt(ctx, cfg, tg.b, tg.gi)?.cols || 2)) + 1} column ${(tg.pos % (M.gridAt(ctx, cfg, tg.b, tg.gi)?.cols || 2)) + 1}, ${groupLabel(tg.b, tg.gi)}`
                : `empty cell ${tg.pos + 1}, ${groupLabel(tg.b, tg.gi)}`;
            case "into": return groupLabel(tg.b, tg.gi);
            case "gpos": return `position ${(tg.b === src.b && tg.idx > src.gi ? tg.idx : tg.idx + 1)}${isTablet ? `, ${tg.b === "t" ? "throttle column" : `${BLOCK_NAMES[tg.b]} block`}` : ""}`;
            case "ppos": return `position ${(tg.b === src.b && tg.idx > src.i ? tg.idx : tg.idx + 1)} of the ${BLOCK_NAMES[tg.b]} panel${tg.idx === 0 ? " (start page)" : ""}`;
            case "tpos": return `page position ${tg.idx > src.i ? tg.idx : tg.idx + 1}`;
            case "ptab": return `page ${tg.i + 1}`;
            default: return "";
        }
    }
    const dnd = createDnd(root, {
        holdMs: HOLD_MS, describe, sameLoc, ghost: makeGhost, gap: makeGap, accepts, listTarget, listItemOf,
        canDrag: (d) => d.k !== "slot",
        enterTaps: (d) => d.k === "pchip" || d.k === "ptab",
        noAutoScroll: palette.list,
        scrollSel: ".cked-scroll", ghostSel: ".cked-ghost", ignoreSel: ".cked-bar", kbdSel: ".cked-cards",
        onTap: tap,
        onArea: (g) => { if (sel && sel.k !== "group") place(sel, { k: "into", b: g.b, gi: g.gi }); },   // first free cell there
        onDrop,
        onStart: (src) => { closeMenu(); markDup(src); if (src.k === "new" || src.k === "item") palette.setOpen(false); },
        onEnd: () => { if (!sel) markDup(null); },
        say: {
            lifted: (src, kbd) => `${srcLabel(src)} picked up.${kbd ? " Arrow keys choose the place, Space drops, Escape cancels." : ""}`,
            target: (src, tg) => targetLabel(src, tg),
            dropped: (src, tg) => `${srcLabel(src)} dropped: ${targetLabel(src, tg)}.`,
            cancelled: (src) => `${srcLabel(src)}: drag cancelled.`,
        },
    });

    const live = () => root.isConnected && !root.hidden;
    listen(window, "keydown", (e) => {
        if (!live()) return;
        if (e.key === "Escape") { if (!dnd.cancel() && sel) setSel(null); return; }
        const mod = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        if (admin && mod && !e.shiftKey && !e.altKey && key === "s") { e.preventDefault(); doSave(); return; }
        if (e.target.closest?.("input, textarea") || document.querySelector(".x4-sheet-back")) return;
        if (mod && !e.altKey && ((key === "z" && e.shiftKey) || (key === "y" && e.ctrlKey && !e.shiftKey))) { e.preventDefault(); doRedo(); }
        else if (mod && !e.shiftKey && !e.altKey && key === "z") { e.preventDefault(); doUndo(); }
        else if ((e.key === "Delete" || e.key === "Backspace") && sel?.k === "item") { e.preventDefault(); removeAt(sel); }
    });

    loadTexts?.().then(() => { textsVersion++; render(); palette.build(); }).catch(() => {});
    palette.build();
    render();

    return {
        el: root,
        show() { root.hidden = false; document.body.classList.add("cked-open"); if (panes) panes.apply(); else preview?.fit(); },
        hide() { closeMenu(); dnd.cancel(); root.hidden = true; document.body.classList.remove("cked-open"); },
        destroy() { closeMenu(); dnd.destroy(); panes?.destroy(); preview?.destroy(); for (const f of cleanups.splice(0)) f(); root.remove(); document.body.classList.remove("cked-open"); },
        get config() { return clone(cfg); },
        get dirty() { return isDirty(); },
    };
}
