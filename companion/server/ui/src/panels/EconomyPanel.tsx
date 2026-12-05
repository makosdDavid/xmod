// Economy: the game's transaction log (helper.lua:10581-11090: a balance graph above a transaction table) widened
// into a dashboard. One component, two sizes by container width: wide = window switch, KPI row, balance line +
// income/expense bars, transaction log + rankings (selecting a bar / a ranking row filters the log); narrow (a
// dashboard panel) = the KPIs + the balance line + "Open". Data: the server's balance history (game time) + the
// bridge's economy message (1.31: last-hour sums + 10 largest; 1.40: typed transactions, stations) - presence-checked.
import { useMemo, useState } from "react";
import { ChevronRight, Table2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, SectionTitle } from "@/components/bits";
import { FitScroll } from "@/components/FitScroll";
import { BalanceChart, FlowChart, flowData, relTime } from "@/components/economy/charts";
import { Kpi, RankList, TransactionLog, ValueTable } from "@/components/economy/parts";
import { useBus, useSettings, useT } from "@/core/hooks";
import { S, type Any } from "@/core/store";
import { toggleMax } from "@/core/ui";
import {
  bucketWidth, buckets, byCategory, CATEGORY_COLOR, downsample, filterRows, inWindow, largest, partners, totals, transactionRows,
  windowStart, WINDOWS, type Category, type HistPoint, type ListFilter, type WindowKey,
} from "@/lib/economy";
import { useEconomyHistory, withLiveTail } from "@/lib/economyHistory";
import { toNum } from "@/lib/format";
import { cn } from "@/lib/utils";

type Sel = { kind: "cat"; key: Category } | { kind: "partner"; key: string } | { kind: "range"; key: [number, number] } | null;

export function EconomyPanel() {
  const { t, f } = useT();
  useBus(["economy", "status"], 500);
  useBus(["player"], 2000);
  const { history, loaded } = useEconomyHistory();
  const [cfg, setCfg] = useSettings("economy", { win: "1h" as WindowKey, table: false });
  const [lf, setLf] = useState<ListFilter>({ cat: "all", q: "", sort: "time", desc: true });
  const [sel, setSel] = useState<Sel>(null);
  const e: Any | null = S.economy;

  const pts = withLiveTail(history, S.player);
  const now = pts.length ? pts[pts.length - 1][0] : (S.player && typeof S.player.gametime === "number" ? S.player.gametime : null);
  const t0 = now !== null ? windowStart(cfg.win, now, history.sess) : 0;
  const win = useMemo(() => (now !== null ? inWindow(pts, t0) : { base: null, pts: [] }), [pts, t0, now]);
  const histLine = useMemo(() => downsample([...(win.base ? [win.base] : []), ...win.pts], 400), [win]);
  // no server history yet (fresh install): the game's own money log of the last hour (bridge 1.40 `bal`)
  const gameBal: HistPoint[] = Array.isArray(e?.bal) ? (e!.bal as unknown[]).filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number" && p[0] > t0)
    .map((p) => [p[0], p[1], 0, 0] as HistPoint) : [];
  const line = histLine.length < 2 && gameBal.length > 1 ? gameBal : histLine;
  const histTot = totals(pts, t0);
  // too little server history for the window: the bridge's own last-hour sums (exact, from the game's transaction log)
  const haveHist = win.pts.length >= 2;
  const tot = haveHist ? histTot : {
    ...histTot, change: null,
    inc: cfg.win === "1h" && e ? toNum(e.inc) ?? 0 : 0, exp: cfg.win === "1h" && e ? toNum(e.exp) ?? 0 : 0,
    net: cfg.win === "1h" && e ? (toNum(e.inc) ?? 0) - (toNum(e.exp) ?? 0) : 0,
  };
  const width = now !== null ? bucketWidth(now - t0) : 300;
  const bks = useMemo(() => (now !== null ? buckets(pts, t0, now, width) : []), [pts, t0, now, width]);

  const tr = transactionRows(e);
  const typed = tr.source === "tx" && cfg.win === "1h" ? tr.rows : null;
  const flow = flowData(bks, typed);
  const cats = byCategory(e, tr.rows, tr.source);
  const parts = partners(e, tr.rows, tr.source);
  const big = largest(tr.rows, 6);
  const listFilter: ListFilter = { ...lf, cat: sel?.kind === "cat" ? sel.key : lf.cat, partner: sel?.kind === "partner" ? sel.key : null, range: sel?.kind === "range" ? sel.key : null };
  const rows = filterRows(tr.rows, listFilter);
  const selText = !sel ? null : sel.kind === "cat" ? t("economy.c_" + sel.key) : sel.kind === "partner" ? sel.key
    : `${relTime(sel.key[0] - (now ?? 0), t("time.now"))} … ${relTime(sel.key[1] - (now ?? 0), t("time.now"))}`;

  const balance = S.player && typeof S.player.money === "number" ? S.player.money : toNum(e?.money);
  if (!e && !pts.length && balance === null) {
    return <Empty icon={Wallet} title={S.status ? t("economy.empty") : t("economy.loading")} className="flex-1" />;
  }
  const bucketBal = bks.map((b) => b.bal).filter((v): v is number => v !== null);
  // narrow (dashboard panel): 4 compact tiles (short money, no sparklines) so the balance line keeps its room
  const kpis = (narrow: boolean) => {
    const noData = !haveHist && (cfg.win !== "1h" || !e);
    const m = (v: number | null | undefined) => (noData ? null : narrow ? f.money(v, true) : f.money(v));
    const sub = t("economy.w_" + cfg.win + "_long");
    return (
      <div className={cn("grid shrink-0 gap-1.5", narrow ? "grid-cols-2" : "grid-cols-5")} data-econ-kpis>
        <Kpi label={t("economy.balance")} value={f.money(balance)} tone="gold"
          sub={tot.change !== null ? t("economy.change", { v: (tot.change > 0 ? "+" : "") + f.money(tot.change, true) }) : sub}
          spark={narrow || !haveHist ? undefined : bucketBal} sparkColor="var(--x4-graph-balance)" />
        <Kpi label={t("economy.income")} value={m(tot.inc)} tone="pos" sub={narrow ? undefined : sub}
          spark={narrow || !haveHist ? undefined : bks.map((b) => b.inc)} sparkColor="var(--x4-positive)" />
        <Kpi label={t("economy.expense")} value={m(tot.exp)} tone="neg" sub={narrow ? undefined : sub}
          spark={narrow || !haveHist ? undefined : bks.map((b) => b.exp)} sparkColor="var(--x4-negative)" />
        <Kpi label={t("economy.net")} value={noData ? null : (tot.net > 0 ? "+" : "") + (m(tot.net) ?? "")} tone={tot.net >= 0 ? "pos" : "neg"}
          sub={narrow ? undefined : sub} spark={narrow || !haveHist ? undefined : bks.map((b) => b.net)} sparkColor="var(--x4-text-low)" />
        {!narrow && <Kpi label={t("economy.transactions")} value={f.num(e?.count)} sub={t("economy.last_hour")} />}
      </div>
    );
  };
  const winSwitch = (
    <div className="flex gap-1" role="group" aria-label={t("economy.window")}>
      {WINDOWS.map((w) => (
        <Button key={w} size="xs" aria-pressed={cfg.win === w} onClick={() => { setCfg({ win: w }); setSel(null); }} data-econ-win={w}>{t("economy.w_" + w)}</Button>
      ))}
    </div>
  );
  const noHist = line.length < 2;
  const balanceBox = (
    <div className="flex min-h-[6rem] min-w-0 flex-1 flex-col" data-econ-balance>
      {noHist ? <div className="flex flex-1 items-center justify-center p-3 text-center text-xs text-muted-foreground" data-econ-nohistory>{t("economy.no_history")}</div>
        : cfg.table ? <ValueTable head={[t("economy.c_time"), t("economy.balance")]} rows={line.slice(-60).reverse().map((p) => [relTime(p[0] - (now ?? 0), t("time.now")), f.money(p[1])])} />
          : <BalanceChart pts={line} now={now!} t0={t0} />}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
      {/* narrow: KPIs + balance line + Open */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 @[60rem]:hidden" data-econ-narrow>
        <div className="flex shrink-0 items-center gap-2">{winSwitch}
          <Button size="xs" className="ml-auto" onClick={() => toggleMax("economy")} title={t("economy.open_tip")} data-econ-open>{t("economy.open")}<ChevronRight /></Button>
        </div>
        {kpis(true)}
        {balanceBox}
      </div>
      {/* wide */}
      <div className="hidden min-h-0 flex-1 flex-col gap-2 @[60rem]:flex" data-econ-wide>
        <div className="flex shrink-0 flex-wrap items-center gap-3">
          {winSwitch}
          <span className="text-xs text-muted-foreground">{t("economy.w_" + cfg.win + "_long")}{e?.due ? ` · ${t("economy.due")}: ${f.money(toNum(e.due.tr) ?? 0, true)} / ${f.money(toNum(e.due.bu) ?? 0, true)}` : ""}</span>
          <Button size="xs" className="ml-auto" aria-pressed={!!cfg.table} onClick={() => setCfg({ table: !cfg.table })} title={cfg.table ? t("economy.chart_view") : t("economy.table_view")} data-econ-tabletoggle>
            <Table2 />{cfg.table ? t("economy.chart_view") : t("economy.table_view")}</Button>
        </div>
        {kpis(false)}
        <div className="grid min-h-0 flex-[55] grid-cols-2 gap-3">
          <div className="flex min-h-0 min-w-0 flex-col">
            <SectionTitle className="mt-0 mb-1">{t("economy.balance_chart")}</SectionTitle>
            {balanceBox}
          </div>
          <div className="flex min-h-0 min-w-0 flex-col" data-econ-flow>
            <SectionTitle className="mt-0 mb-1">{t("economy.flow_chart")}</SectionTitle>
            {!typed && !noHist && <div className="shrink-0 text-xs text-muted-foreground">{t(tr.source === "tx" ? "economy.untyped_window" : "economy.untyped")}</div>}
            {typed && !cfg.table && <div className="shrink-0 text-xs text-muted-foreground">{t("economy.typed_note")}</div>}
            {typed && !cfg.table && flow.cats.length > 0 && (
              <div className="flex shrink-0 flex-wrap gap-x-3 text-xs" data-econ-legend>
                {flow.cats.map((c) => <span key={c} className="flex items-center gap-1"><i className="block size-2.5" style={{ background: CATEGORY_COLOR[c] }} />{t("economy.c_" + c)}</span>)}
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col">
              {noHist ? <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">{t("economy.no_history")}</div>
                : cfg.table ? <ValueTable head={[t("economy.c_bucket"), t("economy.income"), t("economy.expense"), t("economy.net")]}
                  rows={bks.slice().reverse().map((b) => [`${relTime(b.t0 - now!, t("time.now"))} … ${relTime(b.t1 - now!, t("time.now"))}`, f.money(b.inc), f.money(b.exp), f.money(b.net)])} />
                  : <FlowChart data={flow.data} cats={flow.cats} now={now!} selected={sel?.kind === "range" ? sel.key : null}
                    onSelect={(r) => setSel(r ? { kind: "range", key: r } : null)} />}
            </div>
          </div>
        </div>
        <div className="grid min-h-[15rem] flex-[45] grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
          <div className="flex min-h-0 min-w-0 flex-col">
            <SectionTitle className="mt-0 mb-0">{t("economy.list")}</SectionTitle>
            <TransactionLog rows={rows} all={tr.rows} filter={listFilter} now={now}
              setFilter={(p) => { if ("cat" in p && sel?.kind === "cat") setSel(null); setLf({ ...lf, ...p }); }}
              note={tr.source === "top" ? t("economy.top_only") : null} selectionText={selText ? t("economy.filtered_by", { what: selText }) : null}
              onClearSelection={() => setSel(null)} />
          </div>
          <FitScroll deps={cats.length + parts.length + big.length}>
            <SectionTitle className="mt-0">{t("economy.by_category")}</SectionTitle>
            <RankList items={cats} selected={sel?.kind === "cat" ? sel.key : null} empty="–"
              onSelect={(k) => setSel(k ? { kind: "cat", key: k as Category } : null)}
              colorOf={(r) => CATEGORY_COLOR[r.cat!]} labelOf={(r) => t("economy.c_" + r.key)} />
            <SectionTitle>{t("economy.partners")}</SectionTitle>
            <RankList items={parts} selected={sel?.kind === "partner" ? sel.key : null} empty="–"
              onSelect={(k) => setSel(k ? { kind: "partner", key: k } : null)} />
            <SectionTitle>{t("economy.largest")}</SectionTitle>
            <RankList items={big.map((r) => ({ key: r.partner || r.id, label: `${r.partner || r.type}`, value: r.mo, inc: Math.max(0, r.mo), exp: Math.max(0, -r.mo), cat: r.cat }))}
              selected={sel?.kind === "partner" ? sel.key : null} empty="–" colorOf={(r) => CATEGORY_COLOR[r.cat!]}
              onSelect={(k) => setSel(k ? { kind: "partner", key: k } : null)} />
            {Array.isArray(e?.st) && e.st.length > 0 && (
              <>
                <SectionTitle>{t("economy.stations")}</SectionTitle>
                <RankList items={(e.st as Any[]).map((s) => ({ key: String(s.id), label: String(s.n || s.id), value: (toNum(s.inc) ?? 0) - (toNum(s.exp) ?? 0), inc: toNum(s.inc) ?? 0, exp: toNum(s.exp) ?? 0 }))
                  .sort((a, b) => (b.inc + b.exp) - (a.inc + a.exp)).slice(0, 10)} selected={null} empty="–" />
              </>
            )}
          </FitScroll>
        </div>
      </div>
      {!loaded && <span className="sr-only">{t("economy.loading")}</span>}
      <span className={cn("hidden")} data-econ-points={pts.length} />
    </div>
  );
}
