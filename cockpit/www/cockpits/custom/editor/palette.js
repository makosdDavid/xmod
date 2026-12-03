// Layout editor - the button palette: search, category chips, the catalog's tiles by category (data-k="new": pick /
// drag source; a roving-tabindex box: arrow keys move, Space picks up), a check mark on the ones the layout uses, and
// the remove drop zone (data-drop="trash": placed buttons and info-panel pages) shown while such a thing is dragged.

import { h, tileContent } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";

// o: { catalog, index, isTablet, onPalette(item) -> bool, after() (called after every rebuild: marks + selection) }
export function createPalette(o) {
    const el = h("aside", "cked-pal", { "data-drop": "trash", "data-trash": "item pchip", "aria-label": "Buttons" });
    const search = h("input", "x4-field cked-search", { type: "search", placeholder: "Search buttons…", "aria-label": "Search buttons" });
    const cats = h("div", "cked-palcats", { role: "group", "aria-label": "Categories" });
    const list = h("div", "cked-pal-list cked-scroll", { "data-sk": "pal", "data-rove": "" });
    const trash = h("div", "cked-trash");
    trash.append(icon("trash"), h("span", "", { text: "Drop here to remove" }));
    el.append(search, cats, list, trash);
    let catFilter = "";

    function build() {
        const keep = list.scrollTop;
        list.textContent = "";
        cats.textContent = "";
        const q = search.value.trim().toLowerCase();
        const order = o.catalog.categories || [];
        const all = (o.catalog.items || []).filter(o.onPalette);
        const present = [...order.filter((c) => all.some((it) => (it.cat || "Other") === c)),
            ...[...new Set(all.map((it) => it.cat || "Other"))].filter((c) => !order.includes(c))];
        for (const c of ["", ...present]) {
            const chip = h("button", "x4-chip" + (catFilter === c ? " is-on" : ""), { type: "button", text: c || "All", "aria-pressed": catFilter === c ? "true" : "false" });
            chip.addEventListener("click", () => { catFilter = catFilter === c ? "" : c; build(); list.scrollTop = 0; });
            cats.append(chip);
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
            list.append(h("div", "cked-cat", { text: c }));
            const grid = h("div", "cked-palgrid");
            for (const it of byCat.get(c)) {
                const tile = h("div", "x4-tile cked-tile cked-ptile", { "data-k": "new", "data-id": it.id, role: "button", tabindex: "-1" });
                tileContent(tile, it, o.isTablet);
                tile.setAttribute("aria-label", it.spacer ? "Empty cell" : it.name || it.text || it.id);
                tile.append(icon("check", { cls: "cked-used" }));        // shown while the layout uses it (.is-used)
                grid.append(tile);
            }
            list.append(grid);
        }
        if (!items.length) list.append(h("div", "cked-empty", { text: "No button matches." }));
        list.scrollTop = keep;
        o.after();
    }
    search.addEventListener("input", build);

    function markUsed(used) {
        for (const tl of list.querySelectorAll(".cked-ptile")) tl.classList.toggle("is-used", used.has(tl.dataset.id) && !o.index.get(tl.dataset.id)?.spacer);
    }

    return { el, list, build, markUsed };
}
