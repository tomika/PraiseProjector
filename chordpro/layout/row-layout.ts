/**
 * Pure, render-neutral whole-row LP glyph/chord placement.
 *
 * Originally extracted from the canvas editor's `_drawSongOnly`; the glyph
 * grouping below (which glyphs share one LP item) is still the original, the
 * placement model behind `calcBestPositions` was rebuilt in 2026-12. This module has no DOM globals, does not import
 * from chordpro_editor.ts, and never reads/writes a `ChordProLine`: callers
 * pre-measure every glyph and supply a stable identity plus UTF-16 source
 * span, and this module returns positioned results by that same identity —
 * it never renumbers and never invents padding.
 */
import { calcBestPositions, ItemToPosition } from "../placer";

export type RowGlyphKind = "lyric" | "chord";

interface RowGlyphRequestBase<Id> {
  /** Caller-supplied stable identity. Never recomputed or reassigned by this module. */
  readonly id: Id;
  /** Opaque display text for this glyph (a single lyric visual unit, or a chord's label). */
  readonly text: string;
  /** Pre-measured width. For a chord, the caller has already added any occupied-width padding. */
  readonly width: number;
  /** The caller's natural/default x position for this glyph before LP adjustment. */
  readonly naturalPos: number;
  /** UTF-16 offset where this glyph's source text begins. */
  readonly sourceStart: number;
  /** UTF-16 offset where this glyph's source text ends. */
  readonly sourceEnd: number;
}

export type RowGlyphRequest<Id> =
  | (RowGlyphRequestBase<Id> & {
      readonly kind: "lyric";
      /** Stretch/shrink cost: 0 = neutral, >0 = vowel-like (always starts a fresh LP item), <0 = rigid (merges with neighbors). */
      readonly expandCost: number;
    })
  | (RowGlyphRequestBase<Id> & {
      readonly kind: "chord";
      /** Centre of the chord's first character, measured from the chord's left edge. */
      readonly alignPoint?: number;
    });

export interface RowLayoutOptions {
  /** Row-left anchor; matches the `left` argument to `calcBestPositions`. */
  readonly left: number;
  readonly overlayRevMoveCost: number;
  readonly overlayFwdMoveCost: number;
  readonly moveChordsOnly?: boolean;
  /** Weight of a gap opened inside a word against a moved chord; see `wordStretchWeight`. */
  readonly stretchWeight?: number;
  /** Length unit of the placement costs (the lyric line height). */
  readonly scale?: number;
  /**
   * How a chord meets its letter, 0–1: 0 puts its left edge at the letter's
   * left edge, 1 the centre of its first character above the letter's centre.
   */
  readonly chordAlign?: number;
  /** Whether a chord reaching over a neighbouring word costs extra; see `PlacementOptions`. */
  readonly avoidWordOverhang?: boolean;
}

/**
 * Turns the 0–100 word stretch preference into the weight of the (quadratic)
 * cost of a gap opened inside a word, relative to moving a chord: every 40
 * steps make stretching ten times cheaper, and near 100 even wide chords
 * stay exactly above their letters. 0 never stretches.
 */
export function wordStretchWeight(preference: number) {
  if (!(preference > 0)) return Infinity;
  return 0.25 * Math.pow(10, (100 - Math.min(100, preference)) / 40);
}

export interface PositionedRowGlyph<Id> {
  readonly id: Id;
  readonly kind: RowGlyphKind;
  readonly text: string;
  readonly pos: number;
  readonly width: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
}

/** A legal caret boundary: before the first lyric glyph, between two lyric glyphs, or after the last one. */
export interface RowCaretStop {
  readonly pos: number;
  readonly sourceOffset: number;
}

export interface RowLayoutResult<Id> {
  /** Positioned glyphs (lyric and chord), in original source order, by identity. */
  readonly items: PositionedRowGlyph<Id>[];
  /** N+1 stops for a row with N lyric glyphs; exactly one stop for a row with none. */
  readonly caretStops: RowCaretStop[];
  readonly occupiedBounds: { left: number; right: number };
}

type LpItem<Id> = ItemToPosition & { parts: RowGlyphRequest<Id>[] };

/**
 * Runs the whole-row LP placement over pre-measured glyphs. Groups
 * consecutive glyphs into LP items as the original inline `addPosItem` did
 * (rigid letters together, every vowel alone, adjacent chords as one run),
 * calls `calcBestPositions`, then unpacks final positions back onto each
 * glyph's own identity.
 */
export function layoutRow<Id>(glyphs: readonly RowGlyphRequest<Id>[], options: RowLayoutOptions): RowLayoutResult<Id> {
  const items: LpItem<Id>[] = [];
  let pending: LpItem<Id> | null = null;
  const align = Math.max(0, Math.min(1, options.chordAlign ?? 0));

  for (const glyph of glyphs) {
    const expandCost = glyph.kind === "chord" ? undefined : glyph.expandCost;
    if (!pending || pending.expandCost !== expandCost || (expandCost ?? 0) > 0) {
      pending = { pos: glyph.naturalPos, width: 0, expandCost, parts: [] };
      items.push(pending);
    }
    if (glyph.kind === "chord") {
      // A run of chords at one letter: the last of them belongs above it.
      pending.coverStart = pending.width;
      pending.anchorOffset = pending.width + align * (glyph.alignPoint ?? 0);
    }
    pending.width += glyph.width;
    pending.parts.push(glyph);
  }
  // A chord's aligned point sits above that point of the letter after it.
  items.forEach((item, index) => {
    if (item.expandCost !== undefined) return;
    const letter = items.slice(index + 1).find((next) => next.expandCost !== undefined);
    item.targetOffset = letter ? (align * letter.parts[0].width) / 2 : 0;
  });

  calcBestPositions(options.left, items, {
    overlayRevMoveCost: options.overlayRevMoveCost,
    overlayFwdMoveCost: options.overlayFwdMoveCost,
    moveChordsOnly: options.moveChordsOnly,
    stretchWeight: options.stretchWeight,
    scale: options.scale,
    avoidWordOverhang: options.avoidWordOverhang,
  });

  const positioned: PositionedRowGlyph<Id>[] = [];
  for (const item of items) {
    let accumulated = 0;
    for (const glyph of item.parts) {
      positioned.push({
        id: glyph.id,
        kind: glyph.kind,
        text: glyph.text,
        pos: item.pos + accumulated,
        width: glyph.width,
        sourceStart: glyph.sourceStart,
        sourceEnd: glyph.sourceEnd,
      });
      accumulated += glyph.width;
    }
  }

  const caretStops: RowCaretStop[] = [];
  const lyrics = positioned.filter((glyph) => glyph.kind === "lyric");
  if (lyrics.length === 0) {
    caretStops.push({ pos: options.left, sourceOffset: 0 });
  } else {
    for (const glyph of lyrics) caretStops.push({ pos: glyph.pos, sourceOffset: glyph.sourceStart });
    const last = lyrics[lyrics.length - 1];
    caretStops.push({ pos: last.pos + last.width, sourceOffset: last.sourceEnd });
  }

  let left = options.left;
  let right = options.left;
  for (const glyph of positioned) {
    if (glyph.pos < left) left = glyph.pos;
    if (glyph.pos + glyph.width > right) right = glyph.pos + glyph.width;
  }

  return { items: positioned, caretStops, occupiedBounds: { left, right } };
}
