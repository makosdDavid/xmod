// Missions model (redesign plan section 4), mirroring the game's mission manager:
//  - groups and their order: menu_map.lua:1516-1522 (missionCategories: plot "Important", guild, other,
//    upkeep, guidance) for accepted missions, :1505-1509 (missionOfferCategories: plot, guild, other) for offers;
//  - which group a mission belongs to: menu_map.lua:18767-18840 (addMissionToList): maintype upkeep / guidance /
//    plot, then a mission with a mission group is a guild mission, everything else "other";
//  - sub-groups (story threads, guilds) by missionGroup name inside plot / guild (:18793-18808, :18826-18838);
//  - difficulty only when it is not 0 and not for upkeep / guidance (menu_missionbriefing.lua:333);
//  - reward only when there is one (lib/missionReward.ts).
// Fields of the bridge today (1.31): id n d diff mt st fa rw rt dur act ab ob pn pc pm al dg th ac acs (missions),
// id n d diff mt st fa rw rt dur s (offers). Bridge 1.40 (BRIDGE-1.40-CONTRACT.md section C) adds cat, gid / gn / gs,
// tl / te, as, steps - read behind presence checks only, so the old bridge still renders (with less).
// Pure (missions.test.ts).
import { text, toNum } from "@/lib/format";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type GroupKey = "plot" | "guild" | "other" | "upkeep" | "guidance";
export const GROUP_ORDER: GroupKey[] = ["plot", "guild", "other", "upkeep", "guidance"];
export const OFFER_GROUP_ORDER: GroupKey[] = ["plot", "guild", "other"];

/** the mission group (story thread / guild) the game shows a mission under: bridge 1.40 gid / gn / gs */
export function missionGroupOf(m: Any): { id: string; name: string; story: boolean } | null {
  const id = text(m && m.gid);
  return id ? { id, name: text(m.gn) ?? id, story: !!m.gs } : null;
}

export function groupKeyOf(m: Any, offer = false): GroupKey {
  const c = text(m && m.cat);                                    // bridge 1.40: the game's own rule, already applied
  if (c && (GROUP_ORDER as string[]).includes(c)) return (offer && (c === "upkeep" || c === "guidance")) ? "other" : c as GroupKey;
  const mt = text(m && m.mt);
  if (!offer && mt === "upkeep") return "upkeep";
  if (!offer && mt === "guidance") return "guidance";
  if (mt === "plot") return "plot";
  if (missionGroupOf(m)) return "guild";
  return "other";
}

export interface SubGroup { id: string; name: string; items: Any[] }
export interface MGroup { key: GroupKey; items: Any[]; subs: SubGroup[]; count: number; active: boolean }

/** groups in the game's order, only the non-empty ones; inside a group the game's (= the bridge's) order */
export function groupMissions(list: Any[], offer = false): MGroup[] {
  const order = offer ? OFFER_GROUP_ORDER : GROUP_ORDER;
  const by = new Map<GroupKey, Any[]>();
  for (const m of list || []) {
    const k = groupKeyOf(m, offer);
    if (!order.includes(k)) continue;
    if (!by.has(k)) by.set(k, []);
    by.get(k)!.push(m);
  }
  const out: MGroup[] = [];
  for (const k of order) {
    const items = by.get(k);
    if (!items || !items.length) continue;
    const subs: SubGroup[] = [];
    if (k === "plot" || k === "guild") {
      for (const m of items) {
        const g = missionGroupOf(m);
        if (!g) continue;
        let s = subs.find((x) => x.id === g.id);
        if (!s) { s = { id: g.id, name: g.name, items: [] }; subs.push(s); }
        s.items.push(m);
      }
    }
    out.push({ key: k, items, subs, count: items.length, active: items.some((m) => !!m.act) });
  }
  return out;
}

/** the active mission (GetActiveMission) */
export function activeMission(list: Any[]): Any | null {
  return (list || []).find((m) => !!m.act) || null;
}

/** difficulty level to show (1…7, the game's ReadText(1001, 4000 + level) names), or null */
export function difficultyLevel(m: Any): number | null {
  const d = toNum(m && m.diff);
  const mt = text(m && m.mt);
  if (d === null || d <= 0 || mt === "upkeep" || mt === "guidance") return null;
  return Math.min(7, Math.round(d));
}

export type StepState = "done" | "current" | "todo" | "failed";
export interface Step { text: string; state: StepState; pc: number | null; pm: number | null; pn: string | null }

/** objective steps. Bridge 1.40: the briefing objectives steps[{s, tx, f, co}] with the active step `as`
 *  (1-based); done = before `as` or completed out of sequence (co), current = `as`, failed = f - the game's rule
 *  (menu_map.lua:25882-25893). Bridge 1.31: only the current objective (ob) with its progress (pn / pc / pm) -
 *  one current step, nothing invented. */
export function objectiveSteps(m: Any): Step[] {
  const steps = m && Array.isArray(m.steps) ? m.steps.filter((o: Any) => o && text(o.tx)) : null;
  const as = toNum(m && m.as);
  if (steps && steps.length) {
    return steps.map((o: Any, i: number) => {
      const n = toNum(o.s) ?? i + 1;
      const state: StepState = o.f ? "failed" : (o.co || (as !== null && n < as)) ? "done" : (as !== null && n === as) ? "current" : "todo";
      const isCur = state === "current";
      return { text: text(o.tx)!, state, pc: isCur ? toNum(m.pc) : null, pm: isCur ? toNum(m.pm) : null, pn: isCur ? text(m.pn) : null };
    });
  }
  const ob = text(m && m.ob);
  if (!ob) return [];
  return [{ text: ob, state: "current", pc: toNum(m.pc), pm: toNum(m.pm), pn: text(m.pn) }];
}

/** progress of the current step as 0…1, or null without a maximum */
export function stepProgress(s: Step): number | null {
  if (s.pm === null || s.pm <= 0 || s.pc === null) return null;
  return Math.max(0, Math.min(1, s.pc / s.pm));
}

// ------------------------------------------------------------------ time limit (draining bar)
/** what the shell remembers per timed mission: the time left and the game time it is counted from, and the
 *  largest time left seen (the bar's full length: the game sends no total, so the bar drains from the moment this
 *  browser first saw the mission). Bridge 1.40 sends the end time te directly (exact); 1.31 only dur. */
export interface TimerRec { dur: number; gt: number; max: number }

export function trackTimer(prev: TimerRec | undefined, m: Any, gt: number): TimerRec | null {
  const te = toNum(m && m.te), tl = toNum(m && m.tl);
  if (te !== null && tl !== null && tl > 0) {                     // 1.40: left = te - now, exact
    const left = Math.max(0, te - gt);
    return { dur: left, gt, max: Math.max(left, tl, prev ? prev.max : 0) };
  }
  const d = toNum(m && m.dur);
  if (d === null || d <= 0) return null;                         // -1 / 0 = no time limit (shown only when > 0, menu_map.lua:18518)
  if (prev && prev.dur === d) return prev;
  return { dur: d, gt, max: Math.max(d, prev ? prev.max : 0) };
}

/** seconds left now (counts down with the game clock, so it stops while the game is paused) and the part of
 *  the time limit still left (0…1) */
export function timerNow(rec: TimerRec | null, gtNow: number | null): { left: number; frac: number } | null {
  if (!rec) return null;
  const left = Math.max(0, rec.dur - Math.max(0, (gtNow ?? rec.gt) - rec.gt));
  return { left, frac: rec.max > 0 ? Math.max(0, Math.min(1, left / rec.max)) : 0 };
}

// ------------------------------------------------------------------ open / closed state
export function toggleIn(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
