// Missions view parts: the pinned active mission, one list row, the briefing (detail) and its step list.
// Mirrors the game: the briefing order of menu_missionbriefing.lua:300-360 (name, faction, difficulty, time
// left, description, objectives), the mission row of menu_map.lua:18371-18430 (active = text_mission, reward,
// time left). Model: lib/missions.ts.
import { useState } from "react";
import { Check, ChevronRight, Circle, Clock, Crosshair, MapPin, Navigation, X as XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DrainBar, Flash } from "@/components/blocks";
import { useT } from "@/core/hooks";
import { command, factionName, S, sectorName } from "@/core/store";
import { difficultyLevel, objectiveSteps, stepProgress, type Step, type TimerRec, timerNow } from "@/lib/missions";
import { missionReward } from "@/lib/missionReward";
import { text } from "@/lib/format";
import { cn } from "@/lib/utils";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function useTimer(rec: TimerRec | null | undefined) {
  const gt = S.player ? Number(S.player.gametime) : null;
  return timerNow(rec ?? null, Number.isFinite(gt) ? gt : null);
}

/** time left as text + the draining bar (or nothing without a time limit) */
export function TimeLeft({ rec, offer = false, compact = false }: { rec: TimerRec | null | undefined; offer?: boolean; compact?: boolean }) {
  const { t, f } = useT();
  const tm = useTimer(rec);
  if (!tm) return null;
  const v = f.dur(tm.left) ?? "";
  const label = offer ? t("missions.expires", { v }) : t("missions.left", { v });
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs tabular-nums" data-timer>
      {!compact && <Clock className="size-3 shrink-0 text-muted-foreground" aria-hidden />}
      <DrainBar frac={tm.frac} label={label} className="w-14 shrink-0" />
      <span className={cn("truncate", tm.frac < 0.25 ? "text-warn" : "text-muted-foreground")}>{compact ? v : label}</span>
    </span>
  );
}

/** the reward as the game writes it, only when there is one */
export function Reward({ m, className }: { m: Any; className?: string }) {
  const { f } = useT();
  const r = missionReward(m, (v) => f.money(v));
  if (!r) return null;
  return <Flash value={r} className={cn("tabular-nums", className)}>{r}</Flash>;
}

export function Difficulty({ m }: { m: Any }) {
  const { t } = useT();
  const d = difficultyLevel(m);
  if (d === null) return null;
  return (
    <span className="inline-flex items-center gap-1.5" title={t("missions.difficulty") + ": " + t("missions.diff_" + d)} data-difficulty={d}>
      <span className="inline-flex gap-[2px]" aria-hidden>
        {Array.from({ length: 7 }, (_, i) => <span key={i} className={cn("h-2 w-1", i < d ? "bg-foreground" : "bg-white/15")} />)}
      </span>
      <span>{t("missions.diff_" + d)}</span>
    </span>
  );
}

function StepMark({ s }: { s: Step }) {
  const { t } = useT();
  const label = t("missions.step_" + s.state);
  if (s.state === "done") return <Check className="size-3.5 shrink-0 text-pos" aria-label={label} />;
  if (s.state === "failed") return <XIcon className="size-3.5 shrink-0 text-bad" aria-label={label} />;
  if (s.state === "current") return <ChevronRight className="size-3.5 shrink-0 text-mission" aria-label={label} />;
  return <Circle className="size-2.5 shrink-0 text-muted-foreground" aria-label={label} />;
}

/** the objectives as a step list: done / current / failed marks when the data has them */
export function StepList({ m, active }: { m: Any; active: boolean }) {
  const steps = objectiveSteps(m);
  if (!steps.length) return null;
  return (
    <ol className="flex flex-col gap-1" data-steps={steps.length}>
      {steps.map((s, i) => {
        const p = stepProgress(s);
        return (
          <li key={i} className="flex min-w-0 items-start gap-2" data-step={s.state}>
            <span className="mt-[0.15rem]"><StepMark s={s} /></span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className={cn("break-words", s.state === "current" ? (active ? "text-mission" : "text-mission-inactive") : s.state === "done" ? "text-muted-foreground" : "")}
                data-mission-target={s.state === "current" ? (active ? "active" : "inactive") : undefined}>{s.text}</span>
              {p !== null && (
                <span className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
                  <span className="relative inline-block h-1.5 w-24 overflow-hidden bg-white/10"><span className="absolute inset-0 origin-left bg-mission" style={{ transform: `scaleX(${p})` }} /></span>
                  <Flash value={s.pc}>{s.pn ? s.pn + " " : ""}{s.pc}/{s.pm}</Flash>
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** the description, two lines until opened (click / Enter) */
export function Description({ textValue, open, onToggle }: { textValue: string | null; open: boolean; onToggle: () => void }) {
  const { t } = useT();
  if (!textValue) return null;
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} title={open ? t("missions.less") : t("missions.more")}
      className={cn("block w-full text-left text-xs whitespace-pre-line text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring", !open && "line-clamp-2")}
      data-desc={open ? "open" : "closed"}>
      {textValue}
    </button>
  );
}

/** the briefing of one mission or offer (right pane when wide, under the row when narrow) */
export function MissionDetail({ m, offer, timer, descOpen, onDesc, onShowMap }: {
  m: Any; offer: boolean; timer: TimerRec | null | undefined; descOpen: boolean; onDesc: () => void; onShowMap: (m: Any) => void;
}) {
  const { t } = useT();
  const sid = offer ? m.s : m.acs;
  const faction = text(m.fa) ? factionName(m.fa) : null;
  const group = text(m.gn);
  const canMap = !!(sid || (!offer && m.act));
  return (
    <div className="flex min-w-0 flex-col gap-2.5 px-3 py-2.5 text-[0.85rem]" data-mission-detail={m.id}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className={cn("font-bold break-words", !offer && m.act && "text-mission")}>{m.n || "–"}</span>
        <span className="text-xs text-muted-foreground">{[text(m.st), group, faction].filter(Boolean).join(" · ")}</span>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {missionReward(m, (v) => String(v)) && <><dt className="text-muted-foreground">{t("missions.reward_label")}</dt><dd><Reward m={m} /></dd></>}
        {difficultyLevel(m) !== null && <><dt className="text-muted-foreground">{t("missions.difficulty")}</dt><dd><Difficulty m={m} /></dd></>}
        {timer && <><dt className="text-muted-foreground">{offer ? t("missions.expires_label") : t("missions.time_label")}</dt><dd><TimeLeft rec={timer} offer={offer} compact /></dd></>}
        {sid && <><dt className="text-muted-foreground">{t("missions.c_sector")}</dt><dd className="truncate">{sectorName(sid)}</dd></>}
      </dl>
      {!offer && <StepList m={m} active={!!m.act} />}
      <Description textValue={text(m.d)} open={descOpen} onToggle={onDesc} />
      {(canMap || (!offer && m.ac)) && (
        <div className="flex flex-wrap gap-1.5">
          {canMap && <Button size="xs" onClick={() => onShowMap(m)} data-mission-map><MapPin />{t("missions.show_map")}</Button>}
          {!offer && m.ac && (
            <Button size="xs" className={cn(!S.control && "opacity-70")} title={t("missions.guidance_tip")} onClick={() => command("guidance", m.ac)}>
              <Navigation />{t("missions.guidance")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** the active mission, pinned above the lists: amber edge and title (text_mission), its current objective,
 *  where the target is (player.gd: target, sector, jumps; the distance when it is in the player's sector) */
export function ActiveMission({ m, timer, guidance, distance, onShowMap }: {
  m: Any; timer: TimerRec | null | undefined; guidance: { text: string; canShow: boolean } | null; distance: string | null; onShowMap: () => void;
}) {
  const { t } = useT();
  const steps = objectiveSteps(m);
  const cur = steps.find((s) => s.state === "current") || null;
  const p = cur ? stepProgress(cur) : null;
  const [open, setOpen] = useState(false);
  return (
    <section className="shrink-0 border-b border-l-[3px] border-b-border border-l-mission bg-black px-3 py-2" aria-label={t("missions.active_title")} data-active-mission={m.id}>
      <div className="flex min-w-0 items-center gap-2">
        <Crosshair className="size-3.5 shrink-0 text-mission" aria-hidden />
        <span className="hidden shrink-0 text-xs text-muted-foreground @[30rem]/mp:inline">{t("missions.active_title")}</span>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
          className="min-w-0 flex-1 truncate text-left font-bold text-mission hover:underline focus-visible:outline-2 focus-visible:outline-ring" data-mission-name="active">{m.n || "–"}</button>
        <Reward m={m} className="shrink-0 text-xs" />
      </div>
      {cur && (
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-5.5 text-[0.8rem]">
          <span className="min-w-0 flex-1 truncate text-mission" title={cur.text} data-mission-target="active">▸ {cur.text}</span>
          {p !== null && <span className="text-xs tabular-nums text-muted-foreground"><Flash value={cur.pc}>{cur.pn ? cur.pn + " " : ""}{cur.pc}/{cur.pm}</Flash></span>}
        </div>
      )}
      {(guidance || timer) && (
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-5.5 text-xs">
          {guidance && <span className="min-w-0 flex-1 truncate text-foreground/85" title={guidance.text} data-guidance={m.id}>{guidance.text}{distance ? " · " + distance : ""}</span>}
          <TimeLeft rec={timer} />
          {guidance && guidance.canShow && (
            <Button size="xs" className="ml-auto shrink-0" title={t("guidance.show_tip")} data-guidance-show={m.id} onClick={onShowMap}><Crosshair />{t("guidance.show")}</Button>
          )}
        </div>
      )}
      {open && <div className="mt-1.5 pl-5.5"><StepList m={m} active /><div className="mt-1.5"><Description textValue={text(m.d)} open onToggle={() => setOpen(false)} /></div></div>}
    </section>
  );
}
