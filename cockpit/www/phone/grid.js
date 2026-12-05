// The button grid of a phone page (phone.js): one page's cell grid (layoutgen.js: items { id, r, c, w } / { head, r },
// PHONE_UNITS = 4 unit columns x phoneRows(page) rows) -> its grid element; every button at its own cell, an empty cell
// stays empty. The button markup is layoutgen.js gridButtonSpec() - the same description the tablet's throttle column
// pages are generated from (thrcolPageHtml). No side effects at import: phone.js passes fill = core/engine/symbols.js
// fillSymbol.
// paired (landscape phone, phone.js decides): two portrait rows side by side - 8 unit columns, row 2k on the left half,
// row 2k + 1 on the right half (as the old 4-column landscape flow); a header row stays a full row and starts a new pair.

import { gridButtonSpec, phoneRows, PHONE_UNITS } from "../cockpits/custom/layoutgen.js";

const ROW = "minmax(var(--row-min), 1fr)";

// one catalog item -> a button with the binder's data-* attributes
function gridButton(item, wide, text, extra, unavail) {
    const s = gridButtonSpec(item, wide, text, extra, unavail);
    const b = document.createElement("button");
    for (const [k, v] of s.attrs) b.setAttribute(k, v);
    const sym = document.createElement("span");
    sym.className = "sym";
    if (s.svg) sym.innerHTML = s.svg;              // catalog.json (own file): full ahead / full back arrows
    const lbl = document.createElement("span");
    lbl.className = "lbl";
    lbl.textContent = s.label;
    b.append(sym, lbl);
    return b;
}

// a composite (4 narrow weapon-group buttons) with its caption; full = it spans the whole row
function gridSet(item, full) {
    const set = document.createElement("div");
    set.className = "pb-set" + (full ? " wide" : "");
    const cap = document.createElement("span");
    cap.className = "pb-set-cap";
    cap.textContent = item.text || item.name;
    const row = document.createElement("div");
    row.className = "pb-set-row";
    // the composite is never hidden: without the ability its parts are greyed out (is-unavail, layoutgen.js unavailOf)
    item.parts.forEach((p, k) => row.append(gridButton({ id: p.id, def: p.def }, false, String(k + 1), "mini", item.show)));
    set.append(cap, row);
    return set;
}

// where each portrait row of a page goes: [{ lr (grid row), off (unit column offset), head }] + the grid's row count
export function phoneRowPlan(page, paired) {
    const n = phoneRows(page);
    const heads = new Set((page.items || []).filter((e) => e.head !== undefined).map((e) => e.r));
    const plan = [];
    let lr = -1, half = 1;
    for (let r = 0; r < n; r++) {
        if (heads.has(r)) { plan.push({ lr: ++lr, off: 0, head: true }); half = 1; continue; }
        if (!paired || half === 1) { lr++; half = 0; } else half = 1;
        plan.push({ lr, off: paired ? half * PHONE_UNITS : 0, head: false });
    }
    return { plan, rows: lr + 1 };
}

export function renderGrid(grid, page, index, fill, paired = false) {
    grid.textContent = "";
    const { plan, rows } = phoneRowPlan(page, paired);
    const kinds = new Array(rows).fill(ROW);
    let n = 0;
    for (const e of [...(page.items || [])].sort((a, z) => a.r - z.r || a.c - z.c)) {
        const p = plan[e.r];
        if (!p) continue;
        let el;
        if (e.head !== undefined) {
            el = document.createElement("div");
            el.className = "pg-head";
            el.textContent = e.head;
            el.style.gridArea = `${p.lr + 1} / 1 / span 1 / -1`;
            kinds[p.lr] = "auto";
        } else {
            const item = index.get(e.id);
            if (!item || item.spacer) continue;
            const full = e.w >= PHONE_UNITS;
            el = item.span === 2 ? gridSet(item, full) : gridButton(item, full);
            el.style.gridArea = `${p.lr + 1} / ${e.c + p.off + 1} / span 1 / span ${e.w}`;
        }
        grid.append(el);
        n++;
    }
    grid.style.gridTemplateRows = kinds.join(" ") || ROW;
    grid.style.gridTemplateColumns = `repeat(${paired ? PHONE_UNITS * 2 : PHONE_UNITS}, minmax(0, 1fr))`;
    grid.classList.toggle("is-empty", !n);
    for (const el of grid.querySelectorAll("[data-sym]")) fill(el.querySelector(".sym"), el.dataset.sym);
}
