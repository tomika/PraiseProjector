/** Place and size of a dialog window, in CSS pixels. */
export interface DialogFrame {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/** "resize" is a drag of the lower right corner: the dialog grows around its centre (as `useDialogResize` does). */
export type DialogDrag = "move" | "resize";

const between = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The frame moved and, where it must be, shrunk into the viewport. */
export function fitDialogFrame(frame: DialogFrame, viewport: ViewportSize, minimum: ViewportSize): DialogFrame {
  const width = Math.min(Math.max(frame.width, minimum.width), viewport.width);
  const height = Math.min(Math.max(frame.height, minimum.height), viewport.height);
  return { left: between(frame.left, 0, viewport.width - width), top: between(frame.top, 0, viewport.height - height), width, height };
}

/** The frame after a drag by dx, dy. */
export function dragDialogFrame(
  frame: DialogFrame,
  drag: DialogDrag,
  dx: number,
  dy: number,
  viewport: ViewportSize,
  minimum: ViewportSize
): DialogFrame {
  if (drag === "move") return fitDialogFrame({ ...frame, left: frame.left + dx, top: frame.top + dy }, viewport, minimum);
  const width = Math.min(Math.max(frame.width + 2 * dx, minimum.width), viewport.width);
  const height = Math.min(Math.max(frame.height + 2 * dy, minimum.height), viewport.height);
  const left = frame.left + (frame.width - width) / 2;
  const top = frame.top + (frame.height - height) / 2;
  return fitDialogFrame({ left, top, width, height }, viewport, minimum);
}

/** Reads a stored frame; anything else than four finite numbers is none. */
export function readDialogFrame(value: unknown): DialogFrame | null {
  if (!value || typeof value !== "object") return null;
  const { left, top, width, height } = value as Record<string, unknown>;
  const numbers = [left, top, width, height];
  return numbers.every((number) => typeof number === "number" && Number.isFinite(number)) ? ({ left, top, width, height } as DialogFrame) : null;
}
