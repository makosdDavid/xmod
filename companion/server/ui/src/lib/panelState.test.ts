import { describe, expect, it } from "vitest";
import { panelState } from "./panelState";

describe("panel states", () => {
  it("data first, then no server / no game / loading / empty", () => {
    expect(panelState("disconnected", true, true)).toBe("data");
    expect(panelState("noserver", false, false)).toBe("noserver");
    expect(panelState("disconnected", true, false)).toBe("nogame");
    expect(panelState("live", false, false)).toBe("loading");
    expect(panelState("connected", true, false)).toBe("loading");
    expect(panelState("live", true, false)).toBe("empty");
  });
});
