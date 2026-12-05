import { describe, expect, it } from "vitest";
import { activeMission, difficultyLevel, groupKeyOf, groupMissions, objectiveSteps, stepProgress, timerNow, toggleIn, trackTimer } from "./missions";

describe("mission groups (menu_map.lua:1516-1522, :18767-18840)", () => {
  const list = [
    { id: "1", mt: "generic", n: "a" }, { id: "2", mt: "plot", n: "b", act: true }, { id: "3", mt: "upkeep", n: "c" },
    { id: "4", mt: "generic", gid: "g1", gn: "Guild A", n: "d" }, { id: "5", mt: "guidance", n: "e" }, { id: "6", mt: "generic", gid: "g1", gn: "Guild A", n: "f" },
  ];
  it("puts missions into the game's groups, in the game's order, empty groups left out", () => {
    const g = groupMissions(list);
    expect(g.map((x) => x.key)).toEqual(["plot", "guild", "other", "upkeep", "guidance"]);
    expect(g.find((x) => x.key === "guild")!.subs).toEqual([{ id: "g1", name: "Guild A", items: [list[3], list[5]] }]);
    expect(g.find((x) => x.key === "plot")!.active).toBe(true);
    expect(groupMissions([{ mt: "generic" }]).map((x) => x.key)).toEqual(["other"]);
  });
  it("bridge 1.40 cat wins; offers have no upkeep / guidance group", () => {
    expect(groupKeyOf({ mt: "generic", cat: "plot" })).toBe("plot");
    expect(groupKeyOf({ mt: "upkeep" }, true)).toBe("other");
    expect(groupMissions(list, true).map((x) => x.key)).toEqual(["plot", "guild", "other"]);
  });
  it("finds the active mission", () => { expect(activeMission(list)!.id).toBe("2"); expect(activeMission([])).toBeNull(); });
});

describe("difficulty (menu_missionbriefing.lua:333)", () => {
  it("only when not 0 and not for upkeep / guidance", () => {
    expect(difficultyLevel({ diff: 0, mt: "generic" })).toBeNull();
    expect(difficultyLevel({ diff: 3, mt: "upkeep" })).toBeNull();
    expect(difficultyLevel({ diff: 3, mt: "plot" })).toBe(3);
    expect(difficultyLevel({ diff: 12 })).toBe(7);
  });
});

describe("objective steps", () => {
  it("1.31: one current step from ob + progress, nothing without ob", () => {
    const s = objectiveSteps({ ob: "Deliver", pn: "Delivered", pc: 30, pm: 120 });
    expect(s).toEqual([{ text: "Deliver", state: "current", pc: 30, pm: 120, pn: "Delivered" }]);
    expect(stepProgress(s[0])).toBe(0.25);
    expect(objectiveSteps({})).toEqual([]);
  });
  it("1.40: done before `as`, current at `as`, failed / out-of-sequence marks", () => {
    const s = objectiveSteps({ as: 2, steps: [{ s: 1, tx: "a" }, { s: 2, tx: "b" }, { s: 3, tx: "c", co: true }, { s: 4, tx: "d", f: true }, { s: 5, tx: "e" }] });
    expect(s.map((x) => x.state)).toEqual(["done", "current", "done", "failed", "todo"]);
  });
});

describe("time limit", () => {
  it("counts down with the game clock and drains from the first value seen", () => {
    const r1 = trackTimer(undefined, { dur: 600 }, 1000)!;
    expect(timerNow(r1, 1300)).toEqual({ left: 300, frac: 0.5 });
    const r2 = trackTimer(r1, { dur: 300 }, 1300)!;
    expect(r2.max).toBe(600);
    expect(trackTimer(undefined, { dur: -1 }, 0)).toBeNull();
    // 0 = no time limit either (live 1.31 offers send dur 0; the game shows a time only when > 0, menu_map.lua:18518)
    expect(trackTimer(undefined, { dur: 0 }, 0)).toBeNull();
    expect(trackTimer(undefined, { tl: 0, te: 1000 }, 1000)).toBeNull();
    const r3 = trackTimer(undefined, { tl: 100, te: 1500 }, 1450)!;
    expect(timerNow(r3, 1450)!.left).toBe(50);
  });
});

describe("open / closed state", () => {
  it("toggles an id in a list", () => { expect(toggleIn(["a"], "b")).toEqual(["a", "b"]); expect(toggleIn(["a", "b"], "a")).toEqual(["b"]); });
});
