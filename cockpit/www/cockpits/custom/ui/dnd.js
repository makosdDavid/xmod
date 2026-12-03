// Pointer + keyboard drag and drop of the layout editor (touch, mouse, keys). Our own engine (no library). It knows
// only the markup contract below; what a drop means is the caller's (onDrop), what may go where is the caller's
// (accepts) - capacity rules stay in the model (a refused drop is reported by the caller).
//
// Markup contract (inside root):
//   [data-k]          a thing you tap / drag; describe(el) -> descriptor { k, ... }. o.canDrag(desc) says which drag
//                     (default: every k but "slot"); the others are only tap / drop targets ("cell" targets)
//   [data-grip]       on a [data-k]: arms at once on touch (no hold; give it touch-action: none)
//   [data-list="n"]   a list-insert zone holding items of kind n; its items are the descendants [data-li] that are its
//                     own (not inside a nested list). While dragging, a gap (o.gap) opens where the drop would insert
//                     (FLIP animated). [data-axis="y"] = a vertical list, else a wrapping row. [data-list-box="sel"]: the
//                     items sit in that inner box (the zone itself is larger: easier to hit). [data-swap]: the middle
//                     half of an item is a cell target (swap), its outer quarters insert before / after it
//   [data-drop="trash"]  a remove zone; while a drag runs, the ones that take its source are .is-armed
//   [data-gtarget]    a group's free area: drop / tap = "into" that group (o.onArea for taps)
//   [data-rove]       a roving-tabindex box: one [data-k] in it is in the tab order, arrow keys move the focus
//   o.scrollSel       boxes that scroll by themselves near their edges while dragging (o.noAutoScroll excluded)
//   o.ghostSel        the ghost's class (never a target); o.ignoreSel = no taps there; o.kbdSel = the part of root the
//                     keyboard drag offers targets in (default: root)
//
// Gestures: mouse - a drag starts after 6 px of movement (no hold); touch / pen - hold o.holdMs (a plain swipe
// scrolls, never drags), a [data-grip] arms at once; hold + release in place = a tap. The click the browser sends
// after a drop is swallowed. Esc cancels. Touch: a haptic tick (navigator.vibrate) on lift, on a new target, on drop.
// Keyboard: Space (and Enter, unless o.enterTaps(desc)) picks the focused [data-k] up, arrows move the target (lists:
// previous / next position over every accepting list; cells: the nearest one in the arrow's direction), Space / Enter
// drops, Esc / Tab cancels; every step is announced in an aria-live region (texts: o.say).
// Motion: lift (.is-src), gap + FLIP, settle (the ghost glides onto the drop place); none with prefers-reduced-motion.
//
// createDnd(root, o) -> { cancel() (true when a drag was running), active(), refresh() (roving tabindex - call after a
//                         re-render), destroy() }
// o: { holdMs, describe(el), sameLoc(a, z), ghost(src, el) -> element, gap(src, listEl, ownItem) -> element,
//      canDrag(desc), accepts(src, what) -> bool  (what: { k: "trash", el } | { k: "list", list, el } | a cell
//      descriptor | { k: "into", b, gi }), listTarget(src, listEl, beforeEl) -> drop target | { k: "self" } | null,
//      listItemOf(src, listEl) -> the source's own item in that list, null = none, undefined = the default (the
//      dragged element's [data-li] when it is in that list),
//      enterTaps(desc), scrollSel, noAutoScroll, ghostSel, ignoreSel, kbdSel,
//      onTap(desc, el), onArea({ b, gi }), onDrop(src, target, { keyboard }) -> element to focus afterwards (keyboard),
//      onStart(src, { keyboard }) / onEnd(src) (a drag began / ended, with or without a drop: e.g. the phone editor
//      lowers its palette sheet while a button is dragged),
//      say: { lifted(src, kbd), target(src, t), dropped(src, t), cancelled(src) } -> announcement texts }
// Drop targets given to onDrop: a cell descriptor + el ({ k: "item" | "slot" | ..., el }), { k: "into", b, gi, el },
// { k: "trash", el }, or what o.listTarget returned (+ el = list = the list element, before).

const REDUCED = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const FLIP_MS = 160;
const SETTLE_MS = 140;

function vibrate(ms) {
    try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(ms); } catch { /* not supported */ }
}

export function createDnd(root, o) {
    let pend = null;
    let drag = null;
    let suppress = null;                                  // { until, x, y }: the click that follows a drag
    let raf = 0;
    let flipRetarget = 0;
    const cleanups = [];
    const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); };
    const canDrag = (d) => (o.canDrag ? o.canDrag(d) : d.k !== "slot");
    const live = document.createElement("div");
    live.className = "dnd-live";
    live.setAttribute("aria-live", "assertive");
    root.append(live);
    let liveTimer = 0;
    function announce(text) {
        if (!text) return;
        clearTimeout(liveTimer);
        live.textContent = "";
        liveTimer = setTimeout(() => { live.textContent = text; }, 30);       // the same text again is announced too
    }

    // ------------------------------------------------------------ lists: own items, the gap, FLIP
    const boxOf = (list) => (list.dataset.listBox && list.querySelector(list.dataset.listBox)) || list;
    const ownItems = (list) => [...list.querySelectorAll("[data-li]")].filter((e) => e.parentElement.closest("[data-list]") === list);
    function srcItemIn(list) {
        const r = o.listItemOf?.(drag.src, list);
        if (r !== undefined) return r;
        const li = drag.el.closest("[data-li]");
        return li && li.parentElement.closest("[data-list]") === list ? li : null;
    }
    const listOk = (l) => o.accepts(drag.src, { k: "list", list: l.dataset.list, el: l });
    function acceptingList(el) {
        let l = el.closest("[data-list]");
        while (l && root.contains(l)) {
            if (listOk(l)) return l;
            l = l.parentElement?.closest("[data-list]");
        }
        return null;
    }

    function flip(lists, mutate) {
        const els = new Set();
        for (const l of lists) if (l) for (const c of boxOf(l).children) if (c !== drag.gap) els.add(c);
        const first = new Map();
        if (!REDUCED.matches) for (const e of els) if (e.offsetParent) first.set(e, e.getBoundingClientRect());
        mutate();
        if (REDUCED.matches) return;
        for (const [e, f] of first) {
            if (!e.isConnected || !e.offsetParent) continue;
            const l = e.getBoundingClientRect();
            const dx = f.left - l.left, dy = f.top - l.top;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
            e.style.transition = "none";
            e.style.transform = `translate(${dx}px, ${dy}px)`;
            e.dataset.anim = "";
            e.getBoundingClientRect();                        // reflow: the inverted position is the start
            e.style.transition = `transform ${FLIP_MS}ms ease`;
            e.style.transform = "";
            clearTimeout(e._flipT);
            e._flipT = setTimeout(() => { e.style.transition = ""; delete e.dataset.anim; }, FLIP_MS + 20);
        }
        // the pointer may rest on a place that was sliding: look again once everything has settled
        clearTimeout(flipRetarget);
        flipRetarget = setTimeout(() => { if (drag && !drag.kbd && drag.ghost) setTarget(targetAt(drag.x, drag.y)); }, FLIP_MS + 40);
    }

    // where the gap stands: { list, before } or null. Without a list target it is back at the source's own place
    // (pointer drag; the keyboard drag keeps the source visible there instead)
    function gapSpot(tg) {
        if (tg && tg.k !== "self" && tg.list) return { list: tg.list, before: tg.before };
        if (drag.home && !drag.kbd) return { list: drag.home.list, before: drag.home.next };
        return null;
    }
    function placeGap(spot) {
        const cur = drag.gapAt;
        if (cur === spot || (cur && spot && cur.list === spot.list && cur.before === spot.before)) return;
        flip([cur?.list, spot?.list, drag.home?.list], () => {
            if (!spot) drag.gap?.remove();
            else {
                if (!drag.gap || drag.gapList !== spot.list) {
                    drag.gap?.remove();
                    drag.gap = o.gap(drag.src, spot.list, srcItemIn(spot.list));
                    drag.gap.classList.add("dnd-gap");
                    drag.gap.setAttribute("aria-hidden", "true");
                    drag.gapList = spot.list;
                }
                if (spot.before) spot.before.before(drag.gap);
                else {
                    const items = ownItems(spot.list);
                    const last = items[items.length - 1];
                    if (last) last.after(drag.gap); else boxOf(spot.list).prepend(drag.gap);
                }
            }
            // the source's own item is hidden while the gap stands for it in its own list (pointer drag only: a
            // focused element must stay in the page)
            if (drag.home && !drag.kbd) drag.home.item.classList.toggle("dnd-hidden", !!spot && spot.list === drag.home.list);
        });
        drag.gapAt = spot;
    }

    // where in a list x, y drops: { before } (null = at the end), { cell } (a swap list's item / slot), { keep }
    function listHit(list, x, y, under) {
        if (drag.gap && drag.gapList === list && drag.gap.contains(under)) return { keep: true };
        const own = srcItemIn(list);
        const items = ownItems(list).filter((e) => e !== own);
        if (items.some((e) => "anim" in e.dataset && e.contains(under))) return { keep: true };    // still sliding
        if ("swap" in list.dataset) {
            const slot = under.closest('[data-k="slot"]');
            if (slot && list.contains(slot)) return { cell: slot };
            const li = under.closest("[data-li]");
            if (li && items.includes(li)) {
                const r = li.getBoundingClientRect();
                const rel = (x - r.left) / r.width;
                if (rel >= 0.25 && rel <= 0.75) return { cell: li };
                return { before: rel < 0.25 ? li : items[items.indexOf(li) + 1] || null };
            }
        }
        const vertical = list.dataset.axis === "y";
        for (const e of items) {
            const r = e.getBoundingClientRect();
            if (vertical ? y < r.top + r.height / 2 : (y < r.top || (y <= r.bottom && x < r.left + r.width / 2))) return { before: e };
        }
        return { before: null };
    }
    function listDrop(list, before) {
        const t = o.listTarget(drag.src, list, before);
        return t ? { ...t, el: list, list, before } : null;
    }

    // ------------------------------------------------------------ start / targets / end
    function start(src, el, extra) {
        drag = { src, el, target: null, gap: null, gapList: null, gapAt: null, home: null, ...extra };
        const li = el.closest("[data-li]");
        const list = li?.parentElement.closest("[data-list]");
        if (list && listOk(list)) {
            const items = ownItems(list);
            drag.home = { list, item: li, next: items[items.indexOf(li) + 1] || null };
        }
        el.classList.add("is-src");
        drag.home?.item.classList.add("is-src");
        root.classList.add("is-dragging", `drag-${src.k}`);
        // remove zones that take this source: .is-armed (shown as a drop zone while dragging)
        for (const tr of root.querySelectorAll('[data-drop="trash"]')) tr.classList.toggle("is-armed", o.accepts(src, { k: "trash", el: tr }));
        if (drag.home) placeGap(gapSpot(null));
        o.onStart?.(src, { keyboard: !!extra.kbd });
    }

    function cancelPend() {
        if (!pend) return;
        clearTimeout(pend.timer);
        pend.el.classList.remove("is-press");
        pend = null;
    }

    function begin(x, y) {
        const p = pend;
        cancelPend();
        start(p.src, p.el, { id: p.id, touch: p.touch, x, y, sx: p.x0, sy: p.y0 });
        const ghost = o.ghost(p.src, p.el);
        ghost.classList.add("dnd-ghost");
        root.append(ghost);
        const gr = ghost.getBoundingClientRect();
        // the ghost beside the pointer so the highlighted target under it stays visible: touch - above the finger,
        // mouse - below right of the cursor
        Object.assign(drag, { ghost, offX: p.touch ? gr.width / 2 : -16, offY: p.touch ? gr.height + 18 : -16 });
        if (p.touch) vibrate(12);
        announce(o.say?.lifted?.(p.src, false));
        move(x, y);
        raf = requestAnimationFrame(autoScroll);
    }

    function clearMarks() {
        for (const e of root.querySelectorAll(".is-over")) e.classList.remove("is-over");
    }

    function cellTarget(tEl) {
        if (!tEl || (o.ghostSel && tEl.closest(o.ghostSel)) || tEl.closest(".dnd-gap")) return null;
        const d = o.describe(tEl);
        if (o.sameLoc(drag.src, d)) return { k: "self", el: tEl };
        return o.accepts(drag.src, d) ? { ...d, el: tEl } : null;
    }

    function targetAt(x, y) {
        const el = document.elementFromPoint(x, y);
        if (!el || !root.contains(el)) return null;
        const tr = el.closest('[data-drop="trash"]');
        if (tr && o.accepts(drag.src, { k: "trash", el: tr })) return { k: "trash", el: tr };
        const list = acceptingList(el);
        if (list) {
            const hit = listHit(list, x, y, el);
            if (hit.keep) return drag.target;
            if (hit.cell) return cellTarget(hit.cell);
            return listDrop(list, hit.before);
        }
        const c = cellTarget(el.closest("[data-k]"));
        if (c) return c;
        const g = el.closest("[data-gtarget]");
        if (g) {
            const d = { k: "into", b: g.dataset.b, gi: +g.dataset.gi };
            if (o.accepts(drag.src, d)) return { ...d, el: g };
        }
        return null;
    }

    const sameTarget = (a, z) => (!a || !z ? a === z : a.el === z.el && a.k === z.k && a.before === z.before);
    function setTarget(tg) {
        const changed = !sameTarget(tg, drag.target);
        drag.target = tg;
        clearMarks();
        if (tg && tg.k !== "self") tg.el.classList.add("is-over");      // a list: the whole list lights up
        if (drag.home || tg?.list || drag.gapAt) placeGap(gapSpot(tg));
        if (changed && tg && tg.k !== "self" && drag.touch) vibrate(6);
    }

    function move(x, y) {
        drag.x = x;
        drag.y = y;
        drag.ghost.style.transform = `translate(${Math.round(x - drag.offX)}px, ${Math.round(y - drag.offY)}px)`;
        setTarget(targetAt(x, y));
    }

    function autoScroll() {
        if (!drag) return;
        let moved = false;
        const speed = (d, edge) => Math.ceil((d / edge) * 16);
        for (const sc of root.querySelectorAll(o.scrollSel)) {
            if (sc === o.noAutoScroll) continue;                                     // the palette is only a drop zone
            const vert = sc.scrollHeight > sc.clientHeight + 1, hor = sc.scrollWidth > sc.clientWidth + 1;
            if (!vert && !hor) continue;
            const r = sc.getBoundingClientRect();
            if (drag.x < r.left || drag.x > r.right || drag.y < r.top || drag.y > r.bottom) continue;
            if (vert) {
                const edge = Math.min(60, r.height / 4);
                const v = drag.y < r.top + edge ? -speed(r.top + edge - drag.y, edge) : drag.y > r.bottom - edge ? speed(drag.y - (r.bottom - edge), edge) : 0;
                if (v) { const b = sc.scrollTop; sc.scrollTop += v; moved = moved || sc.scrollTop !== b; }
            }
            if (hor) {
                const edge = Math.min(50, r.width / 4);
                const v = drag.x < r.left + edge ? -speed(r.left + edge - drag.x, edge) : drag.x > r.right - edge ? speed(drag.x - (r.right - edge), edge) : 0;
                if (v) { const b = sc.scrollLeft; sc.scrollLeft += v; moved = moved || sc.scrollLeft !== b; }
            }
        }
        if (moved) setTarget(targetAt(drag.x, drag.y));
        raf = requestAnimationFrame(autoScroll);
    }

    // the ghost glides onto the drop place (rect) and fades, then goes
    function settle(ghost, rect) {
        if (REDUCED.matches || !rect) { ghost.remove(); return; }
        const g = ghost.getBoundingClientRect();
        const x = rect.left + (rect.width - g.width) / 2, y = rect.top + (rect.height - g.height) / 2;
        ghost.style.transition = `transform ${SETTLE_MS}ms ease-out, opacity ${SETTLE_MS}ms ease-out`;
        ghost.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(0.92)`;
        ghost.style.opacity = "0";
        setTimeout(() => ghost.remove(), SETTLE_MS + 40);
    }

    function teardown() {
        const d = drag;
        cancelAnimationFrame(raf);
        clearMarks();
        d.gap?.remove();
        d.el.classList.remove("is-src");
        d.home?.item.classList.remove("is-src", "dnd-hidden");
        for (const tr of root.querySelectorAll(".is-armed")) tr.classList.remove("is-armed");
        root.classList.remove("is-dragging", "is-kbd-drag", ...[...root.classList].filter((c) => c.startsWith("drag-")));
        drag = null;
        o.onEnd?.(d.src);
        return d;
    }

    function finish(drop) {
        if (!drag) return;
        const d = drag;
        const dist = Math.hypot(d.x - d.sx, d.y - d.sy);
        // the click the browser may send right after the release (same spot) is not a tap
        suppress = { until: Date.now() + 500, x: d.x, y: d.y };
        const tg = d.target;
        const at = tg && tg.k !== "self" ? (tg.list ? d.gap : tg.el) : null;
        const rect = at?.isConnected ? at.getBoundingClientRect() : null;
        teardown();
        if (!drop || !tg || tg.k === "self") {
            d.ghost.remove();
            if (drop && d.touch && dist < 14) o.onTap(d.src, d.el);         // hold + release in place = a tap
            else announce(o.say?.cancelled?.(d.src));
            return;
        }
        settle(d.ghost, rect);
        if (d.touch) vibrate(10);
        o.onDrop(d.src, tg, { keyboard: false });
        announce(o.say?.dropped?.(d.src, tg));
    }

    // ------------------------------------------------------------ keyboard drag
    function kbdCandidates() {
        const scope = (o.kbdSel && root.querySelector(o.kbdSel)) || root;
        const out = [];
        const lists = [...scope.querySelectorAll("[data-list]")].filter((l) => !("swap" in l.dataset) && l.offsetParent && listOk(l));
        drag.seq = lists.length > 0;
        if (drag.seq) {
            for (const l of lists) {
                const own = srcItemIn(l);
                for (const b of [...ownItems(l).filter((e) => e !== own), null]) { const t = listDrop(l, b); if (t) out.push(t); }
            }
        } else {
            for (const e of scope.querySelectorAll("[data-k]")) {
                if (!e.offsetParent) continue;
                const c = cellTarget(e);
                if (c) out.push(c);
            }
        }
        for (const tr of root.querySelectorAll('[data-drop="trash"]')) if (o.accepts(drag.src, { k: "trash", el: tr })) out.push({ k: "trash", el: tr });
        return out;
    }

    function kbdBegin(el) {
        const src = o.describe(el);
        start(src, el, { kbd: true, touch: false });
        root.classList.add("is-kbd-drag");
        drag.cands = kbdCandidates();
        drag.ci = drag.cands.findIndex((c) => c.k === "self");                // start on the source's own place
        setTarget(drag.ci >= 0 ? drag.cands[drag.ci] : null);
        announce(o.say?.lifted?.(src, true));
    }

    function kbdStep(key) {
        const c = drag.cands;
        if (!c.length) return;
        let next = -1;
        if (drag.seq || drag.ci < 0) {
            const dir = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
            next = drag.ci < 0 ? (dir > 0 ? 0 : c.length - 1) : Math.max(0, Math.min(c.length - 1, drag.ci + dir));
        } else {
            next = nearest(c.map((t) => t.el), c[drag.ci].el, key);
            if (next < 0) return;
        }
        if (next === drag.ci) return;
        drag.ci = next;
        const t = c[next];
        setTarget(t);
        (t.list ? drag.gap || t.el : t.el).scrollIntoView?.({ block: "nearest", inline: "nearest" });
        announce(o.say?.target?.(drag.src, t));
    }

    function kbdFinish(drop) {
        const d = teardown();
        const tg = d.target;
        if (!drop || !tg || tg.k === "self") {
            announce(o.say?.cancelled?.(d.src));
            if (d.el.isConnected) d.el.focus({ preventScroll: true });
            return;
        }
        const f = o.onDrop(d.src, tg, { keyboard: true });
        announce(o.say?.dropped?.(d.src, tg));
        const back = f?.isConnected ? f : d.el.isConnected ? d.el : null;
        if (back) { roveTo(back); back.focus({ preventScroll: true }); back.scrollIntoView?.({ block: "nearest" }); }
    }

    // the element of els nearest to from in the arrow's direction (index, -1 = none)
    function nearest(els, from, key) {
        const f = from.getBoundingClientRect();
        const fx = f.left + f.width / 2, fy = f.top + f.height / 2;
        let best = Infinity, at = -1;
        els.forEach((e, k) => {
            if (e === from) return;
            const r = e.getBoundingClientRect();
            const dx = r.left + r.width / 2 - fx, dy = r.top + r.height / 2 - fy;
            const main = key === "ArrowLeft" ? -dx : key === "ArrowRight" ? dx : key === "ArrowUp" ? -dy : dy;
            const side = key === "ArrowLeft" || key === "ArrowRight" ? Math.abs(dy) : Math.abs(dx);
            if (main <= 2) return;
            const score = main + side * 2.5;
            if (score < best) { best = score; at = k; }
        });
        return at;
    }

    // ------------------------------------------------------------ roving tabindex
    const roveItems = (box) => [...box.querySelectorAll("[data-k]")].filter((e) => e.closest("[data-rove]") === box);
    function roveTo(el) {
        const box = el.closest("[data-rove]");
        if (box) for (const e of roveItems(box)) e.tabIndex = e === el ? 0 : -1;
    }
    function refresh() {
        for (const box of root.querySelectorAll("[data-rove]")) {
            const items = roveItems(box);
            if (!items.length) continue;
            const on = items.find((e) => e.getAttribute("tabindex") === "0");
            for (const e of items) if (e !== on) e.tabIndex = -1;
            if (!on) items[0].tabIndex = 0;
        }
    }

    // ------------------------------------------------------------ events
    listen(root, "pointerdown", (e) => {
        if (e.button > 0 || drag || pend) return;
        if (e.target.closest("input, button, select, textarea")) return;
        const el = e.target.closest("[data-k]");
        if (!el || !root.contains(el) || (o.ghostSel && el.closest(o.ghostSel))) return;
        const src = o.describe(el);
        if (!canDrag(src)) return;
        const touch = e.pointerType !== "mouse";
        const grip = el.hasAttribute("data-grip");
        pend = { el, src, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, id: e.pointerId, touch, armed: !touch || grip, timer: 0 };
        if (grip) e.preventDefault();                          // no text selection / scroll from the grip
        if (!pend.armed) {
            el.classList.add("is-press");
            pend.timer = setTimeout(() => { if (pend && !pend.armed) begin(pend.x, pend.y); }, o.holdMs);
        }
    });
    listen(window, "pointermove", (e) => {
        if (drag) { if (!drag.kbd && e.pointerId === drag.id) { if (e.cancelable) e.preventDefault(); move(e.clientX, e.clientY); } return; }
        if (!pend || e.pointerId !== pend.id) return;
        pend.x = e.clientX;
        pend.y = e.clientY;
        const dist = Math.hypot(e.clientX - pend.x0, e.clientY - pend.y0);
        if (pend.armed) { if (dist > 6) begin(e.clientX, e.clientY); }
        else if (dist > 10) cancelPend();                     // the finger moved before the hold: a scroll, not a drag
    }, { passive: false });
    listen(window, "pointerup", (e) => {
        if (drag && !drag.kbd && e.pointerId === drag.id) { move(e.clientX, e.clientY); finish(true); }
        if (pend && e.pointerId === pend.id) cancelPend();
    });
    listen(window, "pointercancel", (e) => {
        if (drag && !drag.kbd && e.pointerId === drag.id) finish(false);
        if (pend && e.pointerId === pend.id) cancelPend();
    });
    // while dragging with a finger the page must not scroll (keeps the pointer stream alive: no pointercancel)
    listen(document, "touchmove", (e) => { if (drag && !drag.kbd && e.cancelable) e.preventDefault(); }, { passive: false });
    listen(root, "contextmenu", (e) => { if (e.target.closest?.("[data-k]")) e.preventDefault(); });
    listen(root, "click", (e) => {
        if (suppress) {
            const s = suppress;
            suppress = null;
            if (Date.now() < s.until && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 24) { e.stopPropagation(); e.preventDefault(); return; }
        }
        if (drag) return;
        if (e.target.closest("input, button, select, textarea")) return;
        const el = e.target.closest("[data-k]");
        if (el && root.contains(el) && !(o.ignoreSel && el.closest(o.ignoreSel))) { roveTo(el); o.onTap(o.describe(el), el); return; }
        const g = e.target.closest("[data-gtarget]");          // free area of a group card
        if (g) o.onArea({ b: g.dataset.b, gi: +g.dataset.gi });
    }, true);
    // keys: window capture, so a running keyboard drag owns the arrows / Space / Enter / Esc wherever the focus is
    listen(window, "keydown", (e) => {
        if (drag?.kbd) {
            if (e.key.startsWith("Arrow")) kbdStep(e.key);
            else if (e.key === " " || e.key === "Enter") kbdFinish(true);
            else if (e.key === "Escape" || e.key === "Tab") kbdFinish(false);
            else return;
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (drag || pend || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const el = e.target.closest?.("[data-k]");
        if (!el || el !== e.target || !root.contains(el)) return;
        const d = o.describe(el);
        if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (!canDrag(d) || (e.key === "Enter" && o.enterTaps?.(d))) o.onTap(d, el);
            else kbdBegin(el);
        } else if (e.key.startsWith("Arrow") && el.closest("[data-rove]")) {
            const box = el.closest("[data-rove]");
            const items = roveItems(box).filter((x) => x.offsetParent);
            const k = nearest(items, el, e.key);
            if (k < 0) return;
            e.preventDefault();
            roveTo(items[k]);
            items[k].focus();
        }
    }, true);
    // a drag running while the window loses the focus ends without a drop
    listen(window, "blur", () => { if (drag) (drag.kbd ? kbdFinish : finish)(false); cancelPend(); });

    return {
        cancel() { if (!drag) return false; if (drag.kbd) kbdFinish(false); else finish(false); return true; },
        active: () => !!drag,
        refresh,
        destroy() { cancelPend(); if (drag) (drag.kbd ? kbdFinish : finish)(false); for (const f of cleanups.splice(0)) f(); live.remove(); },
    };
}
