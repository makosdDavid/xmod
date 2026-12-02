// Layout editor - ONE module for both places it is used:
//   * on the device itself (variant "device"): tablet cockpit / phone page, opened by ckshell.js while no save is loaded;
//   * the browser admin page admin.html (variant "admin"): the same editor + a live preview of the device at its real
//     proportions (interactive: the preview's cells are drop / tap targets too).
//
// Interaction - the same for touch and mouse:
//   * TAP-TO-PLACE: tap a button (palette or layout) -> it is selected (glow + the bar under the header says what to
//     do); tap an empty cell -> it goes there; tap another placed button -> the two SWAP (a palette button REPLACES it);
//     tap a group card's free area -> first free cell of that group. Tap the selection again / Cancel / Esc -> nothing
//     selected. The bar has Remove (and on the phone: Full width).
//   * DRAG (ui/dnd.js): mouse - at once; touch - hold ~0.25 s (a plain swipe scrolls, never drags). A ghost follows the
//     finger, the cell under it lights up, the list scrolls near its edges. Drop on a button = swap, on an empty cell =
//     move, on the palette = remove. Hold + release without moving = select (as a tap).
//   * GROUPS: tap the grip of one group, then of another -> swap; drag the grip -> reorder; up / down; rename inline;
//     + Group; delete (asks when the group still has buttons).
//   * Undo (40 steps, Ctrl+Z), Revert (= last saved), Defaults (factory layout), Save (shows success / failure).
// Tablet: a group is a fixed 2 x 4 cell grid - positions are kept (an emptied cell stays empty: an "Empty cell" spacer
// in the saved list, trailing ones are dropped). Each column (l / c / r) can be the info panel (+ its bottom block) or
// one full-height throttle lever (at most one lever per layout: a throttle column or a throttle block). An info panel
// has its page list (1..6 pages, first = start page; tabs under the panel). The throttle column has its own button
// grid beside the lever - the phone's model (groups of an ordered list in 2 columns, full width per button), b = "t".
// Phone: 1..8 pages (tabs above the groups: + Page / Delete page, Lever on / off, Panel = an MFD page on top); a page's
// groups are an ordered list shown in 2 columns. The group / button actions work on the shown page.
// The config format is the one of layoutgen.js.
//
// Modules: editor/model.js (the rules, pure), editor/cards.js (layout side, keyed partial re-render),
// editor/palette.js, editor/preview.js (admin), editor/dom.js (helpers), ui/dnd.js (drag and drop).
// Controls: assets/ui/x4kit.css + assets/ui/icons.js.

import { t, loadTexts } from "../../core/engine/i18n.js";
import { BLOCK_NAMES, catalogIndex, forDevice, forThrcol, normalize, spanOf, THRCOL_H, THRCOL_MAX_ROWS, thrcolHeight } from "./layoutgen.js";
import { icon } from "../../assets/ui/icons.js";
import { h, btn, tileContent } from "./editor/dom.js";
import * as M from "./editor/model.js";
import { createCards } from "./editor/cards.js";
import { createPalette } from "./editor/palette.js";
import { createPreview } from "./editor/preview.js";
import { createDnd } from "./ui/dnd.js";

const clone = (o) => JSON.parse(JSON.stringify(o));
const UNDO_MAX = 40;
const HOLD_MS = 250;

// opts: { device: "tablet" | "phone", variant: "admin" | "device", catalog, config, deviceName, title, base (admin:
// layout.json for the tablet preview), helperOk, savedText, save: async (config) => {}, onSaved, onHide, headerStart }
export function createEditor(opts) {
    const device = opts.device;                      // layout kind: "tablet" | "phone"
    const admin = opts.variant === "admin";
    const catalog = opts.catalog;
    const index = catalogIndex(catalog);
    const isTablet = device === "tablet";
    const devName = opts.deviceName || (isTablet ? "Tablet" : "Phone");
    const SPACER = (catalog.items || []).find((it) => it.spacer && forDevice(it, device))?.id || "";
    const onPalette = (it) => (isTablet ? forThrcol(it) : forDevice(it, device));
    let saved = normalize(opts.config || catalog.defaults[device], catalog, device).config;
    let cfg = clone(saved);
    let sel = null;                                  // { k: "new", id } | { k: "item", b, gi, pos, id } | { k: "group", b, gi }
    let saving = false;
    const undo = [];
    const view = { l: 0, c: 0, r: 0 };               // admin preview: the group shown in each tablet block
    let curPage = 0;                                 // phone: the page shown (index into cfg.pages)
    let textsVersion = 0;                            // bumped when the texts are loaded: parts showing t() redraw
    const panelName = (id) => { const s = t(`@page_${id}`); return s && s !== `page_${id}` ? s : id.charAt(0).toUpperCase() + id.slice(1); };
    const nameOf = (id) => { const it = index.get(id); return it ? (it.spacer ? "Empty cell" : it.text || it.name || id) : id; };
    const ctx = { index, isTablet, spacer: SPACER, page: () => curPage, nameOf };
    const isList = (b) => M.isList(ctx, b);
    const groupsIn = (d, b) => M.groupsIn(ctx, d, b);
    const cleanups = [];
    const listen = (target, type, fn, o) => { target.addEventListener(type, fn, o); cleanups.push(() => target.removeEventListener(type, fn, o)); };

    // ------------------------------------------------------------ DOM
    const root = h("div", "cked", { "data-device": device, "data-variant": admin ? "admin" : "device" });
    const top = h("header", "cked-top");
    const titles = h("div", "cked-titles");
    titles.append(h("div", "cked-title", { text: opts.title || `${devName} layout` }),
        h("div", "cked-note", { text: admin ? `One layout for every ${devName.toLowerCase()} - stored by the PC helper` : "Cockpit buttons are off while this is open. Save applies the layout at once." }));
    const modeSeg = h("div", "x4-seg cked-mode", { role: "group", title: "What this device shows while playing" });
    const mCockpit = h("button", "", { type: "button", text: "Cockpit" });
    const mMap = h("button", "", { type: "button", text: "Map only" });
    modeSeg.append(mCockpit, mMap);
    const status = h("div", "cked-status", { role: "status", "aria-live": "polite" });
    const bUndo = btn({ text: "Undo", title: "Undo the last change (Ctrl+Z)" });
    const bRevert = btn({ text: "Revert", title: "Back to the last saved layout" });
    const bReset = btn({ text: "Defaults", title: "Load the factory layout (Save afterwards to keep it)" });
    const bHide = opts.onHide ? btn({ text: "Hide", title: "Hide the editor (show the cockpit)" }) : null;
    const bSave = btn({ text: "Save", variant: "primary", title: `Save for every ${devName.toLowerCase()}` });
    const saveDot = icon("dot", { cls: "cked-dirtydot", label: "unsaved changes" });
    const tools = h("div", "cked-tools");
    tools.append(...[bUndo, bRevert, bReset, bHide, bSave].filter(Boolean));
    if (opts.headerStart) top.append(opts.headerStart);
    top.append(titles, modeSeg, status, tools);

    const bar = h("div", "cked-bar");
    const barText = h("div", "cked-bartext");
    const barBtns = h("div", "cked-barbtns");
    bar.append(barText, barBtns);

    const body = h("div", "cked-body");
    const main = h("main", "cked-main");

    // the editor's internal API for its modules (cards, preview)
    const ed = {
        get cfg() { return cfg; }, index, isTablet, admin, devName, view, ctx, page: () => curPage, tv: () => textsVersion,
        get base() { return opts.base; },
        commit, say, pushUndo, refreshTools, renderPreview: () => preview?.render(), panelName, nameOf,
        moveGroup, deleteGroup, addGroup, showPageTab, addPage, deletePage, showGroup,
    };
    const palette = createPalette({ catalog, index, isTablet, onPalette, after: () => { markUsed(); applySel(); } });
    const cards = createCards(ed);
    const preview = admin ? createPreview(ed, main) : null;
    if (preview) main.append(preview.host, cards.el); else main.append(cards.el);
    if (isTablet || admin) body.append(palette.el, main); else body.append(main, palette.el);
    root.append(top, bar, body);

    // ------------------------------------------------------------ status + tools
    let statusTimer = 0;
    const baseStatus = opts.helperOk === false ? ["PC helper not reachable - Save will fail", "err"] : ["", ""];
    function say(text, kind, ms) {
        clearTimeout(statusTimer);
        status.textContent = text || "";
        status.className = "cked-status" + (kind ? ` is-${kind}` : "") + (text ? " is-shown" : "");
        if (ms) statusTimer = setTimeout(() => say(...baseStatus), ms);
    }
    say(...baseStatus);
    const isDirty = () => JSON.stringify(cfg) !== JSON.stringify(saved);
    function refreshTools() {
        const d = isDirty();
        bSave.classList.toggle("is-dirty", d);
        if (d && !saveDot.isConnected) bSave.append(saveDot);
        else if (!d && saveDot.isConnected) saveDot.remove();
        bUndo.disabled = !undo.length;
        bRevert.disabled = !d;
        root.classList.toggle("is-dirty", d);
        mCockpit.classList.toggle("is-on", cfg.mode !== "map");
        mMap.classList.toggle("is-on", cfg.mode === "map");
        mCockpit.setAttribute("aria-pressed", cfg.mode !== "map" ? "true" : "false");
        mMap.setAttribute("aria-pressed", cfg.mode === "map" ? "true" : "false");
    }

    function pushUndo() {
        undo.push(JSON.stringify(cfg));
        if (undo.length > UNDO_MAX) undo.shift();
    }

    // every change goes through here: on a copy, refused with a message, undoable
    function commit(fn, okMsg, keepSel) {
        const draft = clone(cfg);
        let res;
        try { res = fn(draft); } catch (e) { res = e.message || String(e); }
        if (typeof res === "string") { say(res, "err", 3000); return false; }
        if (res === false) return false;
        // the throttle column's grid holds only what fits the column height (as in the cockpit, no scrolling)
        if (isTablet && draft.thrcol && cfg.thrcol) {
            const hN = thrcolHeight(draft.thrcol.groups, index);
            if (hN > THRCOL_H && hN > thrcolHeight(cfg.thrcol.groups, index)) {
                say(`The throttle column is full (${THRCOL_MAX_ROWS} rows of 2 buttons; a group name takes a third of a row) - remove something first`, "err", 3500);
                return false;
            }
        }
        pushUndo();
        cfg = draft;
        if (!keepSel) sel = null;
        render();
        if (okMsg) say(okMsg, "ok", 1800);
        return true;
    }
    function doUndo() {
        if (!undo.length) { say("Nothing to undo", "", 1500); return; }
        cfg = JSON.parse(undo.pop());
        sel = null;
        render();
        say("Undone", "ok", 1500);
    }

    function markUsed() { palette.markUsed(M.usedIds(ctx, cfg)); }

    // ------------------------------------------------------------ placing / removing
    function place(src, dst) {
        const what = nameOf(src.id);
        let msg;
        if (dst.k === "item") msg = src.k === "new" ? `${nameOf(dst.id)} replaced by ${what}` : `Swapped ${what} and ${nameOf(dst.id)}`;
        else msg = src.k === "new" ? `${what} added` : `${what} moved`;
        if (isTablet && src.k === "item" && isList(src.b) !== isList(dst.b)) {
            // between a bottom block (cells) and the throttle column's grid (list): placed as new there, removed here
            if (dst.k === "item") return say("Swap works within the throttle column grid or within the bottom blocks - tap an empty cell to move it", "err", 3000), false;
            return commit((d) => {
                const r = isList(dst.b) ? M.listPlace(ctx, d, { k: "new", id: src.id }, dst) : M.tabletPlace(ctx, d, { k: "new", id: src.id }, dst);
                if (typeof r === "string" || r === false) return r;
                M.removeIn(ctx, d, src);
            }, msg);
        }
        if (!isList(dst.b)) {
            if (dst.k !== "into") view[dst.b] = dst.gi;
            return commit((d) => M.tabletPlace(ctx, d, src, dst), msg);
        }
        return commit((d) => M.listPlace(ctx, d, src, dst), msg);
    }

    function removeAt(loc) {
        return commit((d) => M.removeIn(ctx, d, loc), `${nameOf(loc.id)} removed`);
    }

    // ------------------------------------------------------------ groups
    const groupLabel = (b, gi) => {
        const g = groupsIn(cfg, b)[gi];
        const n = g && g.name ? t(g.name) : "";
        const where = b === "t" ? "Throttle column " : isTablet ? BLOCK_NAMES[b] + " " : "";
        return `${where}group ${gi + 1}${n ? ` "${n}"` : ""}`;
    };

    function swapGroups(a, z) {
        if (a.b === z.b && a.gi === z.gi) return false;
        return commit((d) => {
            const r = M.swapGroups(ctx, d, a, z);
            if (r !== undefined) return r;
            if (isTablet && !isList(a.b)) { view[a.b] = a.gi; view[z.b] = z.gi; }
        }, "Groups swapped");
    }

    function moveGroup(from, b, idx) {
        return commit((d) => {
            const r = M.moveGroup(ctx, d, from, b, idx);
            if (r !== undefined) return r;
            if (isTablet && !isList(b)) view[b] = from.b === b && idx > from.gi ? idx - 1 : idx;
        }, "Group moved");
    }

    function addGroup(b) {
        return commit((d) => {
            const r = M.addGroup(ctx, d, b);
            if (r !== undefined) return r;
            if (!isList(b)) view[b] = groupsIn(d, b).length - 1;
        }, "Group added - tap a button, then a cell of it");
    }

    function deleteGroup(b, gi) {
        const n = M.groupCount(ctx, groupsIn(cfg, b)[gi], b);
        if (n && !window.confirm(`Delete ${groupLabel(b, gi)} with its ${n} button(s)?`)) return;
        commit((d) => {
            M.deleteGroup(ctx, d, b, gi);
            if (!isList(b)) view[b] = Math.min(view[b], groupsIn(d, b).length - 1);
        }, "Group deleted (Undo brings it back)");
    }

    // admin preview: show group gi of block b
    function showGroup(b, gi) {
        view[b] = gi;
        cards.markView();
        preview?.render();
        applySel();
    }

    // ------------------------------------------------------------ selection
    const sameLoc = (a, z) => a && z && a.k === z.k && a.b === z.b && a.gi === z.gi && a.pos === z.pos;
    function selector(d) {
        if (!d) return "";
        if (d.k === "new") return `[data-k="new"][data-id="${d.id}"]`;
        if (d.k === "group") return `[data-k="group"][data-b="${d.b}"][data-gi="${d.gi}"]`;
        return `[data-k="item"][data-b="${d.b}"][data-gi="${d.gi}"][data-pos="${d.pos}"]`;
    }
    function setSel(d) { sel = d; applySel(); }
    function applySel() {
        for (const e of root.querySelectorAll(".is-sel")) e.classList.remove("is-sel");
        root.classList.toggle("has-sel", !!sel);
        for (const k of ["new", "item", "group"]) root.classList.toggle(`sel-${k}`, sel?.k === k);
        if (sel) for (const e of root.querySelectorAll(selector(sel))) e.classList.add("is-sel");
        renderBar();
    }
    function renderBar() {
        barText.textContent = "";
        barBtns.textContent = "";
        const phoneShort = !isTablet && !admin;
        if (!sel) {
            barText.className = "cked-bartext is-hint";
            barText.textContent = phoneShort
                ? "Tap a button, then tap where it goes · tap a button = swap · hold = drag"
                : "Tap a button (palette or layout), then tap where it should go - a button there swaps with it. Or hold and drag. Groups: tap one grip, then another to swap; drag a grip to reorder.";
            return;
        }
        barText.className = "cked-bartext";
        const add = (o, fn) => { const b = btn(o); b.addEventListener("click", fn); barBtns.append(b); return b; };
        if (sel.k === "group") {
            barText.append(h("b", "", { text: groupLabel(sel.b, sel.gi) }), document.createTextNode(phoneShort ? " - tap another grip to swap" : " - tap another group's grip to swap them"));
        } else {
            const it = index.get(sel.id);
            const chip = h("span", "cked-barchip");
            if (it) tileContent(chip, it, isTablet);
            barText.append(chip, document.createTextNode(sel.k === "new"
                ? (phoneShort ? " tap a cell (or a button to replace)" : " - tap an empty cell to place it, or a placed button to replace it")
                : (phoneShort ? " tap a cell = move · a button = swap" : " - tap an empty cell to move it, another button to swap")));
            if (sel.k === "item") {
                if (isList(sel.b) && it && it.span !== 2) {
                    const entry = groupsIn(cfg, sel.b)[sel.gi]?.items[sel.pos];
                    const w = add({ icon: "width-full", text: "Full width", cls: entry?.wide ? "is-on" : "",
                        title: isTablet ? "Full width in the throttle column grid" : "Full width on the phone" }, () => {
                        const keep = sel;
                        commit((d) => M.toggleWide(ctx, d, keep.b, keep.gi, keep.pos), "", true);
                    });
                    w.setAttribute("aria-pressed", entry?.wide ? "true" : "false");
                }
                add({ text: "Remove", variant: "danger", title: "Remove from the layout (Delete key)" }, () => removeAt(sel));
            }
        }
        add({ text: "Cancel", title: "Nothing selected (Esc)" }, () => setSel(null));
    }

    // tap on a [data-k] element (click event, also mouse)
    function tap(d) {
        if (d.k === "slot") {
            if (sel && sel.k !== "group") place(sel, d);
            else say("Pick a button first (palette or layout), then tap this cell", "", 2200);
            return;
        }
        if (d.k === "group") {
            if (sel?.k === "group") { if (sameLoc(sel, d)) setSel(null); else swapGroups(sel, d); }
            else setSel(d);
            return;
        }
        if (d.k === "new") { setSel(sel?.k === "new" && sel.id === d.id ? null : d); return; }
        if (d.k === "item") {
            if (!sel || sel.k === "group") setSel(d);
            else if (sameLoc(sel, d)) setSel(null);
            else place(sel, d);
        }
    }

    // ------------------------------------------------------------ phone pages
    function showPageTab(i) {
        if (i === curPage) return;
        curPage = i;
        if (sel && sel.k !== "new") sel = null;               // a palette button stays picked: place it on this page
        render();
    }

    function addPage() {
        commit((d) => {
            const r = M.addPage(d);
            if (r !== undefined) return r;
            curPage = d.pages.length - 1;
        }, "Page added - swipe left / right on the phone");
    }

    function deletePage() {
        if (cfg.pages.length <= 1) { say("The phone needs at least one page", "err", 2500); return; }
        const p = M.pageOf(ctx, cfg);
        const n = p.groups.reduce((k, g) => k + g.items.length, 0);
        if ((n || p.panel) && !window.confirm(`Delete page ${curPage + 1}${n ? ` with its ${n} button(s)` : ""}${p.panel ? ` and its ${panelName(p.panel)} panel` : ""}?`)) return;
        const at = curPage;
        commit((d) => {
            M.deletePage(d, at);
            curPage = Math.min(at, d.pages.length - 1);
        }, "Page deleted (Undo brings it back)");
    }

    // ------------------------------------------------------------ render all
    // Keyed partial render (cards.js): unchanged parts stay; a focused control that was rebuilt gets the focus back
    // (same data-fk), scroll positions of the scroll boxes (data-sk) are kept.
    function render() {
        if (!isTablet) curPage = Math.max(0, Math.min(curPage, cfg.pages.length - 1));
        const active = document.activeElement;
        const fk = active && root.contains(active) ? active.closest("[data-fk]")?.dataset.fk : null;
        const scrolls = {};
        for (const e of root.querySelectorAll("[data-sk]")) scrolls[e.dataset.sk] = e.scrollTop;
        cards.render();
        cards.markView();
        preview?.render();
        refreshTools();
        markUsed();
        applySel();
        for (const e of root.querySelectorAll("[data-sk]")) if (scrolls[e.dataset.sk] !== undefined) e.scrollTop = scrolls[e.dataset.sk];
        if (fk && !root.contains(document.activeElement)) {
            const again = root.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
            if (again && !again.disabled) again.focus({ preventScroll: true });
        }
    }

    // ------------------------------------------------------------ header actions
    mCockpit.addEventListener("click", () => { if (cfg.mode === "map") commit((d) => { d.mode = "cockpit"; }, "Mode: cockpit"); });
    mMap.addEventListener("click", () => { if (cfg.mode !== "map") commit((d) => { d.mode = "map"; }, "Mode: map only (while playing)"); });
    bUndo.addEventListener("click", doUndo);
    bRevert.addEventListener("click", () => {
        if (isDirty()) replaceAll(saved, "Back to the saved layout (Undo goes back)");
    });
    bReset.addEventListener("click", () => {
        if (!window.confirm(`Load the factory ${devName.toLowerCase()} layout? (Undo goes back; Save afterwards to keep it)`)) return;
        replaceAll(normalize(clone(catalog.defaults[device]), catalog, device).config, "Factory layout loaded - Save to keep it");
    });
    function replaceAll(next, msg) {
        commit((d) => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, clone(next)); }, msg);
    }
    bHide?.addEventListener("click", () => opts.onHide?.());
    bSave.addEventListener("click", async () => {
        if (saving) return;
        saving = true;
        bSave.disabled = true;
        say("Saving…", "busy");
        try {
            const { config, warnings } = normalize(cfg, catalog, device);
            await opts.save(config);
            saved = clone(config);
            cfg = clone(config);
            render();
            say(warnings.length ? `Saved (note: ${warnings[0]})` : opts.savedText || "Saved", "ok", admin ? 5000 : 0);
            opts.onSaved?.(config);
        } catch (e) {
            say(`NOT saved: ${e.message || e}`, "err");
        } finally {
            saving = false;
            bSave.disabled = false;
            refreshTools();
        }
    });

    // ------------------------------------------------------------ drag & drop (ui/dnd.js)
    function makeGhost(src, el) {
        if (src.k === "group") {
            const g = h("div", "cked-ghost cked-gghost");
            g.append(icon("grip"), h("span", "", { text: groupLabel(src.b, src.gi) }));
            return g;
        }
        const g = h("div", "x4-tile cked-tile cked-ghost");
        const it = index.get(src.id);
        if (it) tileContent(g, it, isTablet);
        const r = el.getBoundingClientRect();
        const span2 = it && spanOf(it) === 2;
        g.style.width = `${Math.round(Math.max(span2 ? 120 : 64, Math.min(r.width, span2 ? 220 : 130)))}px`;
        g.style.height = `${Math.round(Math.max(52, Math.min(r.height, 80)))}px`;
        return g;
    }
    function describe(el) {
        const d = el.dataset;
        if (d.k === "new") return { k: "new", id: d.id };
        if (d.k === "group") return { k: "group", b: d.b, gi: +d.gi };
        return { k: d.k, b: d.b, gi: +d.gi, pos: +d.pos, id: d.id };
    }
    const dnd = createDnd(root, {
        holdMs: HOLD_MS, describe, sameLoc, ghost: makeGhost,
        trash: palette.el, noAutoScroll: palette.list,
        scrollSel: ".cked-scroll", cardSel: ".cked-group", ghostSel: ".cked-ghost", ignoreSel: ".cked-bar",
        onTap: tap,
        onArea: (g) => { if (sel && sel.k !== "group") place(sel, { k: "into", b: g.b, gi: g.gi }); },   // first free cell there
        onDrop: (src, target) => {
            if (src.k === "group") { if (target.k === "gpos") moveGroup(src, target.b, target.idx); return; }
            if (target.k === "trash") { removeAt(src); return; }
            if (target.k === "item" || target.k === "slot" || target.k === "into") place(src, target);
        },
    });

    const live = () => root.isConnected && !root.hidden;
    listen(window, "keydown", (e) => {
        if (!live()) return;
        if (e.key === "Escape") { if (!dnd.cancel() && sel) setSel(null); return; }
        if (e.target.closest?.("input, textarea")) return;
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); doUndo(); }
        else if ((e.key === "Delete" || e.key === "Backspace") && sel?.k === "item") { e.preventDefault(); removeAt(sel); }
    });

    loadTexts?.().then(() => { textsVersion++; render(); palette.build(); }).catch(() => {});
    palette.build();
    render();

    return {
        el: root,
        show() { root.hidden = false; document.body.classList.add("cked-open"); preview?.fit(); },
        hide() { root.hidden = true; document.body.classList.remove("cked-open"); },
        destroy() { dnd.destroy(); preview?.destroy(); for (const f of cleanups.splice(0)) f(); root.remove(); document.body.classList.remove("cked-open"); },
        get config() { return clone(cfg); },
        get dirty() { return isDirty(); },
    };
}
