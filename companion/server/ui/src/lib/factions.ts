// Factions model (pure, tested in factions.test.ts): relation ranges, licence tiers, next threshold, sort and
// filter, known sectors and the relation changes the logbook names. Mirrors the game's diplomacy menu
// (ego_detailmonitor/menu_diplomacy.lua): faction list :1123-1292, faction details :1559-1860.
//
// Bridge data (factions message, v2): { id, n, sn, rel (GetUIRelation, -30..+30), rn (the game's relation
// name), e (isenemy), h (ishostile), lk (isrelationlocked), col {r,g,b}, lic: [{ t, n, mr (minrelation on the UI
// scale), pr (price), has }] }.

export interface Licence { t?: string; n?: string; mr: number; pr: number; has: boolean }
export interface Faction { id: string; n?: string; sn?: string; rel: number; rn?: string; e?: boolean | null; h?: boolean | null; lk?: boolean | null; col?: { r: number; g: number; b: number } | null; lic: Licence[] }

export type RangeId = "hostile" | "enemy" | "neutral" | "friend" | "ally";
/** Named relation ranges on the UI scale. Order / names / colours: the game's relationDisplayOrder
 *  (menu_diplomacy.lua:232-238) with the colors.xml text_* colours (index.css --x4-*). The engine keeps the
 *  boundaries internal (C.GetRelationRangeInfo); -10 / +10 / +20 are the licence minrelation steps
 *  -0.01 / 0.01 / 0.1 of libraries/factions.xml (bridge mr), -25 the game's own "at war" check (:1266). */
export const RANGES: { id: RangeId; min: number; max: number; color: string }[] = [
  { id: "hostile", min: -30, max: -25, color: "var(--x4-hostile)" },
  { id: "enemy", min: -25, max: -10, color: "var(--x4-enemy)" },
  { id: "neutral", min: -10, max: 10, color: "var(--x4-relation-neutral)" },
  { id: "friend", min: 10, max: 20, color: "var(--x4-friend)" },
  { id: "ally", min: 20, max: 30, color: "var(--x4-ally)" },
];
export const RANGE_COLOR: Record<RangeId, string> = Object.fromEntries(RANGES.map((r) => [r.id, r.color])) as Record<RangeId, string>;
/** threshold ticks drawn on every relation bar */
export const TICKS = [-25, -10, 10, 20];

export const clampRel = (v: number) => Math.max(-30, Math.min(30, v));
/** position of a relation value on a -30..+30 bar, 0..100 % */
export const relPct = (v: number) => ((clampRel(v) + 30) / 60) * 100;
/** "%+d" like the game (menu_diplomacy.lua:1264), with a typographic minus */
export const relSigned = (v: number) => (v < 0 ? "−" + Math.abs(Math.round(v)) : "+" + Math.round(v));

/** the range a faction is in: the game's own flags first (ishostile / isenemy, menu.relationColor :3659),
 *  else by value (never by the localised rank name, which depends on the game language) */
export function rangeOf(f: Pick<Faction, "rel" | "e" | "h">): RangeId {
  if (f.h) return "hostile";
  if (f.e) return "enemy";
  const v = f.rel;
  if (v >= 20) return "ally";
  if (v >= 10) return "friend";
  if (v <= -25) return "hostile";
  if (v <= -10) return "enemy";
  return "neutral";
}
/** the name colour of the list (menu.relationColor :3659-3667: hostile red, enemy pink, else white) */
export function nameColor(f: Pick<Faction, "e" | "h">): string {
  return f.h ? "var(--x4-hostile)" : f.e ? "var(--x4-enemy)" : "var(--x4-text)";
}
/** the relation text colour (GetUIRelationName colorid, :1696): the range colour */
export const rankColor = (f: Pick<Faction, "rel" | "e" | "h">) => RANGE_COLOR[rangeOf(f)];

/** a threshold's label key: the basic tier is "General Access" (ReadText 1001,12808, :1789); the others the
 *  range they open. -10 is not called "Neutral": at exactly -10 the game already reports "Enemy". */
export function thresholdRange(mr: number): RangeId | "general" {
  if (mr <= -10) return "general";
  const r = RANGES.find((x) => mr >= x.min && mr < x.max);
  return r ? r.id : "ally";
}
export const thresholdColor = (mr: number) => { const r = thresholdRange(mr); return r === "general" ? "var(--x4-text-low)" : RANGE_COLOR[r]; };

export function normalize(x: Record<string, unknown>): Faction {
  const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
  const lic = Array.isArray(x.lic) ? (x.lic as Record<string, unknown>[]).map((l) => ({
    t: l.t ? String(l.t) : undefined, n: l.n ? String(l.n) : undefined, mr: num(l.mr), pr: num(l.pr), has: !!l.has,
  })) : [];
  return {
    id: String(x.id), n: x.n ? String(x.n) : undefined, sn: x.sn ? String(x.sn) : undefined, rel: num(x.rel), rn: x.rn ? String(x.rn) : undefined,
    e: !!x.e, h: !!x.h, lk: !!x.lk, col: (x.col as Faction["col"]) || null, lic,
  };
}

// ---------------------------------------------------------------- licences
export interface Tier { mr: number; list: Licence[]; has: number; range: RangeId | "general" }
/** licences grouped by minimum relation, in the game's order (menu.sortLicences :3646: minrelation, then
 *  price, then name; the list breaks between tiers :1762) */
export function tiers(f: Faction, compare: (a: string, b: string) => number = (a, b) => a.localeCompare(b)): Tier[] {
  const lic = [...f.lic].sort((a, b) => a.mr - b.mr || a.pr - b.pr || compare(a.n || "", b.n || ""));
  const out: Tier[] = [];
  for (const l of lic) {
    let t = out[out.length - 1];
    if (!t || t.mr !== l.mr) { t = { mr: l.mr, list: [], has: 0, range: thresholdRange(l.mr) }; out.push(t); }
    t.list.push(l);
    if (l.has) t.has++;
  }
  return out;
}
export const licOwned = (f: Faction) => f.lic.filter((l) => l.has).length;
/** not owned although the relation is high enough: bought (price) or still to be granted */
export const licAvailable = (f: Faction) => f.lic.filter((l) => !l.has && l.mr <= f.rel);

export type NextThreshold =
  | { kind: "none" }                 // the faction offers no licences (ReadText 1001,12905)
  | { kind: "top" }                  // nothing left to unlock by relation
  | { kind: "next"; mr: number; gap: number; range: RangeId | "general"; unlock: Licence[] };
/** the next relation threshold that still unlocks something (a tier that is fully owned is skipped) */
export function nextThreshold(f: Faction): NextThreshold {
  if (!f.lic.length) return { kind: "none" };
  const steps = [...new Set(f.lic.map((l) => l.mr))].sort((a, b) => a - b);
  const mr = steps.find((s) => s > f.rel && f.lic.some((l) => l.mr === s && !l.has));
  if (mr === undefined) return { kind: "top" };
  return { kind: "next", mr, gap: mr - f.rel, range: thresholdRange(mr), unlock: f.lic.filter((l) => l.mr === mr && !l.has) };
}

// ---------------------------------------------------------------- sort + filter
export type SortKey = "default" | "name" | "relation";
export type FilterKey = "all" | "friendly" | "neutral" | "hostile";
export const FILTERS: FilterKey[] = ["all", "friendly", "neutral", "hostile"];

/** sort like the game's sort buttons (menu.relationSorter :3626): default = unlocked before locked, then by
 *  name (the game also puts "unreceptive" factions last: isdiplomacyactive is not in the bridge data);
 *  name; relation (high first). `desc` reverses name / relation. */
export function sortFactions(list: Faction[], key: SortKey, desc: boolean, compare: (a: string, b: string) => number = (a, b) => a.localeCompare(b)): Faction[] {
  const byName = (a: Faction, b: Faction) => compare(a.n || a.id, b.n || b.id);
  const out = [...list];
  if (key === "name") out.sort((a, b) => (desc ? -1 : 1) * byName(a, b));
  else if (key === "relation") out.sort((a, b) => (desc ? a.rel - b.rel : b.rel - a.rel) || byName(a, b));
  else out.sort((a, b) => (Number(!!a.lk) - Number(!!b.lk)) || byName(a, b));
  return out;
}
export function matchesFilter(f: Faction, key: FilterKey): boolean {
  const r = rangeOf(f);
  if (key === "friendly") return r === "friend" || r === "ally";
  if (key === "neutral") return r === "neutral";
  if (key === "hostile") return r === "enemy" || r === "hostile";
  return true;
}
export function matchesText(f: Faction, q: string): boolean {
  const s = q.trim().toLocaleLowerCase();
  if (!s) return true;
  return [f.n, f.sn, f.id].some((x) => !!x && x.toLocaleLowerCase().includes(s));
}
export function filterCounts(list: Faction[]): Record<FilterKey, number> {
  const c = { all: 0, friendly: 0, neutral: 0, hostile: 0 } as Record<FilterKey, number>;
  for (const f of list) for (const k of FILTERS) if (matchesFilter(f, k)) c[k]++;
  return c;
}

// ---------------------------------------------------------------- sectors + logbook
export interface SectorRef { id: string; name: string }
/** known sectors a faction owns (the game's "Known Sectors" tab, :1919: GetSectorsByOwner + IsKnownToPlayer);
 *  the bridge's galaxy message holds known sectors only, each with its owner */
export function knownSectors(fid: string, sectors: Iterable<{ id?: unknown; name?: unknown; owner?: unknown }>, compare: (a: string, b: string) => number = (a, b) => a.localeCompare(b)): SectorRef[] {
  const out: SectorRef[] = [];
  for (const s of sectors) if (s && s.owner === fid && s.id !== undefined) out.push({ id: String(s.id), name: s.name ? String(s.name) : "?" });
  return out.sort((a, b) => compare(a.name, b.name));
}

export interface RelChange { t: number; delta: number; cause: string }
// The Reactive Factions mod writes these into the logbook (tips); they name the faction. The game's own
// "Reputation gained / lost" entries carry the faction only in the logbook entry's factionname field,
// which the bridge does not send yet (menu_playerinfo.lua:2963-2968).
const RF = /Your reputation with (.+?) was (?:increased|decreased) by (-?[\d.]+) due to reputation change event with (.+?)\./;
/** relation changes per faction id, newest first */
export function relationChanges(log: { t?: unknown; tx?: unknown }[], factions: Faction[]): Map<string, RelChange[]> {
  const byName = new Map(factions.filter((f) => f.n).map((f) => [f.n as string, f.id]));
  const out = new Map<string, RelChange[]>();
  for (const e of log) {
    const m = typeof e.tx === "string" ? RF.exec(e.tx) : null;
    if (!m) continue;
    const id = byName.get(m[1]);
    const t = typeof e.t === "number" ? e.t : Number(e.t);
    if (!id || !Number.isFinite(t)) continue;
    const list = out.get(id) || [];
    list.push({ t, delta: Number(m[2]), cause: m[3] });
    out.set(id, list);
  }
  for (const l of out.values()) l.sort((a, b) => b.t - a.t);
  return out;
}
