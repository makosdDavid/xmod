// Logbook parts: the category tabs and one entry. The entry mirrors the game's logbook (menu_playerinfo.lua:
// 2947-2993): bold title (white, text_logbook_highlight when highlighted), the text indented below, entity /
// faction and money (text_positive / text_negative, bonus in brackets) on the last line, no row tint, entries
// separated by a 1 px row_title line (:2989-2991). The interaction (:2951-2958) becomes "Show on map" /
// "Details". Category icons follow the game's tab order (:380-391); colours by meaning (lib/logview.ts).
import { Bell, Handshake, Info, Lightbulb, Mail, MapPin, Newspaper, ScrollText, ShieldAlert, Flag, Wrench, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/core/hooks";
import type { LogTab } from "@/core/logbook";
import { entryTarget, entryTone } from "@/lib/logview";
import { toNum } from "@/lib/format";
import { cn } from "@/lib/utils";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const CAT_ICON: Record<string, LucideIcon> = {
  all: ScrollText, general: Info, missions: Flag, news: Newspaper, diplomacy: Handshake, alerts: ShieldAlert,
  upkeep: Wrench, tips: Lightbulb, ticker: Bell, inbox: Mail,
};
const MARK_CLS = { mission: "text-mission", alert: "text-log-highlight", tip: "text-primary", neutral: "text-muted-foreground" } as const;

/** the category tabs: icon, name (wide), entry count, unread badge; icons only when the panel is narrow */
export function CategoryTabs({ tabs, value, onChange, count, unread }: {
  tabs: readonly LogTab[]; value: LogTab; onChange: (v: LogTab) => void; count: (k: LogTab) => number; unread: (k: LogTab) => number;
}) {
  const { t } = useT();
  return (
    <div className="flex min-w-0 flex-wrap gap-1" role="tablist" aria-label={t("log.category")}>
      {tabs.map((k) => {
        const I = CAT_ICON[k] || ScrollText, on = value === k, u = unread(k), n = count(k);
        const label = t("log.cat_" + k);
        const tone = k === "alerts" && u > 0 ? "text-log-highlight" : k === "missions" ? "text-mission" : k === "tips" ? "text-primary" : "";
        return (
          <Tooltip key={k} delayDuration={400}>
            <TooltipTrigger asChild>
              <button type="button" role="tab" aria-selected={on} aria-label={`${label}: ${n}${u ? ", " + t("log.unread_n", { n: u }) : ""}`}
                onClick={() => onChange(k)} data-log-tab={k}
                className={cn("relative inline-flex h-7 items-center gap-1.5 rounded-sm border border-input bg-sub-head px-2 text-[0.8rem] font-semibold hover:bg-(--x4-button-hover) focus-visible:outline-2 focus-visible:outline-ring", on && "x4-on")}>
                <I className={cn("size-3.5 shrink-0", !on && tone)} aria-hidden />
                <span className="hidden @[44rem]:inline">{label}</span>
                <span className="hidden font-normal tabular-nums text-foreground/75 @[32rem]:inline">{n}</span>
                {u > 0 && <span className={cn("size-1.5 shrink-0", k === "alerts" ? "bg-bad" : "bg-primary")} aria-hidden data-log-unread={u} />}
              </button>
            </TooltipTrigger>
            <TooltipContent>{label} · {t("log.entries_n", { n })}{u ? " · " + t("log.unread_n", { n: u }) : ""}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** one logbook entry */
export function LogEntry({ e, showCat, unread, ago, isCursor, onMap, onDetails }: {
  e: Any; showCat: boolean; unread: boolean; ago: string; isCursor: boolean; onMap: (e: Any) => void; onDetails: (e: Any) => void;
}) {
  const { t, f } = useT();
  const tone = entryTone(e);
  const target = entryTarget(e);
  const I = CAT_ICON[String(e.cat)] || ScrollText;
  const mo = toNum(e.mo), bo = toNum(e.bo);
  const meta = [e.en, e.fa, e.so].filter((x) => typeof x === "string" && x.trim()).join(" · ");
  return (
    <div className={cn("relative border-b border-panel-head px-3 py-2 text-[0.85rem]", unread && "shadow-[inset_3px_0_0_var(--x4-azure-bright)]", isCursor && "x4-sel bg-section")}
      data-log-hl={e.hl || e.ua || e.cat === "alerts" ? "1" : undefined} data-log-unread-row={unread ? "1" : undefined}>
      <div className="flex min-w-0 items-baseline gap-2">
        <I className={cn("size-3.5 shrink-0 translate-y-[0.15rem]", MARK_CLS[tone.mark])} aria-hidden data-log-mark={tone.mark} />
        {unread && <span className="sr-only">{t("log.unread")}</span>}
        <span className={cn("min-w-0 flex-1 font-bold break-words", tone.title === "alert" ? "text-log-highlight" : "text-foreground")} data-log-title>{e.ti || ""}</span>
        {target && (
          <span className="flex shrink-0 gap-1 self-center">
            <Button size="xs" variant="ghost" className="h-6 px-1.5" onClick={(ev) => { ev.stopPropagation(); onMap(e); }}
              aria-label={t("log.show_on_map")} title={t("log.show_on_map")} data-log-map>
              <MapPin /><span className="hidden @[36rem]:inline">{t("log.map_short")}</span>
            </Button>
            {target.obj && (
              <Button size="xs" variant="ghost" className="h-6 px-1.5" onClick={(ev) => { ev.stopPropagation(); onDetails(e); }}
                aria-label={t("log.open_details")} title={t("log.open_details")} data-log-details>
                <Info /><span className="hidden @[36rem]:inline">{t("log.details_short")}</span>
              </Button>
            )}
          </span>
        )}
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums" title={f.gameTime(e.t) ?? ""}>{ago}</span>
      </div>
      {e.tx && <div className="mt-0.5 line-clamp-3 pl-5.5 text-foreground" title={e.tx} data-log-text>{e.tx}</div>}
      {(meta || mo || bo || showCat) && (
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-5.5 text-xs text-muted-foreground">
          {showCat && <span className="shrink-0">{t("log.cat_" + e.cat, { defaultValue: e.cat || "" })}</span>}
          {meta && <span className="min-w-0 truncate">{meta}</span>}
          {mo ? <span className={cn("shrink-0 tabular-nums", mo >= 0 ? "text-pos" : "text-neg")} data-log-money>{(mo > 0 ? "+" : "") + (f.money(mo) ?? "")}</span> : null}
          {bo ? <span className={cn("shrink-0 tabular-nums", bo >= 0 ? "text-pos" : "text-neg")}>({t("log.bonus")} {(bo > 0 ? "+" : "") + (f.money(bo) ?? "")})</span> : null}
        </div>
      )}
    </div>
  );
}
