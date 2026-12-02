# Layout editor refactor plan (2026-12-02)

User decisions (2026-12-02): extend our own drag engine (no library) · own inline-SVG icon set · delete at once with an
Undo toast (confirm sheet only for Defaults and Discard) · editor first (WP1–WP6), play surfaces (WP7) in a later pass ·
panel pages via a page tray + drag · phone editor palette as a bottom sheet.

Order: WP1 → WP6 → WP2 → WP3 → WP4 → WP5 → (later) WP7.

## Locked (never change)
- Every colour value / rule from `assets/fonts/x4ui.css` (the game's colors.xml): flat black surfaces, square game buttons
  `#003c66` fill + 2px `rgba(0,105,179,.63)` border, `#0095ff` hover/focus, `#202020` pressed, grey inactive, 3px title
  lines, X4UI/Titillium mixed case, `#4db5ff` 2px selection outline with glow.
- The engine canvas (`core/engine/*`, the telemetry mod's files) and the generated `layout.json` format.
- Tap-to-place stays as the accessible alternative to dragging.
- No build step, plain ES modules, everything vendored locally, no CDN, old iPad Safari safe CSS (no color-mix(),
  guard `:has()`), permissive licences only, English UI text.

## Findings (file:line as of commit 5d3e5e1)
HIGH
1. Panel pages edited with arrows, a native select and a glyph reset: `editor.js:776-826`, `editor.css:279-293`.
2. Drag exists but is invisible: tiles are bare `div[data-k]` (`editor.js:225`, `548`), `HOLD_MS=250` (`:34`), only a
   sentence explains it (`:485-487`).
3. Not everything drags: phone page tabs (`editor.js:857-895`), panel pages; groups have grip AND ▲▼ (`:638-645`);
   list drops only show an insertion line for groups (`editor.css:227,237`).
4. Native dialogs: `window.confirm()` at `editor.js:454`, `:848`, `:1117`, `admin.js:63`.
5. Status line truncates (`editor.css:35-39`); only the phone variant has a toast-like overlay (`:364-374`).
6. Unicode glyphs as icons (◀ ▶ ✕ ↺ ▲ ▼ ⋮⋮ ⇔ ½ ✓ • +): `editor.js:141, 504, 585, 623, 638-640, 711, 743, 756, 780,
   785-787, 812, 869, 1168`; `editor.css:163, 338`. Not in the X4UI font's unicode-range. Existing SVG convention:
   `layoutgen.js:121 ICO()` (24 grid, stroke 2, square caps, miter joins); `phone.html:28` uses round caps (inconsistent).
7. Keyboard / screen reader: tiles, slots are non-focusable divs (`editor.js:225, 548, 565, 574`), grip has role=button
   without tabindex (`:621`), no designed `:focus-visible`, every `commit()` → full `render()` (`:1097-1107`) loses focus.
MED
8. ~13 button styles: `.cked-btn/.cked-seg/.cked-chip` (`editor.css:46-68`), `.cked-ptab` (`:307-315`), `.cked-wbtn`
   (`:341-349`), `.cked-grip` (`:239`), `.cked-tile` (`:138`), `.cked-pill` (`:527-548`), `.ckpv-pg` (`:439`),
   `.adm-dev/.adm-link` (`admin.css:162-185`), `.ck-max`, `.ckthr-btn/.ckthr-calbtn` (`ckmodules.css:117,165`), `.pb`
   (`phone.css:322`, `ckmodules.css:222`), `.st-cal/.st-fs` (`phone.css:223`). Radius 0 vs 2px; borders 1/2/3px.
9. Hard-coded values: danger `#ff6b6b` (`editor.css:40,64,130,276`, `admin.css:176,188`; 4.12:1 on button bg),
   `#020305/#050608` backgrounds, repeated `rgba(77,181,255,…)` tints.
10. Touch targets: `.cked-pchip .cked-mini` 26×28, `.cked-wbtn` 26×22 inside the tile, `.cked-chip` 28 high; 44 px
    minimum under `@media (pointer:coarse)` belongs in the shared kit.
11. Sticky hover on iPad: `.cked-tile:hover` (`editor.css:161`), `.cked-wbtn:hover` (`:348`), `.adm-*` not in
    `@media (hover:hover)`.
12. Walls of text in the editor: `editor.js:698-700, 737, 707, 824, 672, 733`; four layers of chrome per column.
13. Header: five equal text buttons (`editor.js:91-97`), no Redo, "Save •" glyph (`:141`).
14. Phone page controls: numeric tabs, segmented lever, native panel select (`editor.js:876-892`).
15. Admin not responsive: `admin.css:145 body{min-width:900px}`; raw `savedAt` string (`admin.js:66`); tabs without
    arrow keys (`admin.js:70-84`).
16. Duplicates: 2-column list flow ×5 (`layoutgen.js:87 listRows`, `:336 thrcolGridHtml`, `phone.js:97 renderGrid`,
    `editor.js:571-614 cellsGrid`, `editor.js:1004 previewGrid`); button markup ×2 (`phone.js:50`, `layoutgen.js:314`);
    lever markup ×2 (`phone.html:33-53`, `layoutgen.js:398`); lever/button CSS ×2 (`phone.css:44-172,322-379`,
    `ckmodules.css:11-104,222-274`); tablet save ×2 (`ckapp.js saveTablet`, `ckshell.js saveLayout`); HELPER URL ×3
    (`ckshell.js:12`, `throttle.js:19`, `custom.js:26`); preview geometry re-typed (`editor.js:36-39` vs
    `layoutgen.js:43-48`).
17. `editor.js` is one 1354-line closure (model rules 278-362, render, admin preview 897-1094, drag 1146-1341).
LOW
18. Inline `onclick` strings in generated HTML (`layoutgen.js:294, 306`).
19. Dead CSS: `ckmodules.css:276-283`, first-pass rules in `cockpit.css`, `phone.css:247-249`, `editor.css:22-23`.
20. `:has()` without guard at `editor.css:252` (`cockpit.css:290` guards correctly).
21. Undo cap bug: `editor.js:654` pushes without `UNDO_MAX` (`:632` applies it).
22. White on hover fill `#0095ff` is 3.11:1 — game look, keep, but no small text on it in new components.
23. Never add `user-scalable=no` to admin.html.

## Work packages
WP1 — Shared X4 UI kit: `assets/ui/x4kit.css` (`.x4-btn` + variants default/selected/danger/icon/ghost, `.x4-seg`,
  `.x4-chip`, `.x4-field`, `.x4-tile`, focus/hover/disabled/drag states, pointer:coarse 44 px), `assets/ui/icons.js`
  (~20 icons in the ICO style: grip, close, undo, redo, more, info, plus, start-page, swap, width-full, width-half,
  trash, reset, lever, panel, check, chevrons), new tokens in x4ui.css (danger text, page bg, azure tints); restyle
  editor.css and admin.css onto the kit. Visual only.
WP6 — Code structure, no visual change: split editor.js into `editor/model.js` (pure place/swap/move/remove),
  `editor/cards.js`, `editor/preview.js`, `editor/palette.js`, `ui/dnd.js`; keyed partial re-render (focus and scroll
  survive); one `listFlow()` in layoutgen.js for phone.js, thrcolGridHtml, listRows, editor; one button-markup builder;
  lever markup + CSS shared (`throttle.css`); `saveTablet` → `saveLayout`; one HELPER constant; preview geometry
  imported; inline onclick → delegated listeners; dead CSS removed; undo-cap bug fixed. Safety net: a Node golden test —
  `buildTabletLayout(config, catalog, layout.json)` before/after byte-identical for the default and the saved configs.
WP2 — Drag and drop engine `cockpits/custom/ui/dnd.js` (extend the existing pointer engine): grab handles, lift,
  live gap (FLIP, reduced-motion aware), drop-target highlight, settle, remove zone, haptic tick, Esc, keyboard drag
  with announcements. Two drop models: cell/slot (tablet 2×4, throttle grid, admin preview) and list-insert (panel-page
  chips, phone page tabs, group cards, phone lists). Draggable: palette → any slot; buttons between
  cells/blocks/groups/pages/throttle grid; group cards (reorder + other block; remove ▲▼); panel-page chips within and
  across columns + tray → column; phone page tabs (reorder; drop a button on a tab = move to that page).
WP3 — Overlays and feedback: `ui/toast.js` (stack, aria-live, action Undo/Retry, errors stay), `ui/menu.js` (popover
  menu replacing native selects and mini glyph buttons), `ui/sheet.js` (confirm sheet for Defaults / Discard only);
  Save shows Saving… → Saved on the button.
WP4 — Panel pages around drag: a "Pages" tray (13 pages, in-use ones show their column), each column's strip in order,
  first = "Start" badge; drop from another column = move (one panel only); full column (6) refuses with a reason;
  chip tap menu: Make start page / Move to Left|Centre|Right / Remove; "Restore default pages" in the column overflow.
WP5 — Editor IA and responsiveness: header = Undo/Redo icons, Save primary with unsaved dot, overflow (Revert,
  Defaults, Hide, Cockpit/Map-only); compact column header, notes behind an info popover, capacity meter; phone
  on-device editor: palette bottom sheet, page chips with popover; admin: no min-width, preview collapses, tabs with
  arrow keys, local time format.
WP7 (later pass, game running) — play surfaces onto the kit: `.pb`, CAL, full screen, Edit pill, focus-visible, one
  SVG icon style.

## Working rules for this refactor
- Work ONLY in the staging copy `D:\X4-staging\www` (served at http://localhost:8091, no game connection there);
  the live server `D:\X4Telemetry_Server\www` is deployed by the coordinator after review.
- The PC helper on :8790 is live: stub every PUT /layout and /wheel /beep /throttle /lever call in tests.
- `phone/throttle.js` carries another session's diagnostic `reportLever()` — keep it byte-identical unless a WP needs
  the HELPER constant change; then change only that line.

## Added 2026-12-02: phone landscape layout (user approved; build after WP1 + WP6)
Today the phone page is portrait only (manifest orientation portrait, screen.orientation.lock in phone.js, #rotate-hint
covers the page in landscape). Build a real landscape layout:
- lever stays on the left, full height, narrower;
- buttons in 4 columns instead of 2 (a wide item spans 2 columns); same pages, same swipe, same saved layout (no
  separate landscape config);
- a page with a panel: panel beside the buttons instead of above them;
- remove the portrait lock and the rotate hint (manifest orientation "any");
- editor on a landscape phone: palette at the side instead of below.
