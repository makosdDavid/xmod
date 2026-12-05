// Logbook view model (redesign plan section 5): time groups, text search, the meaning colour of an entry,
// unread state. The entry itself mirrors the game's logbook (menu_playerinfo.lua:2947-2993). Pure (logview.test.ts).
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type TimeGroup = "now" | "hour" | "earlier";
export const TIME_GROUPS: TimeGroup[] = ["now", "hour", "earlier"];

/** "now" = the last minute (the game's logbook says "1 minute ago" from there on, page 1001 :5715),
 *  "hour" = the last hour, everything older "earlier"; without a game clock everything is "earlier" */
export function timeGroup(t: unknown, now: number | null): TimeGroup {
  const tt = typeof t === "number" ? t : Number(t);
  if (now === null || !Number.isFinite(tt)) return "earlier";
  const age = now - tt;
  if (age < 60) return "now";
  if (age < 3600) return "hour";
  return "earlier";
}

/** entries (newest first) split into the time groups, empty groups left out */
export function groupByTime<T extends Any>(list: T[], now: number | null): { key: TimeGroup; items: T[] }[] {
  const by: Record<TimeGroup, T[]> = { now: [], hour: [], earlier: [] };
  for (const e of list) by[timeGroup(e.t, now)].push(e);
  return TIME_GROUPS.filter((k) => by[k].length).map((k) => ({ key: k, items: by[k] }));
}

const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** text search over title, text, entity, faction and sender, accent- and case-insensitive; all words must match */
export function matchesQuery(e: Any, q: string): boolean {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm([e.ti, e.tx, e.en, e.fa, e.so].filter(Boolean).join(" "));
  return words.every((w) => hay.includes(w));
}

/** the meaning of an entry, coloured with the game's colours only:
 *  title "alert" = text_logbook_highlight (the entry is highlighted, menu_playerinfo.lua:2949, or an alert);
 *  mark = the category's meaning: mission amber (text_mission), alert red, tip azure, the rest neutral */
export function entryTone(e: Any): { title: "alert" | "normal"; mark: "mission" | "alert" | "tip" | "neutral" } {
  const cat = String(e.cat || "");
  const mark = cat === "missions" ? "mission" : cat === "alerts" ? "alert" : cat === "tips" ? "tip" : "neutral";
  return { title: e.hl || e.ua || cat === "alerts" ? "alert" : "normal", mark };
}

/** unread = newer than what was read in this category (messages: the game's own unread flag) */
export function isUnread(e: Any, cat: string, readUpTo: number): boolean {
  if (cat === "inbox") return !!e._unread;
  const t = typeof e.t === "number" ? e.t : Number(e.t);
  return Number.isFinite(t) && t > readUpTo;
}

/** what an entry can open (the game's interaction, menu_playerinfo.lua:2951-2958): the object ic (on the map /
 *  in the details) and, with bridge 1.40, its sector `is` (BRIDGE-1.40-CONTRACT.md A); null = nothing */
export function entryTarget(e: Any): { obj: string | null; sector: string | null } | null {
  const id = (v: unknown) => (v !== undefined && v !== null && /^\d+$/.test(String(v)) ? String(v) : null);
  const obj = id(e && e.ic), sector = id(e && e.is);
  return obj || sector ? { obj, sector } : null;
}
