// Layout editor - the model rules (pure: no DOM). Every function works on a draft config (a copy the editor commits
// or drops) and returns undefined = done, a string = refused with that message, false = nothing to do.
// ctx (editor.js makeCtx): { index (catalogIndex), isTablet, spacer (the "Empty cell" item id or ""), page() = the
// phone page shown (index into d.pages), nameOf(id) }.
// Locations: { b, gi, pos } - b = "l" | "c" | "r" (tablet bottom block), "t" (tablet throttle column grid), "p" (the
// shown phone page); gi = group index (throttle column: its page; phone: always 0 = the page); pos = cell (tablet
// block 0..7; cell grids: r * cols + c of the item's first cell).
// Drop targets: { k: "item", ... } a placed button, { k: "slot", ... } an empty cell, { k: "into", b, gi } a group.
// FREE PLACEMENT (user rule 2026-12-03): every button stays in the cell the user put it in. Nothing here re-flows,
// compacts or moves a neighbour: a drop on an empty cell puts it there, on a button swaps the two (the cells keep their
// widths), a width change grows in place; what does not fit is refused with a reason. Duplicates are allowed.

import { BLOCK_IDS, BLOCK_NAMES, MAX_CELLS, MAX_GROUPS, MAX_PHONE_PAGES, MAX_THRCOL_PAGES, PANEL_PAGES, MAX_PANEL_PAGES,
    DEFAULT_PANELS, flow, forDevice, spanOf, gridSpec, cellMap, cellsFree } from "../layoutgen.js";

// ------------------------------------------------------------ cell grids (throttle column pages, phone pages)
// the tablet throttle column's pages (b = "t", a group = a page) and the shown phone page (b = "p", one grid); the
// tablet blocks are 2 x 4 cell grids of their own (below)
export const isList = (ctx, b) => !ctx.isTablet || b === "t";
export const pageOf = (ctx, d) => d.pages[Math.max(0, Math.min(ctx.page(), d.pages.length - 1))];
// phone: the page is the one "group" (code reading groupsIn(...)[gi].items works for every grid)
export const groupsIn = (ctx, d, b) => (b === "t" ? d.thrcol.groups : ctx.isTablet ? d.blocks[b].groups : [pageOf(ctx, d)]);
export const newGroup = (ctx, b) => (isList(ctx, b) ? { name: "", items: [] } : { name: "", row2: "", cells: [] });
export const maxGroupsOf = (ctx, b) => (isList(ctx, b) ? MAX_THRCOL_PAGES : MAX_GROUPS);

// the grid at a location: { g (group / page), items, cols, rows, step, widths, comp }
export function gridAt(ctx, d, b, gi) {
    if (b === "t") { const g = d.thrcol.groups[gi]; return g ? { g, items: g.items, ...gridSpec("t") } : null; }
    const p = b === "p" ? pageOf(ctx, d) : null;
    return p ? { g: p, items: p.items, ...gridSpec("p", p) } : null;
}
// the grid of phone page i (not only the shown one)
export function pageGrid(d, i) {
    const p = d.pages[i];
    return p ? { g: p, items: p.items, ...gridSpec("p", p) } : null;
}
export const posOf = (G, e) => e.r * G.cols + e.c;
export const itemAtPos = (G, pos) => G.items.findIndex((e) => posOf(G, e) === pos);
const freeAt = (G, r, c, w, ignore) => cellsFree(cellMap(G.items, G.cols, G.rows), G.cols, G.rows, r, c, w, ignore);
const sortCells = (items) => items.sort((a, z) => a.r - z.r || a.c - z.c);
export const isHead = (e) => !!e && e.head !== undefined;
// width words: throttle column 1 = half / 2 = full; phone 1 = quarter / 2 = half / 4 = full
export function widthName(G, w) {
    if (w >= G.cols) return "full width";
    return G.cols === 4 && w === 1 ? "¼ width" : "½ width";
}
// the widths an entry may have in grid G (a composite at least G.comp; a header: the whole row)
export function widthsFor(ctx, G, e) {
    if (isHead(e)) return [G.cols];
    const it = ctx.index.get(e.id);
    return G.widths.filter((w) => spanOf(it) !== 2 || w >= G.comp);
}
// a new item's width: one cell (a lever page's cell = 2 units), a composite its narrowest, a header the whole row
const newWidth = (G, it) => (it?.head ? G.cols : spanOf(it) === 2 ? G.comp : G.step);
const makeEntry = (it, r, c, w) => (it.head ? { head: "Header", r, c: 0, w } : { id: it.id, r, c, w });
// the first cell (row by row) where w cells are free: a drop "into" a page / onto a phone page tab (no cell chosen)
function firstFit(G, w, head) {
    const map = cellMap(G.items, G.cols, G.rows);
    for (let p = 0; p < G.cols * G.rows; p++) {
        const r = Math.floor(p / G.cols), c = p % G.cols;
        if (c % (head ? G.cols : G.step) === 0 && cellsFree(map, G.cols, G.rows, r, c, w)) return p;
    }
    return -1;
}
// why w cells from (r, c) are not possible
function noRoom(G, name, c, w, head) {
    if (head) return "A header needs a whole empty row";
    if (c + w > G.cols) return `${name} is ${widthName(G, w)} - it does not fit from this cell: drop it further left`;
    return `No room for ${name} here (${widthName(G, w)}) - a cell it needs is taken`;
}
// can entry e sit in a cell w wide of grid G (cells keep their widths in a swap / replace)
function okIn(ctx, G, e, w) {
    if (isHead(e)) return w >= G.cols ? "" : "A header needs a whole row";
    if (!G.widths.includes(w)) return `${ctx.nameOf(e.id)} cannot be ${widthName(G, w)} here`;
    if (spanOf(ctx.index.get(e.id)) === 2 && w < G.comp) return `${ctx.nameOf(e.id)} needs at least ${widthName(G, G.comp)}`;
    return "";
}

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

// ------------------------------------------------------------ cell grids: place / move / swap / remove / width
export function gridPlace(ctx, d, src, dst) {
    if (dst.b === "t" && !BLOCK_IDS.some((b) => d.columns[b] === "throttle")) return "No throttle column";
    const GD = gridAt(ctx, d, dst.b, dst.gi);
    if (!GD) return false;
    const r = Math.floor(dst.pos / GD.cols), c = dst.pos % GD.cols;
    if (src.k === "new") {
        const it = ctx.index.get(src.id);
        if (!it) return false;
        const name = ctx.nameOf(src.id);
        if (dst.k === "item") {                                   // a palette button onto a placed one: replaces it
            const i = itemAtPos(GD, dst.pos);
            const o = GD.items[i];
            if (!o) return false;
            if (it.spacer) { GD.items.splice(i, 1); return; }    // "Empty cell" = clear that cell
            const e = makeEntry(it, o.r, o.c, o.w);
            const why = okIn(ctx, GD, e, o.w);
            if (why) return why;
            GD.items[i] = e;
            return;
        }
        if (it.spacer) return false;                              // an empty cell is empty already
        const w = newWidth(GD, it);
        if (dst.k === "into") {
            const p = firstFit(GD, w, !!it.head);
            if (p < 0) return `No free room for ${name} on that page`;
            GD.items.push(makeEntry(it, Math.floor(p / GD.cols), p % GD.cols, w));
        } else {
            const cc = it.head ? 0 : c;
            if (!freeAt(GD, r, cc, w)) return noRoom(GD, name, cc, w, !!it.head);
            GD.items.push(makeEntry(it, r, cc, w));
        }
        sortCells(GD.items);
        return;
    }
    const GS = gridAt(ctx, d, src.b, src.gi);
    const si = GS ? itemAtPos(GS, src.pos) : -1;
    const a = si >= 0 ? GS.items[si] : null;
    if (!a) return false;
    const same = GS.g === GD.g;
    const name = isHead(a) ? "The header" : ctx.nameOf(a.id);
    if (dst.k === "item") {                                       // swap the two: each takes the other's cell
        if (same && dst.pos === src.pos) return false;
        const di = itemAtPos(GD, dst.pos);
        const o = GD.items[di];
        if (!o) return false;
        const why = okIn(ctx, GD, a, o.w) || okIn(ctx, GS, o, a.w);
        if (why) return `Cannot swap: ${why.charAt(0).toLowerCase()}${why.slice(1)}`;
        const A = { r: a.r, c: a.c, w: a.w }, O = { r: o.r, c: o.c, w: o.w };
        Object.assign(a, O);
        Object.assign(o, A);
        if (!same) { GS.items[si] = o; GD.items[di] = a; }
        sortCells(GS.items);
        if (!same) sortCells(GD.items);
        return;
    }
    // onto an empty cell / into a page: it moves with its own width (a cell it does not fit: refused)
    let w = a.w;
    if (!GD.widths.includes(w) && !isHead(a)) w = GD.widths.find((x) => x >= w) || GD.widths[GD.widths.length - 1];
    if (isHead(a)) w = GD.cols;
    let rr = r, cc = isHead(a) ? 0 : c;
    if (dst.k === "into") {
        const tmp = same ? { ...GD, items: GD.items.filter((x) => x !== a) } : GD;
        const p = firstFit(tmp, w, isHead(a));
        if (p < 0) return `No free room for ${name} on that page`;
        rr = Math.floor(p / GD.cols);
        cc = p % GD.cols;
    } else if (!freeAt(GD, rr, cc, w, same ? [si] : [])) return noRoom(GD, name, cc, w, isHead(a));
    a.r = rr; a.c = cc; a.w = w;
    if (!same) { GS.items.splice(si, 1); GD.items.push(a); }
    sortCells(GD.items);
}

export function removeIn(ctx, d, loc) {
    if (isList(ctx, loc.b)) {
        const G = gridAt(ctx, d, loc.b, loc.gi);
        const i = G ? itemAtPos(G, loc.pos) : -1;
        if (i < 0) return false;
        G.items.splice(i, 1);                                     // the others stay where they are
        return;
    }
    const g = d.blocks[loc.b].groups[loc.gi];
    const arr = toCells(g.cells, ctx.index);
    clearAt(arr, loc.pos);
    g.cells = fromCells(arr, ctx.spacer);
}

// where width w puts the entry: from its own first cell to the right; when the row ends there, it starts further left
// so it stays in its row (a lever page: on the 0 / 2 grid). Shrinking keeps the first cell.
function widthStart(G, e, w) {
    let s = e.c;
    if (s + w > G.cols) s = G.cols - w;
    return s - (s % G.step);
}
// the entries a width change would push out (they share a cell of the new span) - for the editor's message
export function evictedBy(ctx, d, b, gi, pos, w) {
    const G = gridAt(ctx, d, b, gi);
    const i = G ? itemAtPos(G, pos) : -1;
    if (i < 0) return [];
    const e = G.items[i], s = widthStart(G, e, w);
    return G.items.filter((x, k) => k !== i && x.r === e.r && x.c < s + w && x.c + x.w > s);
}
// width w for the entry at loc (the user's choice, both ways): wider = it takes the cells it needs and whatever sits there
// is pushed out of the grid (removed - Undo brings it back); narrower = it keeps its first cell, the rest becomes empty.
export function setWidth(ctx, d, b, gi, pos, w) {
    const G = gridAt(ctx, d, b, gi);
    const i = G ? itemAtPos(G, pos) : -1;
    const e = i >= 0 ? G.items[i] : null;
    if (!e || isHead(e) || e.w === w) return false;
    const name = ctx.nameOf(e.id);
    if (!widthsFor(ctx, G, e).includes(w)) return okIn(ctx, G, e, w) || `${name} cannot be ${widthName(G, w)} here`;
    const s = widthStart(G, e, w);
    const out = new Set(G.items.filter((x, k) => k !== i && x.r === e.r && x.c < s + w && x.c + x.w > s));
    for (let k = G.items.length - 1; k >= 0; k--) if (out.has(G.items[k])) G.items.splice(k, 1);
    e.c = s;
    e.w = w;
    sortCells(G.items);
}
// the next width of the tile's width button: the allowed widths in a cycle
export function nextWidth(ctx, G, e) {
    const ws = widthsFor(ctx, G, e);
    return ws[(ws.indexOf(e.w) + 1) % ws.length];
}
// a header's text (phone)
export function setHead(ctx, d, b, gi, pos, text) {
    const G = gridAt(ctx, d, b, gi);
    const i = G ? itemAtPos(G, pos) : -1;
    if (i < 0 || !isHead(G.items[i])) return false;
    G.items[i].head = String(text).slice(0, 60);
}

// ------------------------------------------------------------ groups
export function swapGroups(ctx, d, a, z) {
    if (isList(ctx, a.b) !== isList(ctx, z.b)) return "The throttle column's pages swap only among themselves";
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
    if (isList(ctx, from.b) || isList(ctx, b)) return "The throttle column's pages move only among themselves";
    const dst = groupsIn(ctx, d, b);
    if (dst.length >= MAX_GROUPS) return `At most ${MAX_GROUPS} groups per block`;
    src.splice(from.gi, 1);
    if (!src.length) src.push(newGroup(ctx, from.b));
    dst.splice(idx, 0, g);
}

export function addGroup(ctx, d, b) {
    const list = groupsIn(ctx, d, b);
    if (list.length >= maxGroupsOf(ctx, b)) return `At most ${maxGroupsOf(ctx, b)} ${b === "t" ? "pages" : "groups"}`;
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
    d.pages.push({ lever: true, panel: null, items: [] });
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
// the lever of page i on / off. Off: the page's 4 unit columns are all usable (nothing moves). On: the buttons share the
// right half = 2 columns of 2 units - refused while a button is ¼ wide or between two columns (nothing is moved for it)
export function setLever(ctx, d, i, on) {
    const p = d.pages[i];
    if (!p || (p.lever !== false) === on) return false;
    if (on) {
        const bad = p.items.filter((e) => !isHead(e) && (e.w % 2 || e.c % 2 || (spanOf(ctx.index.get(e.id)) === 2 && e.w < 4)));
        if (bad.length) {
            const names = bad.slice(0, 3).map((e) => ctx.nameOf(e.id)).join(", ") + (bad.length > 3 ? ` +${bad.length - 3}` : "");
            return `Lever on leaves 2 columns beside it: ${names} ${bad.length > 1 ? "are" : "is"} ¼ wide or between two columns (or a 4-button set below full width) - change ${bad.length > 1 ? "them" : "it"} first`;
        }
    }
    p.lever = on;
}
// "4 per row" on a page without the lever - run only by the user's own button (page bar), undoable: every ½-wide
// button becomes ¼ wide and the page is laid out again in its current order, 4 units per row (a full-width button and
// a header keep their whole row, a 4-button set stays ½). Refused when the page has the lever or would need more rows.
export function quarterPage(ctx, d, i) {
    const p = d.pages[i];
    if (!p) return false;
    if (p.lever !== false) return "4 per row needs the page without the lever - switch Lever off first";
    const G = pageGrid(d, i);
    const half = (e) => !isHead(e) && e.w === 2 && spanOf(ctx.index.get(e.id)) !== 2;
    if (!p.items.some(half)) return "No ½-wide buttons on this page";
    const out = [];
    let r = 0, c = 0;
    for (const e of [...p.items].sort((a, z) => a.r - z.r || a.c - z.c)) {
        const w = isHead(e) ? G.cols : half(e) ? 1 : e.w;
        if ((isHead(e) || c + w > G.cols) && c > 0) { r++; c = 0; }
        out.push({ ...e, r, c, w });
        c += w;
        if (isHead(e) || c >= G.cols) { r++; c = 0; }
    }
    const rows = c > 0 ? r + 1 : r;
    if (rows > G.rows) return `4 per row needs ${rows} rows - this page has ${G.rows}`;
    p.items = out;
}
// a button onto another page (dropped on its tab): the first free cell there that fits it (no cell was chosen); a
// palette button is added, a placed one moves
export function moveItemToPage(ctx, d, src, to) {
    const G = pageGrid(d, to);
    if (!G) return false;
    if (src.k === "item" && to === Math.max(0, Math.min(ctx.page(), d.pages.length - 1))) return false;
    const it = src.k === "new" ? ctx.index.get(src.id) : null;
    if (it?.spacer) return false;
    let e;
    let GS = null, si = -1;
    if (src.k === "new") e = makeEntry(it, 0, 0, newWidth(G, it));
    else {
        GS = gridAt(ctx, d, src.b, src.gi);
        si = GS ? itemAtPos(GS, src.pos) : -1;
        if (si < 0) return false;
        e = GS.items[si];
    }
    let w = isHead(e) ? G.cols : e.w;
    if (!isHead(e) && !widthsFor(ctx, G, e).includes(w)) w = widthsFor(ctx, G, e).find((x) => x >= w) || widthsFor(ctx, G, e).slice(-1)[0];
    const p = firstFit(G, w, isHead(e));
    if (p < 0) return `Page ${to + 1} has no free room for it`;
    if (GS) GS.items.splice(si, 1);
    Object.assign(e, { r: Math.floor(p / G.cols), c: p % G.cols, w });
    G.items.push(e);
    sortCells(G.items);
}

// ------------------------------------------------------------ how often each button is placed (palette counters)
// tablet: the bottom blocks + the throttle column's pages (while there is a throttle column); phone: every page
export function usedCounts(ctx, cfg) {
    const n = new Map();
    const add = (id) => { if (id && id !== ctx.spacer) n.set(id, (n.get(id) || 0) + 1); };
    if (ctx.isTablet) {
        for (const b of BLOCK_IDS) {
            if (cfg.columns[b] === "throttle" || cfg.blocks[b].kind === "throttle") continue;
            for (const g of cfg.blocks[b].groups) for (const id of g.cells) add(id);
        }
        if (BLOCK_IDS.some((b) => cfg.columns[b] === "throttle")) for (const g of cfg.thrcol.groups) for (const e of g.items) add(e.id);
    } else for (const p of cfg.pages) for (const e of p.items) if (!isHead(e)) add(e.id);
    return n;
}
// where a button is placed: [{ b, gi, page }] (tablet: block / "t" + group; phone: b "p" + page index)
export function placesOf(ctx, cfg, id) {
    const out = [];
    if (ctx.isTablet) {
        for (const b of BLOCK_IDS) {
            if (cfg.columns[b] === "throttle" || cfg.blocks[b].kind === "throttle") continue;
            cfg.blocks[b].groups.forEach((g, gi) => { if (g.cells.includes(id)) out.push({ b, gi }); });
        }
        if (BLOCK_IDS.some((b) => cfg.columns[b] === "throttle")) cfg.thrcol.groups.forEach((g, gi) => { if (g.items.some((e) => e.id === id)) out.push({ b: "t", gi }); });
    } else cfg.pages.forEach((p, i) => { if (p.items.some((e) => e.id === id)) out.push({ b: "p", gi: 0, page: i }); });
    return out;
}
