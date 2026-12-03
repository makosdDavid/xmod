// Layout admin (admin.html): edit the button layout of each device in a desktop browser.
// Same editor module as on the devices (cockpits/custom/editor.js, variant "admin" = + live preview at the device's
// real proportions); load / save through the PC helper (GET / PUT :8790/layout?device=<id>, ckshell.js).
// URL: admin.html?device=tablet|phone selects the device. Device tabs: a tablist - arrow keys / Home / End move the
// focus, Enter / Space opens that device (a press, as with the mouse: unsaved changes ask first).

import { fetchCatalog, fetchSaved, saveLayout, fetchVersions, HELPER } from "../cockpits/custom/ckshell.js";
import { createEditor } from "../cockpits/custom/editor.js";
import { confirmSheet } from "../cockpits/custom/ui/sheet.js";
import { SKIN_TAB, createSkinTab } from "./skin-tab.js";
import { HELPER as SKIN_HELPER, on as onSkin } from "../assets/skin/skin.js";

// Device profiles. id = the helper's storage id (/layout?device=<id>); kind = the layout type the editor and the
// runtime understand ("tablet": the custom cockpit's bottom blocks, "phone": the phone page's button grid).
// Another named profile (e.g. a 2nd tablet with its own layout) = an entry here + its id in helper.py
// Layouts.DEVICES + the device page asking for that id; the editor needs nothing new.
export const PROFILES = [
    { id: "tablet", kind: "tablet", name: "Tablet", hint: "Cockpit - panels, columns, buttons", open: "./?cockpit=custom&style=ven" },
    { id: "phone", kind: "phone", name: "Phone", hint: "Phone page - pages, lever, buttons", open: "./phone.html" },
];
// the tabs: the device layouts + the shared skin (admin/skin-tab.js, admin.html?device=skin)
const TABS = [...PROFILES, SKIN_TAB];

// versions line under the brand: Admin / Tablet / Phone / Skin from www/version.json, Helper from the helper's GET /health
// (the skin helper URL: the same PC helper unless the page runs with &skinhelper=); never a blank: "offline" / the reason
const versEl = document.getElementById("adm-vers");
let helperSeen = null;
async function versions() {
    const parts = [];
    let bad = false;
    try {
        const v = await fetchVersions();
        for (const [k, label] of [["admin", "Admin"], ["tablet", "Tablet"], ["phone", "Phone"], ["skin", "Skin"]]) parts.push(`${label} ${v[k] || "?"}`);
    } catch (e) {
        console.error("versions", e);
        parts.push(`versions unknown (${e.message || e})`);
        bad = true;
    }
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 3000);
        const r = await fetch(`${SKIN_HELPER}/health`, { cache: "no-store", signal: ctrl.signal }).finally(() => clearTimeout(t));
        const j = await r.json();
        parts.push(j.helper ? `Helper ${j.helper}${j.skin ? ` (skin ${j.skin})` : ""}`
            : j.standalone ? `Helper n/a (skin backend ${j.skin})` : `Helper ${j.version || "?"}`);
        helperSeen = true;
    } catch {
        parts.push("Helper offline");
        helperSeen = false;
    }
    versEl.textContent = parts.join(" · ");
    versEl.title = versEl.textContent;                       // whole line on hover when a narrow bar cuts it
    versEl.classList.toggle("is-err", bad);
}
versions();
onSkin(({ status }) => { if (status.ok !== null && status.ok !== helperSeen && status.source !== "preview") versions(); });   // helper went on / offline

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

// the helper's saved_at ("YYYY-MM-DD HH:MM:SS", the PC's local time) -> a Date (null when it is not that)
function parseSavedAt(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(v || ""));
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    return isNaN(d) ? null : d;
}
const DATE_FMT = (() => {
    try { return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return null; }
})();
const REL_FMT = (() => {
    try { return typeof Intl.RelativeTimeFormat === "function" ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null; } catch { return null; }
})();
// "5 minutes ago" / "yesterday" (empty when the browser has no RelativeTimeFormat)
function relative(d) {
    if (!REL_FMT) return "";
    const s = Math.round((d.getTime() - Date.now()) / 1000);
    const a = Math.abs(s);
    if (a < 45) return "just now";
    const [n, u] = a < 2700 ? [s / 60, "minute"] : a < 79200 ? [s / 3600, "hour"] : a < 2592000 ? [s / 86400, "day"] : a < 31536000 ? [s / 2592000, "month"] : [s / 31536000, "year"];
    return REL_FMT.format(Math.round(n), u);
}

function info(saved, helperUrl = HELPER) {
    infoEl.textContent = "";
    const helper = document.createElement("span");
    helper.className = saved.ok ? "is-ok" : "is-err";
    helper.textContent = saved.ok ? "PC helper online" : `PC helper offline (${helperUrl})`;
    const when = document.createElement("span");
    if (saved.ok && saved.savedAt) {
        const d = parseSavedAt(saved.savedAt);
        if (d) {
            const tm = document.createElement("time");
            tm.dateTime = d.toISOString();
            tm.textContent = DATE_FMT ? DATE_FMT.format(d) : d.toLocaleString();
            tm.title = `Saved on the PC: ${saved.savedAt}`;
            const rel = relative(d);
            when.append("saved ", tm, rel ? ` (${rel})` : "");
        } else when.textContent = `saved ${saved.savedAt}`;
    } else when.textContent = saved.ok ? "not saved yet - factory layout" : "";
    infoEl.append(helper, when);
}

function tabs() {
    const hadFocus = devsEl.contains(document.activeElement) ? document.activeElement.dataset.dev : null;
    devsEl.textContent = "";
    for (const p of TABS) {
        const b = document.createElement("button");
        b.type = "button";
        b.id = `adm-tab-${p.id}`;
        b.dataset.dev = p.id;
        b.className = "x4-btn x4-btn--lg adm-dev" + (p === current ? " is-on" : "");
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", p === current ? "true" : "false");
        b.setAttribute("aria-controls", "adm-stage");
        b.tabIndex = p === current ? 0 : -1;
        b.innerHTML = `<b></b><small></small>`;
        b.querySelector("b").textContent = p.name;
        b.querySelector("small").textContent = p.hint;
        b.addEventListener("click", () => { if (p !== current) load(p); });
        devsEl.append(b);
    }
    if (current) stage.setAttribute("aria-labelledby", `adm-tab-${current.id}`);
    if (hadFocus) devsEl.querySelector(`[data-dev="${hadFocus}"]`)?.focus();
}
// arrow keys move the focus along the tabs (wrapping), Home / End jump; Enter / Space press the focused tab
devsEl.addEventListener("keydown", (e) => {
    const all = [...devsEl.querySelectorAll('[role="tab"]')];
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    let k = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") k = (i + 1) % all.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") k = (i - 1 + all.length) % all.length;
    else if (e.key === "Home") k = 0;
    else if (e.key === "End") k = all.length - 1;
    if (k < 0) return;
    e.preventDefault();
    all.forEach((b, j) => { b.tabIndex = j === k ? 0 : -1; });
    all[k].focus();
});

async function load(p) {
    if (loading) return;
    if (editor?.dirty) {
        loading = true;                                           // no second sheet from another tab press meanwhile
        const ok = await confirmSheet({
            title: `Discard the unsaved ${current.name.toLowerCase()} changes?`,
            text: `Opening ${p.kind === "skin" ? "the skin settings" : `the ${p.name.toLowerCase()} layout`} drops the changes that are not saved yet.`,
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
        openEl.textContent = p.openText || `Open ${p.name.toLowerCase()} page`;
        const u = new URL(location.href);
        u.searchParams.set("device", p.id);
        history.replaceState(null, "", u);
        msg("Loading…");
        if (p.kind === "skin") {
            editor = createSkinTab({ onInfo: info });              // same contract for this file: el, dirty, show, destroy
            stage.textContent = "";
            stage.append(editor.el);
            editor.show();
            return;
        }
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
    await load(TABS.find((p) => p.id === want) || PROFILES[0]);
} catch (e) {
    console.error("layout admin", e);
    msg(`Could not load the button catalog: ${e.message || e}`, true);
}

window.ckAdmin = { PROFILES, get editor() { return editor; }, load };     // for checking from the console
