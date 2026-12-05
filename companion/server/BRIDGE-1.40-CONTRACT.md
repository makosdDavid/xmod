# X4 Companion bridge 1.40 – data contract (additions only)

Status: **published 2026-12-03, append-only.** Fields below are ADDED to existing messages / objects; no new
message types, so `server.py` relays them unchanged. Field names are short (pipe budget), all optional: a
missing field means "the game did not give it / not applicable" – never a default value. Everything that
was in 1.31 stays as it was.

Sources: vanilla 9.00 UI Lua `D:\X4-backups\work\multimon\vanilla\ui\` (`menu_map.lua`, `menu_playerinfo.lua`,
`menu_diplomacy.lua` under `addons\ego_detailmonitor\`, `helper.lua` under `addons\ego_detailmonitorhelper\`),
`reference\libraries\scriptproperties.xml`, `colors.xml`, `common.xsd`, `reference\md\notifications.xml`.

Legend: **confirmed** = the game function / property exists in 9.00 and vanilla uses it the same way (the
exact runtime values are still checked in-game after deploy); **not available** = the reason is given, the
field is NOT sent.

Bridge `hello.ver` = `"140"`. A UI can test for 1.40 fields by `hello.ver >= "140"` or simply by presence.

---

## A. Logbook (`logbook` message, `items[]`)

Existing 1.31 fields (unchanged): `cat` (query category), `t` (game time s), `ti`, `tx`, `en` (entity name),
`fa` (faction **name**), `mo` (money, Cr), `bo` (bonus, Cr), `hl` (highlighted), `ia` (interaction), `ic`
(interaction component id).

| Field | Type | Meaning | Absent when | Source | Status |
|---|---|---|---|---|---|
| `is` | string id | sector of the related object (`ic`): the object's sector, or the object itself if it is a sector | no `ic`, or that sector is not discovered | `GetLogbook` entry `.interactioncomponent` (menu_playerinfo.lua:2956-2960), `GetContextByClass(…, "sector")` | confirmed |
| `ix`, `iz` | number, m (sector coords) | the exact spot for `ia == "showlocationonmap"`: `interactionposition` (an offset from `ic`) converted to sector coordinates | other interactions, or `ic` not in a discovered sector | `.interactionposition` {x,y,z} (menu_playerinfo.lua:861 passes it as the map's focus offset, menu_map.lua:3 / 29466) | confirmed (conversion zone→sector: in-game check) |
| `ua` | true | the entry is the game's "<object> is under attack." notice for player property | otherwise | md\notifications.xml `PlayerOwnedAttacked` (~2819-2884): `write_to_logbook category="upkeep" title={1016,37} interaction="showonmap" object=$attacked highlighted="true"`; matched by the text `ReadText(1016, 37)` with `$ATTACKED$` as wildcard | confirmed (match by text) |
| faction **id** | – | – | always | `GetLogbook` entries carry only `factionname` (menu_playerinfo.lua:2963-2968, 3052); no id field | **not available** |
| per-entry category | – | the game's own category IS the query category = existing `cat` (`general, missions, news, diplomacy, alerts, upkeep, tips`; menu_playerinfo.lua:380-391) | – | – | already sent |

Example: `{"cat":"upkeep","t":15622.4,"ti":"Asgard 139 (XKY-463) is under attack.","hl":true,"ia":"showonmap","ic":"323984","is":"557098","ua":true}`

## B. Factions (`factions` message)

Per faction (`items[]`), added:

| Field | Type | Meaning | Absent when | Source | Status |
|---|---|---|---|---|---|
| `dip` | true | diplomacy with this faction is active | false | `GetFactionData(id, "isdiplomacyactive")` menu_diplomacy.lua:1198 | confirmed |
| `lr` | string | short reason why the relation is locked | not locked / empty | `GetFactionData(id, "relationlockshortreason")` :1198 | confirmed |
| `lrl` | string | long reason (relation locked) | not locked / empty | `GetFactionData(id, "relationlockreason")` :1567 | confirmed |
| `wcs` | true | the faction will claim space | false | `GetFactionData(id, "willclaimspace")` :1567 | confirmed |
| `pol` | string faction id | the faction's police faction | none | `GetFactionData(id, "policefaction")` :1567 | confirmed |
| `rr` | string | the game's prioritised relation-range name (the tooltip text of the relation bar) | empty | `GetFactionData(id, "prioritizedrelationrangename")` :1224 | confirmed |
| HQ sector, representative | – | – | always | only MD has `faction.headquarters` / `faction.representative` (scriptproperties.xml 1875/1877); not in UI Lua – would need an extra MD round trip | **not available in 1.40** |

Per licence (`items[].lic[]`), added to `t, n, has, pr, mr`:

| Field | Type | Meaning | Source | Status |
|---|---|---|---|---|
| `id` | string | licence id | `GetOwnLicences(id)[i].id` (menu_diplomacy.lua:1200, used :1819) | confirmed |
| `pre` | value as the game gives it (string or true) | precursor of this licence (it is a sub-licence; vanilla indents it) | `.precursor` :1762 / :1811 / :3648 | confirmed (exact type: in-game) |
| `bas` | true | basic licence (vanilla groups them under one header) | `.isbasic` :1785 | confirmed |

Message level, added:

| Field | Type | Meaning | Source | Status |
|---|---|---|---|---|
| `ld` | object `{licence type: description}` | licence descriptions, once per type (omitted if the message would exceed the pipe size) | `.desc` (mouse-over text, menu_diplomacy.lua:1837) | confirmed |
| `ranges` | array `[{lo, hi, n, col}]` ascending | the game's relation ranges on the UI scale −30…+30: `lo`/`hi` inclusive UI values, `n` range name, `col` colour id (e.g. `text_enemy`) | `C.GetRelationRangeInfo(int32 uirelation)` → `{name, colorid}` (menu_diplomacy.lua:167, used :1774, :2063), sampled once for every integer −30…+30 | confirmed |

Example item: `{"id":"argon","n":"Argon Federation","rel":12,"rn":"Friendly","dip":true,"rr":"Friend","lic":[{"t":"generaluseequipment","id":"generaluseequipment_argon","n":"General Use","has":true,"pr":0,"mr":0,"bas":true}]}`
Example: `"ranges":[{"lo":-30,"hi":-25,"n":"Nemesis","col":"text_hostile"}, …]`

## C. Missions (`missions` message)

Per mission (`items[]`), added to the 1.31 fields (`id n d diff mt st fa rw rt dur act ab ob pn pc pm al dg th ac acs`):

| Field | Type | Meaning | Absent when | Source | Status |
|---|---|---|---|---|---|
| `cat` | `"plot" \| "guild" \| "other" \| "upkeep" \| "guidance"` | the group of the game's mission menu | – | rule of `menu.addMissionToList` (menu_map.lua:18766-18844): upkeep → upkeep, guidance → guidance, plot → plot, online chapter → other, mission group id set → guild, else other | confirmed |
| `gid`, `gn`, `gs` | string, string, true | mission group id / name / is-story (vanilla nests missions of one group under its name) | no group | `C.GetMissionGroupDetails2(id)` (menu_map.lua:659, :18681) | confirmed |
| `tl` | number, s | time left of the mission (game seconds); `te` = game time when it ends | no time limit (`timeLeft` −1) | `C.GetMissionIDDetails(id).timeLeft`, `.duration` (menu_map.lua:662, :18755) | confirmed |
| `te` | number, game s | expiry game time = `GetCurrentGameTime() + tl` | no time limit | derived | confirmed |
| `as` | integer | active briefing step (1-based) | no briefing steps | `MissionDetails.activeBriefingStep` (:28112) | confirmed |
| `steps` | array `[{s, tx, f, co}]` | briefing objectives: `s` step number, `tx` text, `f` failed, `co` completed out of sequence. **Done** = index < `as` (or `co`), **current** = index == `as` (vanilla rule, menu_map.lua:25882-25893) | no briefing objectives | `C.GetMissionObjectiveStep3(id, i)` for i = 1…`numBriefingObjectives` (:663, :28144-28146) | confirmed |
| `tn` (on `player.gd`, 1.30) | – | – | – | – | unchanged |

Message level: `catn` = `{plot, guild, other, upkeep, guidance: game names}` from `ReadText(1001, 3341/3333/3334/3305/3329)` (menu_map.lua:1517-1521), `cati` = the game's icon ids (`mapst_mission_main` …). Confirmed.

Map objects (sector scan, see E): `mta` = target of the **active** mission (see E). Reward text when not money: existing `rt`; difficulty: existing `diff`; abortable: existing `ab`.

## D. Economy (`economy` message)

Added to the 1.31 summary (`window gt count inc exp bytype top partners money`):

| Field | Type | Meaning | Source | Status |
|---|---|---|---|---|
| `bal` | array `[[t, money], …]` ≤ 100 points, ascending | the player account balance curve of the window (what the game's transaction-log graph draws) | `C.GetMoneyLog(MoneyLogEntry*, n, player, t0, t1)` → `{time, money (cents), entryid}` (helper.lua:86-90, :349, :10736-10746) | confirmed |
| `tx` | array, newest first, ≤ 60 | transactions of the window: `t` game s, `mo` Cr (signed), `ty` event type id (`trade`, `sellship`, `script_add`, `transfer`, `orderqueue_add`, `orderqueue_remove`, …), `tn` the game's event name, `pa` partner id, `pn` partner name, `pc` partner id code, `w` ware id, `wn` ware name, `am` amount, `pr` unit price Cr, `by` / `se` buyer / seller id (trades) | `C.GetTransactionLog` fields (helper.lua:10619-10646) | confirmed |
| `due` | `{tr, bu}` Cr | credits the player still owes for trades / builds | `C.GetCreditsDueFromPlayerTrades / …Builds()` (helper.lua:329-330, :10124-10125) | confirmed |
| `st` | array ≤ 40 | per own **station**, last window: `id`, `n`, `inc`, `exp`, `c` (count) – the station's own account transactions | `C.GetNumTransactionLog/GetTransactionLog(station, t0, t1)` – the game's transaction log menu works on any container (helper.lua:10581 `createTransactionLog(menu, container, …)`) | confirmed (per-station values in-game) |
| station account balance | – | already in `property` entries (`money`, GetComponentData "money") | – | already sent |
| per-ship totals | – | – | ships have no own account in vanilla menus; the transaction log menu is opened for stations / the player | **not available** |
| NPC manager account curves | – | – | `C.GetNPCAccountStatistics` (menu_station_overview.lua:185) exists, per station NPC – not needed for the redesign, not sent | not sent |

Example: `"bal":[[12000.0,41234567],[12036.0,41240012]],"due":{"tr":0,"bu":150000},"tx":[{"t":15620.1,"mo":12500,"ty":"trade","tn":"Trade Sale","pa":"631305","pn":"Land of Promise II","pc":"ABC-123","w":"energycells","wn":"Energy Cells","am":100,"pr":125}]`

## E. Map

Sector scan objects (`sector` message items), added (ships and stations; folded into the existing calls):

| Field | Type | Meaning | Source | Status |
|---|---|---|---|---|
| `vis` | true | visitor (object from another universe / online) – the game's `visitorcolor` when its "highlight visitors" filter is on | `GetComponentData(o, "isonlineobject")` (menu_map.lua:7301, :7350) | confirmed |
| `nl` | true | name not unlocked – the game draws the list entry in `text_inactive` and the name as unknown | `IsInfoUnlockedForPlayer(o, "name")` false (menu_map.lua:7308, :7352) | confirmed |
| `mta` | true | target of the **active** mission (`mt` alone = target of any accepted mission) | `mt` (`ismissiontarget`) AND the object is one of the active mission's objective targets (`GetMissionIDObjectiveTarget`, 1.30) | derived (no UI property separates active / inactive targets; the holomap colours them natively: colors.xml `holomap_missiontarget` amber / `holomap_inactivemissiontarget` amber_dark) |

Player message (`player`), added:

| Field | Type | Meaning | Source | Status |
|---|---|---|---|---|
| `sector.ct` | true | the player's sector is contested | `C.IsContestedSector(sector)` (menu_map.lua:843, :7824) | confirmed |
| `ua` | array `[{id, s, t}]` | own objects reported "under attack" by the game in the last 120 game-seconds: object id, sector id (if discovered), game time | the `ua` logbook entries above | confirmed (same source as A) |

Sector info pseudo object (`x4c_sectorinfo`, in the player's sector scan), added next to `core / cx / cz / contested`:

| Field | Type | Meaning | Source | Status |
|---|---|---|---|---|
| `size` | number, m | the sector's bounding-box size | MD `player.sector.size` (component property, scriptproperties.xml "size") | confirmed (value: in-game) |
| `safe` | number, m | rotationally agnostic size | MD `player.sector.safesize` | confirmed (value: in-game) |

Theme (`theme` message, `ui` object), added colour ids (each `{r,g,b,a}`, absent if the game's colour table lacks it):
`holomap_sectorbg`, `holomap_fogofwar_periphery`, `holomap_radar_range`, `holomap_radar_range_reduced`,
`holomap_missiontarget`, `holomap_inactivemissiontarget`, `holomap_visitor`, `holomap_highway`,
`holomap_superhighway`, `holomap_jumpgate_line`, `holomap_selected`, `holomap_orderline_active`,
`holomap_orderline_inactive`, `text_logbook_highlight`, `text_positive`, `text_negative`, `text_ally`,
`text_friend`, `text_relation_neutral`, `transactionlog_graph_data`.
Source: colors.xml mappings (lines 793-909, 310); read with `rawget(Color, id)` (an unknown id would make the
game's `Color` metatable log an error, widget_fullscreen.lua:884-893).

**Radar coverage colour – verified:** the `holo.radarcolor` the theme already sends is NOT a coverage colour.
`GetHoloMapColors()` returns production / build / storage / **radar** / dronedock / efficiency / defence first
(helper.lua:13070) – the colours of station **module types** in the station view (radar = radar modules). The
holomap draws discovered space natively; colors.xml has no "coverage" id. The colours it uses for the sector
background are `holomap_sectorbg` (grey_64) and `holomap_fogofwar_periphery` (grey_16) – now sent; which of
them the game uses for the lit area can only be confirmed against a game screenshot. The radar *range* ring of
satellites/probes is `holomap_radar_range` (green) / `_reduced` (yellow).

**Under attack:** the game has the MD event `event_player_owned_attacked` (common.xsd:15376) but fires it per
hit; the bridge uses the game's own, rate-limited result instead – the "is under attack." upkeep logbook entry
(notifications.xml `PlayerOwnedAttacked`, at most once per 10 min per object) → `logbook.items[].ua` and
`player.ua`. No extra MD cue.

---

## Not in 1.40 (and why)

- Logbook faction id – `GetLogbook` has only the name.
- Faction HQ sector / representative – MD only (would need another MD round trip).
- Per-ship money – no account per ship in the vanilla UI.
- A "radar coverage" colour id – none in colors.xml; the two sector-background colours are sent instead.

## Changed 1.31 behaviour (added 2026-12-03, after implementation)

- `logbook.items[].ic` is now left out when the related object / spot lies in an **undiscovered** sector (1.31
  sent the id as it was – it could name an undiscovered sector). `ia` stays, so the entry still says it had an
  interaction; a UI must treat "`ia` without `ic`" as "nothing to show on the map".
- Mission category `cat`: the vanilla "online chapter → other" branch is not reproduced (it needs
  `GetMissionOnlineInfo`; online / venture missions fall into `guild` or `other` by their group). Tutorial and
  thread sub-missions are still sent (vanilla hides them from the top level; use the existing `th`).
- Sim (`sim.py`) sends sample values for every field above (own RNG, the seeded world is unchanged).
