// Mobile map mode: when the shell switches to the phone / tablet-portrait layout (components/MobileApp.tsx).
//  - a narrow viewport (< 820 CSS px: phones, tablet portrait) or a short one (< 500 px: phone landscape);
//  - the map pop-out (/?panel=map) on a touch device (coarse pointer, no hover) at any size.
// Other pop-outs (/?panel=log …) keep their own layout. The decision follows the viewport live (rotation,
// browser toolbar, window resize) - no reload. While it is on, <html> carries the class `x4c-mobile`, which
// switches the type tokens (index.css) and the map chrome rules (map.css).
import { useSyncExternalStore } from "react";

export const MOBILE_QUERY = "(max-width: 819.98px), (max-height: 499.98px)";
const TOUCH_QUERY = "(pointer: coarse) and (hover: none)";

function mq(q: string): MediaQueryList | null {
  return typeof window !== "undefined" && window.matchMedia ? window.matchMedia(q) : null;
}

export function isMobileNow(single: string | null): boolean {
  if (single && single !== "map") return false;
  const small = mq(MOBILE_QUERY), touch = mq(TOUCH_QUERY);
  return !!(small && small.matches) || (single === "map" && !!(touch && touch.matches));
}

function subscribe(cb: () => void) {
  const lists = [mq(MOBILE_QUERY), mq(TOUCH_QUERY)].filter(Boolean) as MediaQueryList[];
  for (const l of lists) l.addEventListener("change", cb);
  window.addEventListener("orientationchange", cb);
  return () => { for (const l of lists) l.removeEventListener("change", cb); window.removeEventListener("orientationchange", cb); };
}

/** true while the mobile map mode applies to this window (`single` = the pop-out's panel id or null) */
export function useMobile(single: string | null): boolean {
  return useSyncExternalStore(subscribe, () => isMobileNow(single), () => false);
}
