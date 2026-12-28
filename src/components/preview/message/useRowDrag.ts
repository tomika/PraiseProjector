import { useEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { draggedRowPlace, type RowBox } from "../../../utils/rowDrag";

/** How near the edge of the list (px) a dragged row scrolls it, and by how much in a frame. */
const EDGE = 36;
const SCROLL_STEP = 9;
/** How long a row takes to its new place (ms). */
const SLIDE = 160;

interface Drag {
  id: string;
  /** Its place among the others. */
  to: number;
}

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>("[data-row]")];

/**
 * Reordering the rows of a list by a handle, with mouse, pen or touch. While a row is dragged only its
 * `order` changes (the list is a flex column, and the offset parent of its rows): an element moved in
 * the DOM would lose the touch. With `animated` the row follows the pointer, and the others slide aside.
 */
export function useRowDrag(list: RefObject<HTMLElement | null>, ids: readonly string[], animated: boolean, onMove: (id: string, to: number) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const slides = useRef(new Map<HTMLElement, Animation>());

  /** Applies a change of the order, then scrolls; the rows slide from where they were seen. */
  const reorder = (change: () => void, held?: HTMLElement, scroll?: () => void) => {
    const frame = list.current;
    if (!frame || !animated || document.documentElement.hasAttribute("data-pp-reduce-motion")) {
      flushSync(change);
      scroll?.();
      return;
    }
    const before = new Map(rowsOf(frame).map((row) => [row, row.getBoundingClientRect().top]));
    flushSync(change);
    // Scrolling and measuring need the rows at their new places, not where a slide shows them
    slides.current.forEach((slide) => slide.cancel());
    slides.current.clear();
    scroll?.();
    for (const [row, top] of before) {
      if (row === held || !row.isConnected) continue;
      const by = top - row.getBoundingClientRect().top;
      if (Math.abs(by) < 1) continue;
      const slide = row.animate?.([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: SLIDE, easing: "ease-out" });
      if (slide) slides.current.set(row, slide);
    }
  };

  const start = (id: string, event: React.PointerEvent) => {
    const frame = list.current;
    const held = frame && rowsOf(frame).find((row) => row.dataset.row === id);
    if (!held || stop.current || event.button !== 0) return;
    // No text selection, and no focus taken from the editor
    event.preventDefault();
    const { pointerId } = event;
    const grip = event.clientY - held.getBoundingClientRect().top;
    let y = event.clientY;
    let to = ids.indexOf(id);
    let request = 0;
    const follow = () => {
      const { top: frameTop, bottom } = frame.getBoundingClientRect();
      if (y < frameTop + EDGE) frame.scrollTop -= SCROLL_STEP;
      else if (y > bottom - EDGE) frame.scrollTop += SCROLL_STEP;
      // Without what the animations add to it
      const boxOf = (row: HTMLElement): RowBox => ({
        top: frameTop + frame.clientTop + row.offsetTop - frame.scrollTop,
        height: row.offsetHeight,
      });
      const height = held.offsetHeight;
      const top = Math.max(frameTop, Math.min(bottom - height, y - grip));
      const others = rowsOf(frame).filter((row) => row !== held);
      // While it is dragged the rows stay in the DOM where they were: the others are in their order
      const place = draggedRowPlace(others.map(boxOf), to, { top, height });
      if (place !== to) {
        to = place;
        reorder(() => setDrag({ id, to }), held);
      }
      if (animated) held.style.transform = `translateY(${top - boxOf(held).top}px)`;
      request = requestAnimationFrame(follow);
    };
    const onPointerMove = (move: PointerEvent) => {
      if (move.pointerId === pointerId) y = move.clientY;
    };
    const release = () => {
      cancelAnimationFrame(request);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      stop.current = null;
    };
    const end = (apply: boolean) => {
      release();
      reorder(() => {
        held.style.transform = "";
        if (apply) onMove(id, to);
        setDrag(null);
      });
    };
    const onPointerUp = (up: PointerEvent) => up.pointerId === pointerId && end(true);
    const onPointerCancel = (cancel: PointerEvent) => cancel.pointerId === pointerId && end(false);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    stop.current = release;
    setDrag({ id, to });
    request = requestAnimationFrame(follow);
  };

  const onKeyDown = (id: string, event: React.KeyboardEvent) => {
    const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!event.altKey || !by) return;
    event.preventDefault();
    const handle = event.currentTarget;
    reorder(
      () => onMove(id, Math.max(0, ids.indexOf(id) + by)),
      undefined,
      () => handle.closest("[data-row]")?.scrollIntoView({ block: "nearest" })
    );
  };

  const others = drag ? ids.filter((id) => id !== drag.id) : ids;
  const order = drag ? [...others.slice(0, drag.to), drag.id, ...others.slice(drag.to)] : ids;
  return {
    dragged: drag?.id,
    placeOf: (id: string) => order.indexOf(id),
    handle: (id: string) => ({
      onPointerDown: (event: React.PointerEvent) => start(id, event),
      onKeyDown: (event: React.KeyboardEvent) => onKeyDown(id, event),
    }),
  };
}
