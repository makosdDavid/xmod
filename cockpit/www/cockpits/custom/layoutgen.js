// Layout generator for the custom tablet cockpit + shared config helpers (tablet and phone editors).
//
// A device config (stored by the PC helper: GET/PUT :8790/layout?device=tablet|phone) only names catalog items:
//   tablet: { v: 1, device: "tablet", mode: "cockpit"|"map",
//             blocks: { l|c|r: { kind: "buttons"|"throttle", groups: [ { name, row2, cells: [itemId, ...] } ] } } }
//   phone:  { v: 1, device: "phone", mode: "cockpit"|"map", groups: [ { name, items: [ { id, wide } ] } ] }
// buildTabletLayout() turns a tablet config + catalog.json + the current layout.json into a complete layout.json:
// everything outside the three bottom blocks (info panels, maximize, close, sound, lamps, frames, script_init) is kept
// as it is on disk; the block contents (groups, captions, page dots, expand buttons, throttle module) are generated.
// Generated elements carry "gen": 1 so the next run can replace them.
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
const ID_RE = /^[a-z0-9_]{1,40}$/;

const ICO = (d) => `<svg class='ck-ico' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='square' stroke-linejoin='miter'><path d='${d}'/></svg>`;
const EXPAND_ICON = ICO("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5");
// the ⛶ buttons of the blocks (same markup as the hand-made layout of 2026-11-23)
const BX_OPEN = {
    l: { x: 535, y: 872, others: "'bxp-c','bxp-r'" },
    c: { x: 1124, y: 874, others: "'bxp-l','bxp-r'" },
    r: { x: 1714, y: 872, others: "'bxp-l','bxp-c'" },
};

export function catalogIndex(catalog) {
    const map = new Map();
    for (const it of catalog?.items || []) map.set(it.id, it);
    return map;
}

export const spanOf = (it) => (it && it.span === 2 ? 2 : 1);
export const forDevice = (it, device) => !!it && (!it.devices || it.devices.includes(device));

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

// Cleans a config: unknown items dropped, limits applied. Returns { config, warnings }.
export function normalize(config, catalog, device) {
    const index = catalogIndex(catalog);
    const warnings = [];
    const base = clone(catalog.defaults[device]);
    const c = config && typeof config === "object" ? clone(config) : base;
    const out = { v: 1, device, mode: c.mode === "map" ? "map" : "cockpit" };
    const str = (s) => (typeof s === "string" ? s.slice(0, 60) : "");
    if (device === "tablet") {
        out.blocks = {};
        let throttleUsed = false;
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
        out.groups = [];
        for (const g of (Array.isArray(c.groups) ? c.groups : []).slice(0, MAX_PHONE_GROUPS)) {
            const items = [];
            for (const it of (Array.isArray(g.items) ? g.items : []).slice(0, MAX_PHONE_ITEMS)) {
                const id = typeof it === "string" ? it : it?.id;
                if (!forDevice(index.get(id), "phone")) { warnings.push(`unknown button "${id}" removed`); continue; }
                const e = { id };
                if (it.wide) e.wide = true;
                items.push(e);
            }
            out.groups.push({ name: str(g.name), items });
        }
        if (!out.groups.length) out.groups.push({ name: "", items: [] });
    }
    return { config: out, warnings };
}

// Elements produced by the generator (or the hand-made block contents of the first layout): replaced on every run
function isGenerated(e) {
    if (e.gen) return true;
    const cls = ` ${e.class || ""} `;
    if (!/ (bl|bc|br) /.test(cls)) return false;
    return / g\d+ /.test(cls) || / pager /.test(cls) || / bxopen /.test(cls) || / ckthr /.test(cls);
}

function pagerHtml(b, n) {
    const dots = n <= (b === "c" ? 3 : 8);
    let inner;
    if (dots) {
        inner = "";
        for (let k = 1; k <= n; k++) {
            inner += `<svg class='ck-dot${k === 1 ? " on" : ""}' data-i='${k}' viewBox='0 0 10 10'><circle cx='5' cy='5' r='3' stroke='currentColor' stroke-width='1.4'/></svg>`;
        }
    } else {
        inner = `<span class='ckpg-num'>1/${n}</span>`;
    }
    return `<button type="button" class="ck-max ck-pg ckpg" data-n="${n}" onclick="window.ckPage&&window.ckPage('${b}')">${inner}</button>`;
}

function pagerWidth(b, n) {
    if (b === "c") return 46;
    return Math.max(64, 13 * n + 20);
}

function bxOpen(b) {
    const o = BX_OPEN[b];
    return {
        id: `bx_open_${b}`, type: "html", x: o.x, y: o.y, w: 36, h: 28, class: `b${b} bxopen`, gen: 1,
        html: `<button type="button" class="ck-max ck-sm" onclick="var c=document.body.classList;c.remove(${o.others},'ckmax-1','ckmax-2','ckmax-3');c.add('bxp-${b}')">${EXPAND_ICON}</button>`,
    };
}

// Throttle module markup: the same lever as the phone page (phone/throttle.js drives it) + CAL and full ahead / stop / back
export function throttleHtml() {
    return [
        `<div class="ckthr-mod">`,
        `<section id="thr" class="thr" aria-label="Throttle">`,
        `<div class="thr-scale" id="thr-scale"><span class="thr-mark thr-mark-top">+MAX</span><span class="thr-mark thr-mark-mid">0</span><span class="thr-mark thr-mark-bot">&minus;MAX</span></div>`,
        `<div class="thr-rail" id="thr-rail"><div class="thr-track"><div class="thr-fill" id="thr-fill"></div><div class="thr-zero"></div></div>`,
        `<div class="thr-handle" id="thr-handle"><span class="thr-val" id="thr-val">0</span></div></div>`,
        `<div class="thr-speed" id="thr-speed"><div class="spd-marker" id="spd-marker"><span class="spd-tri"></span><span class="spd-num" id="spd-num">-</span></div>`,
        `<div class="spd-max"><span class="spd-cap">max</span><span id="spd-max">-</span></div></div>`,
        `</section>`,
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

function buttonEl(id, def, x, y, w, h, cls) {
    const e = { id, type: def.type || "button", skin: "screen", x, y, w, h };
    for (const [k, v] of Object.entries(def)) if (k !== "type") e[k] = clone(v);
    if (e.label !== undefined) e.labelPos = "inside-bottom";
    e.class = cls;
    e.gen = 1;
    return e;
}

function blockElements(b, block, index, uid) {
    const out = [];
    const x0 = FRAME_X[b] + 26;
    if (block.kind === "throttle") {
        const top = b === "c" ? 904 : 874;
        out.push({ id: "ck_throttle", type: "html", x: x0, y: top, w: 521, h: 1130 - top, class: `b${b} ckthr`, gen: 1, html: throttleHtml() });
        return out;
    }
    const groups = block.groups;
    const n = groups.length;
    if (n > 1) {
        out.push({ id: `pager_${b}`, type: "html", x: x0, y: 874, w: pagerWidth(b, n), h: 28, class: `b${b} pager`, gen: 1, html: pagerHtml(b, n) });
    }
    groups.forEach((g, gi) => {
        const cls = `b${b} g${gi + 1}`;
        if (b !== "c" && g.name) {
            out.push({ id: uid(`cap_${b}${gi + 1}`), type: "caption", x: x0, y: 878, w: 521, h: 20, text: g.name, tone: "screen", fontSize: 11, class: cls, gen: 1 });
        }
        const placed = flow(g.cells, index) || [];
        const row2Composites = placed.filter((p) => p.row === 1 && p.span === 2);
        if (g.row2 && !row2Composites.length) {
            out.push({ id: uid(b === "c" ? `cap_c${gi + 1}` : `cap_${b}${gi + 1}_r2`), type: "caption", x: x0, y: 1008, w: 521, h: 20, text: g.row2, tone: "screen", fontSize: 11, class: cls, gen: 1 });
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
                    const cap = { id: uid(it.captionId || `cap_${it.id}`), type: "caption", x: start, y: 1008, w: total, h: 20, text: it.caption, tone: "screen", fontSize: 11 };
                    if (it.show) cap.show = it.show;
                    cap.class = cls;
                    cap.gen = 1;
                    out.push(cap);
                }
                it.parts.forEach((part, k) => {
                    out.push(buttonEl(uid(part.id), part.def, start + k * PART_STEP, y, PART_W, ROW_H, cls));
                });
            } else {
                out.push(buttonEl(uid(it.id), it.def, x0 + CELL_X[p.col], y, CELL_W, ROW_H, cls));
            }
        }
    });
    out.push(bxOpen(b));
    return out;
}

// base: the current layout.json (object); returns a new complete layout object
export function buildTabletLayout(config, catalog, base) {
    const index = catalogIndex(catalog);
    const { config: cfg } = normalize(config, catalog, "tablet");
    const kept = (base.elements || []).filter((e) => !isGenerated(e));
    const used = new Set(kept.map((e) => e.id));
    const uid = (want) => {
        let id = want, k = 2;
        while (used.has(id)) id = `${want}_${k++}`;
        used.add(id);
        return id;
    };
    const perBlock = {};
    for (const b of BLOCK_IDS) perBlock[b] = blockElements(b, cfg.blocks[b], index, uid);
    const counts = BLOCK_IDS.map((b) => `${b}:${cfg.blocks[b].kind === "throttle" ? "t" : cfg.blocks[b].groups.length}`).join(",");
    const ckcfg = {
        id: "ck_config", type: "html", x: 0, y: 0, w: 1, h: 1, gen: 1,
        html: `<i hidden data-ck-mode="${cfg.mode}" data-ck-blocks="${counts}"></i>`,
    };
    const elements = [];
    let placedCfg = false;
    for (const e of kept) {
        if (e.id === "script_init" && !placedCfg) { elements.push(ckcfg); placedCfg = true; }
        elements.push(e);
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
    }
    for (const need of ["script_init", "mfd1", "mfd_target", "mfd3", "gl_l", "gl_c", "gl_r"]) {
        if (!ids.has(need)) errs.push(`missing ${need}`);
    }
    return errs;
}

export function isValidId(id) { return typeof id === "string" && ID_RE.test(id); }
