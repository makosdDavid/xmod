// Mobile map mode (phones portrait / landscape, tablet portrait; the map pop-out on a touch device): the map
// fills the visible screen (100dvh, inside the safe-area insets) under ONE thin bar - sector, Sector/Galaxy,
// follow, menu. Everything else lives in the menu sheet (follow mode, layers, language, text size, full
// screen, game commands) and the other modules open as full-screen sheets over the map (no docking, no
// dragging). Selecting an object opens the details as a bottom sheet. Zoom / fit sit at the thumb edge.
// The desktop shell (TopBar / NavBar / Workspace) is not used here and is unchanged.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BarChart3, Expand, Flag, Globe, Info, Languages, Layers, List, LocateFixed, LocateOff, Map as MapIcon, Maximize, Menu,
  Minimize, Minus, Plus, ScrollText, Shield, Ship, Type, X,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ControlMenu } from "@/components/ControlMenu";
import { InfoSheet } from "@/components/Overlays";
import { StateBadge, fsActive, fsAvailable, toggleFullscreen } from "@/components/TopBar";
import { useBus, useTick } from "@/core/hooks";
import { installKeyboard } from "@/core/hotkeys";
import type { PanelId } from "@/core/layout";
import { attachMap, getMap, mapSid, mapToolsEl, parkMapTools, setMapChrome } from "@/core/mapHost";
import { initLayouts } from "@/core/savedLayouts";
import { connState, sectorName, startStore } from "@/core/store";
import { FONT_STEPS, fontStep, isMapView, setView, useUI, type ViewId } from "@/core/ui";
import { setLang } from "@/i18n";
import { PanelContent } from "@/panels/PanelBody";
import { cn } from "@/lib/utils";

type SheetView = Exclude<PanelId, "map" | "hotkeys" | "diag">;
const SHEET_VIEWS: { id: SheetView; icon: typeof List }[] = [
  { id: "objects", icon: List }, { id: "info", icon: Info }, { id: "property", icon: Ship }, { id: "log", icon: ScrollText },
  { id: "missions", icon: Flag }, { id: "factions", icon: Shield }, { id: "economy", icon: BarChart3 },
];

/** a 44 px wide, full-bar-high icon button of the mobile bar */
function BarBtn({ label, onClick, pressed, children, ...rest }: { label: string; onClick: () => void; pressed?: boolean; children: React.ReactNode } & Record<string, unknown>) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} aria-pressed={pressed}
      className={cn("grid h-full w-[44px] shrink-0 place-items-center text-foreground hover:bg-(--x4-button-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        pressed && "bg-(--x4-selected)")} {...rest}>
      {children}
    </button>
  );
}

function useFullscreenState() {
  const [on, setOn] = useState(fsActive);
  useEffect(() => {
    const h = () => setOn(fsActive());
    document.addEventListener("fullscreenchange", h);
    document.addEventListener("webkitfullscreenchange", h);
    return () => { document.removeEventListener("fullscreenchange", h); document.removeEventListener("webkitfullscreenchange", h); };
  }, []);
  return on;
}

/** one 44 px row of the menu */
function MenuRow({ icon: I, label, onClick, right, ...rest }: { icon: typeof List; label: string; onClick?: () => void; right?: React.ReactNode } & Record<string, unknown>) {
  return (
    <button type="button" onClick={onClick} className="flex h-[44px] w-full items-center gap-3 rounded-sm px-3 text-left text-sm hover:bg-(--x4-button-hover)" {...rest}>
      <I className="size-4 shrink-0 text-primary" /><span className="min-w-0 flex-1 truncate">{label}</span>{right}
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5">
      <h3 className="bg-section px-3 py-1 text-xs font-bold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function MenuSheet({ open, onOpenChange, onLayers }: { open: boolean; onOpenChange: (o: boolean) => void; onLayers: () => void }) {
  const { t, i18n } = useTranslation();
  const font = useUI((s) => s.font);
  const fs = useFullscreenState();
  // the map's own follow-mode selector (and its Sector/Galaxy switch, hidden here) is re-parented into the menu
  const followSlot = (el: HTMLDivElement | null) => { if (el) el.replaceChildren(mapToolsEl()); else parkMapTools(); };
  const open1 = (v: ViewId) => { onOpenChange(false); setView(v); };
  const hu = i18n.language === "hu";
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" showCloseButton={false} data-mobile-menu
        className="w-[min(20rem,100vw)] gap-0 overflow-y-auto p-0 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] sm:max-w-[20rem]">
        <SheetHeader className="x4-head flex-row items-center gap-2 py-0 pr-0 pl-3">
          <SheetTitle className="flex-1 text-(length:--x4-fs-title) font-bold text-foreground">{t("mobile.menu_title")}</SheetTitle>
          <SheetDescription className="sr-only">{t("mobile.menu_desc")}</SheetDescription>
          <StateBadge />
          <button type="button" onClick={() => onOpenChange(false)} aria-label={t("mobile.close")} data-mobile-close
            className="grid size-[44px] shrink-0 place-items-center hover:bg-selected"><X className="size-5" /></button>
        </SheetHeader>
        <div className="flex flex-col gap-3 py-2">
          <Section title={t("mobile.views")}>
            <nav className="flex flex-col gap-0.5 px-1" aria-label={t("mobile.views")}>
              {SHEET_VIEWS.map((v) => <MenuRow key={v.id} icon={v.icon} label={t("modules." + v.id)} onClick={() => open1(v.id)} data-mobile-view={v.id} />)}
            </nav>
          </Section>
          <Section title={t("mobile.map")}>
            <div className="flex flex-col gap-1 px-1">
              <div className="flex min-h-[44px] items-center gap-3 px-3 text-sm">
                <LocateFixed className="size-4 shrink-0 text-primary" /><span className="shrink-0">{t("mobile.follow_mode")}</span>
                <div ref={followSlot} className="x4c-mobile-follow ml-auto flex min-w-0 items-center" data-mobile-follow />
              </div>
              <MenuRow icon={Layers} label={t("mobile.layers")} onClick={() => { onOpenChange(false); onLayers(); }} data-mobile-layers />
            </div>
          </Section>
          <Section title={t("mobile.display")}>
            <div className="flex flex-col gap-1 px-1">
              <div className="flex h-[44px] items-center gap-3 px-3 text-sm">
                <Languages className="size-4 shrink-0 text-primary" /><span className="flex-1">{t("lang.label")}</span>
                <div className="flex overflow-hidden rounded-sm border border-input" role="group" aria-label={t("lang.label")}>
                  {(["en", "hu"] as const).map((l) => (
                    <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={(l === "hu") === hu} data-mobile-lang={l}
                      className={cn("h-[44px] w-[48px] text-sm font-semibold", (l === "hu") === hu ? "bg-(--x4-selected)" : "hover:bg-(--x4-button-hover)")}>{l.toUpperCase()}</button>
                  ))}
                </div>
              </div>
              <div className="flex h-[44px] items-center gap-3 px-3 text-sm">
                <Type className="size-4 shrink-0 text-primary" /><span className="flex-1">{t("font.label")}</span>
                <div className="flex items-center rounded-sm border border-input" role="group" aria-label={t("font.label")}>
                  <button type="button" className="grid size-[44px] place-items-center disabled:opacity-40" disabled={font <= FONT_STEPS[0]} onClick={() => fontStep(-1)} aria-label={t("font.smaller")}><Minus className="size-4" /></button>
                  <span className="w-[48px] text-center text-sm tabular-nums" data-mobile-font>{font}%</span>
                  <button type="button" className="grid size-[44px] place-items-center disabled:opacity-40" disabled={font >= FONT_STEPS[FONT_STEPS.length - 1]} onClick={() => fontStep(1)} aria-label={t("font.larger")}><Plus className="size-4" /></button>
                </div>
              </div>
              {fsAvailable() && <MenuRow icon={fs ? Minimize : Maximize} label={t(fs ? "top.fullscreen_exit" : "top.fullscreen")} onClick={toggleFullscreen} data-mobile-fullscreen />}
            </div>
          </Section>
          <Section title={t("control.button")}>
            <div className="px-1"><ControlMenu row /></div>
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** a module as a full-screen sheet over the map; closing it returns to the map view it came from */
function ViewSheet({ view, onClose }: { view: ViewId; onClose: () => void }) {
  const { t } = useTranslation();
  const open = !isMapView(view);
  const id = (open ? view : "objects") as SheetView;
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="bottom" showCloseButton={false} data-mobile-sheet={open ? view : undefined}
        className="h-dvh max-h-dvh gap-0 border-0 bg-background p-0 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
        <SheetHeader className="x4-head flex-row items-center gap-2 py-0 pr-0 pl-1">
          <button type="button" onClick={onClose} aria-label={t("mobile.back_to_map")} title={t("mobile.back_to_map")}
            className="flex h-[44px] shrink-0 items-center gap-1.5 px-2 text-sm hover:bg-selected" data-mobile-back><MapIcon className="size-4" />{t("views.map")}</button>
          <SheetTitle className="min-w-0 flex-1 truncate text-center text-(length:--x4-fs-title) font-bold text-foreground">{t("modules." + id)}</SheetTitle>
          <SheetDescription className="sr-only">{t("modules." + id)}</SheetDescription>
          <button type="button" onClick={onClose} aria-label={t("mobile.close")} data-mobile-close
            className="grid size-[44px] shrink-0 place-items-center hover:bg-selected"><X className="size-5" /></button>
        </SheetHeader>
        {open && <div className="flex min-h-0 flex-1 flex-col" key={view}><PanelContent id={id} /></div>}
      </SheetContent>
    </Sheet>
  );
}

export function MobileApp({ single }: { single: boolean }) {
  const { t } = useTranslation();
  useEffect(() => { startStore(); void initLayouts(false); return installKeyboard(single ? "map" : null); }, [single]);
  useEffect(() => {
    document.documentElement.classList.add("x4c-mobile");
    return () => document.documentElement.classList.remove("x4c-mobile");
  }, []);
  useBus(["player", "status", "ws", "mapsector", "mapmode"], 300);
  useTick(700);                                     // the follow state of the map camera
  const view = useUI((s) => s.view);
  const lastMap = useRef<ViewId>(isMapView(view) ? view : "map");
  if (isMapView(view)) lastMap.current = view;
  const [menu, setMenu] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!bodyRef.current) return;
    return attachMap({ body: bodyRef.current, title: null, tools: null });
  }, []);
  // the map keeps its overlays, labels and edge indicators out of the bar's band and the thumb cluster
  // (map v1.4.1 hooks); re-sent on every resize / rotation, cleared when mobile mode ends
  const zoomRef = useRef<HTMLDivElement | null>(null);
  const safeRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    let raf = 0;
    const send = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const body = bodyRef.current, z = zoomRef.current;
        if (!body || !z) return;
        const b = body.getBoundingClientRect(), r = z.getBoundingClientRect();
        const safeTop = safeRef.current ? parseFloat(getComputedStyle(safeRef.current).paddingTop) || 0 : 0;
        setMapChrome({ top: 40 + safeTop, reserved: [{ x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height }] });
      });
    };
    send();
    const ro = new ResizeObserver(send);
    if (bodyRef.current) ro.observe(bodyRef.current);
    window.addEventListener("orientationchange", send);
    window.visualViewport?.addEventListener("resize", send);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      window.removeEventListener("orientationchange", send); window.visualViewport?.removeEventListener("resize", send);
      setMapChrome(null);
    };
  }, []);
  // rotation / browser toolbar: the map re-measures (it also watches its body with a ResizeObserver)
  useEffect(() => {
    const r = () => getMap()?.resize();
    window.addEventListener("orientationchange", r);
    window.visualViewport?.addEventListener("resize", r);
    return () => { window.removeEventListener("orientationchange", r); window.visualViewport?.removeEventListener("resize", r); };
  }, []);

  const map = getMap();
  const galaxy = lastMap.current === "galaxy";
  const following = !!map && (map as unknown as { cam?: string }).cam === "follow";
  const sid = mapSid();
  const sector = sid ? sectorName(sid) : "–";
  const st = connState();
  const openLayers = () => {
    setTimeout(() => {
      const b = bodyRef.current?.querySelector<HTMLButtonElement>(".layers-btn");
      if (b && b.offsetParent !== null) b.click();
    }, 320);
  };
  return (
    // the map covers the whole visible screen; the 40 px bar floats over its top edge (inside the safe area) and
    // the map's own top overlays move below it (map.css)
    <div className="fixed inset-x-0 top-0 h-dvh overflow-hidden bg-background" data-mobile-shell>
      <header className="absolute inset-x-0 top-0 z-20 flex h-[calc(40px+env(safe-area-inset-top))] min-w-0 items-stretch bg-card/90 shadow-[0_1px_0_var(--color-input)] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] backdrop-blur-sm" data-mobile-bar>
        <div className="flex min-w-0 flex-1 items-center gap-2 pl-3" title={t("state.tip", { state: t("state." + st) })}>
          <span className={cn("size-2 shrink-0 rounded-full", st === "live" ? "bg-ok" : st === "noserver" || st === "disconnected" ? "bg-bad" : "bg-warn")}
            role="img" aria-label={t("state." + st)} data-mobile-state={st} />
          <span className="min-w-0 truncate text-sm font-bold" data-mobile-sector>{galaxy ? t("views.galaxy") : sector}</span>
        </div>
        <div className="flex shrink-0 border-x border-input" role="group" aria-label={t("mobile.map_mode")}>
          <BarBtn label={t("mobile.sector_view")} pressed={!galaxy} onClick={() => setView("map")} data-mobile-mode="sector"><MapIcon className="size-4.5" /></BarBtn>
          <BarBtn label={t("mobile.galaxy_view")} pressed={galaxy} onClick={() => setView("galaxy")} data-mobile-mode="galaxy"><Globe className="size-4.5" /></BarBtn>
        </div>
        <BarBtn label={following ? t("mobile.following") : t("mobile.follow")} pressed={following} onClick={() => { if (!isMapView(view)) setView(lastMap.current); getMap()?.auto(); }} data-mobile-follow-btn>
          {following ? <LocateFixed className="size-4.5" /> : <LocateOff className="size-4.5" />}
        </BarBtn>
        <BarBtn label={t("mobile.menu")} onClick={() => setMenu(true)} aria-expanded={menu} data-mobile-menu-btn><Menu className="size-5" /></BarBtn>
      </header>
      <main className="x4c-work absolute inset-0">
        <div ref={bodyRef} className="x4map-slot absolute inset-0 flex flex-col" data-mobile-map />
        <div ref={safeRef} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 w-0 pt-[env(safe-area-inset-top)]" />
        <div ref={zoomRef} className="absolute right-[calc(12px+env(safe-area-inset-right))] bottom-[calc(78px+env(safe-area-inset-bottom))] z-10 flex flex-col gap-[6px]" data-mobile-zoom>
          <button type="button" className="x4c-thumb" onClick={() => getMap()?.zoom(1.5)} aria-label={t("mobile.zoom_in")}><Plus className="size-5" /></button>
          <button type="button" className="x4c-thumb" onClick={() => getMap()?.zoom(1 / 1.5)} aria-label={t("mobile.zoom_out")}><Minus className="size-5" /></button>
          <button type="button" className="x4c-thumb" onClick={() => getMap()?.fit()} aria-label={t("mobile.fit")}><Expand className="size-5" /></button>
        </div>
      </main>
      <MenuSheet open={menu} onOpenChange={setMenu} onLayers={openLayers} />
      <ViewSheet view={view} onClose={() => setView(lastMap.current)} />
      <InfoSheet mobile />
    </div>
  );
}
