// Economy model (pure, tested in economy.test.ts): the balance history the server keeps (GET /api/economy/history,
// server.py EconomyHistory: points [t game s, money, inc, exp]), time windows, buckets, down-sampling, the game's
// transaction categories, rankings and the transaction-list filter. Modelled on the game's transaction log
// (ego_detailmonitorhelper/helper.lua: config :10302-10330, list :10581-10990, graph :11011-11090).

export type HistPoint = [number, number, number, number];     // [t, money, inc since previous, exp since previous]
export interface History { key: string | null; sess: number | null; pts: HistPoint[] }

// ---------------------------------------------------------------- windows
export type WindowKey = "1h" | "6h" | "24h" | "session";
export const WINDOWS: WindowKey[] = ["1h", "6h", "24h", "session"];
const SPAN: Record<Exclude<WindowKey, "session">, number> = { "1h": 3600, "6h": 6 * 3600, "24h": 24 * 3600 };
/** bucket widths, the game's own graph granularities (helper.lua:10315-10329: 1 min, 10 min, 1 h, 1 day) + 5 / 30 min */
const STEPS = [60, 300, 600, 1800, 3600, 3 * 3600, 6 * 3600, 86400];

/** start of a window in game seconds (session = since the game connected, server-side "sess") */
export function windowStart(win: WindowKey, now: number, sess: number | null): number {
  if (win === "session") return sess ?? now - 3600;
  return now - SPAN[win];
}
/** a bucket width giving at most `max` buckets over the span */
export function bucketWidth(span: number, max = 24): number {
  return STEPS.find((s) => span / s <= max) ?? Math.ceil(span / max / 86400) * 86400;
}

/** points inside (t0, now] (each carries the change since its predecessor); plus the last point at or before t0 =
 *  the balance at the window start */
export function inWindow(pts: HistPoint[], t0: number): { base: HistPoint | null; pts: HistPoint[] } {
  let i = 0;
  while (i < pts.length && pts[i][0] <= t0) i++;
  return { base: i > 0 ? pts[i - 1] : null, pts: pts.slice(i) };
}

export interface Totals { start: number | null; end: number | null; change: number | null; inc: number; exp: number; net: number }
/** balance at start / end, its change, income and expenses within the window (from the balance deltas) */
export function totals(pts: HistPoint[], t0: number): Totals {
  const w = inWindow(pts, t0);
  const first = w.base ?? w.pts[0] ?? null, last = w.pts[w.pts.length - 1] ?? w.base ?? null;
  let inc = 0, exp = 0;
  for (const p of w.pts) if (p !== first) { inc += p[2]; exp += p[3]; }
  return { start: first ? first[1] : null, end: last ? last[1] : null, change: first && last ? last[1] - first[1] : null, inc, exp, net: inc - exp };
}

export interface Bucket { t0: number; t1: number; inc: number; exp: number; net: number; bal: number | null }
/** income / expenses per time bucket from the balance deltas; aligned to the width; empty buckets kept */
export function buckets(pts: HistPoint[], t0: number, t1: number, width: number): Bucket[] {
  const a = Math.floor(t0 / width) * width;
  const n = Math.max(1, Math.ceil((t1 - a) / width));
  const out: Bucket[] = Array.from({ length: n }, (_, i) => ({ t0: a + i * width, t1: a + (i + 1) * width, inc: 0, exp: 0, net: 0, bal: null }));
  let prevT = -Infinity;
  for (const p of pts) {
    const t = p[0];
    if (t <= t0 || t > t1) { prevT = t; continue; }
    if (prevT === -Infinity) { prevT = t; continue; }     // the first point carries no known previous balance
    const i = Math.min(n - 1, Math.max(0, Math.floor((t - a) / width - 1e-9)));
    out[i].inc += p[2]; out[i].exp += p[3]; out[i].bal = p[1];
    prevT = t;
  }
  let last: number | null = null;
  for (const b of out) { b.net = b.inc - b.exp; if (b.bal === null) b.bal = last; else last = b.bal; }
  return out;
}

/** line down-sampling: per bin keep the min and the max (in time order) - spikes survive, the line stays honest */
export function downsample(pts: HistPoint[], maxPoints: number): HistPoint[] {
  if (pts.length <= maxPoints || maxPoints < 4) return pts;
  const bins = Math.floor(maxPoints / 2), t0 = pts[0][0], span = pts[pts.length - 1][0] - t0 || 1;
  const out: HistPoint[] = [];
  let cur = -1, lo: HistPoint | null = null, hi: HistPoint | null = null;
  const flush = () => { if (!lo || !hi) return; if (lo === hi) out.push(lo); else if (lo[0] <= hi[0]) out.push(lo, hi); else out.push(hi, lo); };
  for (const p of pts) {
    const b = Math.min(bins - 1, Math.floor(((p[0] - t0) / span) * bins));
    if (b !== cur) { flush(); cur = b; lo = hi = p; continue; }
    if (p[1] < lo![1]) lo = p;
    if (p[1] > hi![1]) hi = p;
  }
  flush();
  const lastP = pts[pts.length - 1];
  if (out[out.length - 1] !== lastP) out.push(lastP);
  return out;
}

// ---------------------------------------------------------------- categories (the game's event types)
export type Category = "trade" | "orders" | "missions" | "ships" | "transfer" | "other";
/** fixed order = the stacking order and the colour slot (validated adjacent order, never re-assigned) */
export const CATEGORIES: Category[] = ["trade", "orders", "missions", "ships", "transfer", "other"];
export const CATEGORY_COLOR: Record<Category, string> = {
  trade: "var(--econ-cat-1)", orders: "var(--econ-cat-2)", missions: "var(--econ-cat-3)", ships: "var(--econ-cat-4)",
  transfer: "var(--econ-cat-5)", other: "var(--econ-cat-other)",
};
// the game's event type ids (helper.lua:10538-10549 icon mapping, :10690-10723 names)
const BY_ID: Record<string, Category> = {
  trade: "trade", trade_sale: "trade", trade_purchase: "trade", sellship: "ships",
  script_add: "missions", script_remove: "missions", orderqueue_add: "orders", orderqueue_remove: "orders", orderqueue_remove_out: "orders",
  transfer: "transfer",
};
// 1.31 bridge: only the game's event NAME (English game texts ReadText 1001,7781-7797 + engine event names)
const BY_NAME: [RegExp, Category][] = [
  [/trade order/i, "orders"], [/^trade (sale|purchase|payment)/i, "trade"], [/sold ships?|ship sale/i, "ships"],
  [/mission/i, "missions"], [/^transfer/i, "transfer"],
];
export function categoryOf(typeId?: string | null, typeName?: string | null): Category {
  if (typeId && BY_ID[typeId]) return BY_ID[typeId];
  if (typeName) for (const [re, c] of BY_NAME) if (re.test(typeName)) return c;
  return "other";
}

// ---------------------------------------------------------------- transactions (list, rankings)
export interface Row { id: string; t: number | null; mo: number; cat: Category; type: string; partner: string; ware: string; amount: number | null; price: number | null }
type Raw = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));

/** the transaction rows the bridge sent: 1.40 `tx` (every transaction of the window, ≤ 60, typed) else 1.31 `top`
 *  (the 10 largest of the last hour, event name only). `source` says which. */
export function transactionRows(e: Raw | null | undefined): { source: "tx" | "top" | null; rows: Row[] } {
  if (!e) return { source: null, rows: [] };
  if (Array.isArray(e.tx)) {
    return { source: "tx", rows: (e.tx as Raw[]).map((x, i) => {
      const pn = str(x.pn), pc = str(x.pc);
      return { id: "tx" + i, t: num(x.t), mo: num(x.mo) ?? 0, cat: categoryOf(str(x.ty), str(x.tn)), type: str(x.tn) || str(x.ty),
        partner: pn ? (pc ? `${pn} (${pc})` : pn) : "", ware: str(x.wn) || str(x.w), amount: num(x.am), price: num(x.pr) };
    }) };
  }
  if (Array.isArray(e.top)) {
    return { source: "top", rows: (e.top as Raw[]).map((x, i) => ({
      id: "top" + i, t: num(x.t), mo: num(x.mo) ?? 0, cat: categoryOf(null, str(x.ty)), type: str(x.ty), partner: str(x.pa),
      ware: str(x.wn) || str(x.w), amount: num(x.am) || null, price: null,
    })) };
  }
  return { source: null, rows: [] };
}

export interface Ranked { key: string; label: string; value: number; inc: number; exp: number; cat?: Category }
/** money by category: from 1.40 rows when present, else the bridge's `bytype` (net per event name, last hour) */
export function byCategory(e: Raw | null | undefined, rows: Row[], source: "tx" | "top" | null): Ranked[] {
  const acc = new Map<Category, Ranked>();
  const add = (c: Category, mo: number) => {
    const r = acc.get(c) || { key: c, label: c, value: 0, inc: 0, exp: 0, cat: c };
    r.value += mo; if (mo >= 0) r.inc += mo; else r.exp -= mo;
    acc.set(c, r);
  };
  if (source === "tx") for (const r of rows) add(r.cat, r.mo);
  else if (e && Array.isArray(e.bytype)) for (const b of e.bytype as Raw[]) add(categoryOf(null, str(b.n)), num(b.mo) ?? 0);
  return CATEGORIES.filter((c) => acc.has(c)).map((c) => acc.get(c)!);
}
/** partners ranked by turnover: 1.40 rows, else the bridge's `partners` (trades only, net) */
export function partners(e: Raw | null | undefined, rows: Row[], source: "tx" | "top" | null, limit = 8): Ranked[] {
  const acc = new Map<string, Ranked>();
  if (source === "tx") {
    for (const r of rows) {
      if (!r.partner) continue;
      const p = acc.get(r.partner) || { key: r.partner, label: r.partner, value: 0, inc: 0, exp: 0 };
      p.value += r.mo; if (r.mo >= 0) p.inc += r.mo; else p.exp -= r.mo;
      acc.set(r.partner, p);
    }
  } else if (e && Array.isArray(e.partners)) {
    for (const x of e.partners as Raw[]) { const mo = num(x.mo) ?? 0, k = str(x.n); acc.set(k, { key: k, label: k, value: mo, inc: Math.max(0, mo), exp: Math.max(0, -mo) }); }
  }
  return [...acc.values()].sort((a, b) => (b.inc + b.exp) - (a.inc + a.exp) || a.label.localeCompare(b.label)).slice(0, limit);
}
/** the largest single items by |money| */
export const largest = (rows: Row[], limit = 8) => [...rows].sort((a, b) => Math.abs(b.mo) - Math.abs(a.mo)).slice(0, limit);

// ---------------------------------------------------------------- list filter (coordinated with the charts)
export interface ListFilter { cat: Category | "all"; q: string; sort: "time" | "amount"; desc: boolean; partner?: string | null; range?: [number, number] | null }
export function filterRows(rows: Row[], f: ListFilter): Row[] {
  const q = f.q.trim().toLocaleLowerCase();
  const out = rows.filter((r) => (f.cat === "all" || r.cat === f.cat) && (!f.partner || r.partner === f.partner)
    && (!f.range || (r.t !== null && r.t > f.range[0] && r.t <= f.range[1]))
    && (!q || [r.type, r.partner, r.ware].some((s) => s.toLocaleLowerCase().includes(q))));
  const dir = f.desc ? -1 : 1;
  out.sort((a, b) => f.sort === "amount" ? dir * (Math.abs(a.mo) - Math.abs(b.mo)) : dir * ((a.t ?? -Infinity) - (b.t ?? -Infinity)));
  return out;
}
export const sumRows = (rows: Row[]) => rows.reduce((s, r) => s + r.mo, 0);
export function categoryCounts(rows: Row[]): Record<Category | "all", number> {
  const c = { all: rows.length } as Record<Category | "all", number>;
  for (const k of CATEGORIES) c[k] = 0;
  for (const r of rows) c[r.cat]++;
  return c;
}
