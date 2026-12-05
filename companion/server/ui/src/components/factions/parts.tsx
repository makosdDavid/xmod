// Factions view pieces: the -30..+30 relation bar, the licence pips, a licence line, the relation text.
// Colours: game tokens only (index.css --x4-* from colors.xml); the faction's own colour comes from the data.
import { Check, Lock, X } from "lucide-react";
import { useT } from "@/core/hooks";
import { cn } from "@/lib/utils";
import {
  rankColor, RANGES, relPct, relSigned, TICKS, tiers, type Faction, type Licence,
} from "@/lib/factions";

const mix = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

/** the faction's own colour (bridge col), a neutral grey without one */
export function factionRgb(f: Faction): string {
  return f.col ? `rgb(${f.col.r},${f.col.g},${f.col.b})` : "var(--x4-text-off)";
}

/** relation bar on the common -30..+30 scale: faint range bands, threshold ticks, 0 line, fill from 0 */
export function RelationBar({ f, className, band = 10 }: { f: Faction; className?: string; band?: number }) {
  const v = f.rel, a = relPct(Math.min(0, v)), b = relPct(Math.max(0, v)), col = rankColor(f);
  return (
    <span className={cn("relative block h-2.5 w-full", className)} data-relbar={v} aria-hidden>
      {RANGES.map((r) => (
        <span key={r.id} className="absolute inset-y-0" style={{ left: `${relPct(r.min)}%`, width: `${relPct(r.max) - relPct(r.min)}%`, background: mix(r.color, band) }} />
      ))}
      {TICKS.map((t) => <span key={t} className="absolute -inset-y-0.5 w-px bg-foreground/35" style={{ left: `${relPct(t)}%` }} />)}
      <span className="absolute -inset-y-[3px] left-1/2 w-px bg-(--x4-text-off)" />
      <span className="absolute inset-y-[18%]" style={{ left: `${a}%`, width: `${b - a}%`, background: col }} />
      <span className="absolute -inset-y-[3px] w-[3px] -translate-x-1/2" style={{ left: `${relPct(v)}%`, background: col }} />
    </span>
  );
}

/** one pip per licence, grouped by threshold: owned = text_positive, reachable now = highlight, else open */
export function LicencePips({ f, className }: { f: Faction; className?: string }) {
  if (!f.lic.length) return null;
  return (
    <span className={cn("inline-flex items-center gap-1", className)} aria-hidden>
      {tiers(f).map((t) => (
        <span key={t.mr} className="inline-flex gap-px">
          {t.list.map((l, i) => (
            <i key={i} className={cn("block h-2.5 w-[5px] border",
              l.has ? "border-pos bg-pos" : l.mr <= f.rel ? "border-primary bg-primary/35" : "border-(--x4-text-off)")} />
          ))}
        </span>
      ))}
    </span>
  );
}

/** "+13 Friend" in the range colour (the game's relation text, menu_diplomacy.lua:1696) + the lock */
export function RelationText({ f, className }: { f: Faction; className?: string }) {
  const { t } = useT();
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1 tabular-nums", className)} style={{ color: rankColor(f) }}>
      <span className="truncate" title={f.rr || f.rn || ""}>{relSigned(f.rel)} {f.rn || ""}</span>
      {f.lk && <span className="inline-flex shrink-0" title={f.lrl || f.lr || t("factions.locked")} data-locked><Lock className="size-3.5 text-(--x4-text-off)" aria-label={t("factions.locked")} /></span>}
    </span>
  );
}

/** a licence line like the game's licence tab (:1778-1782): green tick if owned, red cross and the
 *  inactive grey otherwise; price when it has one; "Available now" when the relation already allows it */
export function LicenceLine({ l, f, desc }: { l: Licence; f: Faction; desc?: string }) {
  const { t, f: fmt } = useT();
  const now = !l.has && l.mr <= f.rel;
  const price = l.pr > 0 ? fmt.money(l.pr) : null;
  return (
    <div className={cn("grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-1.5 py-px", (l.pre || l.bas) && "pl-4")} data-licence={l.t} data-has={l.has ? "1" : "0"}
      data-sub={l.pre || l.bas ? "1" : undefined}>
      {l.has ? <Check className="size-3.5 text-pos" strokeWidth={3} aria-label={t("factions.owned")} /> : <X className="size-3.5 text-neg" strokeWidth={3} aria-hidden />}
      <span className={cn("truncate", l.has || now ? "text-foreground" : "text-(--x4-text-off)")} title={desc ? `${l.n || l.t}
${desc}` : l.n || l.t}>{l.n || l.t}</span>
      <span className={cn("whitespace-nowrap tabular-nums", now ? "text-primary" : "text-muted-foreground")}>
        {now ? t("factions.available") + (price ? " · " + price : "") : price ?? ""}
      </span>
    </div>
  );
}
