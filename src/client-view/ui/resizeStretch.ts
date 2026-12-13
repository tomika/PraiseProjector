/**
 * While the song pane changes size (the options panel sliding in beside the song,
 * the toolbar turning between column and row, a window being dragged), re-laying
 * the song out on every frame stalls the animation: one ChordPro fit takes longer
 * than a frame. SongView instead STRETCHES what the last fit put on screen to the
 * pane of the moment, and fits for real only once the pane has stopped changing
 * (see {@link PANE_SETTLE_FRAMES}); the stretched picture then fades into the
 * fitted one. This module holds the pure geometry of that stretch.
 */

import type { ZoomSizingMode } from "../controller/ClientViewStore";
import { usesVerticalScroll, type FitPane } from "./songFit";

/** What a fit put on screen: the song's laid-out width, its scale and the pane it was fitted to. */
export interface AppliedFit {
  readonly songWidth: number;
  readonly scale: number;
  readonly pane: FitPane;
  /** The page scrolls: the song was fitted beside the scrollbar gutter (`pane.scrollWidth`). */
  readonly scrolls: boolean;
}

/** Frames the pane must keep one size before the real fit runs: a CSS transition
 *  changes it on every frame, a single resize settles at once. */
export const PANE_SETTLE_FRAMES = 2;

/** How long (ms) the stretched picture takes to fade into the fitted song. */
export const RESIZE_GHOST_FADE_MS = 180;

/**
 * The transform that shows `fit`'s song in `pane` about as the real fit will:
 * a full page shrinks or grows with the pane's tighter dimension, a page fitted
 * to its width with the width, and a manual font size stays as it is. The song
 * stays centred like {@link applyFit} centres it.
 */
export function stretchedFitTransform(fit: AppliedFit, mode: ZoomSizingMode, pane: FitPane): { translateX: number; scale: number } {
  const width = fit.scrolls ? pane.scrollWidth : pane.width;
  const fittedWidth = fit.scrolls ? fit.pane.scrollWidth : fit.pane.width;
  const widthRatio = fittedWidth > 0 ? width / fittedWidth : 1;
  const heightRatio = fit.pane.height > 0 ? pane.height / fit.pane.height : 1;
  const ratio = mode === "MANUAL" ? 1 : usesVerticalScroll(mode) ? widthRatio : Math.min(widthRatio, heightRatio);
  const scale = fit.scale * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1);
  return { translateX: (width - fit.songWidth * scale) / 2, scale };
}
