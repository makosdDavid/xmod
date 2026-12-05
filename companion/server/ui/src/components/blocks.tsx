// Shared building blocks of the redesign (plan section 7), used by Missions, Logbook and, as drop-ins, by the
// other panels: a collapsible group header (the game's section header row, helper.lua:614-621), the panel
// states (loading / empty / no game / no server), a draining time bar, and value-change feedback (a one-off
// flash, a count-up for money). Colours: tokens only (index.css). Motion: opacity / background only, never on
// layout, and off under prefers-reduced-motion.
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, PlugZap, Unplug, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { PanelState } from "@/lib/panelState";

// ------------------------------------------------------------------ group header
/** a group / section header row: bold, the game's section-header ground, count, and (when collapsible) a
 *  chevron. A real <button aria-expanded>, so Enter / Space toggle it. */
export function GroupHeader({ title, count, open, onToggle, icon: Icon, tone, className, right, id }: {
  title: string; count?: number | null; open?: boolean; onToggle?: () => void; icon?: LucideIcon;
  tone?: "mission" | "alert" | "tip" | null; className?: string; right?: React.ReactNode; id?: string;
}) {
  const toneCls = tone === "mission" ? "text-mission" : tone === "alert" ? "text-log-highlight" : tone === "tip" ? "text-primary" : "text-foreground";
  const body = (
    <>
      {onToggle && (open ? <ChevronDown className="size-3.5 shrink-0" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0" aria-hidden />)}
      {Icon && <Icon className={cn("size-3.5 shrink-0", toneCls)} aria-hidden />}
      <span className="min-w-0 truncate">{title}</span>
      {count !== undefined && count !== null && <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{count}</span>}
    </>
  );
  return (
    <div className={cn("flex min-h-[1.75rem] shrink-0 items-center gap-2 bg-section px-2.5 text-[0.8rem] font-bold", className)} data-group-head={id}>
      {onToggle ? (
        <button type="button" aria-expanded={!!open} onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 self-stretch text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
          {body}
        </button>
      ) : <span className="flex min-w-0 flex-1 items-center gap-2">{body}</span>}
      {right}
    </div>
  );
}

// ------------------------------------------------------------------ panel states
/** loading = skeleton rows in the list's own shape; nogame / noserver / empty = icon, line, hint, one action */
export function PanelStateView({ state, icon: Icon, empty, emptyHint, rows = 6, action, className }: {
  state: Exclude<PanelState, "data">; icon?: LucideIcon; empty: string; emptyHint?: string | null; rows?: number;
  action?: React.ReactNode; className?: string;
}) {
  const { t } = useTranslation();
  if (state === "loading") {
    return (
      <div className={cn("flex min-h-0 flex-1 flex-col gap-[2px] overflow-hidden px-2.5 py-2", className)} role="status" aria-live="polite" data-panel-state="loading">
        <span className="sr-only">{t("pstate.loading")}</span>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex h-[1.9rem] items-center gap-2.5" aria-hidden>
            <span className="x4-skel size-3.5 shrink-0" />
            <span className="x4-skel h-2.5" style={{ width: `${[62, 48, 71, 39, 56, 66, 44, 59][i % 8]}%` }} />
            <span className="x4-skel ml-auto h-2.5 w-12" />
          </div>
        ))}
      </div>
    );
  }
  const I = state === "noserver" ? Unplug : state === "nogame" ? PlugZap : Icon;
  const title = state === "noserver" ? t("pstate.noserver") : state === "nogame" ? t("pstate.nogame") : empty;
  const hint = state === "noserver" ? t("pstate.noserver_hint") : state === "nogame" ? t("pstate.nogame_hint") : emptyHint;
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center gap-2 px-6 py-8 text-center", className)} data-panel-state={state}>
      {I && <I className="size-7 text-muted-foreground" aria-hidden />}
      <div className="text-sm font-semibold text-foreground">{title}</div>
      {hint && <div className="max-w-sm text-xs text-muted-foreground">{hint}</div>}
      {state === "empty" && action}
    </div>
  );
}

// ------------------------------------------------------------------ draining bar
/** a thin bar for a time limit: the part still left, draining to the left; amber below a quarter (warning) */
export function DrainBar({ frac, label, className }: { frac: number; label?: string; className?: string }) {
  const p = Math.max(0, Math.min(1, frac));
  return (
    <span className={cn("relative inline-block h-1.5 min-w-10 overflow-hidden bg-white/10 align-middle", className)}
      role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)} aria-label={label} title={label} data-drain>
      <span className={cn("absolute inset-0 origin-left transition-transform duration-1000 ease-linear motion-reduce:transition-none", p < 0.25 ? "bg-warn" : "bg-primary")}
        style={{ transform: `scaleX(${p})` }} />
    </span>
  );
}

// ------------------------------------------------------------------ value change feedback
/** wraps a value: when it changes (not on the first render) the wrapper flashes once (x4-flash) */
export function Flash({ value, children, className }: { value: unknown; children: React.ReactNode; className?: string }) {
  const prev = useRef(value);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (prev.current !== value) { prev.current = value; setN((x) => x + 1); }
  }, [value]);
  return <span key={n} className={cn(n > 0 && "x4-flash", className)} data-flash={n || undefined}>{children}</span>;
}

const reduced = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** a number that counts to its new value (600 ms, ease-out); instant under prefers-reduced-motion */
export function CountUp({ value, format, className }: { value: number | null; format: (v: number) => string | null; className?: string }) {
  const [shown, setShown] = useState<number | null>(value);
  const from = useRef<number | null>(value);
  useEffect(() => {
    if (value === null || from.current === null || reduced() || Math.abs(value - from.current) < 1) {
      from.current = value; setShown(value); return;
    }
    const a = from.current, b = value, t0 = performance.now(), dur = 600;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      const v = a + (b - a) * e;
      from.current = v; setShown(k >= 1 ? b : Math.round(v));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className={className} data-countup>{shown === null ? "–" : (format(shown) ?? "–")}</span>;
}
