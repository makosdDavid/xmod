// Missions (redesign plan section 4): the game's mission manager as a list + briefing.
//  - the active mission is pinned on top (amber, text_mission: menu_map.lua:18377-18379) with its current
//    objective and where its target is (player.gd);
//  - two tabs like the game's map menu: accepted missions | mission offers (menu_map.lua:1505-1522);
//  - groups with header + count in the game's order and names (missionCategories / missionOfferCategories),
//    collapsible, the open / closed state remembered (localStorage x4c.missions);
//  - one component for the full view and a small panel, by the container's width (as Factions): wide = list
//    left + the selected mission's briefing right; narrow = the briefing opens under the selected row.
// Rows: no fill on every row (the game's blue row ground on all of them, :18412, made the active / selected one
// indistinguishable); emphasis only for the active mission (amber) and the selected row (outline + section ground).
// Model: lib/missions.ts. Data: the bridge as it is (1.31) and the 1.40 fields when present.
import { useEffect, useMemo, useRef, useState } from "react";
import { Flag, Inbox } from "lucide-react";
import { guidanceModel } from "@web/mapstyle.js";
import { GroupHeader, PanelStateView } from "@/components/blocks";
import { FitScroll } from "@/components/FitScroll";
import { ActiveMission, Difficulty, MissionDetail, Reward, TimeLeft } from "@/components/missions/parts";
import { useBus, useSettings, useT } from "@/core/hooks";
import { moveList, useListNav } from "@/core/listnav";
import { showGuidanceOnMap } from "@/core/mapHost";
import { connState, factionName, S, sectorName, select } from "@/core/store";
import { setView } from "@/core/ui";
import { guidanceSummary } from "@/lib/info";
import { activeMission, groupMissions, toggleIn, trackTimer, type GroupKey, type TimerRec } from "@/lib/missions";
import { panelState } from "@/lib/panelState";
import { text, toNum } from "@/lib/format";
import { cn } from "@/lib/utils";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Tab = "accepted" | "offers";

// per-mission time-limit records (lib/missions.ts trackTimer), kept for the browser session
const timers = new Map<string, TimerRec>();
const SEL_KEY = "x4c.missions.sel";
const readSel = () => { try { return sessionStorage.getItem(SEL_KEY); } catch { return null; } };
const writeSel = (v: string | null) => { try { if (v) sessionStorage.setItem(SEL_KEY, v); else sessionStorage.removeItem(SEL_KEY); } catch { /* blocked */ } };

const ROW = "grid grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-x-2.5 px-2.5 " +
  "@[30rem]:grid-cols-[0.75rem_minmax(0,1fr)_minmax(6rem,9rem)_auto]";

function distanceToTarget(M: Any | null): number | null {
  const p = S.player, o = p && p.object, tg = M && M.target;
  if (!o || !tg || !p.sector || String(tg.s) !== String(p.sector.id)) return null;
  const x = toNum(tg.x), z = toNum(tg.z), ox = toNum(o.x), oz = toNum(o.z);
  return x === null || z === null || ox === null || oz === null ? null : Math.hypot(x - ox, z - oz);
}

export function MissionsPanel() {
  const { t, f } = useT();
  useBus(["missions", "galaxy", "factions", "control", "status"], 400);
  useBus(["player"], 1000);
  const [cfg, setCfg] = useSettings("missions", { tab: "accepted" as Tab, closed: [] as string[] });
  const box = useRef<HTMLDivElement | null>(null);
  const [selId, setSelId] = useState<string | null>(readSel);
  const [inline, setInline] = useState(false);          // narrow: the briefing is open under the selected row
  const [descOpen, setDescOpen] = useState<string[]>([]);

  const tab: Tab = cfg.tab === "offers" ? "offers" : "accepted";
  const offer = tab === "offers";
  const list: Any[] = offer ? S.offers : S.missions;
  const gt = S.player ? Number(S.player.gametime) || 0 : 0;
  // time-limit records: refresh when a new missions / offers message arrives
  useMemo(() => {
    for (const m of [...S.missions, ...S.offers]) {
      const id = String(m.id), r = trackTimer(timers.get(id), m, gt);
      if (r) timers.set(id, r); else timers.delete(id);
    }
  }, [S.missions, S.offers]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = groupMissions(list, offer);         // cheap; no memo, so a list changed in place still re-groups
  const visible: Any[] = [];
  for (const g of groups) if (!cfg.closed.includes(tab + ":" + g.key)) visible.push(...g.items);
  const keys = visible.map((m) => String(m.id));
  const sel = visible.find((m) => String(m.id) === selId) || null;
  const curKey = useRef<string | null>(null);
  const cur = useListNav("missions", keys, (k) => choose(k), box);
  curKey.current = cur;
  useEffect(() => { if (cur && cur !== selId && keys.includes(cur)) { setSelId(cur); writeSel(cur); } }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps

  function choose(k: string, toggleInline = false) {
    if (toggleInline && k === selId) setInline((v) => !v); else setInline(true);
    setSelId(k); writeSel(k);
    const i = keys.indexOf(k), c = curKey.current ? keys.indexOf(curKey.current) : -1;
    if (i < 0) return;
    if (c < 0) { moveList("missions", 1); if (i) moveList("missions", i); } else if (i !== c) moveList("missions", i - c);
  }
  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Enter"].includes(k) || !keys.length) return;
    if ((e.target as HTMLElement).closest("button")) return;     // headers / buttons keep their own keys
    e.preventDefault(); e.stopPropagation();
    const i = sel ? keys.indexOf(String(sel.id)) : -1;
    if (k === "Enter") { if (sel) setInline((v) => !v); return; }
    const n = k === "Home" ? 0 : k === "End" ? keys.length - 1 : Math.max(0, Math.min(keys.length - 1, i + (k === "ArrowDown" ? 1 : -1)));
    choose(keys[n]);
  };
  const toggleGroup = (g: GroupKey) => setCfg({ closed: toggleIn(cfg.closed, tab + ":" + g) });
  const showMap = (m: Any) => {
    if (!offer && m.act && showGuidanceOnMap()) return;
    const sid = offer ? m.s : m.acs;
    if (sid) { setView("map"); select({ kind: "sector", id: String(sid), from: "missions" }); }
  };

  const act = activeMission(S.missions);
  const gm = act ? guidanceModel(S) : null;
  const gsum = gm && act && (!gm.mid || String(gm.mid) === String(act.id))
    ? guidanceSummary(gm, (k, v) => t(k, v as never) as unknown as string, sectorName) : null;
  const dist = gm ? distanceToTarget(gm) : null;

  const st = panelState(connState(), S.got.has(offer ? "offers" : "missions"), list.length > 0);
  const tabs = (
    <div className="flex shrink-0 items-center gap-1 border-b px-2.5 py-1.5" role="tablist" aria-label={t("missions.tabs")}>
      {(["accepted", "offers"] as Tab[]).map((k) => {
        const n = (k === "offers" ? S.offers : S.missions).length;
        const on = tab === k;
        return (
          <button key={k} type="button" role="tab" aria-selected={on} onClick={() => setCfg({ tab: k })} data-missions-tab={k}
            className={cn("inline-flex h-7 items-center gap-1.5 rounded-sm border border-input bg-sub-head px-2.5 text-[0.8rem] font-semibold hover:bg-(--x4-button-hover) focus-visible:outline-2 focus-visible:outline-ring", on && "x4-on")}>
            {k === "offers" ? <Inbox className="size-3.5" aria-hidden /> : <Flag className="size-3.5" aria-hidden />}
            {t("missions.tab_" + k)}<span className="font-normal tabular-nums text-foreground/80">{n}</span>
          </button>
        );
      })}
    </div>
  );

  const row = (m: Any) => {
    const id = String(m.id), isSel = !!sel && String(sel.id) === id, isAct = !offer && !!m.act;
    const faction = text(m.fa) ? factionName(m.fa) : null;
    const where = offer ? (m.s ? sectorName(m.s) : null) : (m.acs ? sectorName(m.acs) : null);
    return (
      <div key={id}>
        <div data-key={id} role="listitem" aria-current={isSel ? "true" : undefined} onClick={() => choose(id, true)}
          data-mission-row={isAct ? "active" : "inactive"}
          className={cn(ROW, "min-h-[2.4rem] cursor-pointer border-b border-border/50 py-1 text-[0.85rem] hover:bg-frame", isSel && "x4-sel bg-section")}>
          <span className={cn("size-2", isAct ? "bg-mission" : "bg-transparent")} aria-hidden />
          <span className="flex min-w-0 flex-col">
            <span className={cn("truncate font-semibold", isAct && "text-mission")} title={m.n || ""}
              data-mission-name={offer ? undefined : isAct ? "active" : "inactive"}>{m.n || "–"}</span>
            <span className="truncate text-xs text-muted-foreground">{[text(m.st), faction, where].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="hidden min-w-0 @[30rem]:block"><TimeLeft rec={timers.get(id)} offer={offer} compact /></span>
          <span className="flex max-w-[10rem] min-w-0 flex-col items-end gap-0.5 text-xs">
            <Reward m={m} className="max-w-full truncate" />
            <span className="hidden @[40rem]:inline"><Difficulty m={m} /></span>
          </span>
        </div>
        {isSel && inline && (
          <div className="border-b border-border/50 bg-black @[60rem]/mp:hidden" data-mission-inline={id}>
            <MissionDetail m={m} offer={offer} timer={timers.get(id)} descOpen={descOpen.includes(id)}
              onDesc={() => setDescOpen(toggleIn(descOpen, id))} onShowMap={showMap} />
          </div>
        )}
      </div>
    );
  };

  const body = st !== "data" ? (
    <PanelStateView state={st} icon={offer ? Inbox : Flag} empty={offer ? t("missions.no_offers") : t("missions.none")}
      emptyHint={offer ? t("missions.no_offers_hint") : t("missions.none_hint")} rows={5} />
  ) : (
    <div className="grid min-h-0 flex-1 grid-cols-1 @[60rem]/mp:grid-cols-[minmax(0,46fr)_minmax(0,54fr)]">
      <div className="@container flex min-h-0 min-w-0 flex-col @[60rem]/mp:border-r">
        <FitScroll ref={box} deps={keys.join(",") + cfg.closed.join(",") + (inline ? selId : "")}>
          <div role="list" aria-label={t("missions.list_label")} tabIndex={0} onKeyDown={onKey} className="outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" data-missions-list={tab}>
            {groups.map((g) => {
              const open = !cfg.closed.includes(tab + ":" + g.key);
              const subOf = (m: Any) => g.subs.find((s) => s.items.includes(m)) || null;
              let lastSub: string | null = null;
              return (
                <div key={g.key} data-mission-group={g.key}>
                  <GroupHeader id={g.key} title={t((offer ? "missions.og_" : "missions.g_") + g.key)} count={g.count} open={open}
                    onToggle={() => toggleGroup(g.key)} tone={g.active ? "mission" : null} />
                  {open && g.items.map((m) => {
                    const s = subOf(m);
                    const head = s && s.id !== lastSub ? s : null;
                    lastSub = s ? s.id : null;
                    return (
                      <div key={String(m.id)}>
                        {head && <div className="truncate border-b border-border/50 px-2.5 pt-1.5 pb-0.5 text-xs font-semibold text-muted-foreground" data-mission-subgroup>{head.name}</div>}
                        {row(m)}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </FitScroll>
      </div>
      <div className="hidden min-h-0 min-w-0 flex-col @[60rem]/mp:flex" data-mission-pane>
        {sel ? (
          <FitScroll deps={String(sel.id) + descOpen.join(",")}>
            <MissionDetail m={sel} offer={offer} timer={timers.get(String(sel.id))} descOpen={descOpen.includes(String(sel.id))}
              onDesc={() => setDescOpen(toggleIn(descOpen, String(sel.id)))} onShowMap={showMap} />
          </FitScroll>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">{t("missions.select_hint")}</div>
        )}
      </div>
    </div>
  );

  return (
    <div className="@container/mp flex min-h-0 flex-1 flex-col">
      {act && <ActiveMission m={act} timer={timers.get(String(act.id))} guidance={gsum}
        distance={dist !== null ? t("missions.away", { d: f.dist(dist) }) : null} onShowMap={() => showGuidanceOnMap()} />}
      {tabs}
      {body}
    </div>
  );
}
