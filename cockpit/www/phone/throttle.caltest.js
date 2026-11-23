// Shared throttle lever + PC helper client - used by the phone page (phone/phone.js) and the custom tablet
// cockpit's throttle module (cockpits/custom/ckapp.js). Moved here unchanged from phone.js (2026-11-23); the only
// changes are structural: the DOM elements are looked up in initThrottle() instead of at module load, the event
// listeners / timers start there, the data-throttle buttons are bound by bindThrottleButtons(), and railRange()
// measures the handle with getBoundingClientRect() so the drag also matches the finger on the scaled tablet canvas
// (on the phone the value is the same: 64 px).
//
// Page markup (ids): #thr (drag area) > #thr-scale, #thr-rail > .thr-track > #thr-fill, #thr-handle > #thr-val,
// #spd-marker > #spd-num, #spd-max; optional #btn-cal; buttons with data-throttle="1|0|-1".
// The step-curve seed file is fetched as "phone/throttle-models.json" relative to the page (phone.html and
// index.html are both in the www root).

import * as state from "../core/state.js";
import * as input from "../core/input.js";

const body = document.body;

// ------------------------------------------------------------------ PC helper

const HELPER = `${location.protocol === "https:" ? "https:" : "http:"}//${location.hostname}:8790`;
const HEALTH_MS = 5000;
const HEALTH_TIMEOUT_MS = 2500;
const THROTTLE_MIN_MS = 50;          // <= 20 Hz while dragging

let helperOnline = false;

function helperGet(path) {
    if (!helperOnline) return;       // known offline: do not spam failed requests
    try {
        fetch(HELPER + path, { mode: "no-cors", cache: "no-store" }).catch(() => {});
    } catch { /* never block the UI */ }
}

function setHelper(online) {
    helperOnline = online;
    body.classList.toggle("helper-off", !online);
}

async function checkHealth() {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), HEALTH_TIMEOUT_MS) : 0;
    try {
        // no-cors: an opaque response still means the helper answered; a refused connection rejects
        await fetch(HELPER + "/health", { mode: "no-cors", cache: "no-store", signal: ctrl?.signal });
        setHelper(true);
    } catch {
        setHelper(false);
    } finally {
        clearTimeout(timer);
    }
}

function scheduleHealth() {
    checkHealth().finally(() => setTimeout(scheduleHealth, HEALTH_MS));
}

export { HELPER, helperGet, scheduleHealth };
export const isHelperOnline = () => helperOnline;

// press feedback: set by the page (phone: click sound + haptic; tablet: the cockpit beep)
let feedback = () => {};

// ------------------------------------------------------------------ throttle lever

const SNAP = 0.03;                  // |v| below this snaps to 0
let thr, rail, handle, fill, valText;          // initThrottle()

// lever position -1..1: forward = share of the top speed, reverse = share of the reverse top speed
let value = 0;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function quantize(v) {
    v = clamp(v, -1, 1);
    if (Math.abs(v) < SNAP) v = 0;
    return Math.round(v * 100) / 100;
}

function render(v) {
    handle.style.setProperty("--v", String(v));
    const rev = v < 0;
    handle.classList.toggle("is-reverse", rev);
    fill.classList.toggle("is-reverse", rev);
    // fill between the zero line (50%) and the lever, in track percent (top = +1, bottom = -1)
    fill.style.top = `${((1 - Math.max(v, 0)) / 2) * 100}%`;
    fill.style.bottom = `${((1 + Math.min(v, 0)) / 2) * 100}%`;
    const pct = Math.round(v * 100);
    valText.textContent = pct === 0 ? "0" : `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
}

// ---- how X4's mouse-wheel throttle works (measured live on 2026-11-23, 150 settled data points) ----
// * One wheel notch changes the speed SETTING by a step g that depends on the current setting:
//   small near 0, larger at speed (ship "nova_e": 34 m/s at 0, 97 at 349, 115 at the 571 top). The same g
//   applies upwards and downwards, so the reachable speeds are not a fixed ladder: up from 0 gives
//   34, 76, 128 ... 552, 571, down from the top gives 456, 349, 252, 169, 99, 42, 0.
// * In shares of the top speed, g is the same curve forward and in reverse (reverse: share of the reverse top).
// * The setting stops at 0 when a notch would cross it, and the wheel is then ignored until the ship has
//   really stopped (0.4 s was too early, 0.8 s enough from 34 m/s).
// * The setting saturates at the top / reverse top (extra notches do nothing).
// * X4 reads the wheel once per frame: notches inside one frame all use the step of the frame's start, so
//   fast bursts are unpredictable. The PC helper therefore spaces notches 80 ms apart (50 ms was exact,
//   30 ms was not, at ~28 fps).
// * The settled ship speed equals the setting, so whenever the speed is steady the page KNOWS the setting.
// The page keeps a model of g per ship (CAL button or phone/throttle-models.json; a generic curve otherwise),
// predicts the notches needed for the lever's target, sends them, and corrects itself from the measured speed.
const GAP_MS = 80;                    // helper.py Wheel.DEFAULT_GAP
const ZERO = 0.004;                   // settings closer to 0 than this are 0 (in shares of the top speed)
const GENERIC_G = [[0, 0.0595], [0.0595, 0.0735], [0.1331, 0.0911], [0.2241, 0.1086], [0.3327, 0.1278],
    [0.4605, 0.1506], [0.6111, 0.1698], [0.781, 0.1856], [1, 0.2014]];
const MODEL_KEY = "x4phone.throttleModels";   // { "<sh_class>": { fwd, rev, revTop, at }, "~revTop": { "<sh_class>": n } }
let models = {};                      // measured on this device (CAL)
let seedModels = {};                  // phone/throttle-models.json (measured on the PC)
try {
    const c = JSON.parse(localStorage.getItem(MODEL_KEY) || "null");
    if (c && typeof c === "object") models = c;
} catch { /* private mode */ }
// fwd / rev: [[x, g], ...] - x = share of the (reverse) top speed, g = step there; revTop = reverse top / top
let model = { fwd: GENERIC_G, rev: GENERIC_G, revTop: 0.46, generic: true };

const shipKey = () => String(state.get("sh_class") || "");
const validModel = (t) => t && Array.isArray(t.fwd) && t.fwd.length >= 2 && Array.isArray(t.rev) && t.rev.length >= 2 &&
    t.revTop > 0.02 && t.revTop <= 1.5;
function saveModels() {
    try { localStorage.setItem(MODEL_KEY, JSON.stringify(models)); } catch { /* private mode */ }
}
function calLabel() {
    const btn = document.getElementById("btn-cal");
    if (btn && !calibrating) btn.textContent = "CAL";       // the generic curve is the normal mode - no warning
}
function loadModel() {
    const key = shipKey();
    const t = validModel(models[key]) ? models[key] : validModel(seedModels[key]) ? seedModels[key] : null;
    const learned = models["~revTop"] && models["~revTop"][key];
    model = t ? { fwd: t.fwd, rev: t.rev, revTop: t.revTop, generic: false }
        : { fwd: GENERIC_G, rev: GENERIC_G, revTop: learned > 0.02 ? learned : 0.46, generic: true };
    calLabel();
    renderSpeed();
}

function gAt(samples, x) {            // step at x: linear between the measured points
    x = clamp(x, 0, 1);
    let a = samples[0];
    for (let i = 1; i < samples.length; i++) {
        const b = samples[i];
        if (x <= b[0]) return b[0] > a[0] ? a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]) : b[1];
        a = b;
    }
    return a[1];
}
// the setting after one notch (dir +1 = wheel up); s in shares of the top speed, negative = reverse
function stepModel(s, dir) {
    if (Math.abs(s) < ZERO) s = 0;
    if (s > 0 || (s === 0 && dir > 0)) {
        const n = s + dir * gAt(model.fwd, s);
        return n < ZERO ? 0 : Math.min(1, n);
    }
    const x = -s / model.revTop;
    const nx = x - dir * gAt(model.rev, x);
    return nx * model.revTop < ZERO ? 0 : -Math.min(1, nx) * model.revTop;
}
const toLever = (s) => (s >= 0 ? s : s / model.revTop);
const toSetting = (v) => (v >= 0 ? v : v * model.revTop);

function actualR() {                  // measured speed as a share of the top speed
    const speed = state.get("sh_current_speed"), max = state.get("sh_max_speed");
    return typeof speed === "number" && max > 0 ? speed / max : null;
}

// ---- live data guard ----
// FlightData arrives ~30x per second while piloting. When the page is hidden (another app in front) the
// connection is closed and the values freeze - a frozen speed must never be taken for a "settled" one.
let lastFlightAt = 0;
state.on("FlightData", () => { lastFlightAt = performance.now(); });
const live = () => document.visibilityState === "visible" &&
    state.get("server.connected") === true && state.get("server.x4Connected") === true &&
    state.get("pl_ingame") === true && performance.now() - lastFlightAt < 2500;

// ---- the controller ----
let S = 0;                            // speed setting the game should have after everything sent so far
let T = null;                         // target setting (null = none: the lever just shows the truth)
let trims = 0;                        // corrections left once the speed has settled after a command
let fullBack = false;                 // the last command was "full back" (to learn the reverse top)
let Tlev = null;                      // lever position the target came from (to re-aim when the reverse scale is learned)
let revProbe = 0;                     // notches of a reverse move that started from standstill, not yet verified
let busyUntil = 0;                    // the helper is still sending notches until then
let zeroWait = null;                  // crossing 0: { since, notBefore, stoppedAt } - wait until the ship stands
let planTimer = 0;
let lastCmdAt = 0;
let calibrating = false;
let calAbort = false;
let drag = null;

function wheel(n) {
    if (!n) return;
    const now = performance.now();
    lastCmdAt = now;
    busyUntil = Math.max(busyUntil, now) + Math.abs(n) * GAP_MS + 150;
    helperGet(`/wheel?n=${n}`);
}

// Stop engines that is guaranteed to arrive: if the connection is down, it is sent as soon as it is back
let stopPending = false;
function pressStop() {
    lastCmdAt = performance.now();
    stopPending = !input.press("INPUT_ACTION_STOP");
    return !stopPending;
}
state.subscribe("server.x4Connected", (v) => { if (v === true && stopPending) pressStop(); });

function snapLever() {                // the lever shows the setting the game has (or will have in a moment)
    value = quantize(toLever(S));
    render(value);
}

function stopNow(press) {             // exact and immediate; `press` false when the Stop button already sent the key
    clearTimeout(planTimer); planTimer = 0;
    if (press) pressStop(); else lastCmdAt = performance.now();
    const now = performance.now();
    zeroWait = { since: now, notBefore: now + 150, stoppedAt: 0 };
    S = 0; T = null; trims = 0; fullBack = false; revProbe = 0;
}

// After the setting reached 0 the game ignores the wheel until the ship stands. True while that lasts
// (gives up after 8 s, e.g. when the ship is being pushed and never reads 0).
function zeroHeld(now) {
    if (!zeroWait) return false;
    const speed = state.get("sh_current_speed");
    const stands = typeof speed === "number" && Math.abs(speed) < 1;
    if (stands && !zeroWait.stoppedAt) zeroWait.stoppedAt = now;
    if (!stands) zeroWait.stoppedAt = 0;
    const ready = stands && now >= zeroWait.notBefore && now - zeroWait.stoppedAt >= 250;
    if (ready || now - zeroWait.since > 8000) { zeroWait = null; return false; }
    return true;
}

// Sends the notches that bring the setting as close to T as the game's steps allow.
// hyst: how much closer a further notch must get (larger while dragging: no flip-flop under a resting finger)
function plan(hyst) {
    clearTimeout(planTimer); planTimer = 0;
    if (T === null || calibrating) return;
    if (!helperOnline) { T = null; if (!drag) snapLever(); return; }
    const now = performance.now();
    if (zeroHeld(now)) { planTimer = setTimeout(() => plan(hyst), 80); return; }
    const dir = Math.abs(T - S) < ZERO ? 0 : T > S ? 1 : -1;      // already there (e.g. at the top): nothing to send
    let s = S, n = 0, hitZero = false, saturated = false, margin = false;
    if (dir) {
        for (let i = 0; i < 60; i++) {
            const nx = stepModel(s, dir);
            if (Math.abs(nx - s) < 1e-6) { saturated = true; break; }
            if (Math.abs(nx - T) > Math.abs(s - T) - hyst) break;
            n += dir;
            hitZero = nx === 0;
            s = nx;
            if (hitZero) break;                       // the game stops at 0: continue when the ship stands
        }
        // lever at an end stop: a few notches more make sure the game really is at its top (they do nothing there)
        const atTop = (dir > 0 && T >= 1 - 1e-6) || (dir < 0 && T <= -model.revTop + 1e-6);
        if (atTop && !hitZero && (saturated || Math.abs(s - T) < 0.03)) { n += dir * 2; s = T; margin = true; }
    }
    if (n) {
        // a reverse move of k notches that starts from standstill tells the reverse top speed (see syncTick);
        // further reverse notches before the speed has settled are added, anything else cancels the probe
        revProbe = dir < 0 && !margin ? (Math.abs(S) < ZERO ? -n : revProbe > 0 ? revProbe - n : 0) : 0;
        wheel(n);
        S = s;
        if (hitZero && ((dir < 0 && T < -ZERO) || (dir > 0 && T > ZERO))) {
            zeroWait = { since: now, notBefore: busyUntil + 100, stoppedAt: 0 };
            planTimer = setTimeout(() => plan(hyst), 80);
            return;
        }
    }
    if (!drag) snapLever();
}

function targetFromLever(final) {
    if (calibrating) return;
    if (value === 0) {
        if (Math.abs(S) > ZERO || T !== null) stopNow(true);
        return;
    }
    Tlev = value;
    T = toSetting(value);
    fullBack = value === -1;
    trims = final ? 2 : 0;
    plan(final ? 0.002 : 0.015);
}

export function setThrottle(v) {      // lever set from a button or the console (-1 .. 1)
    if (calibrating) { calAbort = true; return; }
    value = quantize(v);
    render(value);
    targetFromLever(true);
}

// ---- the measured speed is the truth ----
// When the speed has been steady for 1.2 s it IS the speed setting - whatever changed it (this page, the
// joystick throttle, the tablet, a refused or swallowed notch, a reload). The setting is taken from it, a
// pending target gets up to two corrections, and the lever then shows what the ship really does.
const sync = { ref: null, since: 0 };
function syncTick() {
    if (calibrating || !live() || state.get("sh_travel_mode")) { sync.ref = null; return; }
    const r = actualR();
    if (r === null) { sync.ref = null; return; }
    const now = performance.now();
    if (sync.ref === null || Math.abs(r - sync.ref) > 0.004) { sync.ref = r; sync.since = now; return; }
    if (now - sync.since < 1200) return;
    if (drag || zeroHeld(now) || planTimer || now < busyUntil + 1200) return;
    if (r > 1.03) return;                               // boosting: not a throttle setting
    const s = Math.abs(r) < ZERO ? 0 : Math.min(1, r);
    // Learn this ship's reverse top speed in normal use - no calibration run needed:
    //  (a) after Full back the settled speed is the reverse top;
    //  (b) after a reverse move of k notches from standstill the settled speed is the k-th step of the step
    //      curve, i.e. a known share of the reverse top (only for ships without a measured model);
    //  (c) any steady reverse speed beyond the assumed top.
    let top = 0;
    if (s < -0.02) {
        if (fullBack) top = -s;
        else if (revProbe > 0 && model.generic) {
            let x = 0;
            for (let i = 0; i < revProbe; i++) x = Math.min(1, x + gAt(model.rev, x));
            if (x < 0.97) top = -s / x;
        } else if (-s > model.revTop * 1.01) top = -s;
    }
    const wasFullBack = fullBack;
    revProbe = 0;
    if (top > 0.02 && top <= 1.5 && Math.abs(top - model.revTop) > (wasFullBack ? 0.004 : Math.max(0.004, model.revTop * 0.02))) {
        model.revTop = top;
        const key = shipKey();
        if (validModel(models[key])) models[key].revTop = top;
        else { models["~revTop"] = models["~revTop"] || {}; models["~revTop"][key] = top; }
        saveModels();
        renderSpeed();
        if (wasFullBack || Tlev === null || Tlev >= 0 || T === null) T = null;
        else { T = toSetting(Tlev); trims = Math.max(trims, 1); }   // same lever position on the corrected scale
    }
    fullBack = false;
    S = s;
    if (T !== null && trims > 0) {
        trims--;
        const before = S;
        plan(0.01);                                     // a correction must be worth it (> 1 % of the top speed)
        if (S !== before || zeroWait) return;           // a correction is on its way
    }
    T = null;
    snapLever();
}

// ---- CAL: measure this ship's step curve ----
// From Stop one notch at a time up to the top (each step = one point of g), one notch down from the top
// (g at the top), Stop, then the same in reverse. About 1 minute; the ship runs to full speed both ways.
// Aborts (and saves nothing) when the live data stops - e.g. the phone switched to another app -, when a
// notch has no effect (X4 not the active window on the PC), in travel mode, or when a throttle control is touched.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class CalAbort extends Error {}

async function settle(timeoutMs) {            // waits until the speed stops changing; returns speed / max
    const t0 = performance.now();
    let last = null, stableSince = 0;
    while (performance.now() - t0 < timeoutMs) {
        await sleep(250);
        if (calAbort) throw new CalAbort("stopped");
        if (!live()) throw new CalAbort("no data");
        if (state.get("sh_travel_mode")) throw new CalAbort("travel");
        const r = actualR();
        if (r === null) continue;
        if (last !== null && Math.abs(r - last) < 0.002) { if (!stableSince) stableSince = performance.now(); }
        else stableSince = 0;
        last = r;
        if (stableSince && performance.now() - stableSince > 1500) return r;
    }
    throw new CalAbort("timeout");
}

async function calRun(sign, say) {            // one direction: returns { top, samples: [[x, g], ...] } (shares of top)
    const name = sign > 0 ? "fwd" : "rev";
    const pts = [];
    let prev = 0, top = null;
    for (let k = 1; k <= 60; k++) {
        say(`${name} ${k}…`); wheel(sign);
        const a = sign * (await settle(45000));
        if (a - prev < 0.004) {
            if (k === 1) throw new CalAbort("no effect");       // the wheel did nothing: X4 not in front?
            top = prev;
            break;
        }
        pts.push([prev, a - prev]);
        prev = a;
    }
    if (top === null || pts.length < 2) throw new CalAbort("bad data");
    pts.pop();                                                  // the last step ran into the top: not a full step
    say(`${name} top…`); wheel(-sign);
    const back = sign * (await settle(45000));
    if (top - back < 0.004) throw new CalAbort("bad data");
    pts.push([top, top - back]);
    return { top, samples: pts.map(([x, g]) => [Math.round((x / top) * 10000) / 10000, Math.round((g / top) * 10000) / 10000]) };
}

async function calibrate() {
    if (calibrating) return;
    const btn = document.getElementById("btn-cal");
    const say = (s) => { if (btn) btn.textContent = s; };
    if (!helperOnline || !live()) { say(helperOnline ? "✕ no data" : "✕ helper"); setTimeout(calLabel, 4000); return; }
    calibrating = true;
    calAbort = false;
    clearTimeout(planTimer); planTimer = 0; T = null; zeroWait = null;
    const ship = shipKey();
    let result = "";
    try {
        pressStop(); S = 0; value = 0; render(0);
        say("stop…");
        if (Math.abs(await settle(60000)) > 0.01) throw new CalAbort("no stop");
        const f = await calRun(1, say);
        pressStop();
        say("stop…");
        if (Math.abs(await settle(60000)) > 0.01) throw new CalAbort("no stop");
        const r = await calRun(-1, say);
        if (ship !== shipKey()) throw new CalAbort("ship");
        if (f.top < 0.9) throw new CalAbort("bad data");
        models[ship] = { fwd: f.samples, rev: r.samples, revTop: Math.round((r.top / f.top) * 10000) / 10000, at: Date.now() };
        saveModels();
        loadModel();
        result = `${f.samples.length} / ${r.samples.length}`;
    } catch (e) {
        if (!(e instanceof CalAbort)) throw e;
        result = `✕ ${e.message}`;
    } finally {
        pressStop();
        const now = performance.now();
        zeroWait = { since: now, notBefore: now + 150, stoppedAt: 0 };
        S = 0; T = null; value = 0; render(0);
        calibrating = false;
        calAbort = false;
        say(result || "✕");
        setTimeout(calLabel, 6000);
    }
}

// Value range of the lever in px: the handle centre moves between rangeTop and rangeTop + range
function railRange() {
    const r = rail.getBoundingClientRect();
    const hh = handle.getBoundingClientRect().height || handle.offsetHeight;   // screen px like r (tablet canvas is scaled)
    return { top: r.top + hh / 2, range: Math.max(1, r.height - hh) };
}

// Relative drag: the lever moves with the finger from wherever it was touched (no jump on touch).
// While dragging the game follows in real time, notch by notch; on release the lever settles on the
// speed the game really took.
function onPointerDown(e) {
    if (drag || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    if (calibrating) { calAbort = true; return; }     // touching the lever during CAL stops the CAL
    const { range } = railRange();
    drag = { id: e.pointerId, startY: e.clientY, startV: value, range, raw: value };
    try { thr.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    thr.classList.add("is-dragging");
    feedback();
}

function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    // finger up = more throttle; full lever travel (range px) = 2 units
    drag.raw = clamp(drag.startV - (2 * (e.clientY - drag.startY)) / drag.range, -1, 1);
    const v = quantize(drag.raw);
    if (v === value) return;
    value = v;
    render(value);
    targetFromLever(false);
}

function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    drag = null;
    thr.classList.remove("is-dragging");
    targetFromLever(true);
    if (T === null && !zeroWait) snapLever();
}

// Full ahead / Full back / Stop engines (data-throttle) - Stop itself is pressed by the binder (data-action)
export function throttleButton(v) {
    if (calibrating) { calAbort = true; return; }
    if (v === 0) { stopNow(false); value = 0; render(0); return; }
    setThrottle(v);
}
export function bindThrottleButtons(root) {
    for (const el of root.querySelectorAll("[data-throttle]")) {
        el.addEventListener("click", () => {
            const v = Number(el.dataset.throttle);
            throttleButton(v);
        });
    }
}

// ------------------------------------------------------------------ live speed marker

let spdMarker, spdNum, spdMax;              // initThrottle()

function renderSpeed() {
    const speed = state.get("sh_current_speed");
    const max = state.get("sh_max_speed");
    const has = typeof speed === "number" && Number.isFinite(speed);
    const hasMax = typeof max === "number" && max > 0;
    spdNum.textContent = has ? String(Math.round(speed)) : "-";
    spdMax.textContent = hasMax ? String(Math.round(max)) : "-";
    // same mapping as the lever: +max top, 0 middle, -max bottom; beyond max (boost/travel) pinned + warn colour
    let ratio = has && hasMax ? speed / max : 0;
    // reverse half: same scale as the lever there (-MAX = the measured reverse top speed, not the forward one)
    if (ratio < 0) ratio = ratio / model.revTop;

    const over = Math.abs(ratio) > 1.02;
    ratio = clamp(ratio, -1, 1);
    const p = (1 - ratio) / 2;     // 0 top .. 1 bottom
    spdMarker.style.top = `calc(var(--hh) / 2 + (100% - var(--hh)) * ${p.toFixed(4)})`;
    spdMarker.classList.toggle("is-over", over);
    spdMarker.classList.toggle("is-none", !(has && hasMax));
}

// ------------------------------------------------------------------ scale ticks

function buildTicks() {
    const scale = document.getElementById("thr-scale");
    for (let i = 0; i <= 20; i++) {
        const v = 1 - i / 10;                       // +1 .. -1 in steps of 0.1
        const tick = document.createElement("i");
        tick.className = "thr-tick" + (i === 10 ? " zero" : i % 5 === 0 ? " major" : "");
        const p = i / 20;
        tick.style.top = `calc(var(--hh) / 2 + (100% - var(--hh)) * ${p})`;
        tick.dataset.v = v.toFixed(1);
        scale.appendChild(tick);
    }
}

export const getValue = () => value;

// ------------------------------------------------------------------ start
// Call once, after the lever markup is in the page. opts.feedback: press feedback (drag start, CAL).
export function initThrottle(opts = {}) {
    if (opts.feedback) feedback = opts.feedback;
    thr = document.getElementById("thr");
    rail = document.getElementById("thr-rail");
    handle = document.getElementById("thr-handle");
    fill = document.getElementById("thr-fill");
    valText = document.getElementById("thr-val");
    spdMarker = document.getElementById("spd-marker");
    spdNum = document.getElementById("spd-num");
    spdMax = document.getElementById("spd-max");

    document.getElementById("btn-cal")?.addEventListener("click", () => {
        feedback();
        if (calibrating) calAbort = true;          // a second tap on CAL stops it
        else calibrate();
    });

    thr.addEventListener("pointerdown", onPointerDown);
    thr.addEventListener("pointermove", onPointerMove);
    thr.addEventListener("pointerup", endDrag);
    thr.addEventListener("pointercancel", endDrag);
    thr.addEventListener("lostpointercapture", endDrag);

    window.x4phoneCal = () => ({ ship: shipKey(), model, S, T, trims, zeroWait: !!zeroWait });   // for checking from the console

    state.subscribe("sh_current_speed", renderSpeed);
    state.subscribe("sh_max_speed", renderSpeed);
    setInterval(syncTick, 250);

    buildTicks();
    render(value);
    renderSpeed();
    state.subscribe("sh_class", loadModel);
    loadModel();
    fetch("phone/throttle-models.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).then((j) => { seedModels = j || {}; loadModel(); }).catch(() => {});
}
