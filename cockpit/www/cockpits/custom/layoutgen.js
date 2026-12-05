// Layout generator for the custom tablet cockpit + shared config helpers (tablet and phone editors).
//
// A device config (stored by the PC helper: GET/PUT :8790/layout?device=tablet|phone) only names catalog items:
//   tablet: { v: 1, device: "tablet", mode: "cockpit"|"map",
//             columns: { l|c|r: "panel"|"throttle" },       (missing = "panel"; at most one "throttle")
//             panels: { l|c|r: [pageId, ...] },             (info-panel pages of the column's MFD, 1..MAX_PANEL_PAGES of
//                                                            PANEL_PAGES, first = default page; missing = DEFAULT_PANELS)
//             thrcol: { groups: [ { name, items: [ { id, r, c, w } ] } ] },   (the throttle column's button grid beside
//                                                            the lever: each group = one PAGE of THRCOL_ROWS x 2 cells,
//                                                            swiped left / right like a bottom block's groups; name =
//                                                            the caption over that page; missing = DEFAULT_THRCOL)
//             blocks: { l|c|r: { kind: "buttons"|"throttle", groups: [ { name, row2, cells: [itemId, ...] } ] } } }
//   phone:  { v: 3, device: "phone", mode: "cockpit"|"map",
//             pages: [ { lever: true|false, panel: null|<PHONE_PANELS id>, items: [ { id, r, c, w } | { head, r, c: 0, w: 4 } ] } ] }
//           1..MAX_PHONE_PAGES pages; lever = the throttle lever on the left half; panel = an MFD page over the buttons.
//           The former v1 phone config { v: 1, ..., groups } is read as one page (lever on, no panel).
//           STORED (helper PUT) as storedConfig(): v 1 + "groups" (= page 1, flowed) + "pages", because the PC helper's
//           check_config accepts only v 1 with a groups list - it ignores the extra "pages" key.
// CELL GRIDS (2026-12-03): the throttle column's pages and the phone pages are POSITION-BASED - every item has its cell
// (r = row, c = column) and width w; empty cells stay empty, nothing is re-flowed or compacted. A throttle-column page
// is THRCOL_ROWS x 2 cells (w 1 = half, 2 = full). A phone page is a grid of PHONE_UNITS (4) unit columns x
// phoneRows(page) rows (at least PHONE_ROWS = 7): a page without the lever uses all 4 (w 1, 2 or 4), a page with the
// lever shows 2 columns = 2-unit cells (w 2 = half, 4 = full). A { head } item is a header row (a group name of the old
// lists). The flowed lists of before (groups of { id, wide } in 2 columns, listFlow) are converted 1:1 by normalize()
// (migrateThrcol / migratePhonePage): same rows, same cells; the old list form is still written next to the new one
// by storedConfig() so an older page can read a stored layout.
// Only ONE throttle lever per tablet layout (ids thr, thr-rail, btn-cal ...): a throttle column OR a throttle block.
// buildTabletLayout() turns a tablet config + catalog.json + the current layout.json into a complete layout.json:
// everything outside the three bottom blocks (info panels, maximize, close, sound, lamps, frames, script_init) is kept
// as it is on disk; the block contents (groups, captions, page dots, expand buttons, throttle module) are generated.
// Generated elements carry "gen": 1 so the next run can replace them.
// Throttle column: the hand-made elements of that column (info panel frame + MFD + page buttons + maximize, bottom
// frame, lamps) stay in layout.json but get "hidden": true + "ckcol": <column> (core/engine/engine.js does not build
// a hidden element, so the MFD is not mounted and nothing can be tapped); a full-height frame + lever is generated.
// The next run removes both marks first, so switching the column back restores the elements exactly. The PC helper
// requires mfd1 / mfd_target / mfd3 / gl_l / gl_c / gl_r to exist - hiding (not deleting) keeps them.
// Throttle column side: a phone-look 2-column button grid (config "thrcol", same markup as phone.js renderGrid) beside
// the lever; CAL sits under the lever.
// Info panels ("panels"): the MFDs mfd1 / mfd_target / mfd3 get the column's page list (first = start page). Equal to
// DEFAULT_PANELS = the hand-made layout, unchanged. Otherwise the hand-made page buttons under that MFD (and, with
// 2+ pages, everything else in that area, e.g. the target buttons of the middle column) get "hidden": true +
// "ckpanel": <column> (removed again by the next run) and the tab buttons are generated in the same 2 x 3 geometry
// (one page = no tab buttons).
//
// Bottom block geometry (canvas px, 1800 x 1200): frames at x 24 / 613 / 1203, y 846, 573 x 330; content x = frame + 26;
// header row y 874 (caption y 878); button rows y 904 and 1034, h 96; cell columns +0 / +132 / +265 / +397, w 124.
// A group holds 2 rows x 4 cells, filled in order (a composite with span 2 takes two cells and wraps to the next row
// when it does not fit). Captions: the group name in the header row (left / right block; the centre header holds the
// warning lamps), "row2" over the second row, or the composites' own captions when they sit in the second row.

export const BLOCK_IDS = ["l", "c", "r"];
export const BLOCK_NAMES = { l: "Left", c: "Centre", r: "Right" };
const FRAME_X = { l: 24, c: 613, r: 1203 };
const COL = { l: 0, c: 1, r: 2 };
const CELL_X = [0, 132, 265, 397];
const CELL_W = 124;
const ROW_Y = [904, 1034];
const ROW_H = 96;
const PART_W = 58;
const PART_STEP = 64;
export const MAX_CELLS = 8;
export const MAX_GROUPS = 12;
export const MAX_PHONE_GROUPS = 20;
export const MAX_PHONE_ITEMS = 40;
export const MAX_PHONE_PAGES = 8;
// MFD pages a phone page can show on top (the tablet's info-panel pages; core/mfd/*.html + cockpits/custom/mfd)
export const PHONE_PANELS = ["weapons", "target", "mission", "crew", "equipment", "cargo", "pilot", "ship", "turrets",
    "hangar", "logbook", "squad", "supply"];
export const COLUMN_KINDS = ["panel", "throttle"];
// tablet info panels: the pages a column's MFD can show (same list as the phone panels) and the hand-made defaults
export const PANEL_PAGES = PHONE_PANELS;
export const MAX_PANEL_PAGES = 6;
export const DEFAULT_PANELS = {
    l: ["weapons", "equipment", "cargo", "pilot", "turrets", "ship"],
    c: ["target"],
    r: ["mission", "logbook", "crew", "squad", "hangar", "supply"],
};
export const PANEL_MFD = { l: "mfd1", c: "mfd_target", r: "mfd3" };
// tab buttons under an MFD (hand-made geometry: 2 rows x 3, x = MFD x + offset)
const TAB_DX = [0, 176, 353];
const TAB_Y = [680, 744];
const TAB_W = 168;
const TAB_H = 56;
const TAB_TOP = 668;            // the area between the MFD (y 50 + 618) and the end of the info-panel frame (y 830)
const TAB_END = 830;
// throttle column grid (factory): Full ahead / Stop / Full back down the left column, as on the lever
export const DEFAULT_THRCOL = {
    groups: [{ name: "", items: ["thr_ahead", "travel", "x_stop", "seta", "thr_back", "x_boost", "scan", "longscan", "tg_match", "autopilot"].map((id) => ({ id })) }],
};
// throttle column grid capacity (canvas px, ckmodules.css): the grid area under the caption is 1100 - 40 - 12 = 1048 high;
// a button row is THRCOL_ROW high, a group-name row THRCOL_HEAD, rows THRCOL_GAP apart -> 8 button rows without names
export const THRCOL_H = 1048;
export const THRCOL_ROW = 120;
export const THRCOL_HEAD = 40;
export const THRCOL_GAP = 12;
// The 2-column list flow of the OLD phone page / throttle column lists - the ONE place its rules live; since the cell
// grids (2026-12-03) only used to convert an old list 1:1 (flowRows / migratePhonePage / migrateThrcol): a group name = a header row; a full-width
// button (wide, or a composite with span 2) = a row of its own; the others fill 2 columns; every group starts on a new
// row. Unknown items are skipped. Returns the grid cells in order:
//   { k: "head", gi, g }                            the group-name row
//   { k: "item", gi, pos, e, item, wide, row0 }     a button (pos = index in g.items; row0 = it starts a new row)
//   { k: "hole", gi, pos }                          an empty half cell: before a full-width button that follows a half
//                                                   row, or at the end of a group that ends half-way (pos = the list
//                                                   index a button dropped there is inserted at) - only the editor shows it
// cols (default 2): the landscape phone page flows the same list into 4 columns = two 2-column rows side by side (a
// wide button fills a pair of cells starting at an even column; a hole per empty cell). With 2 the result is unchanged.
export function listFlow(groups, index, cols = 2) {
    const out = [];
    (groups || []).forEach((g, gi) => {
        if (g.name) out.push({ k: "head", gi, g });
        let col = 0;
        (g.items || []).forEach((e, pos) => {
            const item = index.get(e.id);
            if (!item) return;
            const wide = !!e.wide || item.span === 2;
            if (wide) {
                if (col % 2 === 1) { out.push({ k: "hole", gi, pos }); col += 1; }
                if (col >= cols) col = 0;
                out.push({ k: "item", gi, pos, e, item, wide, row0: col === 0 });
                col = (col + 2) % cols;
                return;
            }
            out.push({ k: "item", gi, pos, e, item, wide, row0: col === 0 });
            col = (col + 1) % cols;
        });
        for (; col > 0 && col < cols; col++) out.push({ k: "hole", gi, pos: (g.items || []).length });
    });
    return out;
}
// the rows of a 2-column list grid: ["head" | "row", ...]
export function listRows(groups, index) {
    const rows = [];
    for (const f of listFlow(groups, index)) {
        if (f.k === "head") rows.push("head");
        else if (f.k === "item" && f.row0) rows.push("row");
    }
    return rows;
}
// height the throttle column grid needs, and how many more button rows fit under it
export function thrcolHeight(groups, index) {
    const rows = listRows(groups, index);
    return rows.reduce((h, r) => h + (r === "head" ? THRCOL_HEAD : THRCOL_ROW), 0) + Math.max(0, rows.length - 1) * THRCOL_GAP;
}
export function thrcolFreeRows(groups, index) {
    const h = thrcolHeight(groups, index);
    return Math.max(0, Math.floor((THRCOL_H - h + (h ? 0 : THRCOL_GAP)) / (THRCOL_ROW + THRCOL_GAP)));
}
export const THRCOL_MAX_ROWS = Math.floor((THRCOL_H + THRCOL_GAP) / (THRCOL_ROW + THRCOL_GAP));
// ---- cell grids (see the head of this file)
export const THRCOL_ROWS = THRCOL_MAX_ROWS;          // rows of a throttle-column page (8 x 120 px + gaps fill 1048 px)
export const THRCOL_COLS = 2;
export const MAX_THRCOL_PAGES = 12;
export const PHONE_ROWS = 7;                         // rows of a phone page (more only when an old layout had more)
export const PHONE_UNITS = 4;                        // unit columns of a phone page (the lever's page: 2-unit cells)
export const MAX_PHONE_ROWS = 20 * 41;                 // never fewer than the old lists could fill (20 groups x (name + 40 rows))
// the rows a phone page shows: PHONE_ROWS, or more when its items need them
export function phoneRows(page) {
    let n = PHONE_ROWS;
    for (const e of page?.items || []) n = Math.max(n, e.r + 1);
    return Math.min(n, MAX_PHONE_ROWS);
}
// the cell grid of a throttle-column page (kind "t") or a phone page (kind "p"): cols, rows, step (the start columns
// of a lever page's cells: 0 / 2), the widths allowed, comp = the narrowest a composite (4 weapon-group buttons) may be
export function gridSpec(kind, page) {
    if (kind === "t") return { cols: THRCOL_COLS, rows: THRCOL_ROWS, step: 1, widths: [1, 2], comp: 2 };
    const lever = page?.lever !== false;
    return { cols: PHONE_UNITS, rows: phoneRows(page), step: lever ? 2 : 1, widths: lever ? [2, 4] : [1, 2, 4], comp: lever ? 4 : 2 };
}
// cell -> index of the item covering it (-1 = free); cols x rows cells, row by row
export function cellMap(items, cols, rows) {
    const m = new Array(cols * rows).fill(-1);
    items.forEach((e, i) => { for (let k = 0; k < e.w; k++) if (e.r < rows) m[e.r * cols + e.c + k] = i; });
    return m;
}
// w cells from (r, c) inside the grid and free (the items listed in ignore do not count)
export function cellsFree(map, cols, rows, r, c, w, ignore) {
    if (r < 0 || r >= rows || c < 0 || c + w > cols) return false;
    for (let k = 0; k < w; k++) { const v = map[r * cols + c + k]; if (v !== -1 && !(ignore && ignore.includes(v))) return false; }
    return true;
}
const byCell = (a, z) => a.r - z.r || a.c - z.c;
// helper check_layout: at most 20000 characters of html per element
export const MAX_HTML = 20000;
// hand-made elements used by every column (close buttons of a maximized panel / expanded block, sound toggle,
// loader): never hidden with a throttle column
const COL_SHARED = new Set(["bx_sound", "bx_close", "max_close", "script_init", "ck_config"]);
const FRAME_W = 573;
const HEAD_Y = 874;             // header row of a bottom block (caption y 878)
const ROW2_CAP_Y = 1008;        // caption over the second button row
const BOTTOM_Y = 1130;          // end of the bottom block content
// the tablet canvas geometry of the bottom blocks (the editor's preview draws with these numbers)
export const TABLET = {
    w: 1800, h: 1200, frameX: FRAME_X, frameY: 846, frameW: FRAME_W, frameH: 330,
    head: HEAD_Y, cellX: CELL_X, cellW: CELL_W, rowY: ROW_Y, rowH: ROW_H, row2Y: ROW2_CAP_Y, bottom: BOTTOM_Y,
};
const ID_RE = /^[a-z0-9_]{1,40}$/;

const ICO = (d) => `<svg class='ck-ico' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='square' stroke-linejoin='miter'><path d='${d}'/></svg>`;
const EXPAND_ICON = ICO("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5");
// the ⛶ buttons of the blocks (positions of the hand-made layout of 2026-11-23)
const BX_OPEN = {
    l: { x: 535, y: 872 },
    c: { x: 1124, y: 874 },
    r: { x: 1714, y: 872 },
};

export function catalogIndex(catalog) {
    const map = new Map();
    for (const it of catalog?.items || []) map.set(it.id, it);
    return map;
}

export const spanOf = (it) => (it && it.span === 2 ? 2 : 1);
export const forDevice = (it, device) => !!it && (!it.devices || it.devices.includes(device));
// the throttle column's grid: every tablet button + the phone's lever buttons (Full ahead / Full back need the lever)
export const forThrcol = (it) => forDevice(it, "tablet") || (!!it && it.throttle !== undefined && forDevice(it, "phone"));
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

// Cell placement of a group's items: [{ id, item, row, col, span }], or null when they do not fit in 2 x 4
export function flow(cells, index) {
    const out = [];
    let row = 0, col = 0;
    for (const id of cells || []) {
        const item = index.get(id);
        const span = spanOf(item);
        if (col + span > 4) { row++; col = 0; }
        if (row > 1) return null;
        out.push({ id, item, row, col, span });
        col += span;
        if (col >= 4) { row++; col = 0; }
    }
    return out;
}

export const fits = (cells, index) => flow(cells, index) !== null;

const clone = (o) => JSON.parse(JSON.stringify(o));

// ---- migration of the old flowed lists (listFlow) to cell grids: the same rows and cells as they were drawn
// -> [ { gi, head } | { gi, cells: [ { id, c, w } ] } ] - one entry per drawn row of the 2-column list; c 0 / 1, w 1 / 2;
// an "Empty cell" spacer and a hole stay empty cells (a row of nothing stays a row)
export function flowRows(groups, index) {
    const rows = [];
    let row = null, col = 0;
    for (const f of listFlow(groups, index)) {
        if (f.k === "head") { rows.push({ gi: f.gi, head: f.g.name }); row = null; continue; }
        if (f.k === "hole") { col++; continue; }
        if (f.row0 || !row) { row = { gi: f.gi, cells: [] }; rows.push(row); col = 0; }
        if (f.wide) col = 0;
        if (!f.item.spacer) row.cells.push({ id: f.e.id, c: col, w: f.wide ? 2 : 1 });
        col += f.wide ? 2 : 1;
    }
    return rows;
}
// old phone page groups -> { items } of the 4-unit grid: a half cell = 2 units (c 0 / 2), full width = 4, a group
// name = a header row
export function migratePhonePage(groups, index) {
    const items = [];
    let r = 0;
    for (const row of flowRows(groups, index)) {
        if (row.head !== undefined) items.push({ head: row.head, r, c: 0, w: PHONE_UNITS });
        else for (const x of row.cells) items.push({ id: x.id, r, c: x.c * 2, w: x.w * 2 });
        r++;
    }
    return items;
}
// old throttle-column groups -> pages of THRCOL_ROWS x 2: the rows as they were, a page full -> the next page (what
// scrolled before is now page 2); a named group starts a page (its name = the page caption, no header row); an unnamed
// group goes on (it started on a new row before too)
export function migrateThrcol(groups, index) {
    const pages = [];
    let cur = null, gi = -1;
    for (const row of flowRows(groups, index)) {
        if (row.gi !== gi) {
            gi = row.gi;
            const name = groups[gi]?.name || "";
            if (!cur || (name && (cur.used || cur.name))) { cur = { name, items: [], used: 0 }; pages.push(cur); }
            else if (name && !cur.name) cur.name = name;
        }
        if (row.head !== undefined) continue;
        if (cur.used >= THRCOL_ROWS) { cur = { name: cur.name, items: [], used: 0 }; pages.push(cur); }
        for (const x of row.cells) cur.items.push({ id: x.id, r: cur.used, c: x.c, w: x.w });
        cur.used++;
    }
    if (!pages.length) pages.push({ name: "", items: [], used: 0 });
    return pages.map((p) => ({ name: p.name, items: p.items }));
}
// the old list form of a cell grid page (what storedConfig() writes beside it for an older page / the PC helper's check):
// row by row, 2 columns; an empty half = "Empty cell" spacer so the cells keep their places; full width = wide
function legacyGroups(items, cols, spacer) {
    const groups = [{ name: "", items: [] }];
    let g = groups[0];
    const half = cols / 2;
    const last = items.reduce((m, e) => Math.max(m, e.r), -1);
    for (let r = 0; r <= last; r++) {
        const row = items.filter((e) => e.r === r).sort(byCell);
        const head = row.find((e) => e.head !== undefined);
        if (head) {
            if (g.items.length || g.name) { g = { name: head.head, items: [] }; groups.push(g); } else g.name = head.head;
            continue;
        }
        const add = [];
        if (row.length === 1 && row[0].w >= cols) add.push({ id: row[0].id, wide: true });
        else {
            for (let h = 0; h < 2; h++) {
                const inHalf = row.filter((e) => e.c >= h * half && e.c < (h + 1) * half);
                if (!inHalf.length) add.push({ id: spacer });
                for (const e of inHalf) add.push({ id: e.id });
            }
        }
        // at most MAX_PHONE_ITEMS per group (the helper's check): the next row goes into a new unnamed group - a group
        // starts on a new row anyway, so it is drawn the same
        if (g.items.length + add.length > MAX_PHONE_ITEMS) { g = { name: "", items: [] }; groups.push(g); }
        g.items.push(...add);
    }
    // the page's trailing empty cells need no spacers (a group's last row ends half-way the same way)
    const z = groups[groups.length - 1];
    while (z.items.length && z.items[z.items.length - 1].id === spacer) z.items.pop();
    return groups.slice(0, MAX_PHONE_GROUPS);
}
// a cell-grid page from a config (already the new form): items checked (catalog, width, inside the grid, no overlap);
// one that does not fit where it says goes to the first free cell that fits (warning) - nothing is dropped silently.
// spec = gridSpec(); rowsMax = how far rows may grow (phone) or spec.rows (throttle column: the rest -> next page)
// carry = items that did not fit an earlier page (throttle column); returns { items, rest } (rest = no free cell here)
function cleanGrid(src, spec, rowsMax, allowed, index, warnings, heads, carry = []) {
    const items = [], loose = [], rest = [];
    const str = (s) => (typeof s === "string" ? s.slice(0, 60) : "");
    const num = (v) => (Number.isInteger(v) && v >= 0 ? v : -1);
    for (const it of Array.isArray(src) ? src : []) {
        if (!it || typeof it !== "object") continue;
        if (heads && it.head !== undefined) { items.push({ head: str(it.head), r: num(it.r), c: 0, w: spec.cols }); continue; }
        const item = index.get(it.id);
        if (!allowed(item)) { warnings.push(`unknown button "${it.id}" removed`); continue; }
        let w = spec.widths.includes(it.w) ? it.w : spec.widths[0];
        if (spanOf(item) === 2) w = Math.max(w, spec.comp);
        items.push({ id: it.id, r: num(it.r), c: num(it.c), w });
    }
    const out = [];
    const map = () => cellMap(out, spec.cols, rowsMax);
    for (const e of items) {
        if (e.r >= 0 && e.c >= 0 && cellsFree(map(), spec.cols, rowsMax, e.r, e.c, e.w)) out.push(e);
        else loose.push(e);
    }
    for (const e of [...loose, ...carry]) {
        const m = map();
        let at = -1;
        for (let p = 0; p < spec.cols * rowsMax && at < 0; p++) {
            const r = Math.floor(p / spec.cols), c = p % spec.cols;
            if (c % (e.head !== undefined ? spec.cols : 1) === 0 && cellsFree(m, spec.cols, rowsMax, r, c, e.w)) at = p;
        }
        if (at < 0) { rest.push(e); continue; }
        if (e.r >= 0 && !carry.includes(e)) warnings.push(`${e.id || "header"}: its cell was taken or outside the grid - moved to a free cell`);
        e.r = Math.floor(at / spec.cols);
        e.c = at % spec.cols;
        out.push(e);
    }
    return { items: out.sort(byCell), rest };
}

// Cleans a config: unknown items dropped, limits applied. Returns { config, warnings }.
export function normalize(config, catalog, device) {
    const index = catalogIndex(catalog);
    const warnings = [];
    const base = clone(catalog.defaults[device]);
    const c = config && typeof config === "object" ? clone(config) : base;
    const out = { v: device === "phone" ? 3 : 1, device, mode: c.mode === "map" ? "map" : "cockpit" };
    const str = (s) => (typeof s === "string" ? s.slice(0, 60) : "");
    // groups of a 2-column list (phone page, tablet throttle column): [ { name, items: [ { id, wide } ] } ]
    const listGroups = (src, allowed) => {
        const groups = [];
        for (const g of (Array.isArray(src) ? src : []).slice(0, MAX_PHONE_GROUPS)) {
            const items = [];
            for (const it of (Array.isArray(g?.items) ? g.items : []).slice(0, MAX_PHONE_ITEMS)) {
                const id = typeof it === "string" ? it : it?.id;
                if (!allowed(index.get(id))) { warnings.push(`unknown button "${id}" removed`); continue; }
                const e = { id };
                if (it.wide) e.wide = true;
                items.push(e);
            }
            groups.push({ name: str(g?.name), items });
        }
        if (!groups.length) groups.push({ name: "", items: [] });
        return groups;
    };
    if (device === "tablet") {
        out.columns = {};
        let throttleUsed = false;
        for (const b of BLOCK_IDS) {
            let kind = c.columns?.[b] === "throttle" ? "throttle" : "panel";
            if (kind === "throttle" && throttleUsed) { kind = "panel"; warnings.push(`only one throttle: ${BLOCK_NAMES[b]} column set back to the info panel`); }
            if (kind === "throttle") throttleUsed = true;
            out.columns[b] = kind;
        }
        // a page is in one panel only: the shown panels first (l, c, r), then the one kept under a throttle column -
        // a page already used is dropped from the later list
        out.panels = {};
        const usedPages = new Set();
        const order = [...BLOCK_IDS.filter((b) => out.columns[b] !== "throttle"), ...BLOCK_IDS.filter((b) => out.columns[b] === "throttle")];
        for (const b of order) {
            const src = Array.isArray(c.panels?.[b]) ? c.panels[b] : DEFAULT_PANELS[b];
            const list = [];
            for (const p of src) {
                if (!PANEL_PAGES.includes(p)) warnings.push(`unknown panel page "${p}" removed`);
                else if (usedPages.has(p) && !list.includes(p)) warnings.push(`${BLOCK_NAMES[b]} panel: "${p}" is already in another panel - removed`);
                else if (!list.includes(p)) list.push(p);
            }
            if (list.length > MAX_PANEL_PAGES) warnings.push(`${BLOCK_NAMES[b]} panel: at most ${MAX_PANEL_PAGES} pages - the rest removed`);
            let res = list.slice(0, MAX_PANEL_PAGES);
            if (!res.length) {
                const free = [...DEFAULT_PANELS[b], ...PANEL_PAGES].find((p) => !usedPages.has(p));
                res = free ? [free] : [];
                warnings.push(`${BLOCK_NAMES[b]} panel: no page left - ${free || "none"} used`);
            }
            res.forEach((p) => usedPages.add(p));
            out.panels[b] = res;
        }
        out.panels = { l: out.panels.l, c: out.panels.c, r: out.panels.r };
        // the throttle column's pages: the cell-grid form (items with r / c) or an old flowed list (converted 1:1)
        const tsrc = c.thrcol && typeof c.thrcol === "object" && Array.isArray(c.thrcol.groups) ? c.thrcol.groups : DEFAULT_THRCOL.groups;
        const tspec = gridSpec("t");
        if (isGridForm(tsrc)) {
            const pages = [];
            let carry = [];
            const srcPages = tsrc.slice(0, MAX_THRCOL_PAGES);
            if (tsrc.length > MAX_THRCOL_PAGES) warnings.push(`throttle column: at most ${MAX_THRCOL_PAGES} pages - the rest removed`);
            for (let k = 0; k < srcPages.length || (carry.length && pages.length < MAX_THRCOL_PAGES); k++) {
                const g = srcPages[k] || { name: "", items: [] };
                const res = cleanGrid(g?.items, tspec, THRCOL_ROWS, forThrcol, index, warnings, false, carry);
                if (res.rest.length) warnings.push(`throttle column page ${k + 1}: ${res.rest.length} button(s) did not fit - moved to the next page`);
                carry = res.rest;
                pages.push({ name: str(g?.name), items: res.items });
            }
            if (carry.length) warnings.push(`throttle column: ${carry.length} button(s) removed - all pages full`);
            if (!pages.length) pages.push({ name: "", items: [] });
            out.thrcol = { groups: pages };
        } else {
            const pages = migrateThrcol(listGroups(tsrc, forThrcol), index);
            if (pages.length > MAX_THRCOL_PAGES) warnings.push(`throttle column: at most ${MAX_THRCOL_PAGES} pages - the rest removed`);
            out.thrcol = { groups: pages.slice(0, MAX_THRCOL_PAGES) };
        }
        out.blocks = {};
        for (const b of BLOCK_IDS) {
            const src = c.blocks?.[b] || base.blocks[b];
            let kind = src.kind === "throttle" ? "throttle" : "buttons";
            if (kind === "throttle" && throttleUsed) { kind = "buttons"; warnings.push(`only one throttle: ${BLOCK_NAMES[b]} block set back to buttons`); }
            if (kind === "throttle") throttleUsed = true;
            const groups = [];
            for (const g of (Array.isArray(src.groups) ? src.groups : []).slice(0, MAX_GROUPS)) {
                let cells = (Array.isArray(g.cells) ? g.cells : []).filter((id) => {
                    const ok = typeof id === "string" && forDevice(index.get(id), "tablet");
                    if (!ok) warnings.push(`unknown button "${id}" removed`);
                    return ok;
                }).slice(0, MAX_CELLS);
                while (cells.length && !fits(cells, index)) cells = cells.slice(0, -1);
                groups.push({ name: str(g.name), row2: str(g.row2), cells });
            }
            if (!groups.length) groups.push({ name: "", row2: "", cells: [] });
            out.blocks[b] = { kind, groups };
        }
    } else {
        // v2 "pages"; a v1 config (only "groups") = one page with the lever and no panel
        const src = Array.isArray(c.pages) && c.pages.length ? c.pages : [{ lever: true, panel: null, groups: c.groups }];
        if (src.length > MAX_PHONE_PAGES) warnings.push(`at most ${MAX_PHONE_PAGES} pages - the rest removed`);
        out.pages = [];
        for (const p of src.slice(0, MAX_PHONE_PAGES)) {
            const pg = p && typeof p === "object" ? p : {};
            let panel = null;
            if (pg.panel !== null && pg.panel !== undefined && pg.panel !== "") {
                if (PHONE_PANELS.includes(pg.panel)) panel = pg.panel;
                else warnings.push(`unknown panel "${pg.panel}" removed`);
            }
            const lever = pg.lever !== false;
            const onPhone = (it) => forDevice(it, "phone");
            // the cell-grid form (items) or an old flowed page (groups, converted 1:1); widths: any of 1 / 2 / 4 here
            // (the editor keeps a lever page at 2 / 4), a composite at least 4 on a lever page, else 2
            let items;
            if (Array.isArray(pg.items)) {
                const spec = { cols: PHONE_UNITS, widths: [1, 2, 4], comp: lever ? 4 : 2 };
                const res = cleanGrid(pg.items, spec, MAX_PHONE_ROWS, onPhone, index, warnings, true);
                if (res.rest.length) warnings.push(`${res.rest.length} button(s) removed - the page is full`);
                items = res.items;
            } else items = migratePhonePage(listGroups(pg.groups, onPhone), index);
            out.pages.push({ lever, panel, items });
        }
    }
    return { config: out, warnings };
}

// a throttle-column group list in the cell-grid form: its items carry their cell (an old list has only { id, wide })
function isGridForm(groups) {
    return (groups || []).some((g) => (g?.items || []).some((e) => e && typeof e === "object" && Number.isInteger(e.r)));
}

// The config as the PC helper stores it (PUT body "config"). Phone: the helper's check_config accepts only
// { v: 1, groups: [...] } - so it gets v 1, page 1's groups as "groups" (also what an older phone page shows) and
// every page in "pages" (normalize() reads "pages" first). Cell grids (2026-12-03): every phone page also carries its
// old list form as "groups" (an older phone page reads that; "groups" at the top = page 1's, for the helper's check),
// and a full-width throttle-column item also "wide": true - normalize() reads the cells (items r / c / w) first.
const SPACER_ID = "spacer";
export function storedConfig(config) {
    if (config?.device !== "phone") {
        if (!config?.thrcol) return config;
        const c = clone(config);
        for (const g of c.thrcol.groups) for (const e of g.items) if (e.w >= THRCOL_COLS) e.wide = true;
        return c;
    }
    const pages = config.pages.map((p) => ({ ...clone(p), groups: legacyGroups(p.items, PHONE_UNITS, SPACER_ID) }));
    return { v: 1, device: "phone", mode: config.mode, groups: clone(pages[0].groups), pages };
}

// Column (l / c / r) a hand-made tablet element belongs to: its centre inside the column's frame width; null = shared
export function columnOf(e) {
    if (!e || COL_SHARED.has(e.id) || typeof e.x !== "number") return null;
    const cx = e.x + (typeof e.w === "number" ? e.w : 0) / 2;
    for (const b of BLOCK_IDS) if (cx >= FRAME_X[b] && cx < FRAME_X[b] + FRAME_W) return b;
    return null;
}

// Elements produced by the generator (or the hand-made block contents of the first layout): replaced on every run
function isGenerated(e) {
    if (e.gen) return true;
    const cls = ` ${e.class || ""} `;
    if (!/ (bl|bc|br) /.test(cls)) return false;
    return / g\d+ /.test(cls) || / pager /.test(cls) || / bxopen /.test(cls) || / ckthr /.test(cls);
}

// col: the throttle column's pages (dots up to 8 in every column; the centre BLOCK's header row has room for 3)
function pagerHtml(b, n, col = false) {
    const dots = n <= (b === "c" && !col ? 3 : 8);
    let inner;
    if (dots) {
        inner = "";
        for (let k = 1; k <= n; k++) {
            inner += `<svg class='ck-dot${k === 1 ? " on" : ""}' data-i='${k}' viewBox='0 0 10 10'><circle cx='5' cy='5' r='3' stroke='currentColor' stroke-width='1.4'/></svg>`;
        }
    } else {
        inner = `<span class='ckpg-num'>1/${n}</span>`;
    }
    // a tap = the next group: custom.js (delegated click on [data-ck-page])
    return `<button type="button" class="ck-max ck-pg ckpg" data-n="${n}" data-ck-page="${b}">${inner}</button>`;
}

function pagerWidth(b, n, col = false) {
    if (b === "c" && !col) return 46;
    if (col && n > 8) return 64;                    // "k/n"
    return Math.max(64, 13 * n + 20);
}

function bxOpen(b) {
    const o = BX_OPEN[b];
    return {
        id: `bx_open_${b}`, type: "html", x: o.x, y: o.y, w: 36, h: 28, class: `b${b} bxopen`, gen: 1,
        // a tap = expand this block: custom.js (delegated click on [data-ck-bxopen])
        html: `<button type="button" class="ck-max ck-sm" data-ck-bxopen="${b}">${EXPAND_ICON}</button>`,
    };
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// One catalog item -> a phone-look button: the ONE description of its markup (binder data-* attributes, the phone
// overrides "phone"), rendered as HTML here (gridButtonHtml: the throttle column) and as DOM by phone/grid.js (the
// phone page). attrs = [[name, value], ...] in markup order; svg = a catalog svg for the .sym span (else the symbol
// is filled in from data-sym: ckapp.js / phone/grid.js); label = the .lbl text.
// A placed button is never hidden: a catalog "show" condition (ability present, e.g. sh_cloak_available) becomes the
// class "is-unavail" while it is NOT met (greyed out, not pressable: cockpit.css / phone.css). The binder's conditions
// have no parentheses, so the negation is spread over the parts: !(a & b) = !a | !b, !(a | b) = !a & !b.
export function unavailOf(show) {
    const neg = (t) => (t.startsWith("!") ? t.slice(1).trim() : `!${t}`);
    const s = String(show).trim();
    if (s.includes("|")) return s.split("|").map((t) => neg(t.trim())).join(" & ");
    if (s.includes("&")) return s.split("&").map((t) => neg(t.trim())).join(" | ");
    return neg(s);
}

// unavail: the show condition of the composite a part belongs to
export function gridButtonSpec(item, wide, text, extra, unavail) {
    const def = { ...(item.def || {}), ...(item.phone || {}) };
    const throttle = item.phone?.throttle ?? item.throttle;
    const cls = "pb " + (throttle === 0 ? "stop" : throttle !== undefined ? "hbtn" : "gbtn") + (wide ? " wide" : "") + (extra ? ` ${extra}` : "");
    const attrs = [["type", "button"], ["class", cls]];
    if (def.symbol && !item.svg) attrs.push(["data-sym", def.symbol]);
    if (throttle !== undefined) attrs.push(["data-throttle", String(Number(throttle))]);
    if (def.action) attrs.push(["data-action", def.action]);
    else if (def.hold) {
        attrs.push(["data-hold", def.hold]);
        if (def.latch) attrs.push(["data-latch", def.latch]);
    }
    if (def.state) attrs.push(["data-if", def.state]);
    if (def.blocked) attrs.push(["data-class-is-blocked", def.blocked]);
    const show = def.show || unavail;
    if (show) attrs.push(["data-class-is-unavail", unavailOf(show)]);
    for (const [k, cond] of Object.entries(def.classes || {})) attrs.push([`data-class-${k}`, cond]);
    return { attrs, svg: item.svg || "", label: text ?? (item.text || item.name || item.id) };
}
function gridButtonHtml(item, wide, text, extra, unavail) {
    const s = gridButtonSpec(item, wide, text, extra, unavail);
    return `<button ${s.attrs.map(([k, v]) => `${esc(k)}="${esc(v)}"`).join(" ")}><span class="sym">${s.svg}</span><span class="lbl">${esc(s.label)}</span></button>`;
}

// One page of the throttle column's button grid (cell grid: THRCOL_ROWS x 2, every button at its own cell - empty cells
// stay empty) under its caption (the page name, else "Throttle"); the same button markup as the phone page
// (phone/grid.js). Rows: ckmodules.css --row (THRCOL_ROW). capPad = room for the page dots at the caption's right end.
export function thrcolPageHtml(page, index, capPad = 0) {
    const out = [];
    for (const e of [...(page.items || [])].sort(byCell)) {
        const item = index.get(e.id);
        if (!item || item.spacer) continue;
        const full = e.w >= THRCOL_COLS;
        const area = ` style="grid-area:${e.r + 1} / ${e.c + 1} / span 1 / span ${e.w}"`;
        if (item.span === 2) {
            const parts = item.parts.map((p, k) => gridButtonHtml({ id: p.id, def: p.def }, false, String(k + 1), "mini", item.show)).join("");
            out.push(`<div class="pb-set${full ? " wide" : ""}"${area}><span class="pb-set-cap">${esc(item.text || item.name)}</span><div class="pb-set-row">${parts}</div></div>`);
        } else out.push(gridButtonHtml(item, full).replace("<button ", `<button${area} `));
    }
    const cap = `<div class="ckthr-colcap"${capPad ? ` style="padding-right:${capPad}px"` : ""}>${esc(page.name || "Throttle")}</div>`;
    return `<div class="ckthr-gside ckthr-page">${cap}<div class="ckthr-grid${out.length ? "" : " is-empty"}" style="grid-template-rows:repeat(${THRCOL_ROWS},var(--row))">${out.join("")}</div></div>`;
}

// Throttle module markup: the same lever as the phone page (phone/throttle.js drives it) + CAL and full ahead / stop / back.
// col = the full-height throttle column (ckmodules.css .ckthr-col: phone-sized lever on the tablet screen): the lever with
// CAL under it (outside #thr - the whole #thr is the drag area); its button grid pages are elements of their own
// (columnElements: thrcolPageHtml, swiped like a bottom block's groups).
export function throttleHtml(col = false) {
    if (col) {
        return [
            `<div class="ckthr-mod ckthr-col">`,
            `<div class="ckthr-lever">`,
            leverHtml(),
            `<button type="button" class="ckthr-calbtn" id="btn-cal" title="Calibrate throttle (ship moves briefly: stop, 1 step forward, reverse, stop)">CAL</button>`,
            `</div>`,
            `</div>`,
        ].join("");
    }
    return [
        `<div class="ckthr-mod">`,
        leverHtml(),
        `<div class="ckthr-side">`,
        `<div class="ckthr-cap">Throttle</div>`,
        `<button type="button" class="ckthr-btn ckthr-cal" id="btn-cal">CAL</button>`,
        `<button type="button" class="ckthr-btn ckthr-ahead" data-throttle="1">Full ahead</button>`,
        `<button type="button" class="ckthr-btn ckthr-stop" data-throttle="0" data-action="INPUT_ACTION_STOP">Stop</button>`,
        `<button type="button" class="ckthr-btn ckthr-back" data-throttle="-1">Full back</button>`,
        `</div>`,
        `</div>`,
    ].join("");
}

// The throttle lever markup (ids as phone/throttle.js expects them): the phone page (phone.js puts it into phone.html)
// and the tablet throttle module / column; styles: phone/throttle.css
export function leverHtml() {
    return [
        `<section id="thr" class="thr" aria-label="Throttle">`,
        `<div class="thr-scale" id="thr-scale"><span class="thr-mark thr-mark-top">+MAX</span><span class="thr-mark thr-mark-mid">0</span><span class="thr-mark thr-mark-bot">&minus;MAX</span></div>`,
        `<div class="thr-rail" id="thr-rail"><div class="thr-track"><div class="thr-fill" id="thr-fill"></div><div class="thr-zero"></div></div>`,
        `<div class="thr-handle" id="thr-handle"><span class="thr-val" id="thr-val">0</span></div></div>`,
        `<div class="thr-speed" id="thr-speed"><div class="spd-marker" id="spd-marker"><span class="spd-tri"></span><span class="spd-num" id="spd-num">-</span></div>`,
        `<div class="spd-max"><span class="spd-cap">max</span><span id="spd-max">-</span></div></div>`,
        `</section>`,
    ].join("");
}

// unavail: the show condition of the composite a part belongs to; a show condition never hides a placed button, it
// greys it out (class is-unavail, see unavailOf)
function buttonEl(id, def, x, y, w, h, cls, unavail) {
    const e = { id, type: def.type || "button", skin: "screen", x, y, w, h };
    for (const [k, v] of Object.entries(def)) if (k !== "type" && k !== "show") e[k] = clone(v);
    const show = def.show || unavail;
    if (show) e.classes = { ...(e.classes || {}), "is-unavail": unavailOf(show) };
    if (e.label !== undefined) e.labelPos = "inside-bottom";
    e.class = cls;
    e.gen = 1;
    return e;
}

function blockElements(b, block, index, uid) {
    const out = [];
    const x0 = FRAME_X[b] + 26;
    if (block.kind === "throttle") {
        const top = b === "c" ? ROW_Y[0] : HEAD_Y;
        out.push({ id: "ck_throttle", type: "html", x: x0, y: top, w: 521, h: BOTTOM_Y - top, class: `b${b} ckthr`, gen: 1, html: throttleHtml() });
        return out;
    }
    const groups = block.groups;
    const n = groups.length;
    if (n > 1) {
        out.push({ id: `pager_${b}`, type: "html", x: x0, y: HEAD_Y, w: pagerWidth(b, n), h: 28, class: `b${b} pager`, gen: 1, html: pagerHtml(b, n) });
    }
    groups.forEach((g, gi) => {
        const cls = `b${b} g${gi + 1}`;
        if (b !== "c" && g.name) {
            out.push({ id: uid(`cap_${b}${gi + 1}`), type: "caption", x: x0, y: 878, w: 521, h: 20, text: g.name, tone: "screen", fontSize: 11, class: cls, gen: 1 });
        }
        const placed = flow(g.cells, index) || [];
        const row2Composites = placed.filter((p) => p.row === 1 && p.span === 2);
        if (g.row2 && !row2Composites.length) {
            out.push({ id: uid(b === "c" ? `cap_c${gi + 1}` : `cap_${b}${gi + 1}_r2`), type: "caption", x: x0, y: ROW2_CAP_Y, w: 521, h: 20, text: g.row2, tone: "screen", fontSize: 11, class: cls, gen: 1 });
        }
        for (const p of placed) {
            const it = p.item;
            if (!it || it.spacer) continue;
            const y = ROW_Y[p.row];
            if (p.span === 2) {
                const sx = x0 + CELL_X[p.col];
                const sw = CELL_X[p.col + 1] + CELL_W - CELL_X[p.col];
                const total = (it.parts.length - 1) * PART_STEP + PART_W;
                const start = p.col === 0 ? sx : p.col + 2 === 4 ? sx + sw - total : sx + Math.round((sw - total) / 2);
                if (p.row === 1 && it.caption) {
                    const cap = { id: uid(it.captionId || `cap_${it.id}`), type: "caption", x: start, y: ROW2_CAP_Y, w: total, h: 20, text: it.caption, tone: "screen", fontSize: 11 };
                    cap.class = cls;
                    cap.gen = 1;
                    out.push(cap);
                }
                it.parts.forEach((part, k) => {
                    out.push(buttonEl(uid(part.id), part.def, start + k * PART_STEP, y, PART_W, ROW_H, cls, it.show));
                });
            } else {
                out.push(buttonEl(uid(it.id), it.def, x0 + CELL_X[p.col], y, CELL_W, ROW_H, cls));
            }
        }
    });
    out.push(bxOpen(b));
    return out;
}

// Throttle column: one frame over the whole column height (info panel + bottom block: y 24 .. 1176) and the lever
// module inside it (content inset 26 like the other frames). Class b<col> + ckthr: hidden while another block is
// expanded (cockpit.css body.bxp-*), never a swipe area (custom.js blockOf).
// Beside the lever (ckmodules.css: lever 236 px + 16 px gap) each page of the button grid is an element of its own with
// the class g<k> of a bottom block's group: custom.js pages them exactly like the groups (swipe left / right on the
// grid, the page dots pager_<col> in the caption row, body.pg-<col><k>); nothing scrolls, nothing is hidden.
export const THRCOL_SIDE = { dx: 26 + 252, y: 50, w: 521 - 252, h: 1100, lever: 236 };
function columnElements(b, thrcol, index) {
    const x = FRAME_X[b];
    const pages = thrcol.groups;
    const n = pages.length;
    const out = [
        { id: "gl_thrcol", type: "frame", frame: "mfd", screen: true, x, y: 24, w: FRAME_W, h: 1152, class: `b${b} thrcol`, gen: 1 },
        { id: "ck_thrcol", type: "html", x: x + 26, y: 50, w: THRCOL_SIDE.lever, h: 1100, class: `b${b} ckthr thrcol`, gen: 1, html: throttleHtml(true) },
    ];
    // the dots at the right end of the caption row (left column: left of the sound button, ckmodules.css)
    const pw = pagerWidth(b, n, true);
    const right = x + 26 + 521 - (b === "l" ? 46 : 0) - 6;
    pages.forEach((p, k) => {
        out.push({ id: `ck_thrpage_${k + 1}`, type: "html", x: x + THRCOL_SIDE.dx, y: THRCOL_SIDE.y, w: THRCOL_SIDE.w, h: THRCOL_SIDE.h,
            class: `b${b} thrpage g${k + 1}`, gen: 1, html: thrcolPageHtml(p, index, n > 1 ? pw + 12 : 0) });
    });
    if (n > 1) out.push({ id: `pager_${b}`, type: "html", x: right - pw, y: 56, w: pw, h: 28, class: `b${b} pager`, gen: 1, html: pagerHtml(b, n, true) });
    return out;
}

// ---- info panels
// a hand-made element in the area under a column's MFD (page buttons; the target buttons of the middle column)
const inTabArea = (e) => e.type !== "frame" && e.type !== "mfd" && typeof e.y === "number" && e.y >= TAB_TOP && e.y < TAB_END;
// hidden because the column's page list differs from the hand-made one (panels = normalized config.panels)
export function panelHidden(e, panels) {
    if (!inTabArea(e)) return false;
    const b = columnOf(e);
    if (!b || sameList(panels[b], DEFAULT_PANELS[b])) return false;
    return panels[b].length > 1 || e.type === "mfdbutton";
}
// tab buttons of a column with a changed page list (2+ pages): same look as the hand-made ones (symbol / label / show
// taken from the hand-made button of that page, if there is one)
export function panelTabs(b, panels, mfd, base) {
    const list = panels[b];
    if (!mfd || list.length < 2 || sameList(list, DEFAULT_PANELS[b])) return [];
    const handmade = (base?.elements || []).filter((e) => e.type === "mfdbutton" && !e.gen);
    return list.map((page, k) => {
        const hm = handmade.find((e) => e.page === page);
        const e = { id: `pt_${mfd.id}_${page}`, type: "mfdbutton", skin: "screen", mfd: mfd.id, page,
            x: mfd.x + TAB_DX[k % 3], y: TAB_Y[Math.floor(k / 3)], w: TAB_W, h: TAB_H,
            symbol: hm?.symbol || page, label: hm?.label || `@page_${page}`, labelPos: hm?.labelPos || "inside-bottom" };
        if (hm?.show) e.show = hm.show;
        e.class = `ptab pt-${b} pt${k + 1}`;
        e.gen = 1;
        return e;
    });
}

// base: the current layout.json (object); returns a new complete layout object
export function buildTabletLayout(config, catalog, base) {
    const index = catalogIndex(catalog);
    const { config: cfg } = normalize(config, catalog, "tablet");
    const thrCol = BLOCK_IDS.find((b) => cfg.columns[b] === "throttle") || null;
    // hand-made elements: first the marks of an earlier throttle column / panel change removed (exactly as before),
    // then the MFDs get their page lists, the page buttons of a changed list are hidden, and the elements of the
    // current throttle column hidden
    const mfdCol = Object.fromEntries(BLOCK_IDS.map((b) => [PANEL_MFD[b], b]));
    const kept = (base.elements || []).filter((e) => !isGenerated(e)).map((e) => {
        if (!e.ckcol && !e.ckpanel) return e;
        const r = { ...e };
        delete r.ckcol;
        delete r.ckpanel;
        delete r.hidden;
        return r;
    }).map((e) => {
        if (e.type === "mfd" && mfdCol[e.id]) {
            const list = cfg.panels[mfdCol[e.id]];
            return { ...e, pages: list.slice(), page: list[0] };
        }
        return panelHidden(e, cfg.panels) ? { ...e, hidden: true, ckpanel: columnOf(e) } : e;
    }).map((e) => (thrCol && columnOf(e) === thrCol ? { ...e, hidden: true, ckcol: thrCol } : e));
    const used = new Set(kept.map((e) => e.id));
    const uid = (want) => {
        let id = want, k = 2;
        while (used.has(id)) id = `${want}_${k++}`;
        used.add(id);
        return id;
    };
    const perBlock = {};
    for (const b of BLOCK_IDS) {
        perBlock[b] = b === thrCol ? columnElements(b, cfg.thrcol, index).map((e) => ({ ...e, id: uid(e.id) })) : blockElements(b, cfg.blocks[b], index, uid);
    }
    const tabs = {};
    for (const b of BLOCK_IDS) {
        if (b === thrCol) continue;
        const mfd = kept.find((e) => e.id === PANEL_MFD[b]);
        tabs[b] = panelTabs(b, cfg.panels, mfd, base).map((e) => ({ ...e, id: uid(e.id) }));
    }
    const counts = BLOCK_IDS.map((b) => `${b}:${b === thrCol ? "col" : cfg.blocks[b].kind === "throttle" ? "t" : cfg.blocks[b].groups.length}`).join(",");
    const ckcfg = {
        id: "ck_config", type: "html", x: 0, y: 0, w: 1, h: 1, gen: 1,
        html: `<i hidden data-ck-mode="${cfg.mode}" data-ck-blocks="${counts}"${thrCol ? ` data-ck-thrcol="${thrCol}"` : ""}></i>`,
    };
    const elements = [];
    let placedCfg = false;
    for (const e of kept) {
        if (e.id === "script_init" && !placedCfg) { elements.push(ckcfg); placedCfg = true; }
        elements.push(e);
        if (e.type === "mfd" && tabs[mfdCol[e.id]]) elements.push(...tabs[mfdCol[e.id]]);
        const m = / b([lcr]) /.exec(` ${e.class || ""} `);
        if (m && / bframe /.test(` ${e.class} `) && perBlock[m[1]]) {
            elements.push(...perBlock[m[1]]);
            delete perBlock[m[1]];
        }
    }
    for (const b of Object.keys(perBlock)) elements.push(...perBlock[b]);     // frame missing: append
    if (!placedCfg) elements.push(ckcfg);
    const layout = {};
    for (const [k, v] of Object.entries(base)) if (k !== "elements") layout[k] = v;
    layout._comment = (base._comment || "").replace(/ \[bottom blocks generated.*$/, "") +
        " [bottom blocks generated by cockpits/custom/layoutgen.js from the layout editor (config: tools\\x4cockpit_helper\\state\\layouts\\tablet.json) - edit with the on-device editor, not by hand]";
    layout.elements = elements;
    return layout;
}

// Sanity checks before saving (the helper checks again)
export function checkLayout(layout) {
    const errs = [];
    if (!layout || !Array.isArray(layout.elements)) return ["no elements"];
    const ids = new Set();
    for (const e of layout.elements) {
        if (!e.id || typeof e.id !== "string") errs.push("element without id");
        else if (ids.has(e.id)) errs.push(`duplicate id ${e.id}`);
        ids.add(e.id);
        if (typeof e.x !== "number" || typeof e.y !== "number") errs.push(`${e.id}: no position`);
        if (typeof e.html === "string" && e.html.length > MAX_HTML) {
            errs.push(/^ck_thrpage_/.test(e.id) ? `throttle column page ${e.id.slice(11)}: too many buttons (${e.html.length} of ${MAX_HTML} characters)` : `${e.id}: html too long`);
        }
    }
    for (const need of ["script_init", "mfd1", "mfd_target", "mfd3", "gl_l", "gl_c", "gl_r"]) {
        if (!ids.has(need)) errs.push(`missing ${need}`);
    }
    // the lever ids (thr, thr-rail, btn-cal ...) are unique: one throttle lever per layout
    const levers = layout.elements.filter((e) => !e.hidden && typeof e.html === "string" && /\bid=["']thr["']/.test(e.html)).length;
    if (levers > 1) errs.push(`${levers} throttle levers (only one allowed)`);
    return errs;
}

export function isValidId(id) { return typeof id === "string" && ID_RE.test(id); }
