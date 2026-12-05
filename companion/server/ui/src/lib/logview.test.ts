import { describe, expect, it } from "vitest";
import { entryTarget, entryTone, groupByTime, isUnread, matchesQuery, timeGroup } from "./logview";

describe("logbook time groups", () => {
  it("now / last hour / earlier by game time", () => {
    expect(timeGroup(990, 1000)).toBe("now");
    expect(timeGroup(1000 - 1800, 1000)).toBe("hour");
    expect(timeGroup(1000 - 4000, 1000)).toBe("earlier");
    expect(timeGroup(1, null)).toBe("earlier");
    const g = groupByTime([{ t: 995 }, { t: -5000 }], 1000);
    expect(g.map((x) => x.key)).toEqual(["now", "earlier"]);
  });
});

describe("logbook search, tone, unread, target", () => {
  it("search is accent / case insensitive, all words", () => {
    const e = { ti: "Hajó építése", tx: "Szállíts energiacellát", fa: "Teladi" };
    expect(matchesQuery(e, "hajo")).toBe(true);
    expect(matchesQuery(e, "TELADI energia")).toBe(true);
    expect(matchesQuery(e, "argon")).toBe(false);
    expect(matchesQuery(e, "  ")).toBe(true);
  });
  it("colours by meaning", () => {
    expect(entryTone({ cat: "missions" })).toEqual({ title: "normal", mark: "mission" });
    expect(entryTone({ cat: "general", hl: true }).title).toBe("alert");
    expect(entryTone({ cat: "tips" }).mark).toBe("tip");
  });
  it("unread after the read time; messages use their own flag", () => {
    expect(isUnread({ t: 10 }, "all", 5)).toBe(true);
    expect(isUnread({ t: 5 }, "all", 5)).toBe(false);
    expect(isUnread({ _unread: true }, "inbox", 99)).toBe(true);
  });
  it("opens an object and / or (1.40) its sector", () => {
    expect(entryTarget({ ic: "123" })).toEqual({ obj: "123", sector: null });
    expect(entryTarget({ is: "77" })).toEqual({ obj: null, sector: "77" });
    expect(entryTarget({})).toBeNull();
  });
});
