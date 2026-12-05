// Toasts of the layout editor / admin page (styles: assets/ui/x4kit.css .x4-toast*). A stack in one aria-live region:
// bottom centre of the host, or at the top (place "top": the phone, where the thumb and the palette are at the bottom).
// An error (and ms: 0) stays until it is dismissed (close button); the others go after ms (longer with an action,
// paused while the pointer or the focus is on the toast). An optional action button (Undo / Retry) runs once and closes the toast.
// A key replaces the toast with the same key instead of stacking (status messages: the newest wins).
//
// createToaster({ host, place: "bottom" | "top", top() -> px offset for place "top", max }) ->
//   { show(text, { kind: "ok" | "info" | "warn" (a refused change) | "err", action: { label, run }, ms, key }) -> { dismiss(), el },
//     dismiss(key), clear(), el }

import { icon } from "../../../assets/ui/icons.js";

export function createToaster(o = {}) {
    const host = o.host || document.body;
    const max = o.max || 3;
    const el = document.createElement("div");
    el.className = "x4-toasts" + (o.place === "top" ? " is-top" : "");
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    host.append(el);
    const shown = [];                                           // { el, key, kind, timer, left, t0 }

    function remove(t) {
        const i = shown.indexOf(t);
        if (i < 0) return;
        shown.splice(i, 1);
        clearTimeout(t.timer);
        t.el.classList.add("is-out");
        setTimeout(() => t.el.remove(), 160);
    }
    function arm(t) {
        if (!t.left) return;
        clearTimeout(t.timer);
        t.t0 = Date.now();
        t.timer = setTimeout(() => remove(t), t.left);
    }
    function pause(t) {
        if (!t.left) return;
        clearTimeout(t.timer);
        t.left = Math.max(800, t.left - (Date.now() - t.t0));
    }

    function show(text, opt = {}) {
        const kind = opt.kind || "info";
        if (opt.key) for (const t of shown.filter((x) => x.key === opt.key)) { shown.splice(shown.indexOf(t), 1); clearTimeout(t.timer); t.el.remove(); }
        if (o.place === "top") el.style.top = `${Math.round(o.top?.() || 8)}px`;
        const t = { key: opt.key, kind, timer: 0, left: kind === "err" ? 0 : opt.ms ?? (opt.action ? 10000 : 2400), t0: 0 };
        const box = document.createElement("div");
        box.className = `x4-toast is-${kind}`;
        if (kind === "err") box.setAttribute("role", "alert");
        const msg = document.createElement("span");
        msg.className = "x4-toast-text";
        msg.textContent = text;
        box.append(msg);
        if (opt.action) {
            const a = document.createElement("button");
            a.type = "button";
            a.className = "x4-btn x4-btn--sm x4-toast-act";
            a.textContent = opt.action.label;
            a.addEventListener("click", () => { remove(t); opt.action.run(); });
            box.append(a);
        }
        if (!t.left || opt.action) {                            // stays (error / sticky) or has an action: closable
            const x = document.createElement("button");
            x.type = "button";
            x.className = "x4-btn x4-btn--sm x4-btn--icon x4-btn--ghost x4-toast-x";
            x.title = "Dismiss";
            x.setAttribute("aria-label", "Dismiss");
            x.append(icon("close"));
            x.addEventListener("click", () => remove(t));
            box.append(x);
        }
        box.addEventListener("pointerenter", () => pause(t));
        box.addEventListener("pointerleave", () => arm(t));
        box.addEventListener("focusin", () => pause(t));
        box.addEventListener("focusout", () => arm(t));
        t.el = box;
        if (o.place === "top") el.prepend(box); else el.append(box);
        shown.push(t);
        // too many: the oldest that is not an error goes first
        while (shown.length > max) remove(shown.find((x) => x.kind !== "err") || shown[0]);
        arm(t);
        return { el: box, dismiss: () => remove(t) };
    }

    return {
        el,
        show,
        dismiss(key) { for (const t of shown.filter((x) => x.key === key)) remove(t); },
        clear() { for (const t of [...shown]) remove(t); },
    };
}
