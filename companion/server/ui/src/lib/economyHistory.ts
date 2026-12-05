// Client of the server's balance history (GET /api/economy/history, server.py EconomyHistory). Fetched while an
// Economy view is mounted (every 15 s; read-only, works for LAN viewers too) and extended with the newest player
// message in between, so the curve ends at the balance the top bar shows.
import { useEffect, useState } from "react";
import { bus, S } from "@/core/store";
import type { History, HistPoint } from "./economy";

let cache: History = { key: null, sess: null, pts: [] };
let loaded = false;
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;
const subs = new Set<() => void>();

async function load() {
  try {
    const r = await fetch("/api/economy/history", { cache: "no-store" });
    if (!r.ok) return;
    const d = await r.json();
    if (d && Array.isArray(d.pts)) {
      cache = { key: d.key ?? null, sess: typeof d.sess === "number" ? d.sess : null, pts: d.pts as HistPoint[] };
      loaded = true;
      subs.forEach((f) => f());
    }
  } catch { /* server not reachable: keep the last copy */ }
}

/** the history + the live tail from the newest player message */
export function withLiveTail(h: History, player: { gametime?: unknown; money?: unknown } | null): HistPoint[] {
  const pts = h.pts;
  const gt = player && typeof player.gametime === "number" ? player.gametime : null;
  const mo = player && typeof player.money === "number" ? player.money : null;
  if (gt === null || mo === null || !pts.length) return pts;
  const last = pts[pts.length - 1];
  if (gt <= last[0] || (gt - last[0] > 120)) return pts;      // older, or too far ahead (another save): wait for the server
  const d = mo - last[1];
  return [...pts, [gt, mo, Math.max(0, d), Math.max(0, -d)]];
}

export function useEconomyHistory(): { history: History; loaded: boolean } {
  const [, setV] = useState(0);
  useEffect(() => {
    const f = () => setV((x) => x + 1);
    subs.add(f);
    users++;
    if (users === 1) { void load(); timer = setInterval(load, 15000); }
    const off = bus.on("gamestate", () => void load());
    return () => { subs.delete(f); off(); users--; if (!users && timer) { clearInterval(timer); timer = null; } };
  }, []);
  return { history: cache, loaded };
}

export const playerNow = () => (S.player && typeof S.player.gametime === "number" ? S.player.gametime : null);
