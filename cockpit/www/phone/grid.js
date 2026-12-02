// The button grid of a phone page (phone.js): one page's button groups -> its 2-column grid. The flow rules
// (header rows, full-width rows, new row per group) are layoutgen.js listFlow(); the button markup is layoutgen.js
// gridButtonSpec() - the same description the tablet's throttle column grid is generated from (thrcolGridHtml).
// No side effects at import: phone.js passes fill = core/engine/symbols.js fillSymbol.

import { listFlow, gridButtonSpec } from "../cockpits/custom/layoutgen.js";

const ROW = "minmax(var(--row-min), 1fr)";

// one catalog item -> a button with the binder's data-* attributes
function gridButton(item, wide, text, extra) {
    const s = gridButtonSpec(item, wide, text, extra);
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

// a composite (4 narrow weapon-group buttons): one full-width row with its caption
function gridSet(item) {
    const set = document.createElement("div");
    set.className = "pb-set wide";
    if (item.show) set.dataset.show = item.show;
    const cap = document.createElement("span");
    cap.className = "pb-set-cap";
    cap.textContent = item.text || item.name;
    const row = document.createElement("div");
    row.className = "pb-set-row";
    item.parts.forEach((p, k) => row.append(gridButton({ id: p.id, def: p.def }, false, String(k + 1), "mini")));
    set.append(cap, row);
    return set;
}

export function renderGrid(grid, groups, index, fill) {
    grid.textContent = "";
    const rows = [];
    for (const f of listFlow(groups, index)) {
        if (f.k === "head") {
            const head = document.createElement("div");
            head.className = "pg-head";
            head.textContent = f.g.name;
            grid.append(head);
            rows.push("auto");
            continue;
        }
        if (f.k !== "item") continue;                  // an empty half cell: nothing on the phone
        if (f.wide) {
            rows.push(ROW);
            grid.append(f.item.span === 2 ? gridSet(f.item) : gridButton(f.item, true));
            continue;
        }
        let el;
        if (f.item.spacer) {
            el = document.createElement("div");
            el.className = "pb-gap";
        } else el = gridButton(f.item, false);
        if (f.row0) {
            rows.push(ROW);
            el.style.gridColumnStart = "1";            // a new row (also after a group that ended half-way)
        }
        grid.append(el);
    }
    grid.style.gridTemplateRows = rows.join(" ") || ROW;
    grid.classList.toggle("is-empty", !rows.length);
    for (const el of grid.querySelectorAll("[data-sym]")) fill(el.querySelector(".sym"), el.dataset.sym);
}
