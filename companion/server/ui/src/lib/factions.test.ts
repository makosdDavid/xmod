// Factions model: ranges, thresholds, next-threshold maths, licence grouping, sort, filter counts, sectors,
// the relation changes the logbook names, and the factions.* tokens in both languages.
import { describe, expect, it } from "vitest";
import en from "@/i18n/en.json";
import hu from "@/i18n/hu.json";
import {
  applyGameRanges, gameRangeName, RANGES, filterCounts, knownSectors, licAvailable, licOwned, matchesFilter, matchesText, nextThreshold, normalize, rangeOf, relationChanges,
  relPct, relSigned, sortFactions, thresholdRange, tiers, type Faction,
} from "./factions";

const L = (t: string, mr: number, has: boolean, pr = 0, n = t) => ({ t, n, mr, pr, has });
// real shapes from a live 9.00 session (GET /api/state, 2026-12-02), licence lists shortened
const argon = normalize({ id: "argon", n: "Argon Federation", sn: "ARG", rel: 0, rn: "Neutral", lic: [
  L("generaluseship", -10, true, 0, "Federation General Use Ship Licence"), L("station_gen_basic", -10, true, 0, "Federation Basic Module Licence"),
  L("ceremonyfriend", 10, false, 0, "Friend of the Federation"), L("police", 10, false, 156000, "Federation Police Licence"),
  L("militaryship", 10, false, 0, "Federation Military Ship Licence"), L("ceremonyally", 20, false, 0, "Hero of the Federation"),
  L("tradesubscription", 20, false, 10000000, "Federation Trade Offer Subscription")] });
const vigor = normalize({ id: "loanshark", n: "Vigor Syndicate", sn: "VIG", rel: 13, rn: "Friend", lic: [
  L("generaluseship", -10, true), L("ceremonyfriend", 10, true), L("police", 10, false, 512000), L("ceremonyally", 20, false)] });
const alliance = normalize({ id: "alliance", n: "Alliance of the Word", sn: "ALI", rel: 30, rn: "Ally", lic: [L("a", -10, true), L("b", 20, true)] });
const bucc = normalize({ id: "buccaneers", n: "Duke's Buccaneers", sn: "BUC", rel: -15, rn: "Enemy", e: true, lk: true, lic: [L("a", -10, true), L("b", 10, false)] });
const split = normalize({ id: "split", n: "Zyarth Patriarchy", sn: "ZYA", rel: -16, rn: "Enemy", e: true, lic: [L("a", -10, false), L("b", 10, false)] });
const khaak = normalize({ id: "khaak", n: "Kha'ak", sn: "KHK", rel: -15, rn: "Hostile", e: true, h: true, lk: true, lic: [] });
const yaki = normalize({ id: "yaki", n: "Yaki", sn: "YAK", rel: -25, rn: "Hostile", e: true, h: true });
const ministry = normalize({ id: "ministry", n: "Ministry of Finance", sn: "MIN", rel: -10, rn: "Enemy", e: true });
const hat = normalize({ id: "hatikvah", n: "Hatikvah Free League", sn: "HAT", rel: -6, rn: "Neutral" });
const ALL: Faction[] = [argon, vigor, alliance, bucc, split, khaak, yaki, ministry, hat];

describe("relation ranges", () => {
  it("follow the game's flags first, then the value", () => {
    expect(ALL.map((f) => [f.id, rangeOf(f)])).toEqual([
      ["argon", "neutral"], ["loanshark", "friend"], ["alliance", "ally"], ["buccaneers", "enemy"], ["split", "enemy"],
      ["khaak", "hostile"], ["yaki", "hostile"], ["ministry", "enemy"], ["hatikvah", "neutral"]]);
    expect(rangeOf({ rel: 10 })).toBe("friend");
    expect(rangeOf({ rel: 9 })).toBe("neutral");
    expect(rangeOf({ rel: 20 })).toBe("ally");
    expect(rangeOf({ rel: -25 })).toBe("hostile");
  });
  it("map onto a -30..+30 bar and print like %+d", () => {
    expect([relPct(-30), relPct(0), relPct(30), relPct(45), relPct(-15)]).toEqual([0, 50, 100, 100, 25]);
    expect([relSigned(13), relSigned(0), relSigned(-10)]).toEqual(["+13", "+0", "−10"]);
  });
  it("name thresholds: -10 = General Access, +10 = Friend, +20 = Ally", () => {
    expect([thresholdRange(-10), thresholdRange(10), thresholdRange(20), thresholdRange(25)]).toEqual(["general", "friend", "ally", "ally"]);
  });
});

describe("licences", () => {
  it("group by minimum relation in the game's order (minrelation, price, name)", () => {
    const t = tiers(argon);
    expect(t.map((x) => [x.mr, x.has, x.list.length, x.range])).toEqual([[-10, 2, 2, "general"], [10, 0, 3, "friend"], [20, 0, 2, "ally"]]);
    expect(t[1].list.map((l) => l.t)).toEqual(["militaryship", "ceremonyfriend", "police"]);   // by name, the priced one last
    expect(tiers(khaak)).toEqual([]);
  });
  it("count owned and available-now (relation reached, not owned)", () => {
    expect([licOwned(argon), licOwned(vigor), licOwned(khaak)]).toEqual([2, 2, 0]);
    expect(licAvailable(vigor).map((l) => l.t)).toEqual(["police"]);
    expect(licAvailable(argon)).toEqual([]);
    expect(licAvailable(split).map((l) => l.t)).toEqual([]);
  });
  it("compute the next threshold that still unlocks something", () => {
    expect(nextThreshold(argon)).toMatchObject({ kind: "next", mr: 10, gap: 10, range: "friend" });
    expect((nextThreshold(argon) as { unlock: unknown[] }).unlock).toHaveLength(3);
    expect(nextThreshold(vigor)).toMatchObject({ kind: "next", mr: 20, gap: 7, range: "ally" });
    expect(nextThreshold(split)).toMatchObject({ kind: "next", mr: -10, gap: 6, range: "general" });
    // the -10 tier is already owned (licences stay after the relation dropped): skip to +10
    expect(nextThreshold(bucc)).toMatchObject({ kind: "next", mr: 10, gap: 25 });
    expect(nextThreshold(alliance)).toEqual({ kind: "top" });
    expect(nextThreshold(khaak)).toEqual({ kind: "none" });
  });
});

describe("sort and filter", () => {
  const ids = (l: Faction[]) => l.map((f) => f.sn);
  it("relation: high first; reversed with desc; ties by name", () => {
    expect(ids(sortFactions(ALL, "relation", false))).toEqual(["ALI", "VIG", "ARG", "HAT", "MIN", "BUC", "KHK", "ZYA", "YAK"]);
    expect(ids(sortFactions(ALL, "relation", true))).toEqual(["YAK", "ZYA", "BUC", "KHK", "MIN", "HAT", "ARG", "VIG", "ALI"]);
  });
  it("name: A-Z / Z-A", () => {
    expect(ids(sortFactions(ALL, "name", false))[0]).toBe("ALI");
    expect(ids(sortFactions(ALL, "name", true))[0]).toBe("ZYA");
  });
  it("default: unlocked before locked, then name (the game's default sorter without isdiplomacyactive)", () => {
    const d = ids(sortFactions(ALL, "default", false));
    expect(d.slice(-2)).toEqual(["BUC", "KHK"]);
    expect(d[0]).toBe("ALI");
  });
  it("count the filter chips", () => {
    expect(filterCounts(ALL)).toEqual({ all: 9, friendly: 2, neutral: 2, hostile: 5 });
    expect(ALL.filter((f) => matchesFilter(f, "hostile")).map((f) => f.sn)).toEqual(["BUC", "ZYA", "KHK", "YAK", "MIN"]);
  });
  it("text filter matches name and short name, case-insensitive", () => {
    expect(ALL.filter((f) => matchesText(f, "fed")).map((f) => f.sn)).toEqual(["ARG"]);
    expect(ALL.filter((f) => matchesText(f, "vig")).map((f) => f.sn)).toEqual(["VIG"]);
    expect(ALL.filter((f) => matchesText(f, "  ")).length).toBe(9);
  });
});

describe("sectors and logbook", () => {
  it("lists the known sectors a faction owns, by name", () => {
    const s = [{ id: 1, name: "The Reach", owner: "argon" }, { id: 2, name: "Argon Prime", owner: "argon" }, { id: 3, name: "Grand Exchange", owner: "teladi" }];
    expect(knownSectors("argon", s)).toEqual([{ id: "2", name: "Argon Prime" }, { id: "1", name: "The Reach" }]);
    expect(knownSectors("loanshark", s)).toEqual([]);
  });
  it("takes only entries that name a known faction, newest first", () => {
    const log = [
      { t: 18401.8, tx: "Your reputation with Argon Federation was increased by 0.527426 due to reputation change event with Argon Federation.\nThe reputation..." },
      { t: 18409.0, tx: "Your reputation with Argon Federation was decreased by -1.05485 due to reputation change event with Free Families. The..." },
      { t: 18409.0, tx: "Your reputation with Unknown Corp was decreased by -1 due to reputation change event with X." },
      { t: 18146.1, tx: "Reason: Unauthorised Kill\nCurrent reputation: -1" },
    ];
    const m = relationChanges(log, ALL);
    expect([...m.keys()]).toEqual(["argon"]);
    expect(m.get("argon")).toEqual([{ t: 18409.0, delta: -1.05485, cause: "Free Families" }, { t: 18401.8, delta: 0.527426, cause: "Argon Federation" }]);
  });
});

describe("logbook relation changes (1.31: fa = faction name)", () => {
  it("read the game's 'Reputation gained / lost' entries with the faction name", () => {
    const log = [   // real shapes from the live logbook (2026-12-02)
      { t: 10165.8, cat: "general", ti: "Reputation lost", tx: ["Reason: Unauthorised Kill", "Current reputation: -25"].join("\n"), fa: "Yaki" },
      { t: 14456.5, cat: "general", ti: "Reputation lost: -2", tx: ["Reason: Unauthorised Kill", "Current reputation: 8"].join("\n"), fa: "Hatikvah Free League" },
      { t: 18401.8, cat: "general", ti: "Reputation gained: +12", tx: ["Reason: Mission Completed", "Current reputation: 0"].join("\n"), fa: "Argon Federation" },
      { t: 100, cat: "general", ti: "Police Interdiction", tx: "…", fa: "Argon Federation" },
    ];
    const m = relationChanges(log, ALL);
    expect(m.get("yaki")).toEqual([{ t: 10165.8, delta: null, reason: "Unauthorised Kill", now: -25 }]);
    expect(m.get("hatikvah")![0]).toMatchObject({ delta: -2, now: 8 });
    expect(m.get("argon")).toEqual([{ t: 18401.8, delta: 12, reason: "Mission Completed", now: 0 }]);
  });
});

describe("bridge 1.40 faction fields", () => {
  it("default sort puts unreceptive factions (dip false) last, like the game", () => {
    const a = normalize({ id: "a", n: "Alpha", rel: 0, dip: false }), b = normalize({ id: "b", n: "Beta", rel: 0, dip: true }), c = normalize({ id: "c", n: "Gamma", rel: 0, dip: true, lk: true });
    expect(sortFactions([a, b, c], "default", false).map((f) => f.id)).toEqual(["b", "c", "a"]);
    expect(normalize({ id: "x", rel: 0, lk: true, lr: "At war", lrl: "Long reason" })).toMatchObject({ lr: "At war", lrl: "Long reason" });
  });
  it("puts a ceremony's sub-licences (pre) after their parent inside the tier", () => {
    const f = normalize({ id: "x", rel: 0, lic: [
      { t: "militaryship", n: "A Military Ship", mr: 10, pr: 0, has: false, pre: "ceremonyfriend" },
      { t: "ceremonyfriend", n: "Z Friend", mr: 10, pr: 0, has: false }] });
    expect(tiers(f)[0].list.map((l) => [l.t, l.pre])).toEqual([["ceremonyfriend", false], ["militaryship", true]]);
  });
  it("takes the game's relation ranges when sent, else keeps the inferred ones", () => {
    const before = RANGES.map((r) => ({ ...r }));
    expect(applyGameRanges(undefined)).toBe(false);
    const ranges = [];
    for (let v = -30; v <= 30; v++) ranges.push({ lo: v, hi: v, n: v <= -25 ? "Nemesis" : v <= -10 ? "Enemy" : v < 10 ? "Neutral" : v < 20 ? "Friend" : "Ally",
      col: v <= -25 ? "text_hostile" : v <= -10 ? "text_enemy" : v < 10 ? "text_relation_neutral" : v < 20 ? "text_friend" : "text_ally" });
    expect(applyGameRanges(ranges)).toBe(true);
    expect(RANGES.map((r) => [r.id, r.min, r.max])).toEqual([["hostile", -30, -24], ["enemy", -24, -9], ["neutral", -9, 10], ["friend", 10, 20], ["ally", 20, 30]]);
    expect(gameRangeName("hostile")).toBe("Nemesis");
    RANGES.splice(0, RANGES.length, ...before);
  });
});

describe("factions.* tokens", () => {
  type Tree = { [k: string]: string | Tree };
  const E = (en as unknown as Tree).factions as Tree, H = (hu as unknown as Tree).factions as Tree;
  it("exist in en and hu with the same keys", () => {
    expect(Object.keys(H).sort()).toEqual(Object.keys(E).sort());
    for (const k of ["sort_default", "sort_name", "sort_relation", "f_all", "f_friendly", "f_neutral", "f_hostile", "owned", "obtainable", "known",
      "show_map", "next", "to_go", "unlocks", "recent", "available", "no_licences", "top", "locked", "no_sectors", "no_match", "open", "general",
      "r_hostile", "r_enemy", "r_neutral", "r_friend", "r_ally", "show_all", "now_rel"]) expect([k, !!E[k], !!H[k]]).toEqual([k, true, true]);
  });
});
