// Layout editor - the model rules (pure: no DOM). Every function works on a draft config (a copy the editor commits
// or drops) and returns undefined = done, a string = refused with that message, false = nothing to do.
// ctx (editor.js makeCtx): { index (catalogIndex), isTablet, spacer (the "Empty cell" item id or ""), page() = the
// phone page shown (index into d.pages), nameOf(id) }.
// Locations: { b, gi, pos } - b = "l" | "c" | "r" (tablet bottom block), "t" (tablet throttle column grid), "p" (the
// shown phone page); gi = group index; pos = cell (tablet block, 0..7) or list index (list grids).
// Drop targets: { k: "item", ... } a placed button, { k: "slot", ... } an empty cell, { k: "into", b, gi } a group.

import { BLOCK_IDS, BLOCK_NAMES, MAX_CELLS, MAX_GROUPS, MAX_PHONE_GROUPS, MAX_PHONE_ITEMS, MAX_PHONE_PAGES, PANEL_PAGES, MAX_PANEL_PAGES,
    DEFAULT_PANELS, flow, forDevice, spanOf } from "../layoutgen.js";

// ------------------------------------------------------------ list model (ordered items in 2 columns)
// the phone's groups and the tablet throttle column's grid (b = "t"); the tablet blocks are 2 x 4 cell grids
export const isList = (ctx, b) => !ctx.isTablet || b === "t";
export const groupsIn = (ctx, d, b) => (b === "t" ? d.thrcol.groups : ctx.isTablet ? d.blocks[b].groups : pageOf(ctx, d).groups);
export const pageOf = (ctx, d) => d.pages[Math.max(0, Math.min(ctx.page(), d.pages.length - 1))];
export const newGroup = (ctx, b) => (isList(ctx, b) ? { name: "", items: [] } : { name: "", row2: "", cells: [] });
export const maxGroupsOf = (ctx, b) => (isList(ctx, b) ? MAX_PHONE_GROUPS : MAX_GROUPS);

// ------------------------------------------------------------ tablet cells (2 x 4, positions kept)
// a group's cell list -> 8 cells: { id, span } at the start cell, "cont" on the 2nd cell of a double-wide one, null = free
export function toCells(list, index) {
    const arr = new Array(MAX_CELLS).fill(null);
    for (const p of flow(list, index) || []) {
        if (!p.item || p.item.spacer) continue;
        const c = p.row * 4 + p.col;
        arr[c] = { id: p.id, span: p.span };
        for (let k = 1; k < p.span; k++) arr[c + k] = "cont";
    }
    return arr;
}
// back to the saved list: an emptied cell stays empty (the "Empty cell" spacer), trailing ones are dropped
export function fromCells(arr, spacer) {
    const out = [];
    for (let c = 0; c < MAX_CELLS; c++) {
        const v = arr[c];
        if (v === "cont") continue;
        if (v) out.push(v.id);
        else if (spacer) out.push(spacer);
    }
    while (out.length && out[out.length - 1] === spacer) out.pop();
    return out;
}
export const canPut = (arr, cell, span) => cell >= 0 && cell + span <= MAX_CELLS && Math.floor(cell / 4) === Math.floor((cell + span - 1) / 4) &&
    arr.slice(cell, cell + span).every((v) => v === null);
export function putAt(arr, cell, v) { arr[cell] = v; for (let k = 1; k < v.span; k++) arr[cell + k] = "cont"; }
export function clearAt(arr, cell) { const v = arr[cell]; if (!v || v === "cont") return; for (let k = 0; k < v.span; k++) arr[cell + k] = null; }
export function firstFree(arr, span) { for (let c = 0; c < MAX_CELLS; c++) if (canPut(arr, c, span)) return c; return -1; }
const NO_ROOM2 = "A double-wide button needs two free cells side by side in one row";

export function tabletPlace(ctx, d, src, dst) {
    const { index, spacer } = ctx;
    const blkD = d.blocks[dst.b];
    if (d.columns[dst.b] === "throttle") return "That column is the throttle lever";
    if (blkD.kind === "throttle") return "That block is the throttle module";
    const gD = blkD.groups[dst.gi];
    if (src.k === "new") {
        const it = index.get(src.id);
        if (!forDevice(it, "tablet")) return `${ctx.nameOf(src.id)} works only in the throttle column's grid (beside the lever)`;
        const span = spanOf(it);
        const arr = toCells(gD.cells, index);
        const cell = dst.k === "into" ? firstFree(arr, span) : dst.pos;
        if (cell < 0) return "That group is full (2 x 4 cells)";
        if (dst.k === "item") clearAt(arr, cell);                 // replace
        if (it.spacer) { gD.cells = fromCells(arr, spacer); return; }   // "Empty cell" from the palette = clear it
        if (!canPut(arr, cell, span)) return span === 2 ? NO_ROOM2 : "That cell is taken";
        putAt(arr, cell, { id: src.id, span });
        gD.cells = fromCells(arr, spacer);
        return;
    }
    const gS = d.blocks[src.b].groups[src.gi];
    const same = gS === gD;
    const arrS = toCells(gS.cells, index);
    const arrD = same ? arrS : toCells(gD.cells, index);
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
    gS.cells = fromCells(arrS, spacer);
    if (!same) gD.cells = fromCells(arrD, spacer);
}

// ------------------------------------------------------------ list grids (phone page, throttle column)
export function listPlace(ctx, d, src, dst) {
    const { index } = ctx;
    if (dst.b === "t" && !BLOCK_IDS.some((b) => d.columns[b] === "throttle")) return "No throttle column";
    const gD = groupsIn(ctx, d, dst.b)[dst.gi];
    const onEntry = dst.k === "item";
    // insertion index of a slot (an empty cell or "new row"); a group card = the end of the group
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
    const gS = groupsIn(ctx, d, src.b)[src.gi];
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

export function removeIn(ctx, d, loc) {
    if (isList(ctx, loc.b)) { groupsIn(ctx, d, loc.b)[loc.gi].items.splice(loc.pos, 1); return; }
    const g = d.blocks[loc.b].groups[loc.gi];
    const arr = toCells(g.cells, ctx.index);
    clearAt(arr, loc.pos);
    g.cells = fromCells(arr, ctx.spacer);
}

// full width <-> half width of a list entry
export function toggleWide(ctx, d, b, gi, pos) {
    const e = groupsIn(ctx, d, b)[gi].items[pos];
    if (!e) return false;
    if (e.wide) delete e.wide; else e.wide = true;
}

// ------------------------------------------------------------ groups
export function swapGroups(ctx, d, a, z) {
    if (isList(ctx, a.b) !== isList(ctx, z.b)) return "The throttle column's groups swap only among themselves";
    const A = groupsIn(ctx, d, a.b), Z = groupsIn(ctx, d, z.b);
    const tmp = A[a.gi];
    A[a.gi] = Z[z.gi];
    Z[z.gi] = tmp;
}

// group from.gi of block from.b to index idx of block b (idx = the gap before that group; within a block)
export function moveGroup(ctx, d, from, b, idx) {
    const src = groupsIn(ctx, d, from.b);
    const g = src[from.gi];
    if (!g) return false;
    if (!ctx.isTablet || from.b === b) {
        if (idx === from.gi || idx === from.gi + 1) return false;
        src.splice(from.gi, 1);
        src.splice(idx > from.gi ? idx - 1 : idx, 0, g);
        return;
    }
    if (isList(ctx, from.b) || isList(ctx, b)) return "The throttle column's groups move only among themselves";
    const dst = groupsIn(ctx, d, b);
    if (dst.length >= MAX_GROUPS) return `At most ${MAX_GROUPS} groups per block`;
    src.splice(from.gi, 1);
    if (!src.length) src.push(newGroup(ctx, from.b));
    dst.splice(idx, 0, g);
}

export function addGroup(ctx, d, b) {
    const list = groupsIn(ctx, d, b);
    if (list.length >= maxGroupsOf(ctx, b)) return `At most ${maxGroupsOf(ctx, b)} groups`;
    list.push(newGroup(ctx, b));
}

export function deleteGroup(ctx, d, b, gi) {
    const list = groupsIn(ctx, d, b);
    list.splice(gi, 1);
    if (!list.length) list.push(newGroup(ctx, b));
}

// buttons in a group (the "Empty cell" spacers of a tablet group do not count)
export const groupCount = (ctx, g, b) => (isList(ctx, b) ? g.items : g.cells.filter((id) => id !== ctx.spacer)).length;

// ------------------------------------------------------------ tablet columns / blocks (one throttle lever per layout)
// the whole column: info panel (+ bottom block) or one full-height throttle lever; prev = the config before the change
export function setColumn(d, prev, b, v) {
    for (const o of BLOCK_IDS) d.columns[o] = "panel";
    if (v === "throttle") {
        d.columns[b] = "throttle";
        for (const o of BLOCK_IDS) if (d.blocks[o].kind === "throttle") d.blocks[o].kind = "buttons";   // one lever only
    }
    panelsShownAgain(d, prev);
}
export function setBlockKind(d, prev, b, v) {
    if (v === "throttle") {
        for (const o of BLOCK_IDS) if (o !== b && d.blocks[o].kind === "throttle") d.blocks[o].kind = "buttons";
        for (const o of BLOCK_IDS) d.columns[o] = "panel";                                   // one lever only
        panelsShownAgain(d, prev);
    }
    d.blocks[b].kind = v;
}

// ------------------------------------------------------------ tablet info panels: the page list of a column's MFD
// a page is in one shown panel only (layoutgen.js normalize): the other shown column that has it, or null
export function pageOwner(d, page, b) {
    return BLOCK_IDS.find((o) => o !== b && d.columns[o] !== "throttle" && d.panels[o].includes(page)) || null;
}
// a panel shown again (its column back from the throttle lever): pages now in another shown panel are dropped
export function panelsShownAgain(d, prev) {
    for (const o of BLOCK_IDS) {
        if (prev.columns[o] !== "throttle" || d.columns[o] === "throttle") continue;
        const keep = d.panels[o].filter((p) => !pageOwner(d, p, o));
        d.panels[o] = keep.length ? keep : [PANEL_PAGES.find((p) => !pageOwner(d, p, o))];
    }
}
export const isDefaultPanel = (list, b) => list.length === DEFAULT_PANELS[b].length && list.every((p, i) => p === DEFAULT_PANELS[b][i]);
export function movePanelPage(list, i, to) { list.splice(to, 0, list.splice(i, 1)[0]); }
export function removePanelPage(list, i) {
    if (list.length <= 1) return "An info panel needs at least one page";
    list.splice(i, 1);
}
export function addPanelPage(list, page) {
    if (list.length >= MAX_PANEL_PAGES) return `At most ${MAX_PANEL_PAGES} pages`;
    if (!list.includes(page)) list.push(page);
}
// the shown column whose panel has page (null = in no shown panel: the "Pages" tray offers it)
export function panelOwner(d, page) {
    return BLOCK_IDS.find((o) => d.columns[o] !== "throttle" && d.panels[o].includes(page)) || null;
}
// put page into column b's panel at gap idx (before the page now at idx; the length = at the end): within the panel
// = reorder; from another shown panel = move (a page is in one panel only; that panel keeps at least one page); from
// the tray = add
export function placePanelPage(d, page, b, idx) {
    if (d.columns[b] === "throttle") return `The ${BLOCK_NAMES[b]} column is the throttle lever`;
    const to = d.panels[b];
    const from = panelOwner(d, page);
    if (from === b) {
        const i = to.indexOf(page);
        const at = idx > i ? idx - 1 : idx;
        if (at === i) return false;
        to.splice(i, 1);
        to.splice(at, 0, page);
        return;
    }
    if (to.length >= MAX_PANEL_PAGES) return `The ${BLOCK_NAMES[b]} panel is full (${MAX_PANEL_PAGES} pages) - remove one first`;
    if (from) {
        const fl = d.panels[from];
        if (fl.length <= 1) return `The ${BLOCK_NAMES[from]} panel needs at least one page - add another there first`;
        fl.splice(fl.indexOf(page), 1);
    }
    to.splice(Math.max(0, Math.min(idx, to.length)), 0, page);
}
// take page out of the shown panel that has it
export function removePanelPageOf(d, page) {
    const from = panelOwner(d, page);
    if (!from) return false;
    if (d.panels[from].length <= 1) return `The ${BLOCK_NAMES[from]} panel needs at least one page`;
    d.panels[from].splice(d.panels[from].indexOf(page), 1);
}
// back to the column's original pages, without those another panel has now (taken)
export function resetPanelPages(list, b, taken) {
    const keep = DEFAULT_PANELS[b].filter((p) => !taken.includes(p));
    if (!keep.length) return "Those pages are all in other panels now";
    list.splice(0, list.length, ...keep);
}

// ------------------------------------------------------------ phone pages
export function addPage(d) {
    if (d.pages.length >= MAX_PHONE_PAGES) return `At most ${MAX_PHONE_PAGES} pages`;
    d.pages.push({ lever: true, panel: null, groups: [{ name: "", items: [] }] });
}
export function deletePage(d, at) {
    if (d.pages.length <= 1) return "The phone needs at least one page";
    d.pages.splice(at, 1);
}
// page from to gap idx (before the page now at idx; the length = at the end)
export function movePage(d, from, idx) {
    const at = idx > from ? idx - 1 : idx;
    if (at === from || !d.pages[from]) return false;
    const p = d.pages.splice(from, 1)[0];
    d.pages.splice(at, 0, p);
}
// a button onto another page (dropped on its tab): to the end of that page's last group; a palette button is added
export function moveItemToPage(ctx, d, src, to) {
    const page = d.pages[to];
    if (!page) return false;
    if (!page.groups.length) page.groups.push(newGroup(ctx, "p"));
    const g = page.groups[page.groups.length - 1];
    if (src.k === "item" && to === Math.max(0, Math.min(ctx.page(), d.pages.length - 1))) return false;
    if (g.items.length >= MAX_PHONE_ITEMS) return `Page ${to + 1}: its last group is full (${MAX_PHONE_ITEMS} buttons)`;
    if (src.k === "new") { g.items.push({ id: src.id }); return; }
    const gS = groupsIn(ctx, d, src.b)[src.gi];
    const e = gS?.items[src.pos];
    if (!e) return false;
    gS.items.splice(src.pos, 1);
    g.items.push(e);
}

// ------------------------------------------------------------ the buttons a config uses (palette check marks)
export function usedIds(ctx, cfg) {
    const used = new Set();
    if (ctx.isTablet) {
        for (const b of BLOCK_IDS) for (const g of cfg.blocks[b].groups) for (const id of g.cells) used.add(id);
        if (BLOCK_IDS.some((b) => cfg.columns[b] === "throttle")) for (const g of cfg.thrcol.groups) for (const e of g.items) used.add(e.id);
    } else for (const p of cfg.pages) for (const g of p.groups) for (const e of g.items) used.add(e.id);
    return used;
}
