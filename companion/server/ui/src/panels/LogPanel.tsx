// Logbook (redesign plan section 5): the game's logbook (menu_playerinfo.lua:2794-2993) as a live list.
//  - category tabs in the game's order with icons (:380-391), entry counts and unread badges;
//  - time groups (now / last hour / earlier) under section headers; text search (transient, not saved);
//  - colours by meaning, the game's colours only (lib/logview.ts); no row tint; the game's 1 px separator;
//  - an entry with an object / sector opens it on the map or in the details.
// The selected category is remembered (core/logbook.ts), the search is not (it is a "find", not a scope).
import { useRef, useState } from "react";
import { CheckCheck, ScrollText, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GroupHeader, PanelStateView } from "@/components/blocks";
import { FitScroll } from "@/components/FitScroll";
import { CategoryTabs, LogEntry } from "@/components/log/parts";
import { useBus, useT } from "@/core/hooks";
import { entries, logCat, LOG_TABS, markAllRead, readT, setLogCat, unread, type LogTab } from "@/core/logbook";
import { useListNav } from "@/core/listnav";
import { getMap } from "@/core/mapHost";
import { connState, S, select, type Any } from "@/core/store";
import { setView } from "@/core/ui";
import { entryTarget, groupByTime, isUnread, matchesQuery } from "@/lib/logview";
import { panelState } from "@/lib/panelState";

const keyOf = (e: Any) => `${e.cat}|${e.t}|${e.ti}`;

export function LogPanel() {
  const { t, f } = useT();
  useBus(["log", "ticker", "messages", "logread", "status"], 400);
  useBus(["player"], 15000);
  const box = useRef<HTMLDivElement | null>(null);
  const [q, setQ] = useState("");
  const cat = logCat();
  const all = entries(cat);
  const rt = readT(cat);
  const now = S.player ? Number(S.player.gametime) : null;
  const shown: Any[] = [];
  for (let i = all.length - 1; i >= 0 && shown.length < 400; i--) if (matchesQuery(all[i], q)) shown.push(all[i]);
  const groups = groupByTime(shown, Number.isFinite(now) ? now : null);
  const keys = shown.map(keyOf);

  const onMap = (e: Any) => {
    const tg = entryTarget(e);
    if (!tg) return;
    setView("map");
    if (tg.obj) { select({ kind: "obj", id: tg.obj, from: "log" }); getMap()?.centerOn(tg.obj); }
    else if (tg.sector) select({ kind: "sector", id: tg.sector, from: "log" });
  };
  const onDetails = (e: Any) => { const tg = entryTarget(e); if (tg && tg.obj) select({ kind: "obj", id: tg.obj, from: "log" }); };
  const cur = useListNav("log", keys, (k) => { const e = shown.find((x) => keyOf(x) === k); if (e && entryTarget(e)) onDetails(e); }, box);

  const got = S.got.has("logbook") || S.got.has("stats");     // the bridge sends no logbook message for an empty logbook
  const st = panelState(connState(), got, all.length > 0);
  const count = (k: LogTab) => entries(k).length;

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-2.5 py-1.5">
        <CategoryTabs tabs={LOG_TABS} value={cat} onChange={(v) => { setLogCat(v); box.current?.scrollTo({ top: 0 }); }} count={count} unread={unread} />
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <div className="relative w-44 min-w-0 @[44rem]:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("log.search")} aria-label={t("log.search")}
              className="h-7 pl-7 text-xs" data-log-search spellCheck={false} />
          </div>
          <Button variant="ghost" size="sm" onClick={markAllRead} title={t("log.mark_read_tip")} className="h-7 shrink-0 gap-1 px-2 text-xs" data-log-markread>
            <CheckCheck className="size-3.5" /><span className="hidden @[36rem]:inline">{t("log.mark_read")}</span>
          </Button>
        </div>
      </div>
      {st !== "data" ? (
        <PanelStateView state={st} icon={ScrollText} empty={t("log.empty")} emptyHint={t("log.empty_hint")} rows={6} />
      ) : !shown.length ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center" data-log-nomatch>
          <span className="text-sm text-muted-foreground">{q ? t("log.no_match", { q }) : t("log.empty")}</span>
          {q && <Button size="xs" onClick={() => setQ("")}><X />{t("log.clear_search")}</Button>}
        </div>
      ) : (
        <FitScroll ref={box} deps={keys.length + cat + q}>
          <div role="list" aria-label={t("log.list_label")} data-log-list>
            {groups.map((g) => (
              <div key={g.key} data-log-group={g.key}>
                <GroupHeader title={t("log.group_" + g.key)} count={g.items.length} />
                {g.items.map((e) => {
                  const k = keyOf(e);
                  return (
                    <div key={k} data-key={k} role="listitem" onClick={entryTarget(e) ? () => onDetails(e) : undefined}
                      className={entryTarget(e) ? "cursor-pointer" : undefined}>
                      <LogEntry e={e} showCat={cat === "all"} unread={isUnread(e, cat, rt)} ago={f.ago(e.t, now) ?? ""} isCursor={k === cur}
                        onMap={onMap} onDetails={onDetails} />
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </FitScroll>
      )}
    </>
  );
}
