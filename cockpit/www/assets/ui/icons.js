// Shared line icons of the X4 UI kit (assets/ui/x4kit.css). One style for every icon: 24 x 24 grid, stroke 2,
// square caps, miter joins, stroke = currentColor (the same convention as layoutgen.js ICO() and the hand-made
// layout.json icons). A zero-length segment ("h.01") draws a 2 x 2 square dot. Filled icons (fill: true: grip, more,
// dot) are solid square marks in currentColor - dots of a 2 px stroke vanish at small sizes. Icons are inline SVG:
// no font glyphs (the X4UI font has no arrows / symbols).
//
//   icon(name, { cls, label })  -> an <svg> element (aria-hidden unless a label is given)
//   iconHtml(name, { cls })      -> the same as markup (for generated HTML)
//   ICONS                        -> { name: { d, fill? } }
// An unknown name throws (a missing icon is a bug, not a blank button).

export const ICONS = {
    grip: { d: "M7.5 4.5h3v3h-3zM13.5 4.5h3v3h-3zM7.5 10.5h3v3h-3zM13.5 10.5h3v3h-3zM7.5 16.5h3v3h-3zM13.5 16.5h3v3h-3z", fill: true },
    close: { d: "M6 6l12 12M18 6L6 18" },
    undo: { d: "M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-4" },
    redo: { d: "M15 14l5-5-5-5M20 9H9a5 5 0 000 10h4" },
    more: { d: "M10.5 3.5h3v3h-3zM10.5 10.5h3v3h-3zM10.5 17.5h3v3h-3z", fill: true },
    info: { d: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7h.01" },
    plus: { d: "M12 5v14M5 12h14" },
    "start-page": { d: "M6 21V4h11l-2.5 4L17 12H6" },
    swap: { d: "M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7" },
    "width-full": { d: "M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" },
    "width-half": { d: "M2 12h7M6 8l4 4-4 4M22 12h-7M18 8l-4 4 4 4" },
    trash: { d: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" },
    reset: { d: "M4 4v5h5M5 15a8 8 0 102.3-8.7L4 9" },
    lever: { d: "M12 3v18M7 10h10v4H7z" },
    panel: { d: "M3 4h18v13H3zM8 21h8M12 17v4" },
    check: { d: "M5 12l5 5L20 7" },
    "chevron-up": { d: "M6 15l6-6 6 6" },
    "chevron-down": { d: "M6 9l6 6 6-6" },
    "chevron-left": { d: "M15 6l-6 6 6 6" },
    "chevron-right": { d: "M9 6l6 6-6 6" },
    dot: { d: "M9 9h6v6H9z", fill: true },
    // back to the last saved state: a counter-clockwise arrow round a clock hand
    revert: { d: "M3 4v5h5M4.2 9A8 8 0 1112 20M12 8v4l3 2" },
    // hide (the editor): a closed eye
    hide: { d: "M3 10c2.5 3 5.5 4.5 9 4.5s6.5-1.5 9-4.5M7 13.5L5 17M12 14.5V18M17 13.5l2 3.5" },
};

const SVG_NS = "http://www.w3.org/2000/svg";

function spec(name) {
    const s = ICONS[name];
    if (!s) throw new Error(`icons.js: no icon "${name}"`);
    return s;
}

export function icon(name, opts = {}) {
    const s = spec(name);
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", `x4-ico${opts.cls ? ` ${opts.cls}` : ""}`);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", s.fill ? "currentColor" : "none");
    svg.setAttribute("stroke", s.fill ? "none" : "currentColor");
    if (!s.fill) {
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "square");
        svg.setAttribute("stroke-linejoin", "miter");
    }
    if (opts.label) {
        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", opts.label);
    } else svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", s.d);
    svg.appendChild(p);
    return svg;
}

export function iconHtml(name, opts = {}) {
    const s = spec(name);
    const paint = s.fill ? "fill='currentColor' stroke='none'"
        : "fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='square' stroke-linejoin='miter'";
    return `<svg class='x4-ico${opts.cls ? ` ${opts.cls}` : ""}' viewBox='0 0 24 24' ${paint} aria-hidden='true' focusable='false'><path d='${s.d}'/></svg>`;
}
