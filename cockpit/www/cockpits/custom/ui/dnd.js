// Pointer drag and drop of the layout editor (touch + mouse), moved unchanged out of editor.js (2026-12-02) - the
// engine later work packages extend (lift / live gap / keyboard drag). It knows only the markup contract below; what a
// drop means is the caller's (onDrop).
//
// Markup contract (inside root):
//   [data-k]                    a draggable / tappable thing; describe(el) turns it into a descriptor { k, ... }.
//                               k "new" (palette) / "item" (placed button) / "group" (a group's grip) drag;
//                               k "slot" (an empty cell) is only a drop target / tap target
//   [data-drop="groups"][data-b] a list of group cards (o.cardSel children): a dragged group drops between them
//   [data-drop="trash"]         the remove zone (o.trash): a dragged placed button ("item") drops there
//   [data-gtarget][data-b][data-gi]  a group's free area: drop / tap = "into" that group
//   o.scrollSel                 scroll boxes that scroll by themselves near their edges while dragging (o.noAutoScroll
//                               excluded); o.ghostSel = the ghost's class (never a target); o.ignoreSel = no taps there
// Gestures: mouse - a drag starts at once (6 px); touch - hold o.holdMs (a plain swipe scrolls, never drags), the
// grip of a group arms at once. Hold + release in place = a tap. The click the browser sends after a drop is swallowed.
//
// createDnd(root, o) -> { cancel() (true when a drag was running), destroy() }
// o: { holdMs, describe(el), sameLoc(a, z), ghost(src, el) -> element, trash, noAutoScroll, scrollSel, cardSel,
//      ghostSel, ignoreSel, onTap(desc), onArea({ b, gi }), onDrop(src, target) }
// Drop targets given to onDrop: { k: "item" | "slot", ...descriptor } (a button / an empty cell), { k: "into", b, gi },
// { k: "trash" }, { k: "gpos", b, idx } (a group dropped before card idx of list b).

export function createDnd(root, o) {
    let pend = null;
    let drag = null;
    let suppress = null;                                  // { until, x, y }: the click that follows a drag
    let raf = 0;
    const cleanups = [];
    const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); };

    function cancelPend() {
        if (!pend) return;
        clearTimeout(pend.timer);
        pend.el.classList.remove("is-press");
        pend = null;
    }

    function begin(x, y) {
        const p = pend;
        cancelPend();
        const ghost = o.ghost(p.src, p.el);
        root.append(ghost);
        const gr = ghost.getBoundingClientRect();
        drag = {
            src: p.src, el: p.el, ghost, id: p.id, touch: p.touch, x, y, sx: p.x0, sy: p.y0, target: null,
            // ghost beside the pointer so the highlighted target under it stays visible: touch - above the finger,
            // mouse - below right of the cursor
            offX: p.touch ? gr.width / 2 : -16,
            offY: p.touch ? gr.height + 18 : -16,
        };
        p.el.classList.add("is-src");
        root.classList.add("is-dragging", `drag-${p.src.k}`);
        if (p.touch) { try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(12); } catch { /* not supported */ } }
        move(x, y);
        raf = requestAnimationFrame(autoScroll);
    }

    function clearMarks() {
        for (const e of root.querySelectorAll(".is-over, .ins-before, .ins-end")) e.classList.remove("is-over", "ins-before", "ins-end");
    }

    function targetAt(x, y) {
        const el = document.elementFromPoint(x, y);
        if (!el || !root.contains(el)) return null;
        const src = drag.src;
        if (src.k === "group") {
            const list = el.closest('[data-drop="groups"]');
            if (!list) return null;
            const cardsIn = [...list.querySelectorAll(`:scope > ${o.cardSel}`)];
            let idx = cardsIn.length;
            for (let i = 0; i < cardsIn.length; i++) {
                const r = cardsIn[i].getBoundingClientRect();
                if (y < r.top + r.height / 2) { idx = i; break; }
            }
            return { k: "gpos", b: list.dataset.b, idx, el: cardsIn[idx] || list, end: idx >= cardsIn.length };
        }
        if (el.closest('[data-drop="trash"]')) return src.k === "item" ? { k: "trash", el: o.trash } : null;
        const tEl = el.closest('[data-k="item"], [data-k="slot"]');
        if (tEl && !tEl.closest(o.ghostSel)) {
            const d = o.describe(tEl);
            if (src.k === "item" && d.k === "item" && o.sameLoc(src, d)) return { k: "self", el: tEl };
            return { ...d, el: tEl };
        }
        const g = el.closest("[data-gtarget]");
        if (g) return { k: "into", b: g.dataset.b, gi: +g.dataset.gi, el: g };
        return null;
    }

    function move(x, y) {
        drag.x = x;
        drag.y = y;
        drag.ghost.style.transform = `translate(${Math.round(x - drag.offX)}px, ${Math.round(y - drag.offY)}px)`;
        retarget();
    }
    function retarget() {
        const tg = targetAt(drag.x, drag.y);
        clearMarks();
        drag.target = tg;
        if (!tg || tg.k === "self") return;
        if (tg.k === "gpos") tg.el.classList.add(tg.end ? "ins-end" : "ins-before");
        else tg.el.classList.add("is-over");
    }

    function autoScroll() {
        if (!drag) return;
        let moved = false;
        for (const sc of root.querySelectorAll(o.scrollSel)) {
            if (sc === o.noAutoScroll || sc.scrollHeight <= sc.clientHeight + 1) continue;    // the palette is only a drop zone
            const r = sc.getBoundingClientRect();
            if (drag.x < r.left || drag.x > r.right || drag.y < r.top || drag.y > r.bottom) continue;
            const edge = Math.min(60, r.height / 4);
            let v = 0;
            if (drag.y < r.top + edge) v = -Math.ceil(((r.top + edge - drag.y) / edge) * 16);
            else if (drag.y > r.bottom - edge) v = Math.ceil(((drag.y - (r.bottom - edge)) / edge) * 16);
            if (v) {
                const before = sc.scrollTop;
                sc.scrollTop += v;
                moved = moved || sc.scrollTop !== before;
            }
        }
        if (moved) retarget();
        raf = requestAnimationFrame(autoScroll);
    }

    function finish(drop) {
        if (!drag) return;
        cancelAnimationFrame(raf);
        const { src, target, touch } = drag;
        const dist = Math.hypot(drag.x - drag.sx, drag.y - drag.sy);
        // the click the browser may send right after the release (same spot) is not a tap
        suppress = { until: Date.now() + 500, x: drag.x, y: drag.y };
        drag.ghost.remove();
        drag.el.classList.remove("is-src");
        root.classList.remove("is-dragging", "drag-new", "drag-item", "drag-group");
        clearMarks();
        drag = null;
        if (!drop) return;
        if (!target || target.k === "self") {
            if (touch && dist < 14) o.onTap(src);              // hold + release in place = select
            return;
        }
        o.onDrop(src, target);
    }

    listen(root, "pointerdown", (e) => {
        if (e.button > 0 || drag || pend) return;
        if (e.target.closest("input, button, select, textarea")) return;
        const el = e.target.closest("[data-k]");
        if (!el || !root.contains(el) || el.dataset.k === "slot") return;
        const touch = e.pointerType !== "mouse";
        const grip = el.dataset.k === "group";
        pend = { el, src: o.describe(el), x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, id: e.pointerId, touch, armed: !touch || grip, timer: 0 };
        if (grip) e.preventDefault();                          // no text selection / scroll from the grip
        if (!pend.armed) {
            el.classList.add("is-press");
            pend.timer = setTimeout(() => { if (pend && !pend.armed) begin(pend.x, pend.y); }, o.holdMs);
        }
    });
    listen(window, "pointermove", (e) => {
        if (drag) { if (e.pointerId === drag.id) { if (e.cancelable) e.preventDefault(); move(e.clientX, e.clientY); } return; }
        if (!pend || e.pointerId !== pend.id) return;
        pend.x = e.clientX;
        pend.y = e.clientY;
        const dist = Math.hypot(e.clientX - pend.x0, e.clientY - pend.y0);
        if (pend.armed) { if (dist > 6) begin(e.clientX, e.clientY); }
        else if (dist > 10) cancelPend();                     // the finger moved before the hold: a scroll, not a drag
    }, { passive: false });
    listen(window, "pointerup", (e) => {
        if (drag && e.pointerId === drag.id) { move(e.clientX, e.clientY); finish(true); }
        if (pend && e.pointerId === pend.id) cancelPend();
    });
    listen(window, "pointercancel", (e) => {
        if (drag && e.pointerId === drag.id) finish(false);
        if (pend && e.pointerId === pend.id) cancelPend();
    });
    // while dragging with a finger the page must not scroll (keeps the pointer stream alive: no pointercancel)
    listen(document, "touchmove", (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });
    listen(root, "contextmenu", (e) => { if (e.target.closest?.("[data-k]")) e.preventDefault(); });
    listen(root, "click", (e) => {
        if (suppress) {
            const s = suppress;
            suppress = null;
            if (Date.now() < s.until && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 24) { e.stopPropagation(); e.preventDefault(); return; }
        }
        if (e.target.closest("input, button, select, textarea")) return;
        const el = e.target.closest("[data-k]");
        if (el && root.contains(el) && !el.closest(o.ignoreSel)) { o.onTap(o.describe(el)); return; }
        const g = e.target.closest("[data-gtarget]");          // free area of a group card
        if (g) o.onArea({ b: g.dataset.b, gi: +g.dataset.gi });
    }, true);

    return {
        cancel() { if (!drag) return false; finish(false); return true; },
        destroy() { cancelPend(); if (drag) finish(false); for (const f of cleanups.splice(0)) f(); },
    };
}
