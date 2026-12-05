// Layout editor - small DOM helpers shared by its modules: element builder, the kit button / segmented control
// (assets/ui/x4kit.css), tile content, keyed child sync (the partial re-render).

import { fillSymbol } from "../../../core/engine/symbols.js";
import { icon } from "../../../assets/ui/icons.js";
import { spanOf } from "../layoutgen.js";

export function h(tag, cls, attrs) {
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

export const px = (el, x, y, w, hh) => Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });

// A kit button. o: { text, icon, title, size: "sm" | "xs" | "lg", variant: "primary" | "danger" | "ghost", cls, fk }.
// Icon-only buttons are square and get their title as aria-label. fk = focus key: the same control after a re-render
// gets the focus back (editor.js render).
export function btn(o) {
    const iconOnly = !!o.icon && !o.text;
    const cls = ["x4-btn", o.size && `x4-btn--${o.size}`, o.variant && `x4-btn--${o.variant}`, iconOnly && "x4-btn--icon", o.cls].filter(Boolean).join(" ");
    const b = h("button", cls, { type: "button", title: o.title, "aria-label": iconOnly ? o.title : undefined, "data-fk": o.fk });
    if (o.icon) b.append(icon(o.icon));
    if (o.text) b.append(document.createTextNode(o.text));
    return b;
}

// segmented control: options [[value, label], ...]; the chosen one .is-on + aria-pressed
export function seg(options, value, onPick, cls, fk) {
    const s = h("div", `x4-seg ${cls || ""}`, { role: "group" });
    for (const [v, label] of options) {
        const b = h("button", v === value ? "is-on" : "", { type: "button", text: label, "aria-pressed": v === value ? "true" : "false",
            "data-fk": fk ? `${fk}:${v}` : undefined });
        b.addEventListener("click", () => { if (v !== value) onPick(v); });
        s.append(b);
    }
    return s;
}

// capacity meter (x4kit .x4-meter): "used / max" + a bar; at the limit .is-full, beyond it .is-over
export function meter(used, max, title) {
    const m = h("span", "x4-meter" + (used > max ? " is-over" : used >= max ? " is-full" : ""), { title, role: "img",
        "aria-label": `${title ? `${title}: ` : ""}${used} of ${max}` });
    const bar = h("span", "x4-meter-bar");
    const fill = h("span", "x4-meter-fill");
    fill.style.width = `${Math.min(100, Math.round((used / Math.max(1, max)) * 100))}%`;
    bar.append(fill);
    m.append(h("span", "x4-meter-num", { text: `${used} / ${max}`, "aria-hidden": "true" }), bar);
    return m;
}

// symbol + label of a catalog item in a tile / chip / ghost
export function tileContent(tile, item, isTablet) {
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

// Keyed partial re-render: makes parent's element children = items, in order. items: [{ key, sig, make, kids }]:
// an existing child with the same key AND the same sig (a string of everything it shows) is kept where it is - not
// rebuilt, not moved when only others changed, so focus, caret and scroll inside it survive; otherwise make() builds
// it. kids() (optional) = the items of its own children, synced the same way (kept containers, changed contents).
export function sync(parent, items) {
    const want = new Map(items.map((it) => [it.key, it]));
    for (const c of [...parent.children]) {
        const it = want.get(c.dataset.rk);
        if (!it || c.dataset.rs !== it.sig) c.remove();
    }
    const have = new Map([...parent.children].map((c) => [c.dataset.rk, c]));
    items.forEach((it, i) => {
        let el = have.get(it.key);
        if (!el) {
            el = it.make();
            el.dataset.rk = it.key;
            el.dataset.rs = it.sig;
        }
        const cur = parent.children[i] || null;
        if (cur !== el) parent.insertBefore(el, cur);
        if (it.kids) sync(el, it.kids());
    });
    while (parent.children.length > items.length) parent.lastElementChild.remove();
}
