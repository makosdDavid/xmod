# X4 Companion map module – public API (v2)

Files: `web/map.js` (the view), `web/mapstyle.js` (pure look/geometry functions + icon cache),
`web/camera.js` (pure camera math), `web/map-strings.js` (texts). Imported unchanged; they also import
`./util.js` and `./icons.js` (keep them next to the map files or alias them).
This API is **stable**: later versions only add things.

## Mount

```js
import { MapView } from "./map.js";
import { createTranslator } from "./map-strings.js";

const map = new MapView(container, {
  S,                 // required: the state store (see "Data")
  bus,               // required: { on(name, fn), emit(name, data) }; optional off(name, fn)
  t: createTranslator("hu"),   // optional, default English (see "Texts")
  // all optional:
  select(sel) {},    // a map click selected { kind: "obj"|"sector", id, from: "map"|"galaxy", obj?, sid? }
                     //   default: S.selected = sel; bus.emit("select", sel)
  watchSector(sid) {},  // the map shows another sector (sid) or the player's again (null): the shell
                        //   asks the server to scan it ({type:"watch", sid}); default: no-op
  sectorName(id), factionName(id), whereText(where),   // default: built-in, via S + translator
  headingOf(yaw),    // yaw -> screen angle; default: mapstyle.headingFromYaw (verified, see below)
  titleEl,           // element whose textContent gets the title ("Map · <sector>")
  toolsEl,           // element that receives the Sector/Galaxy switch + follow selector
  onTitle(text) {},  // called when the title changes (alternative to titleEl)
  settingsKey: "map" // localStorage key x4c.<settingsKey>
});
```

`container` may be **any element** in any window/document (pop-out windows included):

* Legacy dock module: an element containing `.ptitle`, `.ptools`, `.pbody` – the map uses them.
* Anything else: the map appends its own `.x4map-body` (and, without `toolsEl`, a `.x4map-tools`
  overlay bar) to the container. The container should have a size (e.g. flex: 1 / height: 100%);
  the map sets the inline styles it needs to work without any stylesheet (`position: relative` body,
  absolutely positioned canvas).

Sizing: a `ResizeObserver` on the body; 0×0 (hidden, collapsed, not yet laid out) is fine – the map
waits and draws as soon as the element gets a real size. `map.resize()` forces a re-measure.

## Methods

| Method | |
|---|---|
| `setMode("sector" \| "galaxy")`, `toggleMode()` | view mode (also keys/hotkeys via bus) |
| `mode` (property) | current mode |
| `showSector(sid)` | show that sector (null/player's sector = follow the player) |
| `centerOn(objId)` | select-and-focus an object (sector view) |
| `auto()` | back to following the player ship |
| `fit()` | fit the whole sector / galaxy |
| `zoom(f, sx?, sy?)` | f > 1 zooms in (around screen point in manual mode) |
| `currentSid()` | sector id currently shown |
| `resize()` | re-measure the container |
| `setTranslator(t)` | swap the translator at runtime (null = English); re-renders all texts |
| `setStaticMap(json)` | optional: cluster layout source, the `data/static_map.json` export (or the subset `{clusters:[{macro, sectors:[{macro, x, z}]}]}` of clusters that have ≥1 known sector). Only used to place sectors inside their cluster hexagon independent of discovery; nothing undiscovered is drawn from it |
| `overlayRects()` | `{w, h, rects: {info, layersBtn, layers, legend, legendBtn, miniBtn, zoom, follow, back, quick, mini, scale, reserved0…}}` of the visible overlays (container px); `quick` = the quick filter column (v1.4), `reservedN` = the host's `setReserved` rectangles (v1.4.1) |
| `showGuidance()` | v1.3: show the active mission guidance – the target's sector, camera focused on the target (zoom rules unchanged), else the galaxy view; `false` = nothing to show |
| `highlightSectors(ids, opts?)` | v1.4 (phase E): galaxy view frames and outlines the given sectors. `ids`: array of sector ids (strings or numbers; unknown ids are ignored). `opts`: `{ fit?: boolean = true, label?: string }` – `fit` moves and zooms the galaxy camera so that all of them are on screen (it then stays put until the highlight is cleared); `label` is shown in the follow banner (e.g. the faction's name). Switches to the galaxy view (`mapmode` is emitted). Returns the number of sectors highlighted (0 = none known: nothing changes). Cleared by `highlightSectors([])` / `clearHighlight()`, by Esc, by `auto()` and by the next selection (`select` bus event). Emits `maphighlight` (array of highlighted ids, `[]` when cleared). The outline uses the selection colour (`--x4map-select`). |
| `clearHighlight()` | removes the sector highlight (no-op when none) |
| `setInsets({top, right, bottom, left})` | v1.4.1: bands along the container's edges (container px) the map keeps clear - e.g. a host's top bar: `setInsets({ top: 40 + safeTop })`. Every overlay (info, Layers, banner, zoom column, quick filters, legend, mini galaxy, back-to-ship, scale bar) is placed inside them; labels and edge indicators keep out of them. `setInsets(null)` = none. The map adds the class `x4map-insets` to its container (a host's own CSS offsets can step aside with `:not(.x4map-insets)`). The device's `env(safe-area-inset-bottom)` is always added to the bottom band by the map itself |
| `setReserved([{x, y, w, h}, …])` | v1.4.1: areas a host draws its own controls over (container px), e.g. a thumb cluster at the bottom right. Labels and edge indicators avoid them; the scale bar moves left of them, back-to-ship / mini galaxy / its button / the zoom column above them. Listed by `overlayRects()` as `reserved0`, `reserved1`, …; `setReserved([])` clears |
| `setZoomButtons(false \| true \| {show, size})` | v1.4.1: hide / show the map's own zoom column (`.zoombox`), `size` = button size in px (default by container size) |
| `destroy()` | stops the animation loop, disconnects observers, removes window/bus listeners and all DOM the map added. The instance is dead afterwards |

## Bus events

Consumed (`bus.on`): `player`, `scan`, `galaxy`, `property`, `factions`, `status`, `details`, `icons`
(redraw), `theme` (redraw + legend), `select` (sel), `sectorchange`, `alert` (log items with `ic`),
`hotkey` ({action: view_toggle|zoom_in|zoom_out|zoom_fit}), `auto`, `resize`, `hello` (v1.4: bridge version); also the window event
`x4c-layout`. Emitted (`bus.emit`): `mapmode` (mode), `mapsector` (sid), `maphighlight` (ids, v1.4).
If `bus.on` returns a function it is used as the unsubscribe; otherwise `bus.off(name, fn)` if present;
otherwise the handlers become no-ops after `destroy()`.

## Data (`S`)

The map only reads `S`; the shell fills it from the server messages (see `app.js apply()`):

| Field | From message | Shape |
|---|---|---|
| `S.player`, `S.prevPlayer` | `player` | `{sector:{id,name}, object:{id,x,z,yaw,class,ic,rr,hull,shield,name}, target, guidance, where}` |
| `S.player.gd` (v1.3) | `player` | mission guidance: `{k:"mission"\|"course", mid, n, ob, off?, rq?, th?, cut?, tn?, r:[{s,x,z,id,k:"g"\|"he"\|"hx"}], t:{id,s,x,z,n,c,in:{id,n,c},nk}}` – the game's route (MD get_global_path); read it with `guidanceModel()` (mapstyle.js) |
| `S.liveGalaxy` | `init.galaxy`, `galaxy.clusters` | raw known clusters `[{id,name,macro,x,z,sectors:[{id,name,macro,owner,x,z,res}]}]` |
| `S.sectors`, `S.clusters`, `S.links`, `S.stubs`, `S.gatesBySector` | derived | build them with `galaxyIndex()` from `mapstyle.js` (same as `app.js rebuildGalaxy/rebuildLinks`) |
| `S.scans` | `init.sectors`, `sector` | `{ [sid]: {objs:[…], n, hidden} }` |
| `S.property` | `property` | `Map(id -> entry)` |
| `S.details` | `details` | `{ [id]: {orders:[{pt:{s,x,z}, n, d}]} }` |
| `S.theme` | `theme` | `{holo:{playercolor:{r,g,b},…}, ui:{…}, sim?}` |
| `S.factions` | `factions` | `{ [id]: {n, col:{r,g,b}} }` |
| `S.selected` | shell | `{kind, id}` or null |
| `S.status`, `S.wsOpen` | `status` | `S.status.game === "live"` enables the 60 s auto-return |

```js
import { galaxyIndex } from "./mapstyle.js";
Object.assign(S, galaxyIndex(S.liveGalaxy, S.gates, S.scans, S.hwlinks));  // -> sectors, clusters, links, stubs, gatesBySector, sectorByMacro
bus.emit("galaxy");
```

Icons: call `setIconIndex(names, onLoaded)` from `mapstyle.js` once with the keys of
`GET /icons/index.json` (`onLoaded` → `bus.emit("icons")`); textures load from `/icons/<name>.png`.
Without it the map draws vector fallbacks.

## Texts

`t(key, params)` returns the string; params are `{name}` placeholders. Keys are `map.*`, the full list
with English and Hungarian is `map-strings.js` (`export const STRINGS = { en, hu }`,
`createTranslator(lang)`, `MAP_KEYS`). A custom `t` that returns `undefined`/`null`/the key itself
falls back to English. Number/distance formatting uses `t("map.locale")` (e.g. `en-US`, `hu-HU`).

## Settings (localStorage `x4c.map`, unchanged from v1.1, not migrated)

`labels` auto|all|off, `npc`, `grid`, `mini`, `radar`, `lines`, `hull`, `factioncol`, `rotate`
(default false, layer "Ship heading"), `iconscale`, `mode`, `ret` (ship follow: seconds until the camera
returns to the ship after a manual move, 0 = manual, camera stays put; default 8), `legend`.
v1.4: `qf_station`, `qf_ship`, `qf_deploy`, `qf_own`, `qf_hostile`, `qf_other` (quick filters, default true), `visitors`
("Highlight visitors", default false).
A **manual** camera (`ret` 0) is also stored in `x4c.map.cam` and restored by a new instance (reload,
pop-out window).

## Camera rules

The camera only moves on the user's request (pan, zoom, fit, back-to-ship, "show on map", hotkeys) or by
the chosen follow mode. In manual mode nothing moves it: data snapshots, resize, the player's sector
change, static map arrival, view switch, a watched sector's 60 s auto-return are all ignored.

## Layout inside the container (responsive)

`overlayModes(w, h)` (`mapstyle.js`, pure) decides from the container size: `full` (≥1000×600, v1.1 look),
`medium` (≥640×400: one-line info pill, small mini galaxy, legend + back-to-ship as round buttons),
`small` (mini galaxy on demand, 30 px zoom buttons). Layers list / legend / compact mini galaxy are
popovers placed so that no overlay overlaps another or leaves the container; `map.overlayRects()`
returns their rectangles (tests use it).

## Drawing rules (summary)

* Sector view draw order (bottom → top): radar, grid, lines, misc objects, NPC ships, own ships, gates,
  stations, labels, the player marker. Hit-testing walks the same list top → bottom (topmost wins).
* Jump gate / accelerator / superhighway names (= destination sector) are shown at every zoom level
  (also with "Names: never"), with a dark backplate, placed around the icon so they do not stack.
* Abandoned ships (`isOwnerlessShip` in `mapstyle.js`: ship class + owner `ownerless`, not wrecks /
  own / property entries) get a dashed chartreuse ring (`OWNERLESS_COLOR`, slow pulse, still with
  `prefers-reduced-motion`), an "abandoned" badge and an always-shown name; drawn above ordinary ships,
  below gates / stations / the player. Layer `ownerless` (default on); the info box counts them.
* Sector border: a flat-top hexagon in the owner's colour (player: `playercolor`, unowned: grey) with an
  inner glow, black outside. **Approximation** (the UI Lua has no sector extent): centred on the sector
  origin, apothem = everything known (objects, own radar circles) × 1.06, min 60 km
  (`sectorHexApothem`); it only grows, eases in, holds while dragging; "fit" frames it.
* Names (v1.2): always for gates / accelerators / superhighways, abandoned ships and the selected /
  targeted / hovered object (never overlapping each other or route labels: free spot → stepped →
  abbreviated → leader line). "When zoomed in" = density based: own property, mission targets, stations,
  ships, others (nearest to the centre first) get a name where it overlaps no other name or icon.
  "Always" = every object; "never" = only the always-on names.
* Labels (v1.3.2, B3 / B7): ONE collision system for every canvas label - object names, the player's
  label, "abandoned" badges, route / order / distance labels, edge indicators, galaxy sector names
  (`LabelField` in `mapstyle.js`, `placeLabels` in `map.js`). Placement order = priority (`LABEL_PRI`):
  player, edge indicators, selected / targeted / hovered, mission target + guidance, gates, abandoned
  ships, own property, stations, ships, others. A label is drawn only where its box lies fully inside
  the canvas (near an edge it flips to the inside), touches no overlay (the `overlayRects()` rectangles),
  no label placed before it and no icon of a more important object; otherwise it is dropped (the object
  stays, the name shows on hover). So "Names: always" now means "wherever a name fits" - it searches
  wider than "when zoomed in" (stepped, abbreviated, leader line) but never stacks names.
  `map.lastLabels` = the labels of the last frame (`{text, full, box:[x0,y0,x1,y1], kind, pri, id}`;
  kind `obj` / `player` / `badge` / `route` / `line` / `edge` / `sector` / `count` / `stub`),
  `map.lastDropped` their dropped count.
* Continuous motion (v1.4, phase E): ships and the player's ship glide between snapshots instead of
  jumping. `MotionTracker` (`mapstyle.js`, pure): the velocity is measured from the last two snapshots
  (arrival times; seeded from `speed` + `yaw` where a first snapshot has them - the player message), the
  drawn position is the last snapshot carried along it for at most 1.5 snapshot intervals plus the
  difference to what was drawn when the snapshot arrived, faded out (ease-out, <= 400 ms) - so nothing
  jumps when a snapshot disagrees. Headings turn the shortest way (120 ms). Not carried across: an object
  that left the scan (sector change, docked), the player's sector change / docking / ship change (new
  track), a displacement faster than 30 km/s (teleport). Fed on the bus events `scan` (one group per
  sector) and `player`; hosts need nothing new. Everything drawn uses the drawn position: icons, labels,
  brackets, radar circles, the guidance line's start, order / target lines, the follow camera. Paused or
  not-live game (`S.status.game !== "live"`): nothing moves. `prefers-reduced-motion` (or
  `map.reduceMotion = true`): the snapshot positions themselves, no glide, no pulses, no fades. Objects
  far off screen are not interpolated. The map draws every animation frame only while something moves
  or animates. `map.frameMs` = smoothed cost of a drawn frame.
* Events on the map (v1.4): own property under attack - a ring in the game's `hostilecolor` that pulses
  once a second plus the game's `mapob_alert` icon; off screen an edge indicator in that colour
  ("Under attack: name · distance", click = go there + select); in the galaxy view the object's sector is
  ringed (edge indicator when off screen). Sources: the bus event `alert` (log items with the object
  `ic`; bridge 1.40 adds the sector `is`) - 20 s per alert - and, bridge 1.40, `S.player.ua`
  (`[{id, s, t}]`, what the game reported under attack in the last 120 game seconds) for as long as it is
  listed. Selecting the object acknowledges it. A new discovery - a gate / station that appears in a
  sector's scan after its first scan, a sector the galaxy data did not have before - gets ONE ring that
  fades in 1.4 s (and its name). `map.alerts`, `map.lastAlerts`, `map.lastFresh` expose the state.
* Selection emphasis (v1.4): with an object of the shown sector selected, everything else is drawn at
  32 % (the game's `holomap_lowlight` is grey_64 = 25 %; 160 ms fade); the selected object, what its
  orders point at, mission targets, alerted objects and the player stay lit. Esc (inside the map; the
  shell's own Esc does the same) or a click on empty space clears the selection.
* Quick filter column (v1.4): six square buttons at the left edge between the info box and the mini
  galaxy - kinds: Stations / Ships / Deployables (the tabs of the game map's object list,
  menu_map.lua:1134-1137), relations: Own / Enemies / Others. An object is drawn when its kind AND its
  relation are on (gates, the selected object, mission targets and alerted objects always). Click =
  toggle, Shift- or Alt-click = only this one of its group (again = all). Persisted (`qf_*` settings).
  The column is in `overlayRects()` (`quick`) and therefore in the label collision field; when the
  container is too low for it (or a popover lies over it) the same six filters are chips in the Layers
  popover. Icons: map / ship icons of the exported set (the game's `mapst_ol_*` tab icons are not
  exported). Sector view only.
* Bridge 1.40 flags (consumed behind presence checks, `S.hello.ver >= 140`): `mt` without `mta` = target
  of a mission that is not the active one -> `holomap_inactivemissiontarget` (theme, else amber_dark
  179/134/0); `vis` = visitor -> the game's visitor colour, only with the Layers chip "Highlight visitors"
  on (the game's own filter, default off; the chip is offered from bridge 1.40 on); `nl` = name not
  unlocked -> the label in `text_inactive` (#808080). An abandoned ship's ICON has the game's
  `faction_ownerless` colour (grey 192, or the factions message's colour); the dashed ring and the badge
  stay chartreuse on purpose (the user wants them to stand out).
* Edge indicators (B7): the route's end in the shown sector (next-hop gate or target) and the selected
  object, when off screen, get an arrow at the canvas border on the ray from the map centre, with
  "name · distance"; in the galaxy view the guidance target's sector and the selected sector likewise.
  Hover = tooltip, click = the camera centres it (focus camera for an object / the guidance target, else
  the manual camera moved there) - the zoom is never changed. `map.edgeHits` lists them
  (`{key: "gd"|"sel", arrow, label, text, go()}`); `lastGuidance.edge` / `.labelBox` tell which form the
  route label took.
* Follow banner and info line (B7) size to their content and are never cut mid-word: the one-line info
  pill may use the row up to the Layers button and drops whole parts, least important first (objects not
  visible, ownerless, ship counts, owner, hostile); the banner takes its longest variant that fits the gap
  beside it (centred on the map where possible), else a shorter variant (without the pilot / sector /
  countdown part), else its own row below; only if even that is too narrow the text wraps.
* v1.2 bridge extras ride along with the player's sector scan as pseudo objects `x4c_sectorinfo`
  (MD `coresize` / `coreposition` / `iscontested`) and `x4c_resarea` (`{w, cell, pts:[x_km, z_km, amount…]}`):
  hosts call `takeSectorExtras(S, scan)` (mapstyle.js) before storing a scan; it fills `S.sectorInfo` /
  `S.resources`. Hotfix 1.31: `coresize` / `coreposition` is NOT the frame the game draws (live data had
  objects up to 200 km outside it), so the border is always the origin-centred approximation around every
  object, the player, own radar circles and the resource cells; only `contested` (dashed) is used.
  Resource areas are drawn under everything (layer `resources`, default on).
* Ship icons rotate only with the "Ship heading" layer (`headingOf`, default `headingFromYaw`: yaw in
  radians, clockwise from north/+z; verified against live movement, see `tests/test_mapstyle.mjs`).
* Mission guidance (v1.3, layer `lines` "Routes and orders"): the route the game's path finder returned
  (bridge `player.gd`), from the player's drawn position (every frame) through this sector's route points
  (local highway entry / exit, the next hop's gate) to the target or the next hop; solid, 2 px,
  `missioncolor`, above resource areas / highways, below the icons; diamond marker at the target; label
  "objective · N km" or "→ next · target sector, N jumps"; hover = tooltip, click on the marker = select the
  target. Galaxy view and mini galaxy: the same route through each hop's gate positions, target sector
  outlined. Old bridge (only `player.guidance`): a straight line only to a target in the player's own sector,
  never a guessed route. Pure helpers: `guidanceModel(S)`, `guidanceRuns(model, sid, from)`, `normaliseRoute(pts)` (mapstyle.js; every route point once, in order - the 1.30 bridge repeated gate ends and highway pairs).
* Galaxy view: one flat-top hexagon per cluster (radius = the cluster grid edge, 1e7 m) with an
  owner-coloured outline; sectors: 1 → fills it, 2–3 → half-radius hexagons whose outer vertex is a
  cluster vertex (corners nobody occupies stay black), 4–7 → third-radius hex flower. `clusterLayout()`
  assigns the slots from the sectors' real offsets (relative to their centroid), see
  `tests/test_galaxy_layout.mjs`. Without `setStaticMap()` the slots come from the *known* sectors
  only (a lone known sector of a multi-sector cluster then fills the hexagon until its siblings are
  discovered); with it they are independent of discovery.
* A sector the galaxy message has not reported yet (just entered/discovered) is shown at once from
  `S.player.sector` + the scan's gates (position estimated, dashed), refined when the data arrives.

## Pop-out / hosting notes

v1.1 pop-out was blank because `body.single #nav {display:none}` let `#work` auto-place into the 2nd
(`auto`) row of `body {grid-template-rows: auto auto 1fr}`; with only absolutely positioned children it
collapsed to 0 px. A host must give the map container a real height (e.g. flex: 1 / explicit grid row).
The map itself treats width-without-height as "not laid out" and draws as soon as both are > 0.

CSS classes used (cosmetic, all optional): `mapbody mapcanvas dragging mapinfo mi-title layerbox layers
layers-btn chip on maplegend2 lgtitle lgrid lgi swatch radar zoombox zbtn followbadge backbtn maptip
segs seg x4map-body x4map-tools muted dot`.

## Look (optional, additive)

A host can adapt the parts the map draws on its canvas to its own look with CSS custom properties on
the container or an ancestor (read once, when the map is built; without them the defaults apply):

| Property | Default | |
|---|---|---|
| `--x4map-font` | `"Segoe UI", "Inter", system-ui, sans-serif` | font stack of the canvas labels; a web font is awaited (`document.fonts.load`) and the map redraws when it arrives |
| `--x4map-mini-fill` | `rgba(6,12,24,0.86)` | mini galaxy frame fill |
| `--x4map-mini-stroke` | `rgba(120,170,230,0.25)` | mini galaxy frame outline |
| `--x4map-mini-radius` | `8` | mini galaxy frame corner radius (px) |
| `--x4map-label-bg` | `rgba(2,6,14,0.7)` | backplate of route labels and edge indicators |
| `--x4map-select` | `#ffffff` | selection brackets and the selected object's edge indicator |

They change only this chrome; the map's content colours (holomap colours, icons, owners, guidance,
resources, highways) are never taken from CSS.

Colours (additive helpers in `mapstyle.js`): map icons use `objColor()` (the legend rule, neutral =
`friendcolor`); object LIST text uses `listColorKey()` / `listColor()` – the game's list rule
(menu_map.lua:7317-7364): mission target → `missioncolor`, own → `playercolor` (the ship you are in →
`currentplayershipcolor`), hostile → `hostilecolor`, enemy → `enemycolor`, everything else `TEXT_NORMAL`
(white). Values come from the theme message (GetHoloMapColors); `FALLBACK_HOLO` holds the same values
from colors.xml (`holomap_*`) until it arrives.
