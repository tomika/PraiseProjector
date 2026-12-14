/**
 * Modal outside-dismiss for the client view's value pickers (WheelPicker,
 * ValueListPicker): while a picker is open, pointer, mouse and touch events
 * outside it never reach the page. An outside press dismisses it, and that same
 * press (with its later events) stays consumed by a short post-close fence.
 */

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const BLOCKED_OUTSIDE_EVENTS = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
  "mousedown",
  "mousemove",
  "mouseup",
  "touchstart",
  "touchmove",
  "touchend",
  "touchcancel",
  "wheel",
  "click",
  "dblclick",
  "contextmenu",
] as const;
const POST_CLOSE_EVENT_FENCE_MS = 500;

function blockEvent(event: Event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** A pointer tap's `click` (and compatibility mouse/touch events) are delivered
 *  after the picker has unmounted. Keep a short document-level fence alive so the
 *  closing gesture cannot activate an element that has just been exposed below it. */
export function armPostCloseEventFence() {
  const swallow = (event: Event) => blockEvent(event);
  const remove = () => BLOCKED_OUTSIDE_EVENTS.forEach((type) => document.removeEventListener(type, swallow, true));
  BLOCKED_OUTSIDE_EVENTS.forEach((type) => document.addEventListener(type, swallow, { capture: true, passive: false }));
  window.setTimeout(remove, POST_CLOSE_EVENT_FENCE_MS);
}

/** Blocks every outside event while mounted; the first outside press calls
 *  `onDismiss` once (after arming the post-close fence). The tutorial layer stays usable. */
export function useModalOutsideDismiss(ref: RefObject<HTMLElement | null>, onDismiss: () => void) {
  // Kept current every render so the listeners, registered once on mount, always
  // call the latest closure.
  const onDismissRef = useRef(onDismiss);
  useLayoutEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    let closing = false;
    const onDocumentEvent = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && ref.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".pp-tutorial-layer")) return;
      blockEvent(event);
      const beginsInteraction = event.type === "pointerdown" || event.type === "mousedown" || event.type === "touchstart";
      if (beginsInteraction && !closing) {
        closing = true;
        armPostCloseEventFence();
        onDismissRef.current();
      }
    };
    BLOCKED_OUTSIDE_EVENTS.forEach((type) => document.addEventListener(type, onDocumentEvent, { capture: true, passive: false }));
    return () => BLOCKED_OUTSIDE_EVENTS.forEach((type) => document.removeEventListener(type, onDocumentEvent, true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registered once, at mount
  }, []);
}
