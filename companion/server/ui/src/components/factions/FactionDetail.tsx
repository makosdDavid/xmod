// The selected faction (the game's faction details, menu_diplomacy.lua:1559-1860): banner, relation gauge with
// the way to the next threshold, key figures, licences (owned / obtainable, by threshold), known sectors with
// "show on map", and the relation changes the logbook names. Only what the bridge sends is shown.
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionTitle } from "@/components/bits";
import { useT } from "@/core/hooks";
import { cn } from "@/lib/utils";
import {
  gameRangeName, licAvailable, licOwned, nameColor, nextThreshold, RANGES, relPct, relSigned, thresholdColor, tiers,
  type Faction, type RelChange, type SectorRef,
} from "@/lib/factions";
import { factionRgb, LicenceLine, LicencePips, RelationBar, RelationText } from "./parts";

const mix = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

export function useThresholdName() {
  const { t } = useT();
  return (mr: number) => {
    const r = mr <= -10 ? "general" : (RANGES.find((x) => mr >= x.min && mr < x.max) || RANGES[4]).id;
    return r === "general" ? t("factions.general") : gameRangeName(r) ?? t("factions.r_" + r);
  };
}

function Gauge({ f }: { f: Faction }) {
  const { t } = useT();
  const thName = useThresholdName();
  const nt = nextThreshold(f);
  const labels = [-30, -25, -10, 0, 10, 20, 30];
  let bracket: React.ReactNode = null;
  if (nt.kind === "next") {
    const a = relPct(f.rel), b = relPct(nt.mr), lo = Math.min(a, b), w = Math.abs(b - a), c = (a + b) / 2;
    bracket = (
      <div className="relative h-8" data-next-threshold={nt.mr}>
        <span className="absolute top-0 max-w-full truncate font-semibold whitespace-nowrap text-primary"
          style={{ left: `${c}%`, transform: `translateX(-${c}%)` }}>
          {t("factions.to_go", { n: nt.gap })} → {thName(nt.mr)} ({relSigned(nt.mr)}) · {t("factions.unlocks", { n: nt.unlock.length })}
        </span>
        <span className="absolute top-6 h-2 border-2 border-b-0 border-primary" style={{ left: `${lo}%`, width: `${w}%` }} />
      </div>
    );
  }
  return (
    <div className="px-1">
      {bracket}
      <div className="relative h-5 text-xs">
        {RANGES.map((r) => (
          <span key={r.id} className="absolute -translate-x-1/2 font-semibold whitespace-nowrap" style={{ left: `${(relPct(r.min) + relPct(r.max)) / 2}%`, color: r.color }}>
            {gameRangeName(r.id) ?? t("factions.r_" + r.id)}
          </span>
        ))}
      </div>
      <RelationBar f={f} band={16} className="h-6" />
      <div className="relative mt-1 h-5 text-xs text-muted-foreground tabular-nums">
        {labels.map((v) => (
          <span key={v} className="absolute" style={{ left: `${relPct(v)}%`, transform: `translateX(-${relPct(v)}%)` }}>{relSigned(v)}</span>
        ))}
      </div>
    </div>
  );
}

function Figure({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 bg-card px-3 py-1.5">
      <div className="truncate text-xs text-muted-foreground">{k}</div>
      <div className="flex min-w-0 items-center gap-2 text-lg leading-snug font-bold tabular-nums">{children}</div>
    </div>
  );
}

export function FactionDetail({ f, sectors, changes, now, onShowSector, onShowAll, descs }: {
  f: Faction; sectors: SectorRef[]; changes: RelChange[]; now: number | null; onShowSector: (s: SectorRef) => void;
  onShowAll?: (() => void) | null; descs?: Record<string, string> | null;
}) {
  const { t, f: fmt } = useT();
  const thName = useThresholdName();
  const nt = nextThreshold(f), tr = tiers(f, fmt.compare), own = licOwned(f), tot = f.lic.length, avail = licAvailable(f);
  const column = (has: boolean) => {
    const blocks = tr.map((x) => ({ x, ls: x.list.filter((l) => l.has === has) })).filter((b) => b.ls.length);
    if (!blocks.length) return <div className="text-(--x4-text-off)">–</div>;
    return blocks.map(({ x, ls }) => (
      <div key={x.mr} className="mb-2">
        <div className="flex justify-between gap-2 pt-1 font-semibold">
          <span style={{ color: thresholdColor(x.mr) }}>{t("factions.tier", { name: thName(x.mr), mr: relSigned(x.mr) })}</span>
          <span className="text-muted-foreground tabular-nums">{ls.length}</span>
        </div>
        <div className="pl-2">{ls.map((l, i) => <LicenceLine key={(l.t || "") + i} l={l} f={f} desc={descs && l.t ? descs[l.t] : undefined} />)}</div>
      </div>
    ));
  };
  return (
    <div className="@container flex flex-col gap-3 pb-3" data-faction-detail={f.id}>
      <div className="grid min-h-16 grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-4 border-b pr-4" style={{ background: mix(factionRgb(f), 16) }}>
        <span className="self-stretch" style={{ background: factionRgb(f) }} />
        <h3 className="truncate text-2xl font-bold" style={{ color: nameColor(f) }} title={f.n}>[{f.sn}] {f.n}</h3>
        <span className="flex flex-col items-end">
          <RelationText f={f} className="text-xl font-bold" />
          {f.lk && (f.lr || f.lrl) && <span className="text-xs text-muted-foreground" title={f.lrl || f.lr} data-lock-reason>{f.lr || f.lrl}</span>}
        </span>
      </div>
      <div className="px-4"><Gauge f={f} /></div>
      <div className="mx-4 grid grid-cols-2 gap-px border bg-border @[44rem]:grid-cols-4">
        <Figure k={t("factions.next")}>
          {nt.kind === "next" ? (
            <><span style={{ color: thresholdColor(nt.mr) }}>{thName(nt.mr)} {relSigned(nt.mr)}</span>
              <span className="truncate text-sm font-normal">· {t("factions.to_go", { n: nt.gap })}</span></>
          ) : <span className="truncate text-sm font-normal">{nt.kind === "top" ? t("factions.top") : t("factions.no_licences")}</span>}
        </Figure>
        <Figure k={t("factions.licences_title")}><span>{own}/{tot}</span><LicencePips f={f} className="hidden @[56rem]:inline-flex" /></Figure>
        <Figure k={t("factions.available")}><span className={avail.length ? "text-primary" : "text-(--x4-text-off)"}>{avail.length}</span></Figure>
        <Figure k={t("factions.known")}><span>{sectors.length}</span></Figure>
      </div>
      <div className="px-4">
        <SectionTitle className="mt-1">{t("factions.licences_title")}</SectionTitle>
        {tot ? (
          <div className="grid gap-x-6 @[44rem]:grid-cols-2">
            <div><div className="mb-1 flex justify-between border-b py-1 font-bold"><span>{t("factions.owned")}</span><span className="tabular-nums">{own}</span></div>{column(true)}</div>
            <div><div className="mb-1 flex justify-between border-b py-1 font-bold"><span>{t("factions.obtainable")}</span><span className="tabular-nums">{tot - own}</span></div>{column(false)}</div>
          </div>
        ) : <div className="py-3 text-center text-muted-foreground" data-no-licences>{t("factions.no_licences")}</div>}
      </div>
      <div className={cn("grid gap-x-6 px-4", changes.length > 0 && "@[44rem]:grid-cols-2")}>
        <div>
          <SectionTitle className="mt-1" right={<>
            <span className="font-normal text-muted-foreground tabular-nums">({sectors.length})</span>
            {onShowAll && sectors.length > 0 && (
              <Button size="xs" onClick={onShowAll} data-show-all title={t("factions.show_all_tip")}><MapPin />{t("factions.show_all")}</Button>
            )}</>}>{t("factions.known")}</SectionTitle>
          {sectors.length ? (
            <div className="grid gap-x-4 @[30rem]:grid-cols-2">
              {sectors.map((s) => (
                <div key={s.id} className="flex min-w-0 items-center justify-between gap-2 py-0.5">
                  <span className="truncate" title={s.name}>{s.name}</span>
                  <Button size="icon-xs" aria-label={t("factions.show_map_tip", { name: s.name })} title={t("factions.show_map_tip", { name: s.name })}
                    data-show-sector={s.id} onClick={() => onShowSector(s)}><MapPin /></Button>
                </div>
              ))}
            </div>
          ) : <div className="py-1 text-muted-foreground">{t("factions.no_sectors")}</div>}
        </div>
        {changes.length > 0 && (
          <div data-relation-changes>
            <SectionTitle className="mt-1">{t("factions.recent")}</SectionTitle>
            {changes.slice(0, 4).map((c, i) => (
              <div key={i} className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-3 py-0.5">
                <span className="text-muted-foreground tabular-nums">{fmt.ago(c.t, now) ?? ""}</span>
                <span className="truncate" title={[c.reason, c.cause].filter(Boolean).join(" · ")}>
                  {c.delta !== null && <span className={cn("tabular-nums", c.delta >= 0 ? "text-pos" : "text-neg")}>{c.delta >= 0 ? "+" : "−"}{fmt.num(Math.abs(c.delta), Number.isInteger(c.delta) ? 0 : 2)}</span>}
                  {c.cause && <span className="text-muted-foreground"> · {t("factions.event_with", { name: c.cause })}</span>}
                  {c.reason && <span className="text-muted-foreground">{c.delta !== null ? " · " : ""}{c.reason}</span>}
                  {c.now !== null && c.now !== undefined && <span className="text-muted-foreground"> · {t("factions.now_rel", { v: relSigned(c.now) })}</span>}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

