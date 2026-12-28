/**
 * ValueListPicker — the plain drop-down list alternative to WheelPicker for the
 * Transpose and Capo values (Settings → Client view → value picker). It takes the
 * same props, so a host switches between the two by component. Every value is
 * listed (scrollable when the screen is short), the current one highlighted and
 * scrolled into view. Tapping a value applies it and closes; the arrow keys step
 * through the values applying each one, as the wheel's detents do; Enter keeps
 * the value; Escape or a press outside restores the opening value and closes.
 * Portalled to document.body like the wheel, so it carries the theme as a class.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModalOutsideDismiss } from "./modalPopupEvents";
import type { WheelPickerProps } from "./WheelPicker";
import { useBackLayer } from "../../utils/useBackLayer";

const ITEM_H = 36;
const MIN_WIDTH = 72;
const GAP = 6;
const MARGIN = 8;
const BORDER = 2;

type ListPlace = { top: number; left: number; width: number; height: number };

// Below the anchor when the whole list fits there; otherwise on the side with
// more room, scrolling within it. Horizontally centered on the anchor, then
// clamped to the viewport (the toolbar can be a vertical side column).
function computePlace(anchor: HTMLElement, count: number): ListPlace {
  const rect = anchor.getBoundingClientRect();
  const full = count * ITEM_H + BORDER;
  const below = window.innerHeight - rect.bottom - GAP - MARGIN;
  const above = rect.top - GAP - MARGIN;
  let top: number;
  let height: number;
  if (full <= below || below >= above) {
    height = Math.max(Math.min(full, below), Math.min(full, 3 * ITEM_H + BORDER));
    top = rect.bottom + GAP;
  } else {
    height = Math.min(full, above);
    top = rect.top - GAP - height;
  }
  if (top + height > window.innerHeight - MARGIN) top = Math.max(MARGIN, window.innerHeight - MARGIN - height);
  const width = Math.max(MIN_WIDTH, Math.round(rect.width));
  const centeredLeft = rect.left + rect.width / 2 - width / 2;
  const left = Math.max(MARGIN, Math.min(centeredLeft, window.innerWidth - width - MARGIN));
  return { top, left, width, height };
}

export function ValueListPicker({ values, value, format, valueText, onChange, onClose, anchor, ariaLabel, dark }: WheelPickerProps) {
  useBackLayer(onClose);
  const listRef = useRef<HTMLDivElement | null>(null);
  const idPrefix = useId();
  const indexOfValue = (v: number) => Math.max(0, values.indexOf(v));
  const openingValueRef = useRef(value);
  const [currentIndex, setCurrentIndex] = useState(() => indexOfValue(value));
  const currentIndexRef = useRef(currentIndex);
  // Geometry is captured once, at open, like the wheel's.
  const [place] = useState(() => computePlace(anchor, values.length));

  const select = (index: number) => {
    const clamped = Math.max(0, Math.min(values.length - 1, index));
    if (clamped === currentIndexRef.current) return;
    currentIndexRef.current = clamped;
    setCurrentIndex(clamped);
    onChange(values[clamped]);
  };

  const revertToOpeningValue = () => select(indexOfValue(openingValueRef.current));

  useModalOutsideDismiss(listRef, () => {
    revertToOpeningValue();
    onClose();
  });

  // Open with the current value in the middle of the visible part, and focused.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = currentIndexRef.current * ITEM_H - (list.clientHeight - ITEM_H) / 2;
    list.focus();
  }, []);

  // Hand focus back to the trigger whenever the list closes.
  useEffect(() => {
    return () => anchor.focus();
  }, [anchor]);

  // A value changed from outside (a hotkey, for example) moves the selection.
  useEffect(() => {
    const next = indexOfValue(value);
    if (next === currentIndexRef.current) return;
    currentIndexRef.current = next;
    setCurrentIndex(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-sync when the controlled value itself changes
  }, [value]);

  // Keyboard steps keep the selected row visible.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-value-index="${currentIndex}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [currentIndex]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 };
    if (e.key in step) {
      e.preventDefault();
      select(currentIndexRef.current + step[e.key]);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      select(e.key === "Home" ? 0 : values.length - 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      revertToOpeningValue();
      onClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      onClose();
    }
  };

  const describe = valueText ?? format;
  const optionId = (index: number) => `${idPrefix}-option-${index}`;

  return createPortal(
    <div
      ref={listRef}
      className={`cv-value-list${dark ? "" : " cv-value-list-light"}`}
      data-tutorial-id="cv-value-picker"
      role="listbox"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-activedescendant={optionId(currentIndex)}
      style={{ top: place.top, left: place.left, width: place.width, height: place.height }}
      onKeyDown={handleKeyDown}
    >
      {values.map((v, i) => (
        <div
          key={v}
          id={optionId(i)}
          role="option"
          aria-selected={i === currentIndex}
          aria-label={describe(v)}
          data-value-index={i}
          className={`cv-value-list-item${i === currentIndex ? " cv-value-list-current" : ""}`}
          onClick={() => {
            select(i);
            onClose();
          }}
        >
          {format(v)}
        </div>
      ))}
    </div>,
    document.body
  );
}
