// Factions: the game's diplomacy menu as a list + detail (menu_diplomacy.lua:1123-1292 list, :1559-1860 detail).
// One component, two sizes by container width (no viewport breakpoints): wide = toolbar + list left + the selected
// faction right; narrow (a dashboard panel) = the list + a one-line summary of the selection with "Open" (maximise).
// No scrollbars: lists show what fits plus a "+N more" pill (FitScroll). Model: lib/factions.ts.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Search, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Empty } from "@/components/bits";
import { FilterBar } from "@/components/FilterBar";
import { FitScroll } from "@/components/FitScroll";
import { FactionDetail, useThresholdName } from "@/components/factions/FactionDetail";
import { factionRgb, LicencePips, RelationBar, RelationText } from "@/components/factions/parts";
import { useBus, useSettings, useT } from "@/core/hooks";
import { moveList, useListNav } from "@/core/listnav";
import { S, select as selectOnMap } from "@/core/store";
import { setView, toggleMax } from "@/core/ui";
import { canHighlightSectors, highlightSectorsOnMap } from "@/core/mapHost";
import {
  applyGameRanges, FILTERS, filterCounts, knownSectors, licAvailable, licOwned, matchesFilter, matchesText, nameColor, nextThreshold, normalize,
  relationChanges, relSigned, sortFactions, thresholdColor, type Faction, type FilterKey, type SectorRef, type SortKey,
} from "@/lib/factions";
import { cn } from "@/lib/utils";

const SEL_KEY = "x4c.factions.sel";       // the selection lasts for the browser session
const readSel = () => { try { return sessionStorage.getItem(SEL_KEY); } catch { return null; } };
const writeSel = (v: string) => { try { sessionStorage.setItem(SEL_KEY, v); } catch { /* blocked */ } };

// list columns by the LIST's own width (@container on the list column)
const COLS = "grid grid-cols-[0.75rem_minmax(0,1fr)_6.75rem_2.75rem] items-center gap-x-2.5 px-2.5 " +
  "@[26rem]:grid-cols-[0.75rem_minmax(0,1fr)_6.75rem_minmax(4rem,9rem)_2.75rem] " +
  "@[44rem]:grid-cols-[0.75rem_minmax(0,1fr)_7.25rem_minmax(7rem,12rem)_10.5rem]";

function HoverText({ f }: { f: Faction }) {
  const { t } = useT();
  const thName = useThresholdName();
  const nt = nextThreshold(f), av = licAvailable(f);
  return (
    <div className="flex flex-col gap-0.5 text-[0.8rem] leading-snug" data-faction-tip={f.id}>
      <b>[{f.sn}] {f.n}</b>
      <RelationText f={f} />
      <span><span className="text-muted-foreground">{t("factions.licences_title")}:</span> <span className="tabular-nums">{licOwned(f)}/{f.lic.length}</span></span>
      {nt.kind === "next" && (
        <span><span className="text-muted-foreground">{t("factions.next")}:</span>{" "}
          <span style={{ color: thresholdColor(nt.mr) }}>{thName(nt.mr)} {relSigned(nt.mr)}</span> <span className="tabular-nums">({t("factions.to_go", { n: nt.gap })})</span></span>
      )}
      {av.length > 0 && <span className="text-primary">{t("factions.available")}: {av.map((l) => l.n || l.t).join(", ")}</span>}
    </div>
  );
}

export function FactionsPanel() {
  const { t, f: fmt } = useT();
  useBus(["factions", "galaxy", "log", "status", "player"], 500);
  const [cfg, setCfg] = useSettings("factions", { sort: "relation" as SortKey, desc: false, f: "all" as FilterKey, q: "" });
  const box = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const all = useMemo(() => { applyGameRanges(S.factionsMeta?.ranges); return S.factionList.map(normalize); }, [S.factionList]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = filterCounts(all);
  const shown = sortFactions(all.filter((x) => matchesFilter(x, cfg.f) && matchesText(x, cfg.q)), cfg.sort, cfg.desc, fmt.compare);
  const keys = shown.map((x) => x.id);

  const [selId, setSelId] = useState<string | null>(readSel);
  const sel = shown.find((x) => x.id === selId) || shown[0] || null;
  const curKey = useRef<string | null>(null);
  const cur = useListNav("factions", keys, (k) => choose(k), box);
  curKey.current = cur;
  // the shared list cursor (arrow keys, in-game list hotkeys) moves the selection, like the game's list
  useEffect(() => { if (cur && cur !== selId && keys.includes(cur)) { setSelId(cur); writeSel(cur); } }, [cur]); // eslint-disable-line react-hooks/exhaustive-deps

  function choose(k: string) {
    setSelId(k); writeSel(k);
    // keep the shared cursor on the chosen row, so the arrow keys continue from it
    const i = keys.indexOf(k), c = curKey.current ? keys.indexOf(curKey.current) : -1;
    if (i < 0) return;
    if (c < 0) { moveList("factions", 1); if (i) moveList("factions", i); } else if (i !== c) moveList("factions", i - c);
  }
  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k !== "ArrowDown" && k !== "ArrowUp" && k !== "Home" && k !== "End" && k !== "Enter") return;
    e.preventDefault(); e.stopPropagation();
    if (!keys.length) return;
    const i = sel ? keys.indexOf(sel.id) : -1;
    if (k === "Enter") { const foot = rootRef.current?.querySelector<HTMLElement>("[data-factions-narrow]"); if (foot && foot.offsetParent !== null) toggleMax("factions"); return; }
    const n = k === "Home" ? 0 : k === "End" ? keys.length - 1 : Math.max(0, Math.min(keys.length - 1, i + (k === "ArrowDown" ? 1 : -1)));
    choose(keys[n]);
  };
  const sortBy = (k: SortKey) => setCfg(k === cfg.sort ? { desc: !cfg.desc } : { sort: k, desc: false });

  const sectors = useMemo(() => new Map<string, SectorRef[]>(), [S.sectors]); // eslint-disable-line react-hooks/exhaustive-deps
  const sectorsOf = (id: string) => { let s = sectors.get(id); if (!s) { s = knownSectors(id, S.sectors.values(), fmt.compare); sectors.set(id, s); } return s; };
  const changes = useMemo(() => relationChanges(S.log, all), [S.log.length, all]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = S.player ? S.player.gametime : null;
  const showSector = (s: SectorRef) => { setView("map"); selectOnMap({ kind: "sector", id: s.id, from: "factions" }); };
  // "Show all on map": the map module's highlightSectors (v1.4) when present; hidden otherwise
  const showAll = (f: Faction) => canHighlightSectors() ? () => { highlightSectorsOnMap(sectorsOf(f.id).map((x) => x.id), f.n); } : null;
  const descs = (S.factionsMeta && S.factionsMeta.ld && typeof S.factionsMeta.ld === "object") ? (S.factionsMeta.ld as Record<string, string>) : null;

  if (!all.length) {
    return <Empty icon={Shield} title={S.status ? t("factions.empty") : t("factions.loading")} className="flex-1" />;
  }
  const sortIcon = (k: SortKey) => cfg.sort === k ? (cfg.desc ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : null;
  const head = (
    <div className={cn(COLS, "h-7 shrink-0 bg-panel-head-solid text-[0.8rem] font-bold")} role="presentation">
      <span />
      <button type="button" className="flex min-w-0 items-center gap-1 text-left" onClick={() => sortBy("name")} data-sort-head="name">
        <span className="truncate">{t("factions.c_faction")}</span>{sortIcon("name")}</button>
      <button type="button" className="flex min-w-0 items-center gap-1 text-left" onClick={() => sortBy("relation")} data-sort-head="relation">
        <span className="truncate">{t("factions.c_relation")}</span>{sortIcon("relation")}</button>
      <span className="hidden justify-between font-normal tabular-nums @[26rem]:flex"><span>−30</span><span>0</span><span>+30</span></span>
      <span className="text-right">{t("factions.c_licences")}</span>
    </div>
  );
  const rows = shown.map((x) => {
    const isSel = !!sel && x.id === sel.id;
    return (
      <Tooltip key={x.id} delayDuration={450}>
        <TooltipTrigger asChild>
          <div data-key={x.id} role="listitem" aria-current={isSel ? "true" : undefined} onClick={() => choose(x.id)}
            className={cn(COLS, "min-h-[1.875rem] cursor-pointer border-b border-border/50 py-1 text-[0.85rem] hover:bg-frame",
              isSel && "x4-sel bg-section group-focus-visible/list:shadow-[inset_0_0_0_2px_var(--ring)]")}>
            <span className="size-3" style={{ background: factionRgb(x) }} />
            <span className="min-w-0 truncate" title={x.n}>
              <span className="font-semibold" style={{ color: nameColor(x) }} data-relation={x.h ? "hostile" : x.e ? "enemy" : "normal"}>{x.n || x.id}</span>
              {x.sn && <span className="hidden text-muted-foreground @[36rem]:inline"> [{x.sn}]</span>}
            </span>
            <RelationText f={x} />
            <RelationBar f={x} className="hidden @[26rem]:block" />
            <span className="flex items-center justify-end gap-2 tabular-nums">
              <LicencePips f={x} className="hidden @[44rem]:inline-flex" />
              <span className={x.lic.length ? "" : "text-(--x4-text-off)"}>{x.lic.length ? `${licOwned(x)}/${x.lic.length}` : "–"}</span>
            </span>
          </div>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="start" alignOffset={160} className="max-w-sm"><HoverText f={x} /></TooltipContent>
      </Tooltip>
    );
  });
  const list = (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {head}
      {shown.length ? (
        <FitScroll ref={box} deps={keys.join(",")}>
          <div role="list" aria-label={t("factions.list_label")} tabIndex={0} onKeyDown={onKey}
            className="group/list outline-none" data-factions-list>
            {rows}
          </div>
        </FitScroll>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-muted-foreground" data-factions-nomatch>
          <span>{t("factions.no_match")}</span>
          <Button size="xs" onClick={() => setCfg({ f: "all", q: "" })}>{t("factions.clear")}</Button>
        </div>
      )}
    </div>
  );
  const nt = sel ? nextThreshold(sel) : null;
  const thName = (mr: number) => mr <= -10 ? t("factions.general") : t("factions.r_" + (mr >= 20 ? "ally" : mr >= 10 ? "friend" : "neutral"));

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      {/* toolbar: sort (the game's three sort buttons), relation filter with counts, text filter */}
      <div className="hidden shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-2.5 py-1.5 @[44rem]:flex" data-factions-toolbar>
        <span className="text-xs text-muted-foreground">{t("factions.sort_by")}</span>
        <div className="flex gap-1" role="group" aria-label={t("factions.sort_by")}>
          {(["default", "name", "relation"] as SortKey[]).map((k) => (
            <Button key={k} size="xs" aria-pressed={cfg.sort === k} onClick={() => sortBy(k)} data-sort={k}>
              {t("factions.sort_" + k)}{k !== "default" && sortIcon(k)}
            </Button>
          ))}
        </div>
        <FilterBar value={cfg.f} onChange={(v) => setCfg({ f: v as FilterKey })} label={t("factions.filter_label")} wideAt="44rem"
          options={FILTERS.map((k) => ({ value: k, label: t("factions.f_" + k), badge: counts[k] }))} className="min-w-0" />
        <div className="relative w-48 min-w-0">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={cfg.q} onChange={(e) => setCfg({ q: e.target.value })} placeholder={t("factions.search")}
            aria-label={t("factions.search")} className="h-7 pl-7 text-xs" data-factions-search />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 @[60rem]:grid-cols-[minmax(0,42fr)_minmax(0,58fr)]">
        <div className="flex min-h-0 min-w-0 flex-col @[60rem]:border-r" data-factions-narrow-host>
          {list}
          {/* narrow: one-line summary of the selection + Open (maximise) */}
          {sel && (
            <div className="flex shrink-0 items-center gap-2 border-t-[3px] border-(--x4-header) px-2.5 py-1 text-[0.8rem] @[60rem]:hidden" data-factions-narrow>
              <span className="min-w-0 flex-1 truncate">
                <span className="mr-1.5 inline-block size-2.5 align-middle" style={{ background: factionRgb(sel) }} />
                <b style={{ color: nameColor(sel) }}>{sel.n}</b> · <RelationText f={sel} className="inline-flex align-bottom" />
                <span className="text-muted-foreground">
                  {nt && nt.kind === "next" && <> · {t("factions.next")}: <span style={{ color: thresholdColor(nt.mr) }}>{thName(nt.mr)} {relSigned(nt.mr)}</span> ({t("factions.to_go", { n: nt.gap })})</>}
                  {" · "}{t("factions.licences_title")} <span className="tabular-nums">{licOwned(sel)}/{sel.lic.length}</span>
                  {" · "}{t("factions.known")} <span className="tabular-nums">{sectorsOf(sel.id).length}</span>
                </span>
              </span>
              <Button size="xs" onClick={() => toggleMax("factions")} title={t("factions.open_tip")} data-factions-open>
                {t("factions.open")}<ChevronRight />
              </Button>
            </div>
          )}
        </div>
        <div className="hidden min-h-0 min-w-0 flex-col @[60rem]:flex">
          {sel ? (
            <FitScroll deps={sel.id}>
              <FactionDetail f={sel} sectors={sectorsOf(sel.id)} changes={changes.get(sel.id) || []} now={now} onShowSector={showSector}
                onShowAll={showAll(sel)} descs={descs} />
            </FitScroll>
          ) : null}
        </div>
      </div>
    </div>
  );
}
