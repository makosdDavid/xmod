// custom tablet cockpit - ES module part (loaded by custom.js after the cockpit is drawn):
//   * throttle module (when a bottom block or a whole column holds it): the phone's lever, phone/throttle.js, driving the game's
//     mouse-wheel throttle through the PC helper; the "Stop engines" buttons of the groups also reset the lever
//   * layout editor while no save is loaded, "map only" mode while playing (ckshell.js)
//   * Save: builds the complete layout.json (layoutgen.js) from the editor config, the catalog and the current
//     layout.json, the helper stores both (PUT /layout?device=tablet), the page reloads.

import { startShell, fetchCatalog, fetchSaved, putLayout } from "./ckshell.js";
import { buildTabletLayout, checkLayout } from "./layoutgen.js";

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
    // a "Stop engines" button in a group: the binder presses the key, the lever goes to 0 (as the phone's Stop)
    document.addEventListener("click", (e) => {
        const b = e.target.closest?.('.ck2-el[data-action="INPUT_ACTION_STOP"]');
        if (b && !e.defaultPrevented) thr.throttleButton(0);
    });
    window.ckThrottle = thr;      // for checking from the console
}

async function saveTablet(config, catalog) {
    const r = await fetch("cockpits/custom/layout.json", { cache: "no-store" });
    if (!r.ok) throw new Error(`layout.json: HTTP ${r.status}`);
    const base = await r.json();
    const layout = buildTabletLayout(config, catalog, base);
    const errs = checkLayout(layout);
    if (errs.length) throw new Error(errs.slice(0, 3).join("; "));
    await putLayout("tablet", { config, layout });
    setTimeout(() => location.reload(), 700);
}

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
