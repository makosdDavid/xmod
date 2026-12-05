// Which state a data panel shows (section 7 of the redesign plan): the data, a designed loading state, an
// empty state, or "no game" / "no server". Pure (panelState.test.ts).
//
//  conn   connState() of the store: live | paused | background | connected | starting | disconnected | noserver
//  got    the panel's channel has arrived at least once this session (S.got)
//  has    the panel has something to show
export type PanelState = "data" | "loading" | "empty" | "nogame" | "noserver";

export function panelState(conn: string, got: boolean, has: boolean): PanelState {
  if (has) return "data";                       // last known data stays visible, the banner says it is stale
  if (conn === "noserver") return "noserver";
  if (conn === "disconnected") return "nogame";
  if (!got || conn === "starting" || conn === "connected") return "loading";
  return "empty";
}
