// Economy model: windows, bucketing, totals, down-sampling, categories, rankings, list filter, economy.* tokens.
import { describe, expect, it } from "vitest";
import en from "@/i18n/en.json";
import hu from "@/i18n/hu.json";
import {
  bucketWidth, buckets, byCategory, categoryCounts, categoryOf, downsample, filterRows, inWindow, largest, partners, sumRows,
  totals, transactionRows, windowStart, type HistPoint,
} from "./economy";

// a balance history like the server's: every 10 game s, +1000 income, every 60 s a -4000 expense
const H: HistPoint[] = [];
for (let t = 0, m = 1_000_000; t <= 7200; t += 10) {
  const exp = t > 0 && t % 60 === 0 ? 4000 : 0, inc = t > 0 ? 1000 : 0;
  m += inc - exp;
  H.push([t, m, inc, exp]);
}

describe("windows", () => {
  it("start at now - span, session at the server's session start", () => {
    expect(windowStart("1h", 7200, 100)).toBe(3600);
    expect(windowStart("6h", 7200, 100)).toBe(7200 - 21600);
    expect(windowStart("session", 7200, 100)).toBe(100);
    expect(windowStart("session", 7200, null)).toBe(3600);
  });
  it("pick the game's graph granularities, at most 24 buckets", () => {
    expect([bucketWidth(3600), bucketWidth(21600), bucketWidth(86400), bucketWidth(7 * 86400)]).toEqual([300, 1800, 3600, 86400]);
  });
  it("cut the points and keep the balance at the window start", () => {
    const w = inWindow(H, 3600);
    expect(w.base).toEqual(H[360]);
    expect(w.pts[0][0]).toBe(3610);
  });
});

describe("totals and buckets", () => {
  it("income - expenses = balance change in the window", () => {
    const s = totals(H, 3600);
    expect(s.inc).toBe(360 * 1000);
    expect(s.exp).toBe(60 * 4000);
    expect(s.change).toBe(s.net);
    expect(s.end).toBe(H[H.length - 1][1]);
  });
  it("bucket income / expenses per 5 min, aligned, empty buckets kept", () => {
    const b = buckets(H, 3600, 7200, 300);
    expect(b).toHaveLength(12);
    expect(b[0].t0).toBe(3600);
    expect(b.reduce((s, x) => s + x.inc, 0)).toBe(360 * 1000);
    expect(b.every((x) => x.inc === 30000 && x.exp === 20000 && x.net === 10000)).toBe(true);
    const gap = buckets([[0, 5, 0, 0], [1000, 15, 10, 0]], 0, 1200, 300);
    expect(gap.map((x) => x.inc)).toEqual([0, 0, 0, 10]);
    expect(gap.map((x) => x.bal)).toEqual([null, null, null, 15]);
  });
  it("down-sample keeps extremes, order and the last point", () => {
    const spike = H.map((p) => [...p] as HistPoint);
    spike[300][1] = 99_000_000;
    const d = downsample(spike, 100);
    expect(d.length).toBeLessThanOrEqual(102);
    expect(d.some((p) => p[1] === 99_000_000)).toBe(true);
    expect(d[d.length - 1]).toEqual(spike[spike.length - 1]);
    expect(d.every((p, i) => i === 0 || p[0] >= d[i - 1][0])).toBe(true);
    expect(downsample(H.slice(0, 50), 100)).toHaveLength(50);
  });
});

describe("categories", () => {
  it("map the game's event type ids, then the event names, else other", () => {
    expect(["trade", "sellship", "script_add", "orderqueue_remove", "transfer", "xyz"].map((t) => categoryOf(t))).toEqual(
      ["trade", "ships", "missions", "orders", "transfer", "other"]);
    expect(["Trade Sale", "Trade Purchase", "Sold ships", "Mission payment", "Incoming Transfer from Trade Order", "Transfer", "Unknown"]
      .map((n) => categoryOf(null, n))).toEqual(["trade", "trade", "ships", "missions", "orders", "transfer", "other"]);
  });
});

// real 1.31 shape (live 9.00 session, GET /api/state 2026-12-02), shortened; and the 1.40 contract example
const E131 = { window: 3600, count: 89, inc: 37178351, exp: 49225284, bytype: [{ n: "Transfer", mo: -12046933 }], partners: [],
  top: [{ pa: "ALI Alliance Shipyard", t: 21734, mo: -49215284, am: 0, ty: "Transfer", w: "" },
    { pa: "Land of Promise I Factory", t: 21216, mo: 1064887, am: 0, ty: "Transfer", w: "" },
    { pa: "Land of Promise I Factory", t: 20666, mo: 829171, am: 0, ty: "Transfer", w: "" }] };
const E140 = { ...E131, tx: [
  { t: 15620.1, mo: 12500, ty: "trade", tn: "Trade Sale", pa: "631305", pn: "Land of Promise II", pc: "ABC-123", w: "energycells", wn: "Energy Cells", am: 100, pr: 125 },
  { t: 15600, mo: -3000, ty: "orderqueue_add", tn: "Trade Order", pn: "Land of Promise II", pc: "ABC-123" },
  { t: 15500, mo: 50000, ty: "script_add", tn: "Mission reward" },
  { t: 15400, mo: -200000, ty: "transfer", tn: "Transfer", pn: "Grand Exchange Wharf", pc: "XYZ-1" }] };

describe("transactions", () => {
  it("1.40 tx rows are typed; 1.31 falls back to the 10 largest (event name only)", () => {
    const a = transactionRows(E140), b = transactionRows(E131);
    expect(a.source).toBe("tx");
    expect(a.rows.map((r) => r.cat)).toEqual(["trade", "orders", "missions", "transfer"]);
    expect(a.rows[0]).toMatchObject({ partner: "Land of Promise II (ABC-123)", ware: "Energy Cells", amount: 100, price: 125 });
    expect(b.source).toBe("top");
    expect(b.rows.map((r) => r.cat)).toEqual(["transfer", "transfer", "transfer"]);
    expect(transactionRows(null).source).toBeNull();
  });
  it("rank categories, partners and the largest items", () => {
    const a = transactionRows(E140);
    expect(byCategory(E140, a.rows, "tx").map((r) => [r.key, r.value])).toEqual([["trade", 12500], ["orders", -3000], ["missions", 50000], ["transfer", -200000]]);
    expect(byCategory(E131, transactionRows(E131).rows, "top").map((r) => [r.key, r.value])).toEqual([["transfer", -12046933]]);
    expect(partners(E140, a.rows, "tx").map((p) => [p.label, p.inc, p.exp])).toEqual([["Grand Exchange Wharf (XYZ-1)", 0, 200000], ["Land of Promise II (ABC-123)", 12500, 3000]]);
    expect(partners(E131, [], "top")).toEqual([]);
    expect(largest(a.rows, 2).map((r) => r.mo)).toEqual([-200000, 50000]);
  });
  it("filter by category, partner, time range and text; sort by time / amount; sum and counts", () => {
    const rows = transactionRows(E140).rows;
    const f = { cat: "all" as const, q: "", sort: "time" as const, desc: true };
    expect(filterRows(rows, f).map((r) => r.t)).toEqual([15620.1, 15600, 15500, 15400]);
    expect(filterRows(rows, { ...f, sort: "amount" }).map((r) => r.mo)[0]).toBe(-200000);
    expect(filterRows(rows, { ...f, cat: "trade" })).toHaveLength(1);
    expect(filterRows(rows, { ...f, partner: "Land of Promise II (ABC-123)" })).toHaveLength(2);
    expect(filterRows(rows, { ...f, range: [15550, 15700] })).toHaveLength(2);
    expect(filterRows(rows, { ...f, q: "energy" })).toHaveLength(1);
    expect(sumRows(rows)).toBe(12500 - 3000 + 50000 - 200000);
    expect(categoryCounts(rows)).toMatchObject({ all: 4, trade: 1, orders: 1, missions: 1, transfer: 1, ships: 0, other: 0 });
  });
});

describe("economy.* tokens", () => {
  type Tree = { [k: string]: string | Tree };
  const E = (en as unknown as Tree).economy as Tree, Hh = (hu as unknown as Tree).economy as Tree;
  it("exist in en and hu with the same keys", () => {
    expect(Object.keys(Hh).sort()).toEqual(Object.keys(E).sort());
    for (const k of ["w_1h", "w_6h", "w_24h", "w_session", "balance", "income", "expense", "net", "transactions", "c_trade", "c_orders",
      "c_missions", "c_ships", "c_transfer", "c_other", "balance_chart", "flow_chart", "by_category", "partners", "largest", "list", "sum",
      "no_history", "table_view"]) expect([k, !!E[k], !!Hh[k]]).toEqual([k, true, true]);
  });
});
