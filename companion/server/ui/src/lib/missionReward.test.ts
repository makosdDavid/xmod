import { describe, expect, it } from "vitest";
import { missionReward } from "./missionReward";

const money = (v: unknown) => `${v} Cr`;
describe("missionReward (B8)", () => {
  it("no reward line for 0 / missing money without a reward text", () => {
    expect(missionReward({ rw: 0, rt: "" }, money)).toBeNull();
    expect(missionReward({}, money)).toBeNull();
    expect(missionReward({ rw: "0" }, money)).toBeNull();
  });
  it("money when > 0, the game's reward text otherwise", () => {
    expect(missionReward({ rw: 1500 }, money)).toBe("1500 Cr");
    expect(missionReward({ rw: 0, rt: "Blueprint" }, money)).toBe("Blueprint");
  });
});
