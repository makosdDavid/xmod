// Layout editor - ONE module for both places it is used:
//   * on the device itself (variant "device"): tablet cockpit / phone page, opened by ckshell.js while no save is loaded;
//   * the browser admin page admin.html (variant "admin"): the same editor + a live preview of the device at its real
//     proportions (interactive: the preview's cells are drop / tap targets too).
//
// Interaction - the same for touch and mouse:
//   * TAP-TO-PLACE: tap a button (palette or layout) -> it is selected (glow + the bar under the header says what to
//     do); tap an empty cell -> it goes there; tap another placed button -> the two SWAP (a palette button REPLACES it);
//     tap a group card's free area -> first free cell of that group. Tap the selection again / Cancel / Esc -> nothing
//     selected. The bar has Remove (and on the phone: Full width).
//   * DRAG: mouse - at once; touch - hold ~0.25 s (a plain swipe scrolls, never drags). A ghost follows the finger, the
//     cell under it lights up, the list scrolls near its edges. Drop on a button = swap, on an empty cell = move, on the
//     palette = remove. Hold + release without moving = select (as a tap).
//   * GROUPS: tap the grip (⋮⋮ + number) of one group, then of another -> swap; drag the grip -> reorder; ▲ ▼;
//     rename inline; + Group; ✕ (asks when the group still has buttons).
//   * Undo (40 steps, Ctrl+Z), Revert (= last saved), Defaults (factory layout), Save (shows success / failure).
// Tablet: a group is a fixed 2 x 4 cell grid - positions are kept (an emptied cell stays empty: an "Empty cell" spacer
// in the saved list, trailing ones are dropped). Each column (l / c / r) can be the info panel (+ its bottom block) or
// one full-height throttle lever (at most one lever per layout: a throttle column or a throttle block). An info panel
// has its page list (1..6 pages, first = start page; tabs under the panel). The throttle column has its own button
// grid beside the lever - the phone's model (groups of an ordered list in 2 columns, ⇔ = full width), b = "t".
// Phone: 1..8 pages (tabs above the groups: + Page / Delete page, Lever on / off, Panel = an MFD page on top); a page's
// groups are an ordered list shown in 2 columns (⇔ = full width). The group / button actions work on the shown page.
// The config format is the one of layoutgen.js.

import { t, loadTexts } from "../../core/engine/i18n.js";
import { fillSymbol } from "../../core/engine/symbols.js";
import { BLOCK_IDS, BLOCK_NAMES, MAX_CELLS, MAX_GROUPS, MAX_PHONE_GROUPS, MAX_PHONE_ITEMS, MAX_PHONE_PAGES, PHONE_PANELS,
    PANEL_PAGES, MAX_PANEL_PAGES, DEFAULT_PANELS, PANEL_MFD, catalogIndex, columnOf, flow, forDevice, forThrcol, normalize,
    panelHidden, panelTabs, spanOf, THRCOL_H, THRCOL_MAX_ROWS, thrcolHeight, thrcolFreeRows } from "./layoutgen.js";

const clone = (o) => JSON.parse(JSON.stringify(o));
const UNDO_MAX = 40;
const HOLD_MS = 250;
// tablet canvas geometry of the bottom blocks - the numbers of layoutgen.js (preview only)
const TAB = {
    w: 1800, h: 1200, frameX: { l: 24, c: 613, r: 1203 }, frameY: 846, frameW: 573, frameH: 330,
    head: 874, cellX: [0, 132, 265, 397], cellW: 124, rowY: [904, 1034], rowH: 96, bottom: 1130,
};
const PHONE = { w: 412, h: 915 };

function h(tag, cls, attrs) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "text") e.textContent = v;
        else if (k === "title") e.title = v;
        else e.setAttribute(k, v === true ? "" : String(v));
    }
    return e;
}
const btn = (cls, text, title) => h("button", `cked-btn ${cls || ""}`, { type: "button", text, title });
const px = (el, x, y, w, hh) => Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });

export function createEditor(opts) {
    const device = opts.device;                      // layout kind: "tablet" | "phone"
    const admin = opts.variant === "admin";
    const catalog = opts.catalog;
    const index = catalogIndex(catalog);
    const isTablet = device === "tablet";
    const devName = opts.deviceName || (isTablet ? "Tablet" : "Phone");
    const SPACER = (catalog.items || []).find((it) => it.spacer && forDevice(it, device))?.id || "";
    // list model (ordered items in 2 columns): the phone's groups and the tablet throttle column's grid (b = "t")
    const isList = (b) => !isTablet || b === "t";
    const onPalette = (it) => (isTablet ? forThrcol(it) : forDevice(it, device));
    let saved = normalize(opts.config || catalog.defaults[device], catalog, device).config;
    let cfg = clone(saved);
    let sel = null;                                  // { k: "new", id } | { k: "item", b, gi, pos, id } | { k: "group", b, gi }
    let saving = false;
    const undo = [];
    const view = { l: 0, c: 0, r: 0 };               // admin preview: the group shown in each tablet block
    let curPage = 0;                                 // phone: the page shown (index into cfg.pages)
    const pageOf = (d) => d.pages[Math.max(0, Math.min(curPage, d.pages.length - 1))];
    const panelName = (id) => { const s = t(`@page_${id}`); return s && s !== `page_${id}` ? s : id.charAt(0).toUpperCase() + id.slice(1); };
    const cleanups = [];
    const listen = (target, type, fn, o) => { target.addEventListener(type, fn, o); cleanups.push(() => target.removeEventListener(type, fn, o)); };
    loadTexts?.().then(() => { render(); buildPalette(); }).catch(() => {});

    // ------------------------------------------------------------ DOM
    const root = h("div", "cked", { "data-device": device, "data-variant": admin ? "admin" : "device" });
    const top = h("header", "cked-top");
    const titles = h("div", "cked-titles");
    titles.append(h("div", "cked-title", { text: opts.title || `${devName} layout` }),
        h("div", "cked-note", { text: admin ? `One layout for every ${devName.toLowerCase()} - stored by the PC helper` : "Cockpit buttons are off while this is open. Save applies the layout at once." }));
    const modeSeg = h("div", "cked-seg cked-mode", { role: "group", title: "What this device shows while playing" });
    const mCockpit = h("button", "", { type: "button", text: "Cockpit" });
    const mMap = h("button", "", { type: "button", text: "Map only" });
    modeSeg.append(mCockpit, mMap);
    const status = h("div", "cked-status", { role: "status", "aria-live": "polite" });
    const bUndo = btn("", "Undo", "Undo the last change (Ctrl+Z)");
    const bRevert = btn("", "Revert", "Back to the last saved layout");
    const bReset = btn("", "Defaults", "Load the factory layout (Save afterwards to keep it)");
    const bHide = opts.onHide ? btn("", "Hide", "Hide the editor (show the cockpit)") : null;
    const bSave = btn("cked-primary", "Save", `Save for every ${devName.toLowerCase()}`);
    const tools = h("div", "cked-tools");
    tools.append(...[bUndo, bRevert, bReset, bHide, bSave].filter(Boolean));
    if (opts.headerStart) top.append(opts.headerStart);
    top.append(titles, modeSeg, status, tools);

    const bar = h("div", "cked-bar");
    const barText = h("div", "cked-bartext");
    const barBtns = h("div", "cked-barbtns");
    bar.append(barText, barBtns);

    const body = h("div", "cked-body");
    const pal = h("aside", "cked-pal", { "data-drop": "trash" });
    const search = h("input", "cked-search", { type: "search", placeholder: "Search buttons…", "aria-label": "Search buttons" });
    const palCats = h("div", "cked-palcats", { role: "group", "aria-label": "Categories" });
    const palList = h("div", "cked-pal-list cked-scroll", { "data-sk": "pal" });
    const palTrash = h("div", "cked-trash", { text: "Drop here to remove" });
    pal.append(search, palCats, palList, palTrash);
    const main = h("main", "cked-main");
    const cards = h("div", "cked-cards cked-scroll", { "data-sk": "cards" });
    let pvHost = null, pvBox = null;
    if (admin) {
        pvHost = h("div", "cked-pvhost");
        pvBox = h("div", "cked-pvbox");
        pvHost.append(pvBox);
        main.append(pvHost, cards);
    } else {
        main.append(cards);
    }
    if (isTablet || admin) body.append(pal, main); else body.append(main, pal);
    root.append(top, bar, body);

    // ------------------------------------------------------------ status + tools
    let statusTimer = 0;
    const baseStatus = opts.helperOk === false ? ["PC helper not reachable - Save will fail", "err"] : ["", ""];
    function say(text, kind, ms) {
        clearTimeout(statusTimer);
        status.textContent = text || "";
        status.className = "cked-status" + (kind ? ` is-${kind}` : "") + (text ? " is-shown" : "");
        if (ms) statusTimer = setTimeout(() => say(...baseStatus), ms);
    }
    say(...baseStatus);
    const isDirty = () => JSON.stringify(cfg) !== JSON.stringify(saved);
    function refreshTools() {
        const d = isDirty();
        bSave.classList.toggle("is-dirty", d);
        bSave.textContent = d ? "Save •" : "Save";
        bUndo.disabled = !undo.length;
        bRevert.disabled = !d;
        root.classList.toggle("is-dirty", d);
        mCockpit.classList.toggle("is-on", cfg.mode !== "map");
        mMap.classList.toggle("is-on", cfg.mode === "map");
    }

    // every change goes through here: on a copy, refused with a message, undoable
    function commit(fn, okMsg, keepSel) {
        const draft = clone(cfg);
        let res;
        try { res = fn(draft); } catch (e) { res = e.message || String(e); }
        if (typeof res === "string") { say(res, "err", 3000); return false; }
        if (res === false) return false;
        // the throttle column's grid holds only what fits the column height (as in the cockpit, no scrolling)
        if (isTablet && draft.thrcol && cfg.thrcol) {
            const hN = thrcolHeight(draft.thrcol.groups, index);
            if (hN > THRCOL_H && hN > thrcolHeight(cfg.thrcol.groups, index)) {
                say(`The throttle column is full (${THRCOL_MAX_ROWS} rows of 2 buttons; a group name takes a third of a row) - remove something first`, "err", 3500);
                return false;
            }
        }
        undo.push(JSON.stringify(cfg));
        if (undo.length > UNDO_MAX) undo.shift();
        cfg = draft;
        if (!keepSel) sel = null;
        render();
        if (okMsg) say(okMsg, "ok", 1800);
        return true;
    }
    function doUndo() {
        if (!undo.length) { say("Nothing to undo", "", 1500); return; }
        cfg = JSON.parse(undo.pop());
        sel = null;
        render();
        say("Undone", "ok", 1500);
    }

    // ------------------------------------------------------------ names / tiles
    const nameOf = (id) => { const it = index.get(id); return it ? (it.spacer ? "Empty cell" : it.text || it.name || id) : id; };
    function tileContent(tile, item) {
        const sym = h("span", "sym");
        if (item.svg) sym.innerHTML = item.svg;                       // catalog.json (own file): phone throttle arrows
        else {
            const s = item.def?.symbol || item.parts?.[0]?.def?.symbol;
            if (s) fillSymbol(sym, s);
        }
        const lbl = h("span", "lbl", { text: item.spacer ? (isTablet ? "empty" : "gap") : item.span === 2 ? `${item.text} 1-4` : item.text });
        tile.append(sym, lbl);
        tile.title = item.spacer ? "Empty cell / gap" : item.name || item.text || item.id;
        if (item.spacer) tile.classList.add("is-spacer");
        if (item.throttle !== undefined) tile.classList.add("is-thr");
        if (spanOf(item) === 2) tile.classList.add("is-span2");
    }

    // ------------------------------------------------------------ palette
    let catFilter = "";
    function buildPalette() {
        const keep = palList.scrollTop;
        palList.textContent = "";
        palCats.textContent = "";
        const q = search.value.trim().toLowerCase();
        const cats = catalog.categories || [];
        const all = (catalog.items || []).filter(onPalette);
        const present = [...cats.filter((c) => all.some((it) => (it.cat || "Other") === c)),
            ...[...new Set(all.map((it) => it.cat || "Other"))].filter((c) => !cats.includes(c))];
        for (const c of ["", ...present]) {
            const chip = h("button", "cked-chip" + (catFilter === c ? " is-on" : ""), { type: "button", text: c || "All" });
            chip.addEventListener("click", () => { catFilter = catFilter === c ? "" : c; buildPalette(); palList.scrollTop = 0; });
            palCats.append(chip);
        }
        const items = all.filter((it) => (!catFilter || (it.cat || "Other") === catFilter) &&
            (!q || `${it.name} ${it.text} ${it.id} ${it.cat}`.toLowerCase().includes(q)));
        const byCat = new Map();
        for (const it of items) {
            const c = it.cat || "Other";
            if (!byCat.has(c)) byCat.set(c, []);
            byCat.get(c).push(it);
        }
        for (const c of present.filter((x) => byCat.has(x))) {
            palList.append(h("div", "cked-cat", { text: c }));
            const grid = h("div", "cked-palgrid");
            for (const it of byCat.get(c)) {
                const tile = h("div", "cked-tile cked-ptile", { "data-k": "new", "data-id": it.id });
                tileContent(tile, it);
                grid.append(tile);
            }
            palList.append(grid);
        }
        if (!items.length) palList.append(h("div", "cked-empty", { text: "No button matches." }));
        palList.scrollTop = keep;
        markUsed();
        applySel();
    }
    search.addEventListener("input", buildPalette);

    function markUsed() {
        const used = new Set();
        if (isTablet) {
            for (const b of BLOCK_IDS) for (const g of cfg.blocks[b].groups) for (const id of g.cells) used.add(id);
            if (BLOCK_IDS.some((b) => cfg.columns[b] === "throttle")) for (const g of cfg.thrcol.groups) for (const e of g.items) used.add(e.id);
        }
        else for (const p of cfg.pages) for (const g of p.groups) for (const e of g.items) used.add(e.id);
        for (const tl of palList.querySelectorAll(".cked-ptile")) tl.classList.toggle("is-used", used.has(tl.dataset.id) && !index.get(tl.dataset.id)?.spacer);
    }

    // ------------------------------------------------------------ model: tablet cells (2 x 4, positions kept)
    // a group's cell list -> 8 cells: { id, span } at the start cell, "cont" on the 2nd cell of a double-wide one, null = free
    function toCells(list) {
        const arr = new Array(MAX_CELLS).fill(null);
        for (const p of flow(list, index) || []) {
            if (!p.item || p.item.spacer) continue;
            const c = p.row * 4 + p.col;
            arr[c] = { id: p.id, span: p.span };
            for (let k = 1; k < p.span; k++) arr[c + k] = "cont";
        }
        return arr;
    }
    function fromCells(arr) {
        const out = [];
        for (let c = 0; c < MAX_CELLS; c++) {
            const v = arr[c];
            if (v === "cont") continue;
            if (v) out.push(v.id);
            else if (SPACER) out.push(SPACER);
        }
        while (out.length && out[out.length - 1] === SPACER) out.pop();
        return out;
    }
    const canPut = (arr, cell, span) => cell >= 0 && cell + span <= MAX_CELLS && Math.floor(cell / 4) === Math.floor((cell + span - 1) / 4) &&
        arr.slice(cell, cell + span).every((v) => v === null);
    function putAt(arr, cell, v) { arr[cell] = v; for (let k = 1; k < v.span; k++) arr[cell + k] = "cont"; }
    function clearAt(arr, cell) { const v = arr[cell]; if (!v || v === "cont") return; for (let k = 0; k < v.span; k++) arr[cell + k] = null; }
    function firstFree(arr, span) { for (let c = 0; c < MAX_CELLS; c++) if (canPut(arr, c, span)) return c; return -1; }
    const NO_ROOM2 = "A double-wide button needs two free cells side by side in one row";

    function tabletPlace(d, src, dst) {
        const blkD = d.blocks[dst.b];
        if (d.columns[dst.b] === "throttle") return "That column is the throttle lever";
        if (blkD.kind === "throttle") return "That block is the throttle module";
        const gD = blkD.groups[dst.gi];
        if (src.k === "new") {
            const it = index.get(src.id);
            if (!forDevice(it, "tablet")) return `${nameOf(src.id)} works only in the throttle column's grid (beside the lever)`;
            const span = spanOf(it);
            const arr = toCells(gD.cells);
            let cell = dst.k === "into" ? firstFree(arr, span) : dst.pos;
            if (cell < 0) return "That group is full (2 x 4 cells)";
            if (dst.k === "item") clearAt(arr, cell);                 // replace
            if (it.spacer) { gD.cells = fromCells(arr); return; }      // "Empty cell" from the palette = clear it
            if (!canPut(arr, cell, span)) return span === 2 ? NO_ROOM2 : "That cell is taken";
            putAt(arr, cell, { id: src.id, span });
            gD.cells = fromCells(arr);
            return;
        }
        const gS = d.blocks[src.b].groups[src.gi];
        const same = gS === gD;
        const arrS = toCells(gS.cells);
        const arrD = same ? arrS : toCells(gD.cells);
        const a = arrS[src.pos];
        if (!a || a === "cont") return false;
        if (dst.k === "item") {
            if (same && dst.pos === src.pos) return false;
            const o = arrD[dst.pos];
            if (!o || o === "cont") return false;
            if (o.span === a.span) { arrS[src.pos] = o; arrD[dst.pos] = a; }
            else {                                                    // different widths: free both, put each in the other's place
                clearAt(arrS, src.pos);
                clearAt(arrD, dst.pos);
                if (!canPut(arrD, dst.pos, a.span)) return a.span === 2 ? NO_ROOM2 : "Cannot swap these two here";
                putAt(arrD, dst.pos, a);
                if (!canPut(arrS, src.pos, o.span)) return o.span === 2 ? NO_ROOM2 : "Cannot swap these two here";
                putAt(arrS, src.pos, o);
            }
        } else {
            clearAt(arrS, src.pos);
            const cell = dst.k === "into" ? firstFree(arrD, a.span) : dst.pos;
            if (cell < 0) return "That group is full (2 x 4 cells)";
            if (!canPut(arrD, cell, a.span)) return a.span === 2 ? NO_ROOM2 : "That cell is taken";
            putAt(arrD, cell, a);
        }
        gS.cells = fromCells(arrS);
        if (!same) gD.cells = fromCells(arrD);
    }

    // ------------------------------------------------------------ model: phone (ordered list, 2 columns)
    function phonePlace(d, src, dst) {
        if (dst.b === "t" && !BLOCK_IDS.some((b) => d.columns[b] === "throttle")) return "No throttle column";
        const gD = groupsIn(d, dst.b)[dst.gi];
        const onEntry = dst.k === "item";
        // insertion index of a slot (an empty cell or "+ new row"); a group card = the end of the group
        const insAt = dst.k === "slot" ? Math.max(0, Math.min(dst.pos, gD.items.length)) : gD.items.length;
        const tgt = onEntry ? gD.items[dst.pos] : null;
        const tgtWide = !!tgt && (tgt.wide || index.get(tgt.id)?.span === 2);
        if (src.k === "new") {
            if (onEntry && tgtWide && index.get(tgt.id)?.span !== 2) {   // onto a full-width button: halve it, new one beside it
                if (gD.items.length >= MAX_PHONE_ITEMS) return `At most ${MAX_PHONE_ITEMS} buttons per group`;
                delete tgt.wide;
                gD.items.splice(dst.pos + 1, 0, { id: src.id });
                return;
            }
            if (onEntry) { gD.items[dst.pos] = { id: src.id }; return; }       // replace
            if (gD.items.length >= MAX_PHONE_ITEMS) return `At most ${MAX_PHONE_ITEMS} buttons per group`;
            gD.items.splice(insAt, 0, { id: src.id });
            return;
        }
        const gS = groupsIn(d, src.b)[src.gi];
        const a = gS.items[src.pos];
        if (!a) return false;
        if (onEntry) {
            if (gS === gD && dst.pos === src.pos) return false;
            const o = gD.items[dst.pos];
            gS.items[src.pos] = o;
            gD.items[dst.pos] = a;
            return;
        }
        if (gS !== gD && gD.items.length >= MAX_PHONE_ITEMS) return `At most ${MAX_PHONE_ITEMS} buttons per group`;
        gS.items.splice(src.pos, 1);
        const at = gS === gD && src.pos < insAt ? insAt - 1 : insAt;     // into that empty cell / new row
        gD.items.splice(at, 0, a);
    }

    function place(src, dst) {
        const what = nameOf(src.id);
        let msg;
        if (dst.k === "item") msg = src.k === "new" ? `${nameOf(dst.id)} replaced by ${what}` : `Swapped ${what} and ${nameOf(dst.id)}`;
        else msg = src.k === "new" ? `${what} added` : `${what} moved`;
        if (isTablet && src.k === "item" && isList(src.b) !== isList(dst.b)) {
            // between a bottom block (cells) and the throttle column's grid (list): placed as new there, removed here
            if (dst.k === "item") return say("Swap works within the throttle column grid or within the bottom blocks - tap an empty cell to move it", "err", 3000), false;
            return commit((d) => {
                const r = isList(dst.b) ? phonePlace(d, { k: "new", id: src.id }, dst) : tabletPlace(d, { k: "new", id: src.id }, dst);
                if (typeof r === "string" || r === false) return r;
                removeIn(d, src);
            }, msg);
        }
        if (!isList(dst.b)) {
            if (dst.k !== "into") view[dst.b] = dst.gi;
            return commit((d) => tabletPlace(d, src, dst), msg);
        }
        return commit((d) => phonePlace(d, src, dst), msg);
    }

    function removeIn(d, loc) {
        if (isList(loc.b)) { groupsIn(d, loc.b)[loc.gi].items.splice(loc.pos, 1); return; }
        const g = d.blocks[loc.b].groups[loc.gi];
        const arr = toCells(g.cells);
        clearAt(arr, loc.pos);
        g.cells = fromCells(arr);
    }

    function removeAt(loc) {
        return commit((d) => removeIn(d, loc), `${nameOf(loc.id)} removed`);
    }

    // ------------------------------------------------------------ groups
    const newGroup = (b) => (isList(b) ? { name: "", items: [] } : { name: "", row2: "", cells: [] });
    const groupsIn = (d, b) => (b === "t" ? d.thrcol.groups : isTablet ? d.blocks[b].groups : pageOf(d).groups);
    const maxGroupsOf = (b) => (isList(b) ? MAX_PHONE_GROUPS : MAX_GROUPS);
    const groupLabel = (b, gi) => {
        const g = groupsIn(cfg, b)[gi];
        const n = g && g.name ? t(g.name) : "";
        const where = b === "t" ? "Throttle column " : isTablet ? BLOCK_NAMES[b] + " " : "";
        return `${where}group ${gi + 1}${n ? ` "${n}"` : ""}`;
    };

    function swapGroups(a, z) {
        if (a.b === z.b && a.gi === z.gi) return false;
        return commit((d) => {
            if (isList(a.b) !== isList(z.b)) return "The throttle column's groups swap only among themselves";
            const A = groupsIn(d, a.b), Z = groupsIn(d, z.b);
            const tmp = A[a.gi];
            A[a.gi] = Z[z.gi];
            Z[z.gi] = tmp;
            if (isTablet && !isList(a.b)) { view[a.b] = a.gi; view[z.b] = z.gi; }
        }, "Groups swapped");
    }

    function moveGroup(from, b, idx) {
        return commit((d) => {
            const src = groupsIn(d, from.b);
            const g = src[from.gi];
            if (!g) return false;
            if (!isTablet || from.b === b) {
                if (idx === from.gi || idx === from.gi + 1) return false;
                src.splice(from.gi, 1);
                if (idx > from.gi) idx--;
                src.splice(idx, 0, g);
            } else {
                if (isList(from.b) || isList(b)) return "The throttle column's groups move only among themselves";
                const dst = groupsIn(d, b);
                if (dst.length >= MAX_GROUPS) return `At most ${MAX_GROUPS} groups per block`;
                src.splice(from.gi, 1);
                if (!src.length) src.push(newGroup(from.b));
                dst.splice(idx, 0, g);
            }
            if (isTablet && !isList(b)) view[b] = idx;
        }, "Group moved");
    }

    function addGroup(b) {
        return commit((d) => {
            const list = groupsIn(d, b);
            if (list.length >= maxGroupsOf(b)) return `At most ${maxGroupsOf(b)} groups`;
            list.push(newGroup(b));
            if (!isList(b)) view[b] = list.length - 1;
        }, "Group added - tap a button, then a cell of it");
    }

    function deleteGroup(b, gi) {
        const g = groupsIn(cfg, b)[gi];
        const n = (isList(b) ? g.items : g.cells.filter((id) => id !== SPACER)).length;
        if (n && !window.confirm(`Delete ${groupLabel(b, gi)} with its ${n} button(s)?`)) return;
        commit((d) => {
            const list = groupsIn(d, b);
            list.splice(gi, 1);
            if (!list.length) list.push(newGroup(b));
            if (!isList(b)) view[b] = Math.min(view[b], list.length - 1);
        }, "Group deleted (Undo brings it back)");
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
        renderBar();
    }
    function renderBar() {
        barText.textContent = "";
        barBtns.textContent = "";
        const phoneShort = !isTablet && !admin;
        if (!sel) {
            barText.className = "cked-bartext is-hint";
            barText.textContent = phoneShort
                ? "Tap a button, then tap where it goes · tap a button = swap · hold = drag"
                : "Tap a button (palette or layout), then tap where it should go - a button there swaps with it. Or hold and drag. Groups: tap one grip, then another to swap; drag a grip to reorder.";
            return;
        }
        barText.className = "cked-bartext";
        const add = (label, cls, fn, title) => { const b = btn(cls, label, title); b.addEventListener("click", fn); barBtns.append(b); return b; };
        if (sel.k === "group") {
            barText.append(h("b", "", { text: groupLabel(sel.b, sel.gi) }), document.createTextNode(phoneShort ? " - tap another grip to swap" : " - tap another group's grip to swap them"));
        } else {
            const it = index.get(sel.id);
            const chip = h("span", "cked-barchip");
            if (it) tileContent(chip, it);
            barText.append(chip, document.createTextNode(sel.k === "new"
                ? (phoneShort ? " tap a cell (or a button to replace)" : " - tap an empty cell to place it, or a placed button to replace it")
                : (phoneShort ? " tap a cell = move · a button = swap" : " - tap an empty cell to move it, another button to swap")));
            if (sel.k === "item") {
                if (isList(sel.b) && it && it.span !== 2) {
                    const entry = groupsIn(cfg, sel.b)[sel.gi]?.items[sel.pos];
                    const w = add("⇔ Full width", entry?.wide ? "is-on" : "", () => {
                        const keep = sel;
                        commit((d) => { const e = groupsIn(d, keep.b)[keep.gi].items[keep.pos]; if (e.wide) delete e.wide; else e.wide = true; }, "", true);
                    }, isTablet ? "Full width in the throttle column grid" : "Full width on the phone");
                    w.setAttribute("aria-pressed", entry?.wide ? "true" : "false");
                }
                add("Remove", "cked-danger", () => removeAt(sel), "Remove from the layout (Delete key)");
            }
        }
        add("Cancel", "", () => setSel(null), "Nothing selected (Esc)");
    }

    // tap on a [data-k] element (click event, also mouse)
    function tap(d) {
        if (d.k === "slot") {
            if (sel && sel.k !== "group") place(sel, d);
            else say("Pick a button first (palette or layout), then tap this cell", "", 2200);
            return;
        }
        if (d.k === "group") {
            if (sel?.k === "group") { if (sameLoc(sel, d)) setSel(null); else swapGroups(sel, d); }
            else setSel(d);
            return;
        }
        if (d.k === "new") { setSel(sel?.k === "new" && sel.id === d.id ? null : d); return; }
        if (d.k === "item") {
            if (!sel || sel.k === "group") setSel(d);
            else if (sameLoc(sel, d)) setSel(null);
            else place(sel, d);
        }
    }

    // ------------------------------------------------------------ render: group cards
    function seg(options, value, onPick, cls) {
        const s = h("div", `cked-seg ${cls || ""}`, { role: "group" });
        for (const [v, label] of options) {
            const b = h("button", v === value ? "is-on" : "", { type: "button", text: label });
            b.addEventListener("click", () => { if (v !== value) onPick(v); });
            s.append(b);
        }
        return s;
    }

    function tileAt(item, b, gi, pos) {
        const tile = h("div", "cked-tile cked-gtile", { "data-k": "item", "data-b": b, "data-gi": gi, "data-pos": pos, "data-id": item.id });
        tileContent(tile, item);
        return tile;
    }

    function cellsGrid(b, g, gi, cls) {
        const grid = h("div", cls);
        if (!isList(b)) {
            const arr = toCells(g.cells);
            for (let c = 0; c < MAX_CELLS; c++) {
                const v = arr[c];
                if (v === "cont") continue;
                let el;
                if (v) {
                    el = tileAt(index.get(v.id), b, gi, c);
                    el.style.gridColumn = `${(c % 4) + 1} / span ${v.span}`;
                } else {
                    el = h("div", "cked-slot", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": c, title: "Empty cell" });
                    el.style.gridColumn = String((c % 4) + 1);
                }
                el.style.gridRow = String(Math.floor(c / 4) + 1);
                grid.append(el);
            }
        } else {
            // Same 2-column flow as the phone page (phone.js): a wide button starts a new row, so a half row before it
            // (or at the end) is a real empty CELL - shown as a slot you can tap / drop on (data-pos = list index to insert at).
            const hole = (pos) => h("div", "cked-slot cked-phole", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": pos, title: "Empty cell" });
            let col = 0;
            g.items.forEach((e, idx) => {
                const it = index.get(e.id);
                if (!it) return;
                const wide = !!e.wide || it.span === 2;
                if (wide && col === 1) { grid.append(hole(idx)); col = 0; }
                const tile = tileAt(it, b, gi, idx);
                if (wide) tile.classList.add("is-wide");
                if (!it.spacer && it.span !== 2) {
                    // width toggle right on the tile: full width <-> half (½)
                    const wb = h("button", "cked-wbtn", { type: "button", text: wide ? "½" : "⇔",
                        title: wide ? "Half width (frees the cell beside it)" : "Full width" });
                    wb.addEventListener("click", (ev) => {
                        ev.stopPropagation();
                        commit((d) => { const en = groupsIn(d, b)[gi].items[idx]; if (!en) return false; if (en.wide) delete en.wide; else en.wide = true; },
                            wide ? `${nameOf(e.id)}: half width` : `${nameOf(e.id)}: full width`);
                    });
                    tile.append(wb);
                }
                grid.append(tile);
                col = wide ? 0 : (col + 1) % 2;
            });
            if (b === "t") {
                // throttle column: the free cells up to the column's height (the last group shows all of them)
                const free = thrcolFreeRows(cfg.thrcol.groups, index);
                const last = gi === cfg.thrcol.groups.length - 1;
                if (col === 1) grid.append(hole(g.items.length));
                if (last) for (let k = 0; k < free * 2; k++) grid.append(hole(g.items.length));
                else if (free > 0) {
                    grid.append(h("div", "cked-slot cked-pslot", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": g.items.length,
                        text: g.items.length ? "+ new row" : "Empty group - pick a button, then tap here" }));
                }
                return grid;
            }
            if (col === 1 && g.items.length < MAX_PHONE_ITEMS) grid.append(hole(g.items.length));
            else if (g.items.length < MAX_PHONE_ITEMS) {
                grid.append(h("div", "cked-slot cked-pslot", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": g.items.length,
                    text: g.items.length ? "+ new row" : "Empty group - pick a button, then tap here" }));
            }
        }
        return grid;
    }

    function groupCard(b, g, gi, count) {
        const card = h("div", "cked-group" + (admin && !isList(b) && view[b] === gi ? " is-view" : ""), { "data-gtarget": "", "data-b": b, "data-gi": gi });
        const head = h("div", "cked-ghead");
        const grip = h("div", "cked-grip", { "data-k": "group", "data-b": b, "data-gi": gi, role: "button",
            title: "Tap, then tap another group's grip = swap · drag = reorder" });
        grip.append(h("span", "cked-dots", { text: "⋮⋮" }), h("span", "cked-gnum", { text: String(gi + 1) }));
        const name = h("input", "cked-gname", {
            type: "text", maxlength: 60, "aria-label": "Group name", enterkeyhint: "done",
            placeholder: isTablet && b === "c" ? "Name (editor only)" : "Group name",
        });
        name.value = t(g.name || "");
        let snap = false;
        name.addEventListener("focus", () => { snap = false; });
        name.addEventListener("input", () => {
            if (!snap) { undo.push(JSON.stringify(cfg)); if (undo.length > UNDO_MAX) undo.shift(); snap = true; }
            groupsIn(cfg, b)[gi].name = name.value;
            refreshTools();
            if (admin) renderPreview();
        });
        name.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
        const up = btn("cked-mini", "▲", "Move up");
        const down = btn("cked-mini", "▼", "Move down");
        const del = btn("cked-mini cked-danger", "✕", "Delete group");
        up.disabled = gi === 0;
        down.disabled = gi === count - 1;
        up.addEventListener("click", () => moveGroup({ b, gi }, b, gi - 1));
        down.addEventListener("click", () => moveGroup({ b, gi }, b, gi + 2));
        del.addEventListener("click", () => deleteGroup(b, gi));
        head.append(grip, name, up, down, del);
        card.append(head, cellsGrid(b, g, gi, isList(b) ? "cked-pgrid" : "cked-grid"));
        if (!isList(b)) {
            const row2 = h("input", "cked-row2", { type: "text", maxlength: 60, placeholder: "Caption over row 2 (optional)", "aria-label": "Caption over row 2" });
            row2.value = t(g.row2 || "");
            let snap2 = false;
            row2.addEventListener("focus", () => { snap2 = false; });
            row2.addEventListener("input", () => {
                if (!snap2) { undo.push(JSON.stringify(cfg)); snap2 = true; }
                groupsIn(cfg, b)[gi].row2 = row2.value;
                refreshTools();
                if (admin) renderPreview();
            });
            card.append(row2);
        }
        if (admin && !isList(b)) card.addEventListener("pointerdown", () => { if (view[b] !== gi) { view[b] = gi; markView(); renderPreview(); applySel(); } });
        return card;
    }

    function markView() {
        for (const c of cards.querySelectorAll(".cked-group")) c.classList.toggle("is-view", view[c.dataset.b] === +c.dataset.gi);
    }

    function renderCards() {
        cards.textContent = "";
        if (cfg.mode === "map") {
            cards.append(h("div", "cked-mapnote", { text: `Map only: while playing, this ${devName.toLowerCase()} shows only the Companion map (port 8788) full screen. The buttons below are kept for "Cockpit" mode.` }));
        }
        if (isTablet) {
            const cols = h("div", "cked-blocks");
            for (const b of BLOCK_IDS) {
                const blk = cfg.blocks[b];
                const sec = h("section", "cked-block", { "data-b": b });
                // the whole column: info panel (+ bottom block below) or one full-height throttle lever
                const thrCol = cfg.columns[b] === "throttle";
                const ch = h("div", "cked-bhead cked-colhead");
                ch.append(h("span", "cked-bname", { text: `${BLOCK_NAMES[b]} column` }),
                    seg([["panel", "Info panel"], ["throttle", "Throttle lever"]], cfg.columns[b], (v) => {
                        const lostBlock = v === "throttle" && BLOCK_IDS.some((o) => cfg.blocks[o].kind === "throttle");
                        commit((d) => {
                            for (const o of BLOCK_IDS) d.columns[o] = "panel";
                            if (v === "throttle") {
                                d.columns[b] = "throttle";
                                for (const o of BLOCK_IDS) if (d.blocks[o].kind === "throttle") d.blocks[o].kind = "buttons";   // one lever only
                            }
                            panelsShownAgain(d);
                        }, v === "throttle" ? `${BLOCK_NAMES[b]} column: throttle lever${lostBlock ? " (the throttle block is back to buttons - one lever only)" : ""}` : `${BLOCK_NAMES[b]} column: info panel`);
                    }, "cked-kind"));
                sec.append(ch);
                if (thrCol) {
                    const th = h("div", "cked-thrinfo cked-thrnote");
                    th.append(h("div", "cked-thrbar"), h("div", "cked-thrtext", {
                        text: "Throttle column: one full-height lever (the phone's lever - same wheel-step control, model per ship, live speed) with CAL under it, and beside it these buttons in 2 columns, as on the phone (⇔ = full width). Any button of the palette fits here, also Full ahead / Full back (category Throttle)."
                            + (b === "c" ? " The warning lamps Attack · Missile · Locking are hidden with this column." : "")
                            + " The info panel and the button groups of this column are kept for when you switch back.",
                    }));
                    sec.append(th);
                    const freeRows = thrcolFreeRows(cfg.thrcol.groups, index);
                    const over = thrcolHeight(cfg.thrcol.groups, index) > THRCOL_H;
                    sec.append(h("div", "cked-thrcap" + (over ? " is-over" : ""), {
                        text: over ? "Too many rows for the column - the grid would scroll: remove a button or a group name"
                            : `${freeRows ? `${freeRows} free row${freeRows > 1 ? "s" : ""} (${freeRows * 2} buttons)` : "Column full"} · ${THRCOL_MAX_ROWS} rows of 2 fit, a group name takes a third of a row`,
                    }));
                    const list = h("div", "cked-groups cked-thrgroups" + (admin ? "" : " cked-scroll"), { "data-drop": "groups", "data-b": "t", "data-sk": "gt" });
                    cfg.thrcol.groups.forEach((g, gi) => list.append(groupCard("t", g, gi, cfg.thrcol.groups.length)));
                    const add = btn("cked-add", "+ Group", "Add a group (a group name = a header row)");
                    add.addEventListener("click", () => addGroup("t"));
                    list.append(add);
                    sec.append(list);
                    cols.append(sec);
                    continue;
                }
                sec.append(panelRow(b));
                const bh = h("div", "cked-bhead");
                bh.append(h("span", "cked-bname", { text: `${BLOCK_NAMES[b]} block` }),
                    seg([["buttons", "Buttons"], ["throttle", "Throttle"]], blk.kind, (v) => {
                        const lostCol = v === "throttle" && BLOCK_IDS.some((o) => cfg.columns[o] === "throttle");
                        commit((d) => {
                            if (v === "throttle") {
                                for (const o of BLOCK_IDS) if (o !== b && d.blocks[o].kind === "throttle") d.blocks[o].kind = "buttons";
                                for (const o of BLOCK_IDS) d.columns[o] = "panel";                                   // one lever only
                                panelsShownAgain(d);
                            }
                            d.blocks[b].kind = v;
                        }, v === "throttle" ? `${BLOCK_NAMES[b]} block: throttle module${lostCol ? " (the throttle column is back to its info panel - one lever only)" : ""}` : `${BLOCK_NAMES[b]} block: buttons`);
                    }, "cked-kind"));
                sec.append(bh);
                if (b === "c") sec.append(h("div", "cked-lamps", { text: "Warning lamps Attack · Missile · Locking stay in the header row" }));
                if (blk.kind === "throttle") {
                    const th = h("div", "cked-thrinfo");
                    th.append(h("div", "cked-thrbar"), h("div", "cked-thrtext", {
                        text: "Throttle module (fixed): the phone's lever - same wheel-step control, model per ship, CAL, live speed - plus Full ahead / Stop / Full back. The button groups of this block are kept for when you switch back.",
                    }));
                    sec.append(th);
                } else {
                    const list = h("div", "cked-groups" + (admin ? "" : " cked-scroll"), { "data-drop": "groups", "data-b": b, "data-sk": `g${b}` });
                    blk.groups.forEach((g, gi) => list.append(groupCard(b, g, gi, blk.groups.length)));
                    const add = btn("cked-add", "+ Group", "Add a group (swipe cycles through the groups)");
                    add.addEventListener("click", () => addGroup(b));
                    list.append(add);
                    sec.append(list);
                }
                cols.append(sec);
            }
            cards.append(cols);
        } else {
            cards.append(pageBar());
            const groups = pageOf(cfg).groups;
            const list = h("div", "cked-groups", { "data-drop": "groups", "data-b": "p" });
            groups.forEach((g, gi) => list.append(groupCard("p", g, gi, groups.length)));
            const add = btn("cked-add", "+ Group", "Add a group");
            add.addEventListener("click", () => addGroup("p"));
            list.append(add);
            cards.append(list);
        }
    }

    // ------------------------------------------------------------ tablet info panels: the page list of a column's MFD
    // a page is in one shown panel only (layoutgen.js normalize): the other shown column that has it, or null
    function pageOwner(d, page, b) {
        return BLOCK_IDS.find((o) => o !== b && d.columns[o] !== "throttle" && d.panels[o].includes(page)) || null;
    }
    // a panel shown again (its column back from the throttle lever): pages now in another shown panel are dropped
    function panelsShownAgain(d) {
        for (const o of BLOCK_IDS) {
            if (cfg.columns[o] !== "throttle" || d.columns[o] === "throttle") continue;
            const keep = d.panels[o].filter((p) => !pageOwner(d, p, o));
            d.panels[o] = keep.length ? keep : [PANEL_PAGES.find((p) => !pageOwner(d, p, o))];
        }
    }
    function panelRow(b) {
        const row = h("div", "cked-panels", { title: "Pages of this info panel - the first is shown at start; one page = no tab buttons" });
        const list = cfg.panels[b];
        const isDef = list.length === DEFAULT_PANELS[b].length && list.every((p, i) => p === DEFAULT_PANELS[b][i]);
        row.append(h("span", "cked-plbl", { text: `Info panel${isDef ? "" : " •"}` }));
        const chips = h("div", "cked-pchips", { role: "list", "aria-label": `${BLOCK_NAMES[b]} info panel pages` });
        const set = (fn, msg) => commit((d) => fn(d.panels[b]), msg);
        list.forEach((p, i) => {
            const chip = h("div", "cked-pchip" + (i === 0 ? " is-first" : ""), { role: "listitem", title: i === 0 ? "Start page" : "" });
            const left = btn("cked-mini", "◀", "Earlier (the first is the start page)");
            const right = btn("cked-mini", "▶", "Later");
            const del = btn("cked-mini cked-danger", "✕", "Remove this page");
            left.disabled = i === 0;
            right.disabled = i === list.length - 1;
            del.disabled = list.length <= 1;
            left.addEventListener("click", () => set((l) => { l.splice(i - 1, 0, l.splice(i, 1)[0]); }, `${BLOCK_NAMES[b]} panel: ${panelName(p)} moved`));
            right.addEventListener("click", () => set((l) => { l.splice(i + 1, 0, l.splice(i, 1)[0]); }, `${BLOCK_NAMES[b]} panel: ${panelName(p)} moved`));
            del.addEventListener("click", () => set((l) => { if (l.length <= 1) return "An info panel needs at least one page"; l.splice(i, 1); }, `${BLOCK_NAMES[b]} panel: ${panelName(p)} removed`));
            chip.append(left, h("span", "cked-pname", { text: panelName(p) }), right, del);
            chips.append(chip);
        });
        const addSel = h("select", "cked-psel", { "aria-label": "Add a page", title: `Add a page (at most ${MAX_PANEL_PAGES}; a page is in one panel only)` });
        addSel.append(h("option", "", { value: "", text: list.length >= MAX_PANEL_PAGES ? `max ${MAX_PANEL_PAGES}` : "+ Page" }));
        for (const p of PANEL_PAGES) {
            if (list.includes(p)) continue;
            const where = pageOwner(cfg, p, b);
            addSel.append(h("option", "", { value: p, text: where ? `${panelName(p)} (in ${BLOCK_NAMES[where]})` : panelName(p), disabled: !!where }));
        }
        addSel.disabled = list.length >= MAX_PANEL_PAGES;
        addSel.addEventListener("change", () => {
            const v = addSel.value;
            if (!v) return;
            const where = pageOwner(cfg, v, b);
            if (where) { say(`${panelName(v)} is already in the ${BLOCK_NAMES[where]} panel - a page is in one panel only`, "err", 3000); render(); return; }
            set((l) => { if (l.length >= MAX_PANEL_PAGES) return `At most ${MAX_PANEL_PAGES} pages`; if (!l.includes(v)) l.push(v); }, `${BLOCK_NAMES[b]} panel: ${panelName(v)} added`);
        });
        const reset = btn("cked-mini", "↺", "Back to this panel's original pages");
        reset.disabled = isDef;
        reset.addEventListener("click", () => {
            const taken = DEFAULT_PANELS[b].filter((p) => pageOwner(cfg, p, b));
            set((l) => {
                const keep = DEFAULT_PANELS[b].filter((p) => !taken.includes(p));
                if (!keep.length) return "Those pages are all in other panels now";
                l.splice(0, l.length, ...keep);
            }, `${BLOCK_NAMES[b]} panel: original pages${taken.length ? ` (without ${taken.map(panelName).join(", ")} - in another panel)` : ""}`);
        });
        chips.append(addSel, reset);
        row.append(chips);
        if (b === "c" && list.length > 1) row.append(h("div", "cked-pnote", { text: "With 2+ pages the page tabs take the place of the target buttons under this panel (Scan object, Match speed, Prev / Next surface)." }));
        return row;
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
            if (d.pages.length >= MAX_PHONE_PAGES) return `At most ${MAX_PHONE_PAGES} pages`;
            d.pages.push({ lever: true, panel: null, groups: [{ name: "", items: [] }] });
            curPage = d.pages.length - 1;
        }, "Page added - swipe left / right on the phone");
    }

    function deletePage() {
        if (cfg.pages.length <= 1) { say("The phone needs at least one page", "err", 2500); return; }
        const p = pageOf(cfg);
        const n = p.groups.reduce((k, g) => k + g.items.length, 0);
        if ((n || p.panel) && !window.confirm(`Delete page ${curPage + 1}${n ? ` with its ${n} button(s)` : ""}${p.panel ? ` and its ${panelName(p.panel)} panel` : ""}?`)) return;
        const at = curPage;
        commit((d) => {
            d.pages.splice(at, 1);
            curPage = Math.min(at, d.pages.length - 1);
        }, "Page deleted (Undo brings it back)");
    }

    // page tabs + Add / Delete, and the shown page's Lever on / off and Panel
    function pageBar() {
        const bar = h("div", "cked-pages");
        const row = h("div", "cked-prow");
        const tabs = h("div", "cked-ptabs", { role: "tablist", "aria-label": "Pages" });
        cfg.pages.forEach((p, i) => {
            const b = h("button", "cked-ptab" + (i === curPage ? " is-on" : ""), {
                type: "button", role: "tab", "aria-selected": i === curPage ? "true" : "false", text: String(i + 1),
                title: `Page ${i + 1}${p.lever ? "" : " - no lever"}${p.panel ? ` - ${panelName(p.panel)} panel` : ""}`,
            });
            b.addEventListener("click", () => showPageTab(i));
            tabs.append(b);
        });
        const add = btn("cked-mini", "+ Page", `Add a page (at most ${MAX_PHONE_PAGES}; swipe left / right on the phone)`);
        add.disabled = cfg.pages.length >= MAX_PHONE_PAGES;
        add.addEventListener("click", addPage);
        const del = btn("cked-mini cked-danger", "Delete page", "Delete the shown page");
        del.disabled = cfg.pages.length <= 1;
        del.addEventListener("click", deletePage);
        row.append(h("span", "cked-plbl", { text: "Page" }), tabs, add, del);
        const page = pageOf(cfg);
        const opts2 = h("div", "cked-prow");
        const lever = seg([[true, "On"], [false, "Off"]], page.lever, (v) => {
            const at = curPage;
            commit((d) => { d.pages[at].lever = v; }, `Page ${at + 1}: ${v ? "throttle lever on the left half" : "no lever - panel and buttons use the whole width"}`);
        }, "cked-kind");
        const panel = h("select", "cked-psel", { "aria-label": "Panel on top of this page", title: "MFD page shown on top of this page (the tablet's info-panel pages)" });
        for (const id of ["", ...PHONE_PANELS]) {
            const o = h("option", "", { value: id, text: id ? panelName(id) : "None" });
            if ((page.panel || "") === id) o.selected = true;
            panel.append(o);
        }
        panel.addEventListener("change", () => {
            const at = curPage, v = panel.value || null;
            commit((d) => { d.pages[at].panel = v; }, `Page ${at + 1}: ${v ? `${panelName(v)} panel on top` : "no panel"}`);
        });
        opts2.append(h("span", "cked-plbl", { text: "Lever" }), lever, h("span", "cked-plbl", { text: "Panel" }), panel);
        bar.append(row, opts2);
        return bar;
    }

    // ------------------------------------------------------------ render: admin preview (true proportions, scaled)
    let pvInner = null;
    function renderPreview() {
        if (!admin) return;
        pvBox.textContent = "";
        pvInner = isTablet ? previewTablet() : previewPhone();
        pvBox.append(pvInner);
        if (cfg.mode === "map") pvBox.append(h("div", "ckpv-mapflag", { text: "MAP ONLY while playing - this layout is used in Cockpit mode" }));
        fitPreview();
    }

    function previewTablet() {
        const cv = h("div", "ckpv ckpv-tablet");
        Object.assign(cv.style, { width: `${TAB.w}px`, height: `${TAB.h}px` });
        const shown = { frame: 1, mfd: 1, mfdbutton: 1, button: 1, lamp: 1 };
        const mfdCol = Object.fromEntries(BLOCK_IDS.map((b) => [PANEL_MFD[b], b]));
        for (const e of opts.base?.elements || []) {
            if (e.gen || !shown[e.type] || / bframe /.test(` ${e.class || ""} `)) continue;
            if (cfg.columns[columnOf(e)] === "throttle") continue;              // replaced by the throttle column
            if (panelHidden(e, cfg.panels)) continue;                           // replaced by the column's own tabs
            const box = h("div", `ckpv-fix t-${e.type}`);
            px(box, e.x, e.y, e.w, e.h);
            if (e.type === "mfd") {
                const list = cfg.panels[mfdCol[e.id]] || [];
                box.textContent = list.length ? panelName(list[0]) : "MFD";
                if (list.length > 1) box.append(h("small", "", { text: `${list.length} pages` }));
            } else if (e.type !== "frame") box.textContent = e.label ? t(e.label) : e.text ? t(e.text) : e.id.replace(/^b_mfd\d_|^lp_/, "");
            cv.append(box);
            if (e.type === "mfd" && cfg.columns[mfdCol[e.id]] !== "throttle") {
                for (const tb of panelTabs(mfdCol[e.id], cfg.panels, e, opts.base)) {
                    const tab = h("div", "ckpv-fix t-mfdbutton", { text: panelName(tb.page) });
                    px(tab, tb.x, tb.y, tb.w, tb.h);
                    cv.append(tab);
                }
            }
        }
        if (!opts.base) cv.append(Object.assign(h("div", "ckpv-fixnote", { text: "Info panels (fixed)" }), { style: "left:24px;top:24px;width:1752px;height:806px" }));
        for (const b of BLOCK_IDS) {
            if (cfg.columns[b] === "throttle") {                                 // one frame over the whole column
                const frame = h("div", "ckpv-frame");
                px(frame, TAB.frameX[b], 24, TAB.frameW, 1152);
                const thr = h("div", "ckpv-thr ckpv-thrcol");
                px(thr, TAB.frameX[b] + 26, 50, 521, 1100);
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
            px(frame, TAB.frameX[b], TAB.frameY, TAB.frameW, TAB.frameH);
            cv.append(frame);
            const blk = cfg.blocks[b];
            const x0 = TAB.frameX[b] + 26;
            if (blk.kind === "throttle") {
                const top = b === "c" ? TAB.rowY[0] : TAB.head;
                const thr = h("div", "ckpv-thr");
                px(thr, x0, top, 521, TAB.bottom - top);
                thr.append(h("div", "ckpv-lever"), h("div", "ckpv-thrside", { text: "THROTTLE\nCAL\nFull ahead\nStop\nFull back" }));
                cv.append(thr);
                continue;
            }
            const gi = Math.min(view[b], blk.groups.length - 1);
            const g = blk.groups[gi];
            const area = h("div", "ckpv-area", { "data-gtarget": "", "data-b": b, "data-gi": gi });
            px(area, x0, TAB.head, 521, TAB.bottom - TAB.head);
            const headRow = h("div", "ckpv-head");
            if (blk.groups.length > 1) {
                blk.groups.forEach((_, k) => {
                    const d = h("button", "ckpv-pg" + (k === gi ? " is-on" : ""), { type: "button", text: String(k + 1), title: `Show group ${k + 1}` });
                    d.addEventListener("click", () => { view[b] = k; markView(); renderPreview(); applySel(); });
                    headRow.append(d);
                });
            }
            if (b !== "c" && g.name) headRow.append(h("span", "ckpv-cap", { text: t(g.name) }));
            if (b === "c") headRow.classList.add("is-c");
            area.append(headRow);
            const arr = toCells(g.cells);
            const r2comp = arr.slice(4).some((v) => v && v !== "cont" && v.span === 2);
            if (g.row2 && !r2comp) area.append(Object.assign(h("div", "ckpv-cap ckpv-row2", { text: t(g.row2) }), { style: `top:${1008 - TAB.head}px` }));
            for (let c = 0; c < MAX_CELLS; c++) {
                const v = arr[c];
                if (v === "cont") continue;
                const col = c % 4, row = Math.floor(c / 4);
                const span = v ? v.span : 1;
                const w = TAB.cellX[col + span - 1] + TAB.cellW - TAB.cellX[col];
                let el;
                if (v) {
                    const it = index.get(v.id);
                    el = tileAt(it, b, gi, c);
                    if (span === 2 && row === 1 && it.caption) {
                        area.append(Object.assign(h("div", "ckpv-cap ckpv-row2", { text: t(it.caption) }), { style: `top:${1008 - TAB.head}px;left:${TAB.cellX[col]}px` }));
                    }
                } else el = h("div", "cked-slot", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": c });
                px(el, TAB.cellX[col], TAB.rowY[row] - TAB.head, w, TAB.rowH);
                area.append(el);
            }
            cv.append(area);
        }
        return cv;
    }

    // a 2-column list grid (phone page / tablet throttle column) - same row logic as phone.js renderGrid()
    function previewGrid(groups, b) {
        const grid = h("div", "ckpv-pgrid");
        const rows = [];
        const row = b === "t" ? "120px" : "minmax(64px, 1fr)";
        let col = 0;
        groups.forEach((g, gi) => {
            if (g.name) {
                grid.append(h("div", "ckpv-phead", { text: t(g.name), "data-gtarget": "", "data-b": b, "data-gi": gi }));
                rows.push(b === "t" ? "40px" : "auto");
                col = 0;
            }
            g.items.forEach((e, idx) => {
                const it = index.get(e.id);
                if (!it) return;
                const wide = !!e.wide || it.span === 2;
                const tile = tileAt(it, b, gi, idx);
                if (wide && col === 1) {                                // the empty cell left before a full-width button
                    grid.append(h("div", "cked-slot cked-phole", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": idx, title: "Empty cell" }));
                    col = 0;
                }
                if (wide) {
                    tile.classList.add("is-wide");
                    rows.push(row);
                    col = 0;
                    grid.append(tile);
                    return;
                }
                if (col === 0) { rows.push(row); tile.style.gridColumnStart = "1"; }
                grid.append(tile);
                col = (col + 1) % 2;
            });
            if (col === 1) grid.append(h("div", "cked-slot cked-phole", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": g.items.length, title: "Empty cell" }));
            col = 0;
        });
        if (b === "t") {                                              // the free cells down to the bottom of the column
            const gi = groups.length - 1;
            const free = thrcolFreeRows(groups, index);
            for (let k = 0; k < free * 2; k++) {
                const slot = h("div", "cked-slot cked-phole", { "data-k": "slot", "data-b": b, "data-gi": gi, "data-pos": groups[gi].items.length, title: "Empty cell" });
                if (k % 2 === 0) { rows.push(row); slot.style.gridColumnStart = "1"; }
                grid.append(slot);
            }
        }
        grid.style.gridTemplateRows = rows.join(" ") || row;
        return grid;
    }

    function previewPhone() {
        const ph = h("div", "ckpv ckpv-phone");
        Object.assign(ph.style, { width: `${PHONE.w}px`, height: `${PHONE.h}px` });
        const st = h("div", "ckpv-pstatus");
        st.append(h("span", "ckpv-dot"), h("span", "", { text: "X4 online" }), h("span", "ckpv-sp"), h("span", "ckpv-cal", { text: "CAL" }));
        const page = pageOf(cfg);
        const thr = h("div", "ckpv-pthr");
        thr.append(h("div", "ckpv-pscale", { text: "+MAX\n\n0\n\n−MAX" }), h("div", "ckpv-lever"), h("div", "ckpv-pspeed", { text: "max" }));
        if (!page.lever) ph.classList.add("no-lever");
        const panel = h("div", "ckpv-ppanel" + (page.panel ? " has-panel" : ""));
        if (page.panel) panel.append(h("div", "ckpv-pmfd", { text: panelName(page.panel) }));
        panel.append(previewGrid(page.groups, "p"));
        if (cfg.pages.length > 1) {                                   // page dots, as on the phone
            const dots = h("div", "ckpv-pdots");
            cfg.pages.forEach((_, i) => {
                const d = h("button", "ckpv-pdot" + (i === curPage ? " is-on" : ""), { type: "button", title: `Show page ${i + 1}` });
                d.addEventListener("click", () => showPageTab(i));
                dots.append(d);
            });
            panel.append(dots);
        }
        ph.append(st);
        if (page.lever) ph.append(thr);
        ph.append(panel);
        return ph;
    }

    function fitPreview() {
        if (!admin || !pvInner) return;
        const W = isTablet ? TAB.w : PHONE.w, H = isTablet ? TAB.h : PHONE.h;
        const mr = main.getBoundingClientRect();
        if (isTablet) pvHost.style.height = `${Math.max(160, Math.min(mr.height * 0.56, mr.width * H / W))}px`;
        else pvHost.style.width = `${Math.max(140, Math.min(mr.width * 0.5, mr.height * W / H))}px`;
        const hr = pvHost.getBoundingClientRect();
        const k = Math.min(hr.width / W, hr.height / H) || 0.1;
        pvBox.style.width = `${W * k}px`;
        pvBox.style.height = `${H * k}px`;
        pvInner.style.transform = `scale(${k})`;
    }
    if (admin && typeof ResizeObserver === "function") {
        const ro = new ResizeObserver(() => fitPreview());
        ro.observe(main);
        cleanups.push(() => ro.disconnect());
    }

    // ------------------------------------------------------------ render all
    function render() {
        if (!isTablet) curPage = Math.max(0, Math.min(curPage, cfg.pages.length - 1));
        const scrolls = {};
        for (const e of root.querySelectorAll("[data-sk]")) scrolls[e.dataset.sk] = e.scrollTop;
        renderCards();
        renderPreview();
        refreshTools();
        markUsed();
        applySel();
        for (const e of root.querySelectorAll("[data-sk]")) if (scrolls[e.dataset.sk] !== undefined) e.scrollTop = scrolls[e.dataset.sk];
    }

    // ------------------------------------------------------------ header actions
    mCockpit.addEventListener("click", () => { if (cfg.mode === "map") commit((d) => { d.mode = "cockpit"; }, "Mode: cockpit"); });
    mMap.addEventListener("click", () => { if (cfg.mode !== "map") commit((d) => { d.mode = "map"; }, "Mode: map only (while playing)"); });
    bUndo.addEventListener("click", doUndo);
    bRevert.addEventListener("click", () => {
        if (isDirty()) replaceAll(saved, "Back to the saved layout (Undo goes back)");
    });
    bReset.addEventListener("click", () => {
        if (!window.confirm(`Load the factory ${devName.toLowerCase()} layout? (Undo goes back; Save afterwards to keep it)`)) return;
        replaceAll(normalize(clone(catalog.defaults[device]), catalog, device).config, "Factory layout loaded - Save to keep it");
    });
    function replaceAll(next, msg) {
        commit((d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, clone(next)); }, msg);
    }
    bHide?.addEventListener("click", () => opts.onHide?.());
    bSave.addEventListener("click", async () => {
        if (saving) return;
        saving = true;
        bSave.disabled = true;
        say("Saving…", "busy");
        try {
            const { config, warnings } = normalize(cfg, catalog, device);
            await opts.save(config);
            saved = clone(config);
            cfg = clone(config);
            render();
            say(warnings.length ? `Saved (note: ${warnings[0]})` : opts.savedText || "Saved", "ok", admin ? 5000 : 0);
            opts.onSaved?.(config);
        } catch (e) {
            say(`NOT saved: ${e.message || e}`, "err");
        } finally {
            saving = false;
            bSave.disabled = false;
            refreshTools();
        }
    });

    // ------------------------------------------------------------ drag & drop (pointer events, touch + mouse)
    let pend = null;
    let drag = null;
    let suppress = null;                                  // { until, x, y }: the click that follows a drag
    let raf = 0;

    function descOf(el) {
        const d = el.dataset;
        if (d.k === "new") return { k: "new", id: d.id };
        if (d.k === "group") return { k: "group", b: d.b, gi: +d.gi };
        return { k: d.k, b: d.b, gi: +d.gi, pos: +d.pos, id: d.id };
    }
    const live = () => root.isConnected && !root.hidden;

    function cancelPend() {
        if (!pend) return;
        clearTimeout(pend.timer);
        pend.el.classList.remove("is-press");
        pend = null;
    }

    function makeGhost(src, el) {
        if (src.k === "group") return h("div", "cked-ghost cked-gghost", { text: `⋮⋮ ${groupLabel(src.b, src.gi)}` });
        const g = h("div", "cked-tile cked-ghost");
        const it = index.get(src.id);
        if (it) tileContent(g, it);
        const r = el.getBoundingClientRect();
        const span2 = it && spanOf(it) === 2;
        g.style.width = `${Math.round(Math.max(span2 ? 120 : 64, Math.min(r.width, span2 ? 220 : 130)))}px`;
        g.style.height = `${Math.round(Math.max(52, Math.min(r.height, 80)))}px`;
        return g;
    }

    function begin(x, y) {
        const p = pend;
        cancelPend();
        const ghost = makeGhost(p.src, p.el);
        root.append(ghost);
        const gr = ghost.getBoundingClientRect();
        const er = p.el.getBoundingClientRect();
        drag = {
            src: p.src, el: p.el, ghost, id: p.id, touch: p.touch, x, y, sx: p.x0, sy: p.y0, target: null,
            // ghost beside the pointer so the highlighted target under it stays visible: touch - above the finger,
            // mouse - below right of the cursor
            offX: p.touch ? gr.width / 2 : -16,
            offY: p.touch ? gr.height + 18 : -16,
        };
        p.el.classList.add("is-src");
        root.classList.add("is-dragging", `drag-${p.src.k}`);
        if (p.touch) { try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(12); } catch { /* not supported */ } }
        move(x, y);
        raf = requestAnimationFrame(autoScroll);
    }

    function clearMarks() {
        for (const e of root.querySelectorAll(".is-over, .ins-before, .ins-end")) e.classList.remove("is-over", "ins-before", "ins-end");
    }

    function targetAt(x, y) {
        const el = document.elementFromPoint(x, y);
        if (!el || !root.contains(el)) return null;
        const src = drag.src;
        if (src.k === "group") {
            const list = el.closest('[data-drop="groups"]');
            if (!list) return null;
            const cardsIn = [...list.querySelectorAll(":scope > .cked-group")];
            let idx = cardsIn.length;
            for (let i = 0; i < cardsIn.length; i++) {
                const r = cardsIn[i].getBoundingClientRect();
                if (y < r.top + r.height / 2) { idx = i; break; }
            }
            return { k: "gpos", b: list.dataset.b, idx, el: cardsIn[idx] || list, end: idx >= cardsIn.length };
        }
        if (el.closest('[data-drop="trash"]')) return src.k === "item" ? { k: "trash", el: pal } : null;
        const tEl = el.closest('[data-k="item"], [data-k="slot"]');
        if (tEl && !tEl.closest(".cked-ghost")) {
            const d = descOf(tEl);
            if (src.k === "item" && d.k === "item" && sameLoc(src, d)) return { k: "self", el: tEl };
            return { ...d, el: tEl };
        }
        const g = el.closest("[data-gtarget]");
        if (g) return { k: "into", b: g.dataset.b, gi: +g.dataset.gi, el: g };
        return null;
    }

    function move(x, y) {
        drag.x = x;
        drag.y = y;
        drag.ghost.style.transform = `translate(${Math.round(x - drag.offX)}px, ${Math.round(y - drag.offY)}px)`;
        retarget();
    }
    function retarget() {
        const tg = targetAt(drag.x, drag.y);
        clearMarks();
        drag.target = tg;
        if (!tg || tg.k === "self") return;
        if (tg.k === "gpos") tg.el.classList.add(tg.end ? "ins-end" : "ins-before");
        else tg.el.classList.add("is-over");
    }

    function autoScroll() {
        if (!drag) return;
        let moved = false;
        for (const sc of root.querySelectorAll(".cked-scroll")) {
            if (sc === palList || sc.scrollHeight <= sc.clientHeight + 1) continue;    // the palette is only a drop zone
            const r = sc.getBoundingClientRect();
            if (drag.x < r.left || drag.x > r.right || drag.y < r.top || drag.y > r.bottom) continue;
            const edge = Math.min(60, r.height / 4);
            let v = 0;
            if (drag.y < r.top + edge) v = -Math.ceil(((r.top + edge - drag.y) / edge) * 16);
            else if (drag.y > r.bottom - edge) v = Math.ceil(((drag.y - (r.bottom - edge)) / edge) * 16);
            if (v) {
                const before = sc.scrollTop;
                sc.scrollTop += v;
                moved = moved || sc.scrollTop !== before;
            }
        }
        if (moved) retarget();
        raf = requestAnimationFrame(autoScroll);
    }

    function finish(drop) {
        if (!drag) return;
        cancelAnimationFrame(raf);
        const { src, target, touch } = drag;
        const dist = Math.hypot(drag.x - drag.sx, drag.y - drag.sy);
        // the click the browser may send right after the release (same spot) is not a tap
        suppress = { until: Date.now() + 500, x: drag.x, y: drag.y };
        drag.ghost.remove();
        drag.el.classList.remove("is-src");
        root.classList.remove("is-dragging", "drag-new", "drag-item", "drag-group");
        clearMarks();
        drag = null;
        if (!drop) return;
        if (!target || target.k === "self") {
            if (touch && dist < 14) tap(src);                  // hold + release in place = select
            return;
        }
        if (src.k === "group") { if (target.k === "gpos") moveGroup(src, target.b, target.idx); return; }
        if (target.k === "trash") { removeAt(src); return; }
        if (target.k === "item" || target.k === "slot" || target.k === "into") place(src, target);
    }

    listen(root, "pointerdown", (e) => {
        if (e.button > 0 || drag || pend) return;
        if (e.target.closest("input, button, select, textarea")) return;
        const el = e.target.closest("[data-k]");
        if (!el || !root.contains(el) || el.dataset.k === "slot") return;
        const touch = e.pointerType !== "mouse";
        const grip = el.dataset.k === "group";
        pend = { el, src: descOf(el), x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, id: e.pointerId, touch, armed: !touch || grip, timer: 0 };
        if (grip) e.preventDefault();                          // no text selection / scroll from the grip
        if (!pend.armed) {
            el.classList.add("is-press");
            pend.timer = setTimeout(() => { if (pend && !pend.armed) begin(pend.x, pend.y); }, HOLD_MS);
        }
    });
    listen(window, "pointermove", (e) => {
        if (drag) { if (e.pointerId === drag.id) { if (e.cancelable) e.preventDefault(); move(e.clientX, e.clientY); } return; }
        if (!pend || e.pointerId !== pend.id) return;
        pend.x = e.clientX;
        pend.y = e.clientY;
        const dist = Math.hypot(e.clientX - pend.x0, e.clientY - pend.y0);
        if (pend.armed) { if (dist > 6) begin(e.clientX, e.clientY); }
        else if (dist > 10) cancelPend();                     // the finger moved before the hold: a scroll, not a drag
    }, { passive: false });
    listen(window, "pointerup", (e) => {
        if (drag && e.pointerId === drag.id) { move(e.clientX, e.clientY); finish(true); }
        if (pend && e.pointerId === pend.id) cancelPend();
    });
    listen(window, "pointercancel", (e) => {
        if (drag && e.pointerId === drag.id) finish(false);
        if (pend && e.pointerId === pend.id) cancelPend();
    });
    // while dragging with a finger the page must not scroll (keeps the pointer stream alive: no pointercancel)
    listen(document, "touchmove", (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });
    listen(root, "contextmenu", (e) => { if (e.target.closest?.("[data-k]")) e.preventDefault(); });
    listen(root, "click", (e) => {
        if (suppress) {
            const s = suppress;
            suppress = null;
            if (Date.now() < s.until && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 24) { e.stopPropagation(); e.preventDefault(); return; }
        }
        if (e.target.closest("input, button, select, textarea")) return;
        const el = e.target.closest("[data-k]");
        if (el && root.contains(el) && !el.closest(".cked-bar")) { tap(descOf(el)); return; }
        const g = e.target.closest("[data-gtarget]");          // free area of a group card: first free cell there
        if (g && sel && sel.k !== "group") place(sel, { k: "into", b: g.dataset.b, gi: +g.dataset.gi });
    }, true);
    listen(window, "keydown", (e) => {
        if (!live()) return;
        if (e.key === "Escape") { if (drag) finish(false); else if (sel) setSel(null); return; }
        if (e.target.closest?.("input, textarea")) return;
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); doUndo(); }
        else if ((e.key === "Delete" || e.key === "Backspace") && sel?.k === "item") { e.preventDefault(); removeAt(sel); }
    });

    buildPalette();
    render();

    return {
        el: root,
        show() { root.hidden = false; document.body.classList.add("cked-open"); fitPreview(); },
        hide() { root.hidden = true; document.body.classList.remove("cked-open"); },
        destroy() { cancelPend(); if (drag) finish(false); for (const f of cleanups.splice(0)) f(); root.remove(); document.body.classList.remove("cked-open"); },
        get config() { return clone(cfg); },
        get dirty() { return isDirty(); },
    };
}
