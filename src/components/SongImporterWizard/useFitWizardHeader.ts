import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

/** What the header gives up, in this order, to stay on one row; wrapping is the last resort. */
const FIT_STEPS = ["steps", "title", "action", "wrap"];

function fitHeader(header: HTMLElement): void {
  header.dataset.fit = "";
  for (let count = 1; count <= FIT_STEPS.length && header.scrollWidth > header.clientWidth; count++)
    header.dataset.fit = FIT_STEPS.slice(0, count).join(" ");
}

/**
 * Compacts the wizard header by the room it really has: the width of its labels depends on the language
 * and the step, so window width breakpoints cannot tell when they fit.
 * The result is the `data-fit` attribute the stylesheet reads; returns the header's ref.
 */
export function useFitWizardHeader() {
  const headerRef = useRef<HTMLDivElement>(null);
  const fit = useCallback(() => {
    if (headerRef.current) fitHeader(headerRef.current);
  }, []);

  // The labels and buttons change with the step and the language.
  useLayoutEffect(fit);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    let width = header.clientWidth;
    const observer = new ResizeObserver(() => {
      // Only the width matters; fitting itself may change the height.
      if (header.clientWidth === width) return;
      width = header.clientWidth;
      fit();
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, [fit]);

  return headerRef;
}
