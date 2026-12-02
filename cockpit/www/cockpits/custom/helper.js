// The PC helper (tools\x4cockpit_helper: layouts, beep, throttle wheel) answers on port 8790 of the host that serves
// the page. The one place its URL is built for the ES modules (ckshell.js, admin.js through ckshell.js,
// phone/throttle.js); custom.js is a classic script (loaded by layout.json script_init) and repeats the same expression.
export const HELPER = `${location.protocol === "https:" ? "https:" : "http:"}//${location.hostname}:8790`;
