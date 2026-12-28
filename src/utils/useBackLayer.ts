import { useEffect, useRef, useState } from "react";
import { addBackLayer, goBack, nextBackOrder } from "../../common/back-navigation";

/** Back (Android) calls `close` while the component is on the screen, or only while `open`. */
export function useBackLayer(close: () => void, { open = true, level = 0 }: { open?: boolean; level?: number } = {}): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  // Taken while rendering: a window comes before those inside it, whose effects run earlier
  const [mounted] = useState(nextBackOrder);
  // Only a later opening takes a new number, not an effect run again (StrictMode)
  const last = useRef({ open, order: mounted });
  useEffect(() => {
    if (open && !last.current.open) last.current.order = nextBackOrder();
    last.current.open = open;
    return open ? addBackLayer(() => latest.current(), level, last.current.order) : undefined;
  }, [open, level]);
}

declare global {
  interface Window {
    /** Asked by the Android app (MainActivity.kt) when Back is pressed: whether something was open to close. */
    __ppBack?: () => boolean;
  }
}
if (typeof window !== "undefined") window.__ppBack = goBack;
