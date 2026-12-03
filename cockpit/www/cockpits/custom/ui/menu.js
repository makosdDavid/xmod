// Popover menu anchored to a control (styles: assets/ui/x4kit.css .x4-menu*): replaces native <select>s and rows of
// small glyph buttons. One menu at a time; fixed to the viewport, placed under (or over, when there is more room) the
// anchor and kept inside the viewport (scrolls when taller). Keyboard: Up / Down / Home / End move, Enter / Space run,
// Esc closes (focus back on the anchor), Tab closes; a press outside closes; pressing the anchor again closes.
//
// openMenu(anchor, items, { label, align: "start" | "end", onClose }) -> { close(), el }
// items: [{ label, run(), icon, hint, checked (true / false = a radio-style item), disabled, danger, sep (a line
//          before it), head (a non-interactive caption instead of an item) }]
// openPopover(anchor, { title, lines: [text | { text, dim }], align, label }) -> { close(), el }: the same placement and
// closing rules for a short explanation (styles .x4-pop: a non-modal dialog; the focus goes into it, Esc / Tab / a press
// outside closes) - the long help texts live behind an info control instead of on the screen.

import { icon } from "../../../assets/ui/icons.js";

let current = null;

export function closeMenu() { current?.close(false); }

// under the anchor (over it when there is more room above), inside the viewport (scrolls when taller)
function place(el, anchor, align) {
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const a = anchor.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    const below = vh - a.bottom - 8, above = a.top - 8;
    const up = m.height > below && above > below;
    const room = Math.max(120, up ? above : below);
    el.style.maxHeight = `${Math.floor(room)}px`;
    const hgt = Math.min(m.height, room);
    let left = align === "end" ? a.right - m.width : a.left;
    left = Math.max(8, Math.min(left, vw - m.width - 8));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(up ? a.top - 4 - hgt : a.bottom + 4)}px`;
}

// the closing rules shared by the menu and the popover; returns close(refocus)
function track(el, anchor, opener, onKey, onClose) {
    function onDown(e) {
        if (el.contains(e.target)) return;
        if (anchor.contains(e.target)) anchor._menuShut = Date.now();
        close(false);
    }
    const onMove = (e) => { if (!el.contains(e.target)) close(false); };
    const onResize = () => close(false);
    el.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onResize);
    function close(refocus) {
        if (current?.el !== el) return;
        current = null;
        el.remove();
        anchor.setAttribute("aria-expanded", "false");
        document.removeEventListener("pointerdown", onDown, true);
        window.removeEventListener("scroll", onMove, true);
        window.removeEventListener("resize", onResize);
        if (refocus && anchor.isConnected) anchor.focus({ preventScroll: true });
        else if (refocus && opener?.isConnected) opener.focus({ preventScroll: true });
        onClose?.();
    }
    current = { el, anchor, close };
    return close;
}

export function openPopover(anchor, o = {}) {
    if (current && current.anchor === anchor) { current.close(true); return null; }
    if (anchor._menuShut && Date.now() - anchor._menuShut < 350) return null;
    current?.close(false);
    const opener = document.activeElement;
    const el = document.createElement("div");
    el.className = "x4-pop";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", o.label || o.title || "Information");
    el.tabIndex = -1;
    if (o.title) { const t = document.createElement("div"); t.className = "x4-pop-title"; t.textContent = o.title; el.append(t); }
    for (const ln of o.lines || []) {
        const p = document.createElement("p");
        p.className = "x4-pop-text" + (ln.dim ? " is-dim" : "");
        p.textContent = typeof ln === "string" ? ln : ln.text;
        el.append(p);
    }
    document.body.append(el);
    anchor.setAttribute("aria-expanded", "true");
    place(el, anchor, o.align);
    el.focus({ preventScroll: true });
    const close = track(el, anchor, opener, (e) => {
        if (e.key === "Escape") { close(true); e.preventDefault(); e.stopPropagation(); }
        else if (e.key === "Tab") close(true);
    }, o.onClose);
    return { el, close: () => close(false) };
}

export function openMenu(anchor, items, o = {}) {
    if (current && current.anchor === anchor) { current.close(true); return null; }    // the anchor toggles
    if (anchor._menuShut && Date.now() - anchor._menuShut < 350) return null;          // just closed by this press
    current?.close(false);
    const opener = document.activeElement;
    const el = document.createElement("div");
    el.className = "x4-menu";
    el.setAttribute("role", "menu");
    if (o.label) el.setAttribute("aria-label", o.label);
    const buttons = [];
    for (const it of items) {
        if (it.sep) el.append(Object.assign(document.createElement("div"), { className: "x4-menu-sep", role: "separator" }));
        if (it.head) { const hd = document.createElement("div"); hd.className = "x4-menu-head"; hd.textContent = it.head; el.append(hd); continue; }
        const b = document.createElement("button");
        b.type = "button";
        b.className = "x4-menu-item" + (it.danger ? " is-danger" : "") + (it.checked ? " is-on" : "");
        b.setAttribute("role", it.checked === undefined ? "menuitem" : "menuitemradio");
        if (it.checked !== undefined) b.setAttribute("aria-checked", it.checked ? "true" : "false");
        b.tabIndex = -1;
        b.disabled = !!it.disabled;
        const ic = document.createElement("span");
        ic.className = "x4-menu-ico";
        if (it.checked) ic.append(icon("check"));
        else if (it.icon) ic.append(icon(it.icon));
        const lb = document.createElement("span");
        lb.className = "x4-menu-label";
        lb.textContent = it.label;
        b.append(ic, lb);
        if (it.hint) { const hn = document.createElement("span"); hn.className = "x4-menu-hint"; hn.textContent = it.hint; b.append(hn); }
        b.addEventListener("click", (e) => {
            e.stopPropagation();
            if (b.disabled) return;
            close(true);
            it.run?.();
        });
        el.append(b);
        buttons.push(b);
    }
    document.body.append(el);
    anchor.setAttribute("aria-expanded", "true");

    place(el, anchor, o.align);

    const enabled = () => buttons.filter((b) => !b.disabled);
    const focusAt = (i) => { const en = enabled(); if (en.length) en[(i + en.length) % en.length].focus({ preventScroll: false }); };
    const start = buttons.findIndex((b) => b.classList.contains("is-on") && !b.disabled);
    focusAt(start >= 0 ? enabled().indexOf(buttons[start]) : 0);

    function onKey(e) {
        const en = enabled();
        const i = en.indexOf(document.activeElement);
        if (e.key === "ArrowDown") focusAt(i + 1);
        else if (e.key === "ArrowUp") focusAt(i < 0 ? -1 : i - 1);
        else if (e.key === "Home") focusAt(0);
        else if (e.key === "End") focusAt(-1);
        else if (e.key === "Escape") close(true);
        else if (e.key === "Tab") { close(false); return; }
        else return;
        e.preventDefault();
        e.stopPropagation();
    }
    const close = track(el, anchor, opener, onKey, o.onClose);
    return { el, close: () => close(false) };
}
