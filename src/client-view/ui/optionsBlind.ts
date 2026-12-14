/**
 * The options panel as a pull-down blind: the pure rules of the grip gesture. The component lives in OptionsOverlay.
 *
 * Heights are measured from the blind's top edge (the song area's top): `closed`
 * is 0, `strip` the height of the panel's two button rows, `full` the whole panel.
 */

import type { OptionsStage } from "../controller/ClientViewStore";

/** Height (px) of the grip hanging under the blind's bottom edge: tall enough to
 *  take hold of below the screen edge, whose downward swipe the system (Android's
 *  notification shade) claims. Over the toolbar it fills a gap left among the buttons. */
export const BLIND_GRIP_HEIGHT = 44;

/** A pointer moving less than this (px) between press and release is a tap. */
export const BLIND_TAP_SLOP = 8;

export interface BlindHeights {
  strip: number;
  full: number;
}

export function stageHeight(stage: OptionsStage, heights: BlindHeights): number {
  return stage === "closed" ? 0 : stage === "strip" ? heights.strip : heights.full;
}

/** The height the dragged blind shows for a pointer that moved `dy` px down (negative: up). */
export function dragHeight(from: OptionsStage, dy: number, heights: BlindHeights): number {
  return Math.max(0, Math.min(heights.full, stageHeight(from, heights) + dy));
}

/**
 * The stage a released blind settles in. A short pull down shows the button rows
 * only ("a little" = up to a quarter of the way on to the whole panel); a longer
 * one opens the whole panel. Pushing up rolls it back the same way. A drag never
 * settles beyond its direction: pulling down does not close, pushing up does not open.
 */
export function settleOptionsBlind(from: OptionsStage, height: number, heights: BlindHeights): OptionsStage {
  const { strip, full } = heights;
  const start = stageHeight(from, heights);
  const rest = Math.max(0, full - strip);
  if (height > start) {
    if (height >= strip + Math.max(48, rest * 0.25)) return "full";
    if (height >= Math.min(24, strip / 3)) return from === "full" ? "full" : "strip";
    return from;
  }
  if (height < start) {
    if (height <= strip - Math.min(24, strip / 3)) return "closed";
    if (height <= full - Math.max(48, rest * 0.25)) return from === "closed" ? "closed" : "strip";
    return from;
  }
  return from;
}

/**
 * Where the grip sits along the blind's bottom edge, as its distance (px) from the
 * blind's right edge: centred over the toolbar's grip slot (at `slotCenter`, in the
 * same coordinates as `left`), but never out of the blind. This is the rolled-up
 * blind's place; once the panel is down, see {@link openGripRightOffset}.
 */
export function gripRightOffset(left: number, width: number, slotCenter: number, gripWidth: number): number {
  const right = left + width - slotCenter - gripWidth / 2;
  return Math.max(0, Math.min(Math.max(0, width - gripWidth), right));
}

/**
 * Where the grip of a pulled-down blind sits (button rows or whole panel), as its
 * distance (px) from the blind's right edge. In portrait it stays where the rolled-up
 * grip was (`closedRight`, over the toolbar's slot), so it only moves up and down; in
 * the wide layout it stands under the middle of the side pane, the right half of the
 * blind's `width` (the blind's right edge stays where the side pane's is). Without a
 * rolled-up place, the middle of the blind.
 */
export function openGripRightOffset(width: number, wide: boolean, gripWidth: number, closedRight?: number): number {
  if (!wide && closedRight !== undefined) return closedRight;
  const panelWidth = wide ? width / 2 : width;
  return Math.max(0, panelWidth / 2 - gripWidth / 2);
}

/** Wide layout: how far up (px) the pull has to come back past the point that
 *  opens the whole panel before the side pane layout is left again, so it does
 *  not flicker at that point. */
export const SIDE_PANE_SLACK = 8;

/**
 * Wide layout, where the whole panel is the side pane on the right half: whether a
 * pull that started at `from` shows the side pane layout at `height`. It does only
 * where releasing opens the whole panel (the song moves to the left half, the
 * toolbar to its top, and the panel follows the finger on the right), so the
 * layout never changes back on release. The release asks this too.
 */
export function showsSidePane(from: OptionsStage, height: number, heights: BlindHeights, showing: boolean): boolean {
  return settleOptionsBlind(from, showing ? height + SIDE_PANE_SLACK : height, heights) === "full";
}
