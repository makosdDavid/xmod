# x4telemetry custom cockpit (master copy)

Live copy: D:\X4Telemetry_Server\www\cockpits\custom\
Tablet URL: http://192.168.1.67:8080/?cockpit=custom&style=ven

A server update replaces the www folder. After updating, copy cockpits\custom back into
D:\X4Telemetry_Server\www\cockpits\ (no server restart needed, just reload the page).

## Key bindings added for this cockpit (2026-11-22, profile 6144 inputmap.xml)
Backup of the original: D:\X4-backups\2026-11-22\inputmap-6144-before-cockpit-keys.xml
Ctrl+J next primary group, Ctrl+U prev primary group, Ctrl+L next secondary group, Ctrl+O prev secondary group,
Ctrl+R turret arming, Ctrl+B drone launching, Ctrl+N repeat military deployment, Ctrl+I repeat civilian deployment,
Ctrl+K deploy mine, Ctrl+P deploy laser tower, Ctrl+G deploy nav beacon.

## Home-screen icon opens the custom cockpit
www\manifest.json "start_url" changed from "./" to "./?cockpit=custom&style=ven" (iOS uses the manifest start_url
for Add to Home Screen, not the current address). After a server update copy manifest.json back too.
Original: manifest.original.json.

## X4 game-UI look (2026-11-23)
Shared font + colours: assets\fonts\ (x4ui.css, Titillium Web OFL). After a server update also copy assets\fonts back into www\assets\fonts.

## Customizing the button layout (2026-11-23, editor reworked the same day)
Two places, same editor (cockpits\custom\editor.js):
- ADMIN PAGE in a desktop browser: http://127.0.0.1:8080/admin.html (from another PC: http://192.168.1.67:8080/admin.html).
  Device tabs Tablet / Phone (admin.html?device=tablet|phone), a live preview of that device at its real proportions
  (the preview's cells are tap / drop targets too; the tablet preview's 1 2 3 buttons show a block's other groups),
  the full catalog palette with search + category filter, Save = stored for every tablet / every phone. Device
  profiles: admin\admin.js PROFILES (another named profile also needs its id in helper.py Layouts.DEVICES).
- ON THE DEVICE: while NO save is loaded (game closed, main menu, loading) the tablet cockpit and the phone page show
  the editor; while playing the layout is fixed.
How to edit (touch and mouse alike):
- Tap a button (palette or layout) = select it (outline + the bar under the header says what to do). Then tap an
  empty cell = it goes there; tap another placed button = the two SWAP (a palette button replaces it); tap a group's
  free area = first free cell. Tap it again / Cancel / Esc = nothing selected. Bar: Remove, on the phone Full width.
- Drag: mouse at once; finger: HOLD ~0.25 s, then drag (a plain swipe scrolls). Drop on a button = swap, on an
  empty cell = move, on the palette = remove. The list scrolls when the finger nears its edge.
- Tablet groups are a fixed 2 x 4 grid: an emptied cell stays empty (saved as "spacer"). Phone groups are a list
  in 2 columns.
- Groups: tap one grip (dots + number), then another = swap; drag a grip = reorder; up/down arrows; rename inline;
  "+ Group"; x (asks if the group has buttons).
- Undo (40 steps, Ctrl+Z), Revert (= last saved), Defaults (factory layout), Save (shows Saved / NOT saved + reason).
- Tablet: each bottom block is "Buttons" (1..12 groups of 2 x 4 cells, swipe / dots cycle through them; the
  expand button shows up to 3 side by side) or "Throttle" (the phone's lever: same wheel-step control + CAL,
  plus Full ahead / Stop / Full back). Warning lamps always stay in the centre block. Info panels are fixed.
- Mode: "Cockpit" or "Map only" (while playing the device shows only the Companion map, port 8788, in a frame).
  The Companion server allows framing from 127.0.0.1 / localhost / 192.168.1.67 (frame-ancestors); checked from
  127.0.0.1 on 2026-11-23, the LAN address not yet checked on the real tablet.
- On the device: "Hide" shows the cockpit while editing ("Edit layout" brings the editor back); "Save" stores it for
  EVERY tablet / every phone and reloads the page.
- Testing without touching the game state: add &ckgame=off (editor) or &ckgame=on (playing) to the URL.

Where things live:
- PC helper (tools\x4cockpit_helper, port 8790): GET / PUT /layout?device=tablet|phone. Configs in
  tools\x4cockpit_helper\state\layouts\tablet.json / phone.json (+ .bak = the previous save). A tablet save also
  writes www\cockpits\custom\layout.json (previous one: state\layouts\layout.json.bak). The helper validates it:
  html elements may only carry event handlers that already exist on disk (or the generator's own).
- cockpits\custom\layoutgen.js builds layout.json: everything outside the 3 bottom blocks is taken unchanged from
  the current layout.json; the block contents are regenerated (elements marked "gen": 1).
- cockpits\custom\catalog.json: button definitions + factory layouts of both devices (add a button here).
- phone\throttle.js: the throttle lever + CAL code, shared by phone.html and the tablet throttle module (moved
  out of phone.js unchanged; seed curves still phone\throttle-models.json).
- admin.html + admin\ (admin.js, admin.css): the admin page; it saves through ckshell.js saveLayout() (tablet: also
  regenerates layout.json, same steps as ckapp.js).
- After a server update copy cockpits\custom, phone\, phone.html, admin.html and admin\ back
  (phone\phone\* here = www\phone\*).

## Skin (one look for every device; branch skin-layer, 2026-12-03)
- Admin page tab "Skin" (admin.html?device=skin): accent (blue / purple / yellow / red / green), font, glow, corners,
  panels, density, text size, with a live preview of the real tablet / phone page. Save = every device follows at once.
- Precedence: an accent the GAME reports (named pipe x4_skin, game -> helper) wins for every page; a save on the admin
  page changes only the web pages, the game is never told.
- Helper: helper\skin.py (GET / PUT /skin, GET /skin/events = Server-Sent Events, the game pipe), state\skin.json
  (+ .bak). Standalone for testing: python skin.py --port 8796 --state <dir> [--www <www>] [--pipe NAME] [--no-pipe];
  tests: python -m unittest test_skin.
- Pages: www\assets\skin\ (skin.js, skin.css, skin-accents.css = generated by tools\x4skin\gen_web_skin.py from
  tools\x4skin\out\palette.json, fonts.json = font registry). Included by admin.html, phone.html and, on the tablet, by
  custom.js (skin.css) + ckapp.js (skin.js). Test another helper with &skinhelper=<port>.
- A new font: files + fonts\<id>\font.css under www\assets\skin\, then an entry in fonts.json.
- After a server update also copy assets\skin back.
