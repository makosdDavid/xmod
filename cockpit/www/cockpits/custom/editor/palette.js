// Layout editor - the button palette: search, category chips, the catalog's tiles by category (data-k="new": pick /
// drag source; a roving-tabindex box: arrow keys move, Space picks up), a use counter ("2×") on the ones the layout
// uses - a button may be placed more than once -, and
// the remove drop zone (data-drop="trash": placed buttons and info-panel pages) shown while such a thing is dragged.
//
// o.sheet (the phone's on-device editor, portrait): the palette is a bottom sheet over the layout. Lowered ("peek") it
// shows the handle, the search, the category chips and one row of tiles; raised it takes most of the height. The
// handle raises / lowers it on a tap (or Enter / Space) and follows a drag up / down; a category chip or the search
// raises it, picking a tile or dragging one lowers it (editor.js), so the layout is in reach. The peek height is
// measured (--peek on the palette: the bottom of the first tile row); editor.css gives the layout that much room at
// its bottom. Landscape (editor.css) the same element is a side panel: the handle is hidden and the sheet state ignored.

import { h, tileContent } from "./dom.js";
import { icon } from "../../../assets/ui/icons.js";

// o: { catalog, index, isTablet, onPalette(item) -> bool, after() (called after every rebuild: marks + selection),
//      sheet: bool, onSheet(open) }
export function createPalette(o) {
    const el = h("aside", "cked-pal" + (o.sheet ? " is-sheet" : ""), { "data-drop": "trash", "data-trash": "item pchip", "aria-label": "Buttons" });
    const search = h("input", "x4-field cked-search", { type: "search", placeholder: "Search buttons…", "aria-label": "Search buttons" });
    const cats = h("div", "cked-palcats", { role: "group", "aria-label": "Categories" });
    const list = h("div", "cked-pal-list cked-scroll", { "data-sk": "pal", "data-rove": "", id: `cked-pal-list-${Math.random().toString(36).slice(2, 8)}` });
    const trash = h("div", "cked-trash");
    trash.append(icon("trash"), h("span", "", { text: "Drop here to remove" }));
    let handle = null;
    if (o.sheet) {
        handle = h("button", "cked-sheethandle", { type: "button", "aria-expanded": "false", "aria-controls": list.id,
            "aria-label": "Show all buttons", title: "Drag up for more buttons · tap to raise or lower" });
        handle.append(h("span", "cked-sheetgrip"), icon("chevron-up", { cls: "cked-sheetchev" }));
        el.append(handle);
    }
    el.append(search, cats, list, trash);
    let catFilter = "";
    let open = false;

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
            chip.addEventListener("click", () => { catFilter = catFilter === c ? "" : c; build(); list.scrollTop = 0; setOpen(true); });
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
                tile.append(h("span", "cked-used cked-count", { "aria-hidden": "true" }));   // "2×" while the layout uses it (.is-used)
                grid.append(tile);
            }
            list.append(grid);
        }
        if (!items.length) list.append(h("div", "cked-empty", { text: "No button matches." }));
        list.scrollTop = keep;
        o.after();
        measure();
    }
    search.addEventListener("input", build);

    // used: Map id -> how often the layout has it
    function markUsed(used) {
        for (const tl of list.querySelectorAll(".cked-ptile")) {
            const n = o.index.get(tl.dataset.id)?.spacer ? 0 : used.get(tl.dataset.id) || 0;
            tl.classList.toggle("is-used", n > 0);
            const c = tl.querySelector(".cked-count");
            if (c) c.textContent = n ? `${n}×` : "";
            const name = tl.dataset.name || (tl.dataset.name = tl.getAttribute("aria-label") || "");
            tl.setAttribute("aria-label", n ? `${name} (placed ${n}×)` : name);
        }
    }

    // ------------------------------------------------------------ bottom sheet (phone portrait)
    // the peek: everything above the bottom of the first tile row (layout positions: the sheet's transform does not count)
    function measure() {
        if (!o.sheet || !el.isConnected) return;
        const tile = list.querySelector(".cked-ptile") || list.firstElementChild;
        if (!tile || !el.offsetHeight) return;
        let y = tile.offsetHeight;
        for (let n = tile; n && n !== el; n = n.offsetParent) y += n.offsetTop;
        el.style.setProperty("--peek", `${Math.round(y + 8)}px`);
        el.parentElement?.style.setProperty("--peek", `${Math.round(y + 8)}px`);
    }
    function setOpen(v) {
        if (!o.sheet || v === open) return;
        open = v;
        el.classList.toggle("is-open", open);
        handle.setAttribute("aria-expanded", open ? "true" : "false");
        handle.setAttribute("aria-label", open ? "Show fewer buttons" : "Show all buttons");
        o.onSheet?.(open);
    }
    if (o.sheet) {
        search.addEventListener("focus", () => setOpen(true));
        // the handle: tap = raise / lower; drag = the sheet follows the finger, released it goes the way it moved
        let pd = null;
        handle.addEventListener("pointerdown", (e) => {
            if (e.button > 0 || !el.classList.contains("is-sheet") || getComputedStyle(handle).display === "none") return;
            const r = el.getBoundingClientRect();
            const peek = parseFloat(el.style.getPropertyValue("--peek")) || 220;
            pd = { id: e.pointerId, y0: e.clientY, y: e.clientY, t0: Date.now(), max: Math.max(0, r.height - peek), from: open ? 0 : Math.max(0, r.height - peek), moved: false };
            handle.setPointerCapture?.(e.pointerId);
            e.preventDefault();
        });
        handle.addEventListener("pointermove", (e) => {
            if (!pd || e.pointerId !== pd.id) return;
            pd.y = e.clientY;
            const dy = pd.y - pd.y0;
            if (!pd.moved && Math.abs(dy) < 6) return;
            pd.moved = true;
            el.classList.add("is-moving");
            el.style.transform = `translateY(${Math.round(Math.max(0, Math.min(pd.max, pd.from + dy)))}px)`;
        });
        const up = (e, cancel) => {
            if (!pd || e.pointerId !== pd.id) return;
            const d = pd;
            pd = null;
            el.classList.remove("is-moving");
            el.style.transform = "";
            if (cancel) return;
            if (!d.moved) { setOpen(!open); return; }
            const dy = d.y - d.y0;
            const v = dy / Math.max(1, Date.now() - d.t0);                    // px / ms: a flick decides by its direction
            if (Math.abs(v) > 0.4) setOpen(dy < 0);
            else setOpen(d.from + dy < d.max / 2);
        };
        handle.addEventListener("pointerup", (e) => up(e, false));
        handle.addEventListener("pointercancel", (e) => up(e, true));
        handle.addEventListener("click", (e) => {
            if (e.detail === 0) setOpen(!open);                                  // keyboard (Enter / Space)
        });
        if (typeof ResizeObserver === "function") new ResizeObserver(() => measure()).observe(el);
    }

    return { el, list, build, markUsed, measure, get open() { return open; }, setOpen };
}
