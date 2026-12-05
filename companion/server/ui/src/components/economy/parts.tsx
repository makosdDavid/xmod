// Economy view pieces: KPI tile with sparkline, ranked bars (by type / partners / largest), the transaction log
// (columns as the game's: Transaction / Detail / Total / Age, sum row "Sum of displayed transactions",
// helper.lua:10862-10866, :10976-10978) and a chart's table view.
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FitScroll } from "@/components/FitScroll";
import { useT } from "@/core/hooks";
import { cn } from "@/lib/utils";
import { CATEGORIES, CATEGORY_COLOR, categoryCounts, sumRows, type Category, type ListFilter, type Ranked, type Row } from "@/lib/economy";
import { Sparkline } from "./charts";

export function Kpi({ label, value, sub, tone, spark, sparkColor }: {
  label: string; value: string | null; sub?: React.ReactNode; tone?: "pos" | "neg" | "gold"; spark?: number[]; sparkColor?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border border-border bg-card px-3 py-1.5" data-econ-kpi={label}>
      <div className="truncate text-xs text-muted-foreground" title={label}>{label}</div>
      <div className={cn("truncate text-lg leading-tight font-bold tabular-nums", tone === "pos" && "text-pos", tone === "neg" && "text-neg", tone === "gold" && "text-gold")}
        title={value ?? ""}>{value ?? "–"}</div>
      {sub && <div className="truncate text-xs text-muted-foreground tabular-nums">{sub}</div>}
      {spark && spark.length > 1 && <Sparkline values={spark} color={sparkColor || "var(--x4-text-low)"} label={label} />}
    </div>
  );
}

/** ranked horizontal bars: income part (text_positive) / expense part (text_negative), or one category colour;
 *  each row is a button that filters the transaction log (coordinated views) */
export function RankList({ items, selected, onSelect, colorOf, labelOf, empty }: {
  items: Ranked[]; selected: string | null; onSelect?: (key: string | null) => void;
  colorOf?: (r: Ranked) => string | null; labelOf?: (r: Ranked) => string; empty: string;
}) {
  const { f } = useT();
  if (!items.length) return <div className="px-1 py-1 text-xs text-muted-foreground">{empty}</div>;
  const max = Math.max(1, ...items.map((r) => r.inc + r.exp));
  const Tag = (onSelect ? "button" : "div") as "button";
  return (
    <div className="flex flex-col">
      {items.map((r) => {
        const col = colorOf ? colorOf(r) : null, on = selected === r.key;
        return (
          <Tag key={r.key} {...(onSelect ? { type: "button", "aria-pressed": on, onClick: () => onSelect(on ? null : r.key) } : {})} data-key={"r-" + r.key}
            className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 px-1 py-1 text-left text-[0.8rem]", onSelect && "hover:bg-frame",
              on && "x4-sel bg-section")}>
            <span className="flex min-w-0 items-center gap-1.5">
              {col && <i className="block size-2.5 shrink-0" style={{ background: col }} />}
              <span className="truncate" title={labelOf ? labelOf(r) : r.label}>{labelOf ? labelOf(r) : r.label}</span>
            </span>
            <span className={cn("tabular-nums", r.value >= 0 ? "text-pos" : "text-neg")}>{r.value > 0 ? "+" : ""}{f.money(r.value, true)}</span>
            <span className="col-span-2 flex h-1.5 bg-foreground/5" aria-hidden>
              {col ? <span style={{ width: `${((r.inc + r.exp) / max) * 100}%`, background: col }} /> : <>
                <span className="bg-pos" style={{ width: `${(r.inc / max) * 100}%` }} />
                <span className="bg-neg" style={{ width: `${(r.exp / max) * 100}%` }} />
              </>}
            </span>
          </Tag>
        );
      })}
    </div>
  );
}

export function TransactionLog({ rows, all, filter, setFilter, now, note, onClearSelection, selectionText }: {
  rows: Row[]; all: Row[]; filter: ListFilter; setFilter: (p: Partial<ListFilter>) => void; now: number | null;
  note?: string | null; onClearSelection: () => void; selectionText: string | null;
}) {
  const { t, f } = useT();
  const counts = categoryCounts(all);
  const total = sumRows(rows);
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col" data-econ-list>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-2 py-1.5">
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("economy.c_type")}>
          {(["all", ...CATEGORIES] as (Category | "all")[]).filter((c) => c === "all" || counts[c] > 0).map((c) => (
            <Button key={c} size="xs" aria-pressed={filter.cat === c} onClick={() => setFilter({ cat: c })} data-econ-cat={c}>
              {c !== "all" && <i className="block size-2" style={{ background: CATEGORY_COLOR[c] }} />}
              {c === "all" ? t("economy.all") : t("economy.c_" + c)} <span className="tabular-nums opacity-80">{counts[c]}</span>
            </Button>
          ))}
        </div>
        <div className="relative w-40 min-w-0">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={filter.q} onChange={(e) => setFilter({ q: e.target.value })} placeholder={t("economy.search")}
            aria-label={t("economy.search")} className="h-7 pl-7 text-xs" data-econ-search />
        </div>
        <div className="flex gap-1" role="group">
          {(["time", "amount"] as const).map((s) => (
            <Button key={s} size="xs" aria-pressed={filter.sort === s} onClick={() => setFilter({ sort: s, desc: true })}>{t("economy.sort_" + s)}</Button>
          ))}
        </div>
        {selectionText && (
          <Button size="xs" onClick={onClearSelection} className="ml-auto" data-econ-clear>{selectionText} ✕</Button>
        )}
      </div>
      {note && <div className="shrink-0 px-2 pb-1 text-xs text-muted-foreground" data-econ-note>{note}</div>}
      <div className="grid shrink-0 grid-cols-[0.6rem_minmax(0,1fr)_minmax(0,0.8fr)_7.5rem_5.5rem] gap-x-2 bg-(--x4-unselectable) px-2 py-0.5 text-xs font-bold">
        <span /><span>{t("economy.c_partner")}</span><span className="text-right">{t("economy.c_ware")}</span>
        <span className="text-right">{t("economy.c_amount")}</span><span className="text-right">{t("economy.c_time")}</span>
      </div>
      {rows.length ? (
        <FitScroll deps={rows.length + filter.cat + filter.q + filter.sort}>
          {rows.map((r) => (
            <div key={r.id} data-key={r.id} className="grid grid-cols-[0.6rem_minmax(0,1fr)_minmax(0,0.8fr)_7.5rem_5.5rem] items-center gap-x-2 border-b border-border/50 px-2 py-0.5 text-[0.8rem]">
              <i className="block size-2" style={{ background: CATEGORY_COLOR[r.cat] }} title={t("economy.c_" + r.cat)} />
              <span className="truncate" title={[r.partner, r.type].filter(Boolean).join(" · ")}>{r.partner || r.type}
                {r.partner && <span className="text-muted-foreground"> · {r.type}</span>}</span>
              <span className="truncate text-right text-muted-foreground" title={r.ware}>{r.ware ? `${r.ware}${r.amount ? " ×" + f.num(r.amount) : ""}` : ""}</span>
              <span className={cn("text-right tabular-nums", r.mo >= 0 ? "text-pos" : "text-neg")}>{r.mo > 0 ? "+" : ""}{f.money(r.mo)}</span>
              <span className="truncate text-right text-muted-foreground tabular-nums">{f.ago(r.t, now) ?? ""}</span>
            </div>
          ))}
        </FitScroll>
      ) : <div className="flex flex-1 items-center justify-center p-3 text-xs text-muted-foreground" data-econ-norows>{all.length ? t("economy.no_rows") : t("economy.none_rows")}</div>}
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_7.5rem_5.5rem] gap-x-2 border-t-2 border-border px-2 py-1 text-[0.8rem] font-bold" data-econ-sum>
        <span className="truncate">{t("economy.sum")}</span>
        <span className={cn("text-right tabular-nums", total >= 0 ? "text-pos" : "text-neg")}>{total > 0 ? "+" : ""}{f.money(total)}</span><span />
      </div>
    </div>
  );
}

/** a chart's values as a table (the accessible readout) */
export function ValueTable({ head, rows }: { head: string[]; rows: (string | number | null)[][] }) {
  return (
    <FitScroll deps={rows.length}>
      <table className="w-full text-[0.8rem] tabular-nums" data-econ-table>
        <thead><tr className="bg-(--x4-unselectable) text-xs">{head.map((h, i) => <th key={i} className={cn("px-2 py-0.5 font-bold", i ? "text-right" : "text-left")}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} data-key={"v" + i} className="border-b border-border/50">{r.map((c, j) => <td key={j} className={cn("px-2 py-0.5", j ? "text-right" : "text-left")}>{c ?? "–"}</td>)}</tr>)}</tbody>
      </table>
    </FitScroll>
  );
}
