/**
 * How the client view fits a song to its pane: which layout the renderer makes
 * (width, wrapping, font size, repeat expansion), the scale that puts it on
 * screen, and whether its page scrolls. Pure and DOM-free: SongView supplies the
 * renderer through `layout` and applies the result.
 *
 * Two rules keep the geometry consistent:
 *
 * - A layout wraps only where wrapping lets the song show a LARGER font than the
 *   unwrapped song fitted to the pane. Wrapping is measured against the pane
 *   width at scale 1, so a wrapped layout that the composite scale later shrinks
 *   (FIT_PAGE limited by the height) would break rows that have room on screen.
 *   Any other fit keeps the unwrapped layout and scales it with the transform.
 * - With reflow (each section's lines joined into paragraphs) the song has no
 *   useful unwrapped layout: a section would be one endless row. Every automatic
 *   fit then starts from the layout wrapped at the pane width. FIT_PAGE looks
 *   for the largest font whose wrapped layout fits the pane, smaller than the
 *   theme's too; FIT_WIDTH keeps the theme's font unless the song fits and can grow.
 * - Columns (FIT_PAGE only): the song is fitted in one, two, … columns side by
 *   side, and the count that shows the largest font on screen wins; a tie keeps
 *   fewer columns (or, `exact`, the requested count alone). The layout shares
 *   the fitted width among the columns.
 * - Whether the page scrolls is decided here, from the fitted height, not left
 *   to CSS. A page that scrolls loses its scrollbar gutter, so the song is laid
 *   out for that narrower width; a song that fits uses the full width.
 * - The automatic modes plan a wrapped layout as wide as its wrap width (`fill`),
 *   but put it on screen at its content's width (`shrink`, same rows, same scale),
 *   so a wrapped song is centred like an unwrapped or a MANUAL one.
 */

import type { ZoomSizingMode } from "../controller/ClientViewStore";
import { findLargestFittingFontSize, findLargestLargerFittingFontSize, scaleFitWidthMetric } from "../../../chordpro/layout/auto-font-size";

/** Logical size of a committed song layout, before the composite scale. */
export interface FitLayoutSize {
  readonly width: number;
  readonly height: number;
}

/** The box a song page fits into. */
export interface FitPane {
  /** Content width of a page that does not scroll. */
  readonly width: number;
  /** Content width of a page that scrolls: `width` less its scrollbar gutter (equal for overlay scrollbars). */
  readonly scrollWidth: number;
  readonly height: number;
}

/**
 * - `none`: natural width, no wrapping.
 * - `fill`: wraps at `width` and fills it (the automatic modes' font growth trials).
 * - `shrink`: wraps at `width` and keeps the content's own width (MANUAL, and the
 *   automatic modes' final wrapped layout).
 */
export type FitWrap = "none" | "fill" | "shrink";

/** One renderer state: everything the fit changes between layouts. */
export interface FitLayoutState {
  /** The width the song is laid out for: the wrap boundary of a wrapping layout. */
  readonly width: number;
  readonly wrap: FitWrap;
  /** Content font size in CSS pixels; null keeps the theme's. */
  readonly fontSize: number | null;
  /** With instructions on: show every repeat in full instead of collapsed to its first line. */
  readonly expandRepeats: boolean;
  /** Side-by-side body columns; absent is one. */
  readonly columns?: number;
}

export interface SongFitInput {
  readonly mode: ZoomSizingMode;
  readonly autoWrap: boolean;
  /** Sections are laid out as paragraphs, which only make sense wrapped; implies `autoWrap`. */
  readonly reflow?: boolean;
  readonly pane: FitPane;
  /** MANUAL's requested font size. */
  readonly manualFontSize: number;
  /** The theme's content font size, the automatic modes' unwrapped layout. */
  readonly themeFontSize: number;
  /** The largest font size the automatic growth may choose. */
  readonly maxFontSize: number;
  /** The smallest font size a reflowed FIT_PAGE may choose before it scales the song down instead. */
  readonly minFontSize?: number;
  /** FIT_PAGE with instructions collapses repeats that a full expansion would show. */
  readonly collapsedRepeats: boolean;
  /**
   * FIT_PAGE may lay the song out in up to `max` columns; absent keeps one.
   * `exact` lays it out in exactly `max` columns instead of choosing the count.
   * Ignored by the other modes.
   */
  readonly columns?: { readonly max: number; readonly exact?: boolean };
  /**
   * Lays the song out in `state` and resolves with the size it settles at; the
   * renderer may report it from a probe before anything is committed. Null when
   * the state yields no geometry, e.g. a font so large that no wrap width is left.
   * The renderer is left in the state of the last call.
   */
  readonly layout: (state: FitLayoutState) => Promise<FitLayoutSize | null>;
  readonly isCancelled: () => boolean;
}

export interface SongFit {
  /** The renderer's final state; the last `layout` call was made for it. */
  readonly state: FitLayoutState;
  readonly size: FitLayoutSize;
  /** The page's content width that the song is fitted to. */
  readonly paneWidth: number;
  /** Composite scale from the layout to the screen. */
  readonly scale: number;
  /** The song is taller than the pane: its page scrolls and reserves the scrollbar gutter. */
  readonly scrolls: boolean;
}

/**
 * FIT_WIDTH always preserves the width scale and scrolls vertically when the
 * song is taller than the pane. Auto wrap may grow a short song to also fill
 * the height, but it must not turn a tall FIT_WIDTH song into FIT_PAGE.
 */
export function usesVerticalScroll(mode: ZoomSizingMode): boolean {
  return mode !== "FIT_PAGE";
}

/** The smallest font a reflowed full page chooses before it scales the song down instead. */
export const DEFAULT_MIN_REFLOW_FONT_SIZE = 8;

/** Rounding slack when comparing the font size of two fit trials, so equal sizes compare equal. */
const SAME_FONT_SIZE_TOLERANCE = 0.001;

/**
 * Plans the fit, driving the renderer through `input.layout`. Null when a
 * required layout yields no geometry or the fit was cancelled.
 */
export async function planSongFit(input: SongFitInput): Promise<SongFit | null> {
  const { pane, isCancelled } = input;
  const scrollMode = usesVerticalScroll(input.mode);
  const manual = input.mode === "MANUAL";
  const reflow = !!input.reflow;
  const autoWrap = input.autoWrap || reflow;
  // A pixel of slack, so a song whose scaled height rounds up to the pane's still fits.
  const fitsHeight = (height: number) => height <= pane.height - 1;
  const scaleAt = (size: FitLayoutSize, width: number) =>
    manual ? 1 : scrollMode ? width / size.width : Math.min(width / size.width, pane.height / size.height);
  const request = async (state: FitLayoutState) => {
    if (isCancelled()) return null;
    const size = await input.layout(state);
    return isCancelled() || !size || !size.width || !size.height ? null : size;
  };
  /**
   * Where a font search should start, from one wrapped layout: the font whose
   * width-filling layout would just fill the height. A wrapped layout of a fixed
   * width grows in height with the square of its font (wider words, more rows).
   */
  const fillingFontSize = (fontSize: number, size: FitLayoutSize) => {
    const height = scaleFitWidthMetric(size.height, pane.width, size.width);
    return height > 0 && Number.isFinite(height) ? fontSize * Math.sqrt((pane.height - 1) / height) : null;
  };

  /**
   * The fit's layout before the repeat expansion and the scrollbar: the
   * unwrapped song, the grown wrapped one, or (reflow, full page) the largest
   * font that fits. `columns` > 1 lays it out in that many columns.
   */
  const fitAt = async (columns: number): Promise<{ state: FitLayoutState; size: FitLayoutSize } | null> => {
    const columnField = columns > 1 ? { columns } : {};
    // Every fit starts from the full width; it narrows only once the page turns out to scroll.
    let state: FitLayoutState = manual
      ? { width: pane.width, wrap: autoWrap ? "shrink" : "none", fontSize: input.manualFontSize, expandRepeats: true, ...columnField }
      : { width: pane.width, wrap: reflow ? "fill" : "none", fontSize: null, expandRepeats: scrollMode, ...columnField };
    let size = await request(state);
    if (!size) return null;

    if (!manual && !scrollMode && reflow) {
      // A reflowed full page: the largest font whose wrapped layout fits, either
      // side of the theme's. When even the smallest does not, the scale shrinks it.
      const wrappedState = state;
      const wrappedSize = size;
      const fontSize = await findLargestFittingFontSize({
        min: Math.min(input.minFontSize ?? DEFAULT_MIN_REFLOW_FONT_SIZE, input.maxFontSize),
        max: input.maxFontSize,
        isCancelled,
        guess: () => fillingFontSize(input.themeFontSize, wrappedSize),
        fits: async (fontSize) => {
          const trial = await request({ ...wrappedState, fontSize });
          return !!trial && fitsHeight(scaleFitWidthMetric(trial.height, pane.width, trial.width));
        },
      });
      if (isCancelled() || fontSize === null) return null;
      state = { ...wrappedState, fontSize };
      size = await request(state);
      if (!size) return null;
    } else if (!manual && autoWrap && fitsHeight(scaleFitWidthMetric(size.height, pane.width, size.width))) {
      // Growth applies only when the unwrapped song (with reflow: the wrapped one),
      // scaled to the pane width, also fits its height. Otherwise every larger font
      // is taller still: FIT_WIDTH scrolls and FIT_PAGE is limited by the height.
      const naturalState = state;
      const unwrappedFontSize = scaleFitWidthMetric(input.themeFontSize, pane.width, size.width);
      let lastTrial: { fontSize: number; size: FitLayoutSize } | null = null;
      const grownFontSize = await findLargestLargerFittingFontSize({
        base: unwrappedFontSize,
        max: input.maxFontSize,
        isCancelled,
        guess: () => (lastTrial ? fillingFontSize(lastTrial.fontSize, lastTrial.size) : null),
        fits: async (fontSize) => {
          const trial = await request({ ...naturalState, wrap: "fill", fontSize });
          if (trial) lastTrial = { fontSize, size: trial };
          // A row that cannot be broken widens the layout, and the scale shrinks the
          // whole song back to the pane: the grown font must still be the larger one.
          return (
            !!trial &&
            fitsHeight(scaleFitWidthMetric(trial.height, pane.width, trial.width)) &&
            scaleFitWidthMetric(fontSize, pane.width, trial.width) > unwrappedFontSize
          );
        },
      });
      if (isCancelled()) return null;
      if (grownFontSize !== null) state = { ...naturalState, wrap: "fill", fontSize: grownFontSize };
      // The search ends on its last trial, not necessarily on the chosen state.
      size = await request(state);
      if (!size) return null;
    }
    return { state, size };
  };

  const columnChoice = !manual && !scrollMode && input.columns && input.columns.max > 1 ? input.columns : null;
  let fitted = await fitAt(columnChoice?.exact ? columnChoice.max : 1);
  if (!fitted) return null;
  if (columnChoice && !columnChoice.exact) {
    // The column count that shows the largest font on screen; more columns only
    // while each one is larger still, so a tie keeps fewer.
    const screenFont = (fit: { state: FitLayoutState; size: FitLayoutSize }) =>
      (fit.state.fontSize ?? input.themeFontSize) * scaleAt(fit.size, pane.width);
    let restore = false;
    for (let columns = 2; columns <= columnChoice.max; ++columns) {
      const trial = await fitAt(columns);
      if (isCancelled()) return null;
      restore = true;
      if (!trial || screenFont(trial) <= screenFont(fitted) * (1 + SAME_FONT_SIZE_TOLERANCE)) break;
      fitted = trial;
      restore = false;
    }
    // A rejected trial left the renderer in its own state: return to the chosen one.
    if (restore) {
      const size = await request(fitted.state);
      if (!size) return null;
      fitted = { state: fitted.state, size };
    }
  }
  let state = fitted.state;
  let size: FitLayoutSize | null = fitted.size;

  // A full page shows a collapsed repeat in full when the expansion fits at the
  // same font size too. Same content font in both layouts, so the composite
  // scale alone compares the font size on screen; equal or larger keeps it.
  if (!scrollMode && input.collapsedRepeats) {
    const collapsedScale = scaleAt(size, pane.width);
    const expandedState: FitLayoutState = { ...state, expandRepeats: true };
    const expanded = await request(expandedState);
    if (isCancelled()) return null;
    if (expanded && scaleAt(expanded, pane.width) >= collapsedScale * (1 - SAME_FONT_SIZE_TOLERANCE)) {
      state = expandedState;
      size = expanded;
    } else {
      size = await request(state);
      if (!size) return null;
    }
  }

  const scrolls = scrollMode && !fitsHeight(size.height * scaleAt(size, pane.width));
  const paneWidth = scrolls ? pane.scrollWidth : pane.width;
  // An automatic wrapped layout is planned filling its wrap width, which leaves
  // the free width right of the rows. On screen it keeps only its content's width
  // (as MANUAL does), so the host centres the song. The rows break at the same
  // width, and the scale still treats the wrap width as the song's width.
  const shrinks = state.wrap === "fill";
  if (paneWidth !== state.width || shrinks) {
    // A wrapping layout re-wraps for the narrower width. An unwrapped one keeps
    // its geometry; only the renderer's viewport follows the page.
    state = { ...state, width: paneWidth, ...(shrinks ? { wrap: "shrink" as const } : {}) };
    size = await request(state);
    if (!size) return null;
  }
  const scale = scaleAt(shrinks ? { width: Math.max(state.width, size.width), height: size.height } : size, paneWidth);
  return { state, size, paneWidth, scale, scrolls };
}
