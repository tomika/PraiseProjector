import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Keeps a row of controls on one line: true while the row, laid out in full
 * (labels shown, nothing shrinking), is wider than its box, so the caller can
 * show only the controls' symbols. It turns back once the box regains the width
 * the full row needed. The row must not wrap, and in its full form none of its
 * children may shrink, or the overflow cannot be measured.
 */
export function useCompactRow(ref: RefObject<HTMLElement | null>): boolean {
  const [compact, setCompact] = useState(false);
  const fullWidthRef = useRef(0);
  const compactRef = useRef(false);

  const fit = useCallback(() => {
    const row = ref.current;
    if (!row) return;
    if (!compactRef.current) {
      if (row.scrollWidth > row.clientWidth + 1) {
        fullWidthRef.current = row.scrollWidth;
        compactRef.current = true;
        setCompact(true);
      }
    } else if (row.clientWidth >= fullWidthRef.current) {
      compactRef.current = false;
      setCompact(false);
    }
  }, [ref]);

  // Every render may change the row's content: measure it before it is painted.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- a measurement of the DOM, not derived state
  useLayoutEffect(() => fit());

  useEffect(() => {
    const row = ref.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [ref, fit]);

  return compact;
}
