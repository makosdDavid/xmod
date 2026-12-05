# Changelog

Each component has its own number ([Semantic Versioning](https://semver.org/)); format after
[Keep a Changelog](https://keepachangelog.com/). The numbers live in one place each: the pages in `www/version.json`,
the helper in `helper/helper.py` (`VERSION`), its skin part in `helper/skin.py` (`VERSION`).
`helper/test_versions.py` checks that every current number has an entry here.

## Tablet
### [1.0.0] - 2026-12-03
#### Added
- First numbered release: the custom cockpit as of cockpit-editor-refactor 51af280.
- Skin layer hook: custom.js links the skin stylesheet and applies the cached skin at once, ckapp.js loads skin.js.
- The version is shown beside the title of the layout editor.

## Phone
### [1.0.0] - 2026-12-03
#### Added
- First numbered release: the phone page as of cockpit-editor-refactor 51af280.
- Skin layer hook: phone.html includes the skin stylesheet and skin.js.
- The version is shown beside the title of the layout editor.

## Admin
### [1.1.0] - 2026-12-05
#### Changed
- Skin tab: less text. Fonts are listed by name, each name shown in its own font (no sample sentence); no
  explanation lines under the options, the game-link hint, the preview note or the "game default" tag.

### [1.0.0] - 2026-12-03
#### Added
- First numbered release: the layout admin page as of cockpit-editor-refactor 51af280.
- Skin layer hook and the Skin tab (admin.html?device=skin).
- Versions line under the brand: every page, the skin layer and the PC helper.

## Skin layer
### [1.1.0] - 2026-12-05
#### Added
- Density now also works on the tablet: the throttle column's button grid (gaps, row height and button padding move
  together, so a page keeps its size). The bottom blocks keep their spacing (placed in canvas px by layoutgen.js).

### [1.0.0] - 2026-12-03
#### Added
- One skin for the tablet, the phone and the admin page, stored by the PC helper and pushed live (Server-Sent Events).
- Accent presets blue (the game's own), purple, yellow, red, green, generated from the game's colour ids.
- Options: font (registry), glow, corners, panels, density, text size; the defaults are the look before the skin layer.
- Fonts: Titillium Web (default), System UI, Exo 2, Chakra Petch, Saira Semi Condensed, Oxanium, JetBrains Mono
  (SIL OFL 1.1, @fontsource 5.3.0, latin + latin-ext, 400/600/700; Hungarian letters checked in every file).
- The game's accent, reported through the x4_skin pipe, wins for every page; an admin save never reaches the game.
- Admin Skin tab with a live preview of the real tablet / phone page.

## Helper
### [Unreleased]
#### Added
- Skin routes GET / PUT /skin, GET /skin/events and the x4_skin game pipe (skin.py 1.0.0).
- GET /health also reports "helper" and "skin" (skin.py's number).

### [1.1.0] - 2026-12-03
#### Added
- First changelog entry for the number helper.py already carried: beep, virtual throttle, mouse-wheel throttle steps,
  layouts (state of cockpit-editor-refactor 51af280).
