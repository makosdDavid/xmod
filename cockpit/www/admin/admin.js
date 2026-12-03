// Layout admin (admin.html): edit the button layout of each device in a desktop browser.
// Same editor module as on the devices (cockpits/custom/editor.js, variant "admin" = + live preview at the device's
// real proportions); load / save through the PC helper (GET / PUT :8790/layout?device=<id>, ckshell.js).
// URL: admin.html?device=tablet|phone selects the device.

import { fetchCatalog, fetchSaved, saveLayout, HELPER } from "../cockpits/custom/ckshell.js";
import { createEditor } from "../cockpits/custom/editor.js";
import { confirmSheet } from "../cockpits/custom/ui/sheet.js";

// Device profiles. id = the helper's storage id (/layout?device=<id>); kind = the layout type the editor and the
// runtime understand ("tablet": the custom cockpit's bottom blocks, "phone": the phone page's button grid).
// Another named profile (e.g. a 2nd tablet with its own layout) = an entry here + its id in helper.py
// Layouts.DEVICES + the device page asking for that id; the editor needs nothing new.
export const PROFILES = [
    { id: "tablet", kind: "tablet", name: "Tablet", hint: "Custom cockpit - bottom blocks", open: "./?cockpit=custom&style=ven" },
    { id: "phone", kind: "phone", name: "Phone", hint: "Phone page - button grid", open: "./phone.html" },
];

const devsEl = document.getElementById("adm-devs");
const infoEl = document.getElementById("adm-info");
const openEl = document.getElementById("adm-open");
const stage = document.getElementById("adm-stage");
let catalog = null;
let editor = null;
let current = null;
let loading = false;

function msg(text, err) {
    stage.textContent = "";
    const d = document.createElement("div");
    d.className = "adm-msg" + (err ? " is-err" : "");
    d.textContent = text;
    stage.append(d);
}

function info(saved) {
    infoEl.textContent = "";
    const helper = document.createElement("span");
    helper.className = saved.ok ? "is-ok" : "is-err";
    helper.textContent = saved.ok ? "PC helper online" : `PC helper offline (${HELPER})`;
    const when = document.createElement("span");
    when.textContent = saved.ok ? (saved.savedAt ? `saved ${saved.savedAt}` : "not saved yet - factory layout") : "";
    infoEl.append(helper, when);
}

function tabs() {
    devsEl.textContent = "";
    for (const p of PROFILES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "x4-btn x4-btn--lg adm-dev" + (p === current ? " is-on" : "");
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", p === current ? "true" : "false");
        b.innerHTML = `<b></b><small></small>`;
        b.querySelector("b").textContent = p.name;
        b.querySelector("small").textContent = p.hint;
        b.addEventListener("click", () => { if (p !== current) load(p); });
        devsEl.append(b);
    }
}

async function load(p) {
    if (loading) return;
    if (editor?.dirty) {
        loading = true;                                           // no second sheet from another tab press meanwhile
        const ok = await confirmSheet({
            title: `Discard the unsaved ${current.name.toLowerCase()} changes?`,
            text: `Opening the ${p.name.toLowerCase()} layout drops the changes that are not saved yet.`,
            confirm: "Discard changes", danger: true, cancel: "Keep editing",
        });
        loading = false;
        if (!ok) return;
    }
    loading = true;
    try {
        editor?.destroy();
        editor = null;
        current = p;
        tabs();
        openEl.href = p.open;
        openEl.textContent = `Open ${p.name.toLowerCase()} page`;
        const u = new URL(location.href);
        u.searchParams.set("device", p.id);
        history.replaceState(null, "", u);
        msg("Loading…");
        const [saved, base] = await Promise.all([
            fetchSaved(p.id),
            p.kind === "tablet"
                ? fetch("cockpits/custom/layout.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
                : null,
        ]);
        info(saved);
        editor = createEditor({
            device: p.kind, deviceName: p.name, variant: "admin", title: `${p.name} layout`,
            catalog, config: saved.config, helperOk: saved.ok, base,
            savedText: `Saved - every ${p.name.toLowerCase()} gets it on its next reload`,
            save: (cfg) => saveLayout(p.id, cfg, catalog),
            onSaved: async () => info(await fetchSaved(p.id)),
        });
        stage.textContent = "";
        stage.append(editor.el);
        editor.show();
        document.body.classList.remove("cked-open");
    } catch (e) {
        console.error("layout admin", e);
        msg(`Could not open the ${p.name.toLowerCase()} layout: ${e.message || e}`, true);
    } finally {
        loading = false;
    }
}

window.addEventListener("beforeunload", (e) => {
    if (editor?.dirty) { e.preventDefault(); e.returnValue = ""; }
});

try {
    catalog = await fetchCatalog();
    const want = new URLSearchParams(location.search).get("device");
    await load(PROFILES.find((p) => p.id === want) || PROFILES[0]);
} catch (e) {
    console.error("layout admin", e);
    msg(`Could not load the button catalog: ${e.message || e}`, true);
}

window.ckAdmin = { PROFILES, get editor() { return editor; }, load };     // for checking from the console
