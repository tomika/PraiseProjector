import { useEffect, type RefObject } from "react";
import { useBackLayer } from "../../../utils/useBackLayer";

/** Closes what a toolbar button has opened: a press outside `area`, or Escape (`byKey`), which then closes nothing else. */
export function usePopover(open: boolean, area: RefObject<HTMLElement | null>, close: (byKey: boolean) => void): void {
  useBackLayer(() => close(true), { open });
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!area.current?.contains(event.target as Node)) close(false);
    };
    // The focus may be in the text, so the key is caught on its way down
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, area, close]);
}
