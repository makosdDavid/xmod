// B8: the reward line of a mission is shown only for a real reward: money > 0, or the game's non-money
// reward text (e.g. a blueprint). "Reward: 0 Cr" never appears.
import { text, toNum } from "@/lib/format";

export function missionReward(m: { rw?: unknown; rt?: unknown }, money: (v: unknown) => string | null): string | null {
  const rw = toNum(m.rw);
  if (rw !== null && rw > 0) return money(rw);
  return text(m.rt);
}
