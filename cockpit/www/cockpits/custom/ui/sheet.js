// Confirm sheet (styles: assets/ui/x4kit.css .x4-sheet*): the X4-styled replacement of window.confirm() for the few
// actions that need one (Defaults, discard changes). Modal: a dimmed backdrop, the sheet at the bottom on narrow
// screens and centred otherwise; the focus starts on Cancel (the safe answer) and stays in the sheet (Tab cycles);
// Esc / a press on the backdrop = Cancel. The confirming button says what it does (and is .x4-btn--danger when it
// throws work away).
//
// confirmSheet({ title, text, confirm, danger, cancel = "Cancel" }) -> Promise<boolean>

export function confirmSheet(o) {
    return new Promise((resolve) => {
        const opener = document.activeElement;
        const back = document.createElement("div");
        back.className = "x4-sheet-back";
        const sh = document.createElement("div");
        sh.className = "x4-sheet";
        sh.setAttribute("role", "alertdialog");
        sh.setAttribute("aria-modal", "true");
        const id = `x4sheet${Date.now()}`;
        sh.setAttribute("aria-labelledby", `${id}t`);
        const title = document.createElement("div");
        title.className = "x4-sheet-title";
        title.id = `${id}t`;
        title.textContent = o.title;
        sh.append(title);
        if (o.text) {
            const p = document.createElement("p");
            p.className = "x4-sheet-text";
            p.id = `${id}d`;
            p.textContent = o.text;
            sh.setAttribute("aria-describedby", p.id);
            sh.append(p);
        }
        const row = document.createElement("div");
        row.className = "x4-sheet-btns";
        const no = document.createElement("button");
        no.type = "button";
        no.className = "x4-btn x4-btn--lg";
        no.textContent = o.cancel || "Cancel";
        const yes = document.createElement("button");
        yes.type = "button";
        yes.className = "x4-btn x4-btn--lg" + (o.danger ? " x4-btn--danger" : " x4-btn--primary");
        yes.textContent = o.confirm;
        row.append(no, yes);
        sh.append(row);
        back.append(sh);
        document.body.append(back);
        no.focus();

        function done(v) {
            document.removeEventListener("keydown", onKey, true);
            back.remove();
            if (opener?.isConnected) opener.focus({ preventScroll: true });
            resolve(v);
        }
        function onKey(e) {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
            else if (e.key === "Tab") {
                e.preventDefault();
                (document.activeElement === no ? yes : no).focus();
            } else if (e.key === "Enter" || e.key === " ") e.stopPropagation();       // the focused button handles it
        }
        document.addEventListener("keydown", onKey, true);
        back.addEventListener("pointerdown", (e) => { if (e.target === back) { e.preventDefault(); done(false); } });
        no.addEventListener("click", () => done(false));
        yes.addEventListener("click", () => done(true));
    });
}
