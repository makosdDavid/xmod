// custom tablet cockpit - ES module part (loaded by custom.js after the cockpit is drawn):
//   * throttle module (when a bottom block or a whole column holds it): the phone's lever, phone/throttle.js, driving the game's
//     mouse-wheel throttle through the PC helper; the "Stop engines" buttons of the groups also reset the lever; the
//     throttle column's button grid gets its symbols here
//   * layout editor while no save is loaded, "map only" mode while playing (ckshell.js)
//   * "wider canvas" on screens wider than 3:2 (ckwide.js: the columns spread over the full width, no side bands)
//   * Save: ckshell.js saveLayout() builds the complete layout.json (layoutgen.js) from the editor config, the catalog
//     and the current layout.json, the helper stores both (PUT /layout?device=tablet), the page reloads.

import { startShell, fetchCatalog, fetchSaved, saveLayout } from "./ckshell.js";
import { fillSymbol } from "../../core/engine/symbols.js";
import { t, loadTexts } from "../../core/engine/i18n.js";
import { initWideCanvas } from "./ckwide.js";

const cfgEl = document.querySelector("[data-ck-mode]");
const mode = cfgEl?.dataset.ckMode === "map" ? "map" : "cockpit";
// throttle column (layoutgen.js): body.ckthrcol-<col> - ckmodules.css moves the sound button into its header row
const thrCol = cfgEl?.dataset.ckThrcol;
if (thrCol === "l" || thrCol === "c" || thrCol === "r") document.body.classList.add(`ckthrcol-${thrCol}`);

async function initThrottleModule() {
    const mod = document.querySelector(".ckthr-mod");
    if (!mod || !document.getElementById("thr")) return;
    const thr = await import("../../phone/throttle.js");
    thr.initThrottle({ feedback: () => { if (window.ckBeep) window.ckBeep(); } });
    thr.bindThrottleButtons(mod);
    thr.scheduleHealth();
    // throttle column: the pages of its phone-look button grid (layoutgen.js thrcolPageHtml, one element per page,
    // paged by custom.js like a block's groups) - symbols as on the phone (phone/grid.js), Full ahead / Full back bound
    // to the lever, page captions given as text keys ("@grp_...") translated; the binder already bound the buttons
    // (a layout.json generated before the pages - one grid inside ck_thrcol, header rows .pg-head - keeps working until
    // the next Save regenerates it)
    const grids = document.querySelectorAll(".ckthr-grid");
    for (const grid of grids) {
        if (!mod.contains(grid)) thr.bindThrottleButtons(grid);
        for (const el of grid.querySelectorAll("[data-sym]")) fillSymbol(el.querySelector(".sym"), el.dataset.sym);
    }
    if (grids.length) {
        loadTexts().then(() => {
            for (const cap of document.querySelectorAll(".ckthr-page .ckthr-colcap, .ckthr-grid .pg-head")) if (cap.textContent.startsWith("@")) cap.textContent = t(cap.textContent);
        }).catch(() => {});
    }
    // a "Stop engines" button in a group: the binder presses the key, the lever goes to 0 (as the phone's Stop)
    document.addEventListener("click", (e) => {
        const b = e.target.closest?.('.ck2-el[data-action="INPUT_ACTION_STOP"]');
        if (b && !e.defaultPrevented) thr.throttleButton(0);
    });
    window.ckThrottle = thr;      // for checking from the console
}

async function saveTablet(config, catalog) {
    await saveLayout("tablet", config, catalog);
    setTimeout(() => location.reload(), 700);
}

import("../../assets/skin/skin.js").catch((e) => console.error("skin", e));   // shared skin (custom.js links skin.css)
try { initWideCanvas(); } catch (e) { console.error("wide canvas", e); }
initThrottleModule().catch((e) => console.error("throttle module", e));

startShell({
    device: "tablet",
    mode,
    async loadState() {
        const [catalog, saved] = await Promise.all([fetchCatalog(), fetchSaved("tablet")]);
        return { catalog, config: saved.config, saved };
    },
    save: saveTablet,
});
