// Economy charts (shadcn chart = recharts, styled in index.css / chart.tsx to the game look):
// the balance line (the game's transaction-log graph: one yellow_very_bright line over time, helper.lua:11011-11090),
// income / expenses per time bucket (bars above / below 0; by type when the bridge sends typed transactions),
// and the KPI sparklines. Every chart has a table view of the same values (accessibility, exact numbers).
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { useT } from "@/core/hooks";
import { cn } from "@/lib/utils";
import { CATEGORIES, CATEGORY_COLOR, type Bucket, type Category, type HistPoint, type Row } from "@/lib/economy";

/** game time relative to now, like the game's graph x axis (minutes / hours / days back) */
export function relTime(dt: number, nowText: string): string {
  const a = Math.max(0, -dt);
  if (a < 60) return nowText;
  if (a < 3600) return "−" + Math.round(a / 60) + " min";
  if (a < 86400) return "−" + (Math.round(a / 360) / 10).toString().replace(/\.0$/, "") + " h";
  return "−" + (Math.round(a / 8640) / 10).toString().replace(/\.0$/, "") + " d";
}

/** y-axis width that follows the UI scale (root font size): "42.5M Cr" never wraps */
const axisW = () => Math.round(4.9 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));

function TipBox({ children }: { children: React.ReactNode }) {
  return <div className="grid min-w-[9rem] gap-1 rounded-sm x4-float px-2.5 py-1.5 text-xs text-foreground" data-econ-tip>{children}</div>;
}

export function BalanceChart({ pts, now, t0, className }: { pts: HistPoint[]; now: number; t0: number; className?: string }) {
  const { t, f } = useT();
  const data = pts.map((p) => ({ t: p[0], m: p[1] }));
  const config: ChartConfig = { m: { label: t("economy.balance"), color: "var(--x4-graph-balance)" } };
  return (
    <ChartContainer config={config} className={cn("aspect-auto h-full w-full", className)} data-econ-chart="balance">
      <LineChart data={data} margin={{ top: 6, right: 12, bottom: 0, left: 4 }} accessibilityLayer>
        <CartesianGrid vertical={false} stroke="var(--x4-graph-grid)" />
        <XAxis dataKey="t" type="number" domain={[t0, now]} tickLine={false} axisLine={false} tickMargin={6} minTickGap={36}
          tickFormatter={(v: number) => relTime(v - now, t("time.now"))} />
        <YAxis dataKey="m" type="number" domain={["auto", "auto"]} tickLine={false} axisLine={false} width={axisW()}
          tickFormatter={(v: number) => f.money(v, true) ?? ""} />
        <ChartTooltip cursor isAnimationActive={false} content={({ active, payload }) => {
          const p = active && payload && payload[0] ? (payload[0].payload as { t: number; m: number }) : null;
          return p ? <TipBox><span className="text-muted-foreground">{relTime(p.t - now, t("time.now"))}</span>
            <b className="tabular-nums">{f.money(p.m)}</b></TipBox> : null;
        }} />
        <Line dataKey="m" type="linear" stroke="var(--color-m)" strokeWidth={2} dot={false} isAnimationActive={false}
          activeDot={{ r: 4, fill: "var(--color-m)", stroke: "var(--x4-black)", strokeWidth: 2 }} />
      </LineChart>
    </ChartContainer>
  );
}

export interface FlowDatum { t0: number; t1: number; inc: number; exp: number; [k: string]: number }
/** bars per bucket: untyped = income (text_positive) up, expenses (text_negative) down; typed = one colour per
 *  category, stacked in the fixed category order, income up / expenses down */
export function flowData(bks: Bucket[], typed: Row[] | null): { data: FlowDatum[]; cats: Category[] } {
  const data: FlowDatum[] = bks.map((b) => ({ t0: b.t0, t1: b.t1, inc: b.inc, exp: -b.exp }));
  if (!typed) return { data, cats: [] };
  const used = new Set<Category>();
  for (const d of data) for (const c of CATEGORIES) { d[c + "_in"] = 0; d[c + "_out"] = 0; }
  for (const r of typed) {
    if (r.t === null) continue;
    const d = data.find((x) => r.t! > x.t0 && r.t! <= x.t1);
    if (!d) continue;
    d[r.cat + (r.mo >= 0 ? "_in" : "_out")] += r.mo;
    used.add(r.cat);
  }
  return { data, cats: CATEGORIES.filter((c) => used.has(c)) };
}

export function FlowChart({ data, cats, now, selected, onSelect, className }: {
  data: FlowDatum[]; cats: Category[]; now: number; selected: [number, number] | null;
  onSelect: (range: [number, number] | null) => void; className?: string;
}) {
  const { t, f } = useT();
  const typed = cats.length > 0;
  const config: ChartConfig = typed
    ? Object.fromEntries(cats.flatMap((c) => [[c + "_in", { label: t("economy.c_" + c), color: CATEGORY_COLOR[c] }], [c + "_out", { label: t("economy.c_" + c), color: CATEGORY_COLOR[c] }]]))
    : { inc: { label: t("economy.income"), color: "var(--x4-positive)" }, exp: { label: t("economy.expense"), color: "var(--x4-negative)" } };
  const keys = typed ? cats.flatMap((c) => [c + "_in", c + "_out"]) : ["inc", "exp"];
  const isSel = (d: FlowDatum) => !!selected && d.t0 === selected[0] && d.t1 === selected[1];
  return (
    <ChartContainer config={config} className={cn("aspect-auto h-full w-full", className)} data-econ-chart="flow">
      <BarChart data={data} stackOffset="sign" margin={{ top: 6, right: 12, bottom: 0, left: 4 }} barCategoryGap="18%" accessibilityLayer
        onClick={(st) => {
          const i = typeof st?.activeTooltipIndex === "number" ? st.activeTooltipIndex : Number(st?.activeTooltipIndex);
          const d = Number.isFinite(i) ? data[i] : null;
          if (d) onSelect(isSel(d) ? null : [d.t0, d.t1]);
        }}>
        <CartesianGrid vertical={false} stroke="var(--x4-graph-grid)" />
        <XAxis dataKey="t0" tickLine={false} axisLine={false} tickMargin={6} minTickGap={28} tickFormatter={(v: number) => relTime(v - now, t("time.now"))} />
        <YAxis tickLine={false} axisLine={false} width={axisW()} tickFormatter={(v: number) => f.money(v, true) ?? ""} />
        <ReferenceLine y={0} stroke="var(--x4-text-off)" />
        <ChartTooltip cursor isAnimationActive={false} content={({ active, payload }) => {
          const d = active && payload && payload[0] ? (payload[0].payload as FlowDatum) : null;
          if (!d) return null;
          const lines = typed ? cats.flatMap((c) => [[c, d[c + "_in"]], [c, d[c + "_out"]]] as [Category, number][]).filter(([, v]) => v)
            : ([["inc", d.inc], ["exp", d.exp]] as [string, number][]).filter(([, v]) => v);
          const net = typed ? lines.reduce((x, [, v]) => x + v, 0) : d.inc + d.exp;
          return (
            <TipBox>
              <span className="text-muted-foreground">{relTime(d.t0 - now, t("time.now"))} … {relTime(d.t1 - now, t("time.now"))}</span>
              {lines.length ? lines.map(([k, v], i) => (
                <span key={i} className="flex items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5"><i className="block size-2.5" style={{ background: typed ? CATEGORY_COLOR[k as Category] : k === "inc" ? "var(--x4-positive)" : "var(--x4-negative)" }} />
                    {typed ? t("economy.c_" + k) : k === "inc" ? t("economy.income") : t("economy.expense")}</span>
                  <b className={cn("tabular-nums", v >= 0 ? "text-pos" : "text-neg")}>{v > 0 ? "+" : ""}{f.money(v)}</b>
                </span>
              )) : <span>–</span>}
              <span className="flex justify-between gap-4 border-t border-border pt-1"><span>{t("economy.net")}</span>
                <b className={cn("tabular-nums", net >= 0 ? "text-pos" : "text-neg")}>{f.money(net)}</b></span>
            </TipBox>
          );
        }} />
        {keys.map((k) => (
          <Bar key={k} dataKey={k} stackId="s" fill={`var(--color-${k})`} isAnimationActive={false} maxBarSize={28} className="cursor-pointer">
            {data.map((d, i) => <Cell key={i} fillOpacity={!selected || isSel(d) ? 1 : 0.35} />)}
          </Bar>
        ))}
      </BarChart>
    </ChartContainer>
  );
}

export function Sparkline({ values, color, label }: { values: number[]; color: string; label: string }) {
  if (values.length < 2) return null;
  const data = values.map((v, i) => ({ i, v }));
  return (
    <ChartContainer config={{ v: { label, color } }} className="aspect-auto h-7 w-full" aria-hidden data-econ-spark>
      <LineChart data={data} margin={{ top: 2, right: 0, bottom: 2, left: 0 }}>
        <YAxis hide domain={["auto", "auto"]} />
        <Line dataKey="v" type="linear" stroke="var(--color-v)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
      </LineChart>
    </ChartContainer>
  );
}
