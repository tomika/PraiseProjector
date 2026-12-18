import { isVowel } from "../../common/stringTools";
import { syllableBreaks } from "../../common/hyphenation/syllables";
import type { DisplayOccurrence, DisplayPlan } from "../render/display-plan";
import { CHORDFORMAT_NOCHORDS } from "../render/chord-visual";
import type { TextMeasurer, MeasurementRequest } from "../render/text-measurer";
import { breakLine, truncateLine } from "./line-break";
import { DEFAULT_INLINE_TAG_SPACE_BEFORE, DEFAULT_WORD_STRETCH, MAX_CHORD_ALIGN } from "../chordpro_styles";
import { layoutRow, wordStretchWeight, type RowCaretStop, type RowGlyphRequest } from "./row-layout";
import { segmentVisualUnits } from "./text-units";
import { buildWordSources, computeBreakCosts, computeWordMetrics, isWhitespaceText, type WordSource } from "./word-metrics";
import { planColumns, planPagedColumns, type ColumnBreak, type ColumnSplitItem } from "./column-split";
import { estimateBaseline, layoutMetaItems, type MetaSeparator } from "./meta-layout";

export type SongWidthPolicy = "FIT_PAGE" | "FIT_WIDTH" | "WRAP_CONTENT" | "PRINT";

export interface SongLayoutOptions {
  readonly tagWidths: ReadonlyMap<string, number>;
  /** Measured label heights by occurrence id; only inline labels (`DisplayPlan.tagPlacement`) use them. */
  readonly tagHeights?: ReadonlyMap<string, number>;
  readonly overlayRevMoveCost: number;
  readonly overlayFwdMoveCost: number;
  readonly moveChordsOnly?: boolean;
  /**
   * Measured ABC block heights by occurrence id. An occurrence with no entry
   * keeps the pending placeholder height, which is what keeps a song with
   * unrendered ABC unsettled.
   */
  readonly abcHeights?: ReadonlyMap<string, number>;
  /** FIT_PAGE is natural width; the other policies wrap to the supplied content box. */
  readonly widthPolicy?: SongWidthPolicy;
  readonly contentWidth?: number;
  /**
   * Keep metadata out of the song's natural width, for a host that scales the
   * song to fit a pane. See `DomSongRendererInput.clipMetaToSongWidth`.
   */
  readonly clipMetaToSongWidth?: boolean;
  /** Keep the full editor's title out of the song body's natural width. */
  readonly viewportAlignedTitle?: boolean;
  /**
   * Lay the body out in up to this many side-by-side columns (see
   * `planColumns`). A constrained width is shared by the columns and their gaps.
   * Absent or 1 keeps the single stacked column.
   */
  readonly columns?: number;
  readonly columnBreak?: ColumnBreak;
  /**
   * A printout's page height: the columns fill page after page instead of
   * being balanced (see `planPagedColumns`), page `j` taking the song's
   * `[j * pageHeight, (j + 1) * pageHeight)`. Applies to one column too.
   */
  readonly pageHeight?: number;
  /**
   * The narrowest line width the lyrics wrap to. A narrower box (one that
   * leaves no line width beside the tag lane) then still lays the song out,
   * wider than the box, instead of staying pending: for a pane that must always
   * show its current song, which a stale picture would misrepresent. Absent: a
   * box without line width leaves the layout pending, as a fit's trial needs.
   */
  readonly minimumMeasure?: number;
}

/** One body column: the occurrences `[start, end)`, `left` and `top` relative to the body's top left corner. */
export interface LayoutColumn {
  readonly start: number;
  readonly end: number;
  readonly left: number;
  /** Paged layouts only: the column's page offset below the body's top; absent is 0. */
  readonly top?: number;
  readonly height: number;
}

export interface LayoutMeta {
  readonly id: string;
  /** The measured width of its text. */
  readonly width: number;
  readonly height: number;
  /**
   * With `DisplayPlan.metaLayout`: the room it may take relative to the
   * metadata block (the title's row included; `MetaBox` slot), its text aligned
   * by `textAlign`. `boxWidth` is at most the block's width, which clips a
   * longer value.
   */
  readonly x?: number;
  readonly y?: number;
  readonly boxWidth?: number;
  readonly textAlign?: "left" | "center" | "right";
  /** With `DisplayPlan.metaLayout`: a value the layout left out for want of room. */
  readonly hidden?: true;
}

export interface LayoutLyricRun {
  readonly id: string;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  /** Preserve a distributed letter gap even when it is narrower than a pixel. */
  readonly spacedFromPrevious?: boolean;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly beforeStart?: number;
  readonly beforeEnd?: number;
  readonly afterStart?: number;
  readonly afterEnd?: number;
  readonly change: "equal" | "added" | "removed";
}

export interface LayoutChord {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly occupiedWidth: number;
  readonly sourceOffset: number;
  readonly previousSourceOffset?: number;
  readonly beforeStart?: number;
  readonly beforeEnd?: number;
  readonly afterStart?: number;
  readonly afterEnd?: number;
  readonly change: "equal" | "added" | "removed" | "moved";
}

/**
 * A gap the chord placement opened inside a word (at a syllable break). Display
 * only: the hyphen drawn centred in it is not lyric text, so it has no source
 * offsets and no caret stop.
 */
export interface LayoutHyphen {
  /** Left edge of the gap (the right edge of the preceding glyph). */
  readonly x: number;
  readonly width: number;
  /** Shared differential state of the glyphs on both sides, "equal" otherwise. */
  readonly change: LayoutLyricRun["change"];
  /**
   * Display-only letters at the gap's left edge, before the hyphen: the doubled
   * half of a split long digraph ("as|szony" → "asz-szony").
   */
  readonly insert?: { readonly text: string; readonly width: number };
}

/** A word gap gets a hyphen once it is this many hyphen widths wide. */
export const HYPHEN_MIN_GAP = 1.5;

export interface LayoutRow {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly lyricsY: number;
  readonly lyricRuns: readonly LayoutLyricRun[];
  readonly hyphens: readonly LayoutHyphen[];
  readonly chords: readonly LayoutChord[];
  readonly caretStops: readonly RowCaretStop[];
  readonly occupiedBounds: { readonly left: number; readonly right: number };
}

export interface LayoutOccurrence {
  readonly id: string;
  readonly source: DisplayOccurrence;
  readonly height: number;
  readonly contentWidth: number;
  readonly tagWidth: number;
  /**
   * Space before the first row: the section separation plus, for an inline
   * label, the label band ({@link labelHeight}) and the gap below it
   * ({@link labelGap}) at its end.
   */
  readonly tagSeparation: number;
  /** Inline labels only: height of the label band, which ends `labelGap` above the first row. */
  readonly labelHeight?: number;
  /** Inline labels only, when not 0: the space between the label band and the first row. */
  readonly labelGap?: number;
  readonly rows?: readonly LayoutRow[];
  readonly grid?: LayoutGrid;
  readonly blockCaretStops?: readonly RowCaretStop[];
  readonly blockWidth?: number;
  readonly blockHeight?: number;
  /** Comment blocks: top of the text line inside the block, centring it in the comment spacing. */
  readonly blockTextTop?: number;
  /** Comment blocks: horizontal padding of the background chip, already in `blockWidth` and the caret stops. */
  readonly blockTextInset?: number;
  /** Comment blocks: height of the text line (and its chip); a larger comment font grows it. */
  readonly blockTextHeight?: number;
  /** Comment blocks with inline chords (transition comments): their runs, x from the block's left edge, inset included. */
  readonly blockRuns?: readonly LayoutGridRun[];
}

export interface LayoutGridRun {
  readonly id: string;
  readonly kind: "text" | "chord";
  readonly x: number;
  readonly width: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
}

export interface LayoutGrid {
  readonly width: number;
  readonly height: number;
  readonly runs: readonly LayoutGridRun[];
  readonly caretStops: readonly RowCaretStop[];
}

export interface SongLayoutResult {
  readonly pending: boolean;
  readonly width: number;
  readonly height: number;
  /** Content-column width used to align rows after tag lane/gap subtraction. */
  readonly bodyWidth: number;
  readonly tagLaneWidth: number;
  readonly tagGap: number;
  readonly meta: readonly LayoutMeta[];
  /** The height of the metadata block above the body. */
  readonly metaHeight: number;
  /** The `flow` meta layout's separators, relative to the metadata block. */
  readonly metaSeparators?: readonly MetaSeparator[];
  readonly occurrences: readonly LayoutOccurrence[];
  /**
   * Present only when more than one column (or pages) was requested. `bodyWidth`,
   * `tagLaneWidth` and `tagGap` then describe each column.
   */
  readonly columns?: readonly LayoutColumn[];
  /** With `columns`: the width of one column, its tag lane included. */
  readonly columnWidth?: number;
  /** Paged layouts only (`SongLayoutOptions.pageHeight`): the number of pages the song takes. */
  readonly pages?: number;
}

/** Horizontal space between two body columns. */
export function columnGap(display: { readonly lyricsLineHeight: number }) {
  return Math.round(1.5 * display.lyricsLineHeight);
}

/** An empty lyric line, the stanza break a column split may follow but never start with. */
function isBlankOccurrence(occurrence: DisplayOccurrence) {
  return occurrence.kind === "lyrics" && occurrence.chords.length === 0 && !occurrence.text.trim();
}

/** Where each occurrence may start a column: see `planColumns`. */
function columnSplitItems(occurrences: readonly LayoutOccurrence[]): ColumnSplitItem[] {
  return occurrences.map((entry, index) => {
    const occurrence = entry.source;
    const previous = occurrences[index - 1]?.source;
    const sectionStart =
      !!previous &&
      (!!occurrence.tag?.visible ||
        occurrence.instructionItemId !== previous.instructionItemId ||
        occurrence.repeatOrdinal !== previous.repeatOrdinal ||
        (occurrence.origin ?? occurrence.source).getSectionInfo() !== (previous.origin ?? previous.source).getSectionInfo());
    return { height: entry.height, sectionStart, blank: isBlankOccurrence(occurrence) };
  });
}

type GlyphIdentity = { readonly type: "lyric" | "chord"; readonly id: string };

function resultMap(measurer: TextMeasurer, requests: readonly MeasurementRequest[]) {
  return new Map(measurer.measure(requests).map((result) => [result.id, result.size] as const));
}

/** Raw text (caret scaling) and chord-token measurements of grid-style runs. */
function runMeasurementRequests(
  requests: MeasurementRequest[],
  plan: DisplayPlan,
  occurrence: DisplayOccurrence,
  textFont: string,
  chordFont: string
) {
  for (const run of occurrence.gridRuns) {
    const rawFont = run.kind === "text" ? textFont : chordFont;
    segmentVisualUnits(run.text).forEach((unit, index) =>
      requests.push({ id: `${run.id}:raw:${index}`, text: unit.text, role: "lyric", font: rawFont })
    );
    if (run.kind === "chord")
      run.visual.tokens.forEach((token, index) =>
        requests.push({
          id: `${run.id}:token:${index}`,
          text: token.text,
          role: token.role,
          font: chordFont,
          chordFormat: plan.chordFormat,
          noteSystemCode: plan.noteSystemCode,
          key: plan.key,
        })
      );
  }
}

const hyphenMeasureId = (occurrence: DisplayOccurrence) => `${occurrence.id}:hyphen`;
const insertMeasureId = (occurrence: DisplayOccurrence, insert: string) => `${occurrence.id}:hyphen:${insert}`;
const firstCharacterMeasureId = (chordId: string) => `${chordId}:first`;
const WORD_LETTER = /[\p{L}\p{N}]/u;

interface SyllableUnit {
  /** See `RowGlyphRequest.expandCost`: >0 ends a syllable inside its word. */
  readonly expandCost: number;
  /** Display-only letters the syllable gains when its word is split after it. */
  readonly insert?: string;
}

const unitKey = (unit: { readonly sourceStart: number; readonly sourceEnd: number }) => `${unit.sourceStart}:${unit.sourceEnd}`;

/**
 * Where each lyric unit of a line ends a syllable, by `unitKey`. Word
 * boundaries (spaces, punctuation) are 0. A language with a syllabifier breaks
 * at its syllable boundaries only; any other language after every vowel.
 */
function syllableUnits(
  language: string | undefined,
  units: readonly { readonly text: string; readonly sourceStart: number; readonly sourceEnd: number }[]
) {
  const result = new Map<string, SyllableUnit>();
  let index = 0;
  while (index < units.length) {
    if (!WORD_LETTER.test(units[index].text)) {
      result.set(unitKey(units[index]), { expandCost: 0 });
      ++index;
      continue;
    }
    let end = index;
    while (end < units.length && WORD_LETTER.test(units[end].text)) ++end;
    const word = units.slice(index, end);
    const breaks = syllableBreaks(language, word.map((unit) => unit.text).join(""));
    if (!breaks) for (const unit of word) result.set(unitKey(unit), { expandCost: isVowel(unit.text) ? 1 : -1 });
    else {
      const byOffset = new Map(breaks.map((entry) => [entry.offset, entry] as const));
      let offset = 0;
      for (const unit of word) {
        offset += unit.text.length;
        const entry = byOffset.get(offset);
        result.set(unitKey(unit), entry ? { expandCost: 1, ...(entry.insert ? { insert: entry.insert } : {}) } : { expandCost: -1 });
      }
    }
    index = end;
  }
  return result;
}

function layoutLyricSpacing(
  runs: LayoutLyricRun[],
  caretStops: RowCaretStop[],
  syllables: ReadonlyMap<string, SyllableUnit>,
  occurrence: DisplayOccurrence,
  measured: ReadonlyMap<string, { readonly width: number }>
): LayoutHyphen[] {
  const hyphens: LayoutHyphen[] = [];
  const hyphenWidth = measured.get(hyphenMeasureId(occurrence))?.width ?? 0;
  let first = 0;
  let extraWidth = 0;
  for (let i = 1; i <= runs.length; ++i) {
    const prev = runs[i - 1];
    const next = runs[i];
    if (next && WORD_LETTER.test(prev.text) && WORD_LETTER.test(next.text)) {
      const syllable = syllables.get(unitKey(prev));
      if (syllable && syllable.expandCost < 0) continue;

      const gapStart = prev.x + prev.width;
      const gap = next.x - gapStart;
      if (gap > 1e-6) {
        const insert = syllable?.insert;
        const insertWidth = insert ? (measured.get(insertMeasureId(occurrence, insert))?.width ?? 0) : 0;
        // A Hungarian long digraph needs its doubled letter along with the hyphen.
        if (hyphenWidth <= 0 || gap < insertWidth + HYPHEN_MIN_GAP * hyphenWidth || (insert && insertWidth <= 0)) {
          extraWidth += gap;
          continue;
        }
        hyphens.push({
          x: gapStart,
          width: gap,
          change: prev.change === next.change ? prev.change : "equal",
          ...(insert ? { insert: { text: insert, width: insertWidth } } : {}),
        });
      }
    }

    // Share the narrow gaps across the connected syllables, pinning their
    // outer letters so the row bounds and any adjoining hyphens still fit.
    const last = i - 1;
    if (extraWidth > 0 && last - first > 1) {
      const letterGap = extraWidth / (last - first);
      let x = runs[first].x + runs[first].width;
      for (let j = first + 1; j <= last; ++j) {
        const run = runs[j];
        const pos = j === last ? run.x : x + letterGap;
        runs[j] = { ...run, x: pos, spacedFromPrevious: true };
        caretStops[j] = { ...caretStops[j], pos };
        x = pos + run.width;
      }
    }
    first = i;
    extraWidth = 0;
  }
  return hyphens;
}

/** Gap between the values of a metadata row that holds several (`DisplayMeta.parts`), in CSS pixels. */
export const META_PART_GAP = 10;

function measurementRequests(plan: DisplayPlan): MeasurementRequest[] {
  const requests: MeasurementRequest[] = [];
  for (const meta of plan.meta) {
    if (!meta.parts) requests.push({ id: `${meta.id}:text`, text: meta.text, role: "lyric", font: meta.font });
    else meta.parts.forEach((part, index) => requests.push({ id: `${meta.id}:part${index}`, text: part.text, role: "lyric", font: part.font }));
  }
  for (const occurrence of plan.occurrences) {
    if (occurrence.kind === "lyrics") {
      for (const unit of occurrence.textUnits)
        requests.push({
          id: `${occurrence.id}:u${unit.sourceStart}-${unit.sourceEnd}`,
          text: unit.text,
          role: "lyric",
          font: occurrence.style.font,
        });
      // Only chords open gaps inside words.
      if (occurrence.chords.length) {
        requests.push({ id: hyphenMeasureId(occurrence), text: "-", role: "lyric", font: occurrence.style.font });
        const inserts = new Set<string>();
        for (const unit of syllableUnits(plan.language, occurrence.textUnits).values()) if (unit.insert) inserts.add(unit.insert);
        for (const insert of inserts)
          requests.push({ id: insertMeasureId(occurrence, insert), text: insert, role: "lyric", font: occurrence.style.font });
      }
      for (const chord of occurrence.chords) {
        chord.visual.tokens.forEach((token, index) =>
          requests.push({
            id: `${chord.id}:token:${index}`,
            text: token.text,
            role: token.role,
            font: plan.display.chordFont,
            chordFormat: plan.chordFormat,
            noteSystemCode: plan.noteSystemCode,
            key: plan.key,
          })
        );
        // The chord's first character, which the chord alignment can centre above its letter.
        const first = chord.visual.tokens[0];
        const firstCharacter = first ? segmentVisualUnits(first.text)[0]?.text : undefined;
        if (first && firstCharacter && (plan.display.chordAlign ?? 0) > 0)
          requests.push({
            id: firstCharacterMeasureId(chord.id),
            text: firstCharacter,
            role: first.role,
            font: plan.display.chordFont,
            chordFormat: plan.chordFormat,
            noteSystemCode: plan.noteSystemCode,
            key: plan.key,
          });
      }
    } else if (occurrence.kind === "grid") {
      runMeasurementRequests(requests, plan, occurrence, occurrence.style.font, plan.display.chordFont);
    } else if (occurrence.kind === "comment") {
      // A transition comment's chords keep the comment's font and colour.
      if (occurrence.gridRuns.length) runMeasurementRequests(requests, plan, occurrence, occurrence.style.font, occurrence.style.font);
      else
        for (const unit of segmentVisualUnits(occurrence.text))
          requests.push({
            id: `${occurrence.id}:comment:u${unit.sourceStart}-${unit.sourceEnd}`,
            text: unit.text,
            role: "lyric",
            font: occurrence.style.font,
          });
    } else if (occurrence.kind !== "abc") {
      requests.push({ id: `${occurrence.id}:block`, text: occurrence.text, role: "lyric", font: occurrence.style.font });
    }
  }
  return requests;
}

/**
 * Horizontal padding of a comment-background chip: a comment's text, or the
 * label of a comment's section reference. Part of the measured geometry.
 */
export function commentChipInset(display: { readonly lyricsLineHeight: number }) {
  return Math.round(display.lyricsLineHeight / 4);
}

function lineTagWidth(plan: DisplayPlan, occurrence: DisplayOccurrence, tagWidths: ReadonlyMap<string, number>) {
  if (!occurrence.tag?.visible) return 0;
  // A reference label, and every label of a plan with chips, sits on a chip with an inset.
  const chip = occurrence.tag.reference || plan.tagChips;
  return (tagWidths.get(occurrence.id) ?? 0) + (chip ? 2 * commentChipInset(plan.display) : 0);
}

/** Height of an inline label band: at least one lyric line, so it reads like a row. */
function inlineLabelHeight(plan: DisplayPlan, occurrence: DisplayOccurrence, tagHeights: ReadonlyMap<string, number> | undefined) {
  if (plan.tagPlacement !== "inline" || !plan.showTags || !occurrence.tag?.visible) return 0;
  return Math.ceil(Math.max(plan.display.lyricsLineHeight, tagHeights?.get(occurrence.id) ?? 0));
}

/**
 * The section separation above a section's first row (or above its inline
 * label): the configured space above an inline label, the fixed 10 px
 * otherwise.
 */
function sectionSeparation(plan: DisplayPlan, occurrence: DisplayOccurrence, labelHeight: number) {
  if (!occurrence.tag?.visible) return 0;
  return labelHeight > 0 ? Math.max(0, plan.display.inlineTagSpaceBefore ?? DEFAULT_INLINE_TAG_SPACE_BEFORE) : 10;
}

/**
 * The space between an inline label band and its section's first row. Above a
 * chord line the chord box border and the empty top of the chord letters
 * already keep the label apart; lyric letters reach the top of their line box
 * with their accents (Á, Ő), so a first row without chords gets a clearance of
 * a quarter lyric line on top of the configured space.
 */
function inlineLabelGap(plan: DisplayPlan, labelHeight: number, firstRowHasChords: boolean) {
  if (labelHeight <= 0) return 0;
  const after = Math.max(0, plan.display.inlineTagSpaceAfter ?? 0);
  return after + (firstRowHasChords ? 0 : Math.round(plan.display.lyricsLineHeight / 4));
}

/** A seam's break cost: as cheap as a break after a comma, so a re-wrapped paragraph keeps a song line together where it fits. */
export const SEAM_BREAK_COST = 1;

/**
 * Break costs of a merged paragraph (`DisplayOccurrence.seamOffsets`): the
 * ordinary ones, with every seam where a source line started made cheap.
 */
function paragraphBreakCosts(occurrence: DisplayOccurrence) {
  if (!occurrence.seamOffsets?.length) return undefined;
  const costs = new Map(computeBreakCosts(occurrence.text));
  for (const offset of occurrence.seamOffsets) costs.set(offset, Math.min(costs.get(offset) ?? SEAM_BREAK_COST, SEAM_BREAK_COST));
  return costs;
}

function layoutLyrics(
  plan: DisplayPlan,
  occurrence: DisplayOccurrence,
  measured: ReadonlyMap<string, { width: number; height: number }>,
  options: SongLayoutOptions,
  measure: number
): { readonly pending: boolean; readonly rows: readonly LayoutRow[] } {
  const chordWidths = new Map<string, number>();
  const alignPoints = new Map<string, number>();
  for (const chord of occurrence.chords) {
    let width = 2 * plan.display.chordBorder;
    chord.visual.tokens.forEach((token, tokenIndex) => {
      width += token.gapBefore + (measured.get(`${chord.id}:token:${tokenIndex}`)?.width ?? 0);
    });
    chordWidths.set(chord.id, width);
    const first = chord.visual.tokens[0];
    const firstWidth = measured.get(firstCharacterMeasureId(chord.id))?.width;
    if (first && firstWidth != null) alignPoints.set(chord.id, plan.display.chordBorder + first.gapBefore + firstWidth / 2);
  }

  const sources = buildWordSources(
    occurrence.text,
    (unit) => {
      const id = `${occurrence.id}:u${unit.sourceStart}-${unit.sourceEnd}`;
      return { id, width: measured.get(id)?.width ?? 0 };
    },
    occurrence.chords.map((chord) => ({ id: chord.id, anchor: chord.anchor, width: chordWidths.get(chord.id) ?? 0 })),
    paragraphBreakCosts(occurrence),
    occurrence.textUnits
  );
  const words = sources.map((source) => ({ source, metrics: computeWordMetrics(source) }));
  const syllables = syllableUnits(plan.language, occurrence.textUnits);
  const stretchWeight = wordStretchWeight(plan.display.wordStretch ?? DEFAULT_WORD_STRETCH);
  const broken = breakLine(words, measure);
  if (broken.pending) return { pending: true, rows: [] };
  // A repeat's preview says in one row which section comes again, so it is
  // shortened at a word, keeping its " ...", rather than wrapped. Its glyphs
  // then skip the dropped words' source range.
  const kept = occurrence.role === "ellipsis" && broken.rows.length > 1 ? truncateLine(words, measure) : null;
  const rowSpans = kept
    ? [kept.map((index) => sources[index])]
    : broken.rows.map((span) => (span.lastWord < span.firstWord ? [] : sources.slice(span.firstWord, span.lastWord + 1)));

  const rows = rowSpans.map((rowWords, rowIndex) => {
    const glyphs: RowGlyphRequest<GlyphIdentity>[] = [];
    let naturalWordStart = occurrence.style.indent;
    for (const word of rowWords) {
      const pending: Array<{ readonly naturalOffset: number; readonly chordOrder: number; readonly glyph: RowGlyphRequest<GlyphIdentity> }> = [];
      let unitOffset = 0;
      word.units.forEach((unit, unitOrder) => {
        const expandCost = syllables.get(unitKey(unit))?.expandCost ?? (!WORD_LETTER.test(unit.text) ? 0 : isVowel(unit.text) ? 1 : -1);
        pending.push({
          naturalOffset: unitOffset,
          chordOrder: occurrence.chords.length + unitOrder,
          glyph: {
            id: { type: "lyric", id: unit.id },
            kind: "lyric",
            text: unit.text,
            width: unit.width,
            naturalPos: naturalWordStart + unitOffset,
            sourceStart: unit.sourceStart,
            sourceEnd: unit.sourceEnd,
            expandCost,
          },
        });
        unitOffset += unit.width;
      });
      word.chords.forEach((bound, chordOrder) => {
        let naturalOffset = 0;
        const absoluteAnchor = word.sourceStart + bound.anchorOffset;
        for (const unit of word.units) {
          if (unit.sourceEnd > absoluteAnchor) break;
          naturalOffset += unit.width;
        }
        const chord = occurrence.chords.find((candidate) => candidate.id === bound.id);
        pending.push({
          naturalOffset,
          chordOrder,
          glyph: {
            id: { type: "chord", id: bound.id },
            kind: "chord",
            text: chord?.source.text ?? "",
            width: bound.width,
            naturalPos: naturalWordStart + naturalOffset,
            sourceStart: bound.sourceOffset,
            sourceEnd: bound.sourceOffset,
            alignPoint: alignPoints.get(bound.id),
          },
        });
      });
      pending.sort((a, b) => a.naturalOffset - b.naturalOffset || a.chordOrder - b.chordOrder);
      glyphs.push(...pending.map((entry) => entry.glyph));
      naturalWordStart += word.units.reduce((total, unit) => total + unit.width, 0);
    }

    // The whole-row engine is called exactly once for this FINAL row. It is
    // never consulted by word measurement or break-candidate scoring.
    const result = layoutRow(glyphs, {
      left: occurrence.style.indent,
      overlayRevMoveCost: options.overlayRevMoveCost,
      overlayFwdMoveCost: options.overlayFwdMoveCost,
      moveChordsOnly: options.moveChordsOnly,
      stretchWeight,
      scale: plan.display.lyricsLineHeight,
      chordAlign: (plan.display.chordAlign ?? 0) / MAX_CHORD_ALIGN,
      avoidWordOverhang: plan.display.avoidWordOverhang ?? false,
    });
    const rowChordIds = new Set(rowWords.flatMap((word) => word.chords.map((chord) => chord.id)));
    const hasChords = rowChordIds.size > 0;
    // The canvas reserves the chord line plus its borders in the row height.
    // `chordLyricSep` participates in its baseline placement, not an additional
    // row band; adding it here made DOM lyrics drift lower on every chord line.
    const chordBandHeight = hasChords ? plan.display.chordLineHeight + 2 * plan.display.chordBorder : 0;
    const height = chordBandHeight + plan.display.lyricsLineHeight;
    const lyricRuns: LayoutLyricRun[] = [];
    const chords: LayoutChord[] = [];
    const unitsBySource = new Map(occurrence.textUnits.map((unit) => [`${unit.sourceStart}:${unit.sourceEnd}`, unit] as const));
    for (const item of result.items) {
      if (item.id.type === "lyric") {
        const unit = unitsBySource.get(`${item.sourceStart}:${item.sourceEnd}`);
        lyricRuns.push({
          id: item.id.id,
          text: item.text,
          x: item.pos,
          y: chordBandHeight,
          width: item.width,
          sourceStart: item.sourceStart,
          sourceEnd: item.sourceEnd,
          ...(unit?.beforeStart != null ? { beforeStart: unit.beforeStart, beforeEnd: unit.beforeEnd } : {}),
          ...(unit?.afterStart != null ? { afterStart: unit.afterStart, afterEnd: unit.afterEnd } : {}),
          change: unit?.change ?? "equal",
        });
      } else {
        const chord = occurrence.chords.find((candidate) => candidate.id === item.id.id);
        const occupiedWidth = item.width;
        chords.push({
          id: item.id.id,
          x: item.pos,
          y: 0,
          width: Math.max(0, occupiedWidth - 2 * plan.display.chordBorder),
          occupiedWidth,
          sourceOffset: chord?.anchor ?? item.sourceStart,
          ...(chord?.previousAnchor != null ? { previousSourceOffset: chord.previousAnchor } : {}),
          ...(chord?.beforeStart != null ? { beforeStart: chord.beforeStart, beforeEnd: chord.beforeEnd } : {}),
          ...(chord?.afterStart != null ? { afterStart: chord.afterStart, afterEnd: chord.afterEnd } : {}),
          change: chord?.change ?? "equal",
        });
      }
    }

    const hyphens = hasChords ? layoutLyricSpacing(lyricRuns, result.caretStops, syllables, occurrence, measured) : [];

    let rowRight = result.occupiedBounds.right;
    const lastWord = rowWords[rowWords.length - 1] as WordSource<string, string> | undefined;
    const hasVisibleLyric = lastWord?.units.some((unit) => !isWhitespaceText(unit.text));
    if (Number.isFinite(measure) && lastWord && hasVisibleLyric) {
      const trailingIds = new Set(lastWord.units.filter((unit) => unit.sourceStart >= lastWord.trimmedSourceEnd).map((unit) => unit.id));
      rowRight = occurrence.style.indent;
      for (const item of result.items)
        if (item.id.type === "chord" || !trailingIds.has(item.id.id)) rowRight = Math.max(rowRight, item.pos + item.width);
    }
    return {
      id: `${occurrence.id}:row:${rowIndex}`,
      width: Math.max(occurrence.style.indent, rowRight),
      height,
      lyricsY: chordBandHeight,
      lyricRuns,
      hyphens,
      chords,
      caretStops: result.caretStops,
      occupiedBounds: result.occupiedBounds,
    };
  });
  return { pending: false, rows };
}

function layoutGrid(plan: DisplayPlan, occurrence: DisplayOccurrence, measured: ReadonlyMap<string, { width: number; height: number }>): LayoutGrid {
  const runs: LayoutGridRun[] = [];
  const caretStops: RowCaretStop[] = [];
  let x = 0;
  let height = 0;

  for (const run of occurrence.gridRuns) {
    const units = segmentVisualUnits(run.text);
    const rawSizes = units.map((_, index) => measured.get(`${run.id}:raw:${index}`) ?? { width: 0, height: 0 });
    const rawWidth = rawSizes.reduce((total, size) => total + size.width, 0);
    let width = rawWidth;

    if (run.kind === "chord") {
      width = run.visual.tokens.reduce((total, token, index) => {
        const size = measured.get(`${run.id}:token:${index}`) ?? { width: 0, height: 0 };
        height = Math.max(height, size.height);
        return total + token.gapBefore + size.width;
      }, 0);
    } else {
      for (const size of rawSizes) height = Math.max(height, size.height);
    }

    const scale = rawWidth > 0 ? width / rawWidth : 1;
    let unitX = x;
    units.forEach((unit, index) => {
      caretStops.push({ pos: unitX, sourceOffset: run.sourceStart + unit.sourceStart });
      unitX += rawSizes[index].width * scale;
    });
    runs.push({
      id: run.id,
      kind: run.kind,
      x,
      width,
      sourceStart: run.sourceStart,
      sourceEnd: run.sourceEnd,
    });
    x += width;
  }

  caretStops.push({ pos: x, sourceOffset: occurrence.text.length });
  return { width: x, height, runs, caretStops };
}

function layoutComment(
  plan: DisplayPlan,
  occurrence: DisplayOccurrence,
  measured: ReadonlyMap<string, { width: number; height: number }>,
  inset: number
): { width: number; height: number; caretStops: RowCaretStop[]; runs?: LayoutGridRun[] } {
  if (occurrence.gridRuns.length) {
    const runs = layoutGrid(plan, occurrence, measured);
    return {
      width: runs.width + 2 * inset,
      height: runs.height,
      caretStops: runs.caretStops.map((stop) => ({ ...stop, pos: stop.pos + inset })),
      runs: runs.runs.map((run) => ({ ...run, x: run.x + inset })),
    };
  }
  const caretStops: RowCaretStop[] = [];
  let width = inset;
  let height = 0;
  for (const unit of segmentVisualUnits(occurrence.text)) {
    caretStops.push({ pos: width, sourceOffset: unit.sourceStart });
    const size = measured.get(`${occurrence.id}:comment:u${unit.sourceStart}-${unit.sourceEnd}`) ?? { width: 0, height: 0 };
    width += size.width;
    height = Math.max(height, size.height);
  }
  caretStops.push({ pos: width, sourceOffset: occurrence.text.length });
  return { width: width + inset, height, caretStops };
}

/** Natural-width FIT_PAGE layout. It is pure and performs no DOM access. */
export function layoutSong(plan: DisplayPlan, measurer: TextMeasurer, options: SongLayoutOptions): SongLayoutResult {
  const measured = resultMap(measurer, measurementRequests(plan));
  const widthPolicy = options.widthPolicy ?? "FIT_PAGE";
  const constrainedWidth = widthPolicy === "FIT_PAGE" ? Number.POSITIVE_INFINITY : (options.contentWidth ?? 0);
  const fillsConstrainedWidth = widthPolicy === "FIT_WIDTH" || widthPolicy === "PRINT";
  // Inline labels sit above their rows, so they need no lane beside them.
  const tagLaneWidth =
    plan.showTags && plan.tagPlacement !== "inline"
      ? plan.occurrences.reduce((maximum, occurrence) => Math.max(maximum, lineTagWidth(plan, occurrence, options.tagWidths)), 0)
      : 0;
  const tagGap = tagLaneWidth > 0 ? Math.max(0, plan.display.tagLyricsGap) : 0;
  const meta: LayoutMeta[] = [];
  let metaHeight = 0;
  let maximumWidth = fillsConstrainedWidth && constrainedWidth > 0 ? constrainedWidth : 2 * plan.display.horizontalMargin;
  // For a pane-fitted host, metadata reserves VERTICAL space only: the row is
  // clipped to the song's own content width and ellipsised rather than
  // widening the song, because the natural width is what the host scales by
  // — a long title otherwise shrinks the whole song to fit itself. Hosts that
  // render at natural size keep sizing to their metadata and let it overflow.
  // The second term guards a song with no body, which has nothing to clip
  // against.
  const metaDrivesWidth = !options.clipMetaToSongWidth || plan.occurrences.length === 0;
  for (const entry of plan.meta) {
    const textWidth = entry.parts
      ? entry.parts.reduce((sum, _part, index) => sum + (index ? META_PART_GAP : 0) + (measured.get(`${entry.id}:part${index}`)?.width ?? 0), 0)
      : (measured.get(`${entry.id}:text`)?.width ?? 0);
    const width = entry.indent + textWidth;
    meta.push({ id: entry.id, width, height: entry.height });
    metaHeight += entry.height;
    const viewportTitle = options.viewportAlignedTitle && !options.clipMetaToSongWidth && entry.name === "title";
    if (metaDrivesWidth && !viewportTitle) maximumWidth = Math.max(maximumWidth, 2 * plan.display.horizontalMargin + width);
  }

  const occurrences: LayoutOccurrence[] = [];
  let bodyHeight = 0;
  let pending = false;
  const columnCount = Math.max(1, Math.floor(options.columns ?? 1));
  const gap = columnCount > 1 ? columnGap(plan.display) : 0;
  // A constrained width is shared by the columns and the gaps between them.
  const bodyMeasure =
    columnCount > 1
      ? (constrainedWidth - 2 * plan.display.horizontalMargin - (columnCount - 1) * gap) / columnCount - tagLaneWidth - tagGap
      : constrainedWidth - 2 * plan.display.horizontalMargin - tagLaneWidth - tagGap;
  // The widest occurrence beside its tag lane: one column's natural width.
  let columnContentWidth = 0;
  for (const occurrence of plan.occurrences) {
    const tagWidth = lineTagWidth(plan, occurrence, options.tagWidths);
    const noChordSeparation = (plan.chordFormat & CHORDFORMAT_NOCHORDS) === CHORDFORMAT_NOCHORDS ? Math.max(2, plan.display.chordLineHeight / 2) : 0;
    const labelHeight = inlineLabelHeight(plan, occurrence, options.tagHeights);
    const separationAbove = sectionSeparation(plan, occurrence, labelHeight) + noChordSeparation + labelHeight;
    // An inline label occupies the content column, so the song is at least as wide as it.
    const labelWidth = labelHeight > 0 ? tagWidth : 0;
    const labelFieldsFor = (labelGap: number) => (labelHeight > 0 ? { labelHeight, ...(labelGap > 0 ? { labelGap } : {}) } : {});
    if (occurrence.kind === "lyrics") {
      const measure = bodyMeasure - occurrence.style.indent;
      const lyricLayout = layoutLyrics(plan, occurrence, measured, options, Math.max(measure, options.minimumMeasure ?? measure));
      pending ||= lyricLayout.pending;
      const labelGap = inlineLabelGap(plan, labelHeight, (lyricLayout.rows[0]?.lyricsY ?? 0) > 0);
      const tagSeparation = separationAbove + labelGap;
      const labelFields = labelFieldsFor(labelGap);
      const rowsHeight = lyricLayout.rows.reduce((total, row) => total + row.height, 0);
      const contentWidth = lyricLayout.rows.reduce((maximum, row) => Math.max(maximum, row.width), Math.max(occurrence.style.indent, labelWidth));
      const height = tagSeparation + rowsHeight;
      occurrences.push({
        id: occurrence.id,
        source: occurrence,
        height,
        contentWidth,
        tagWidth,
        tagSeparation,
        ...labelFields,
        rows: lyricLayout.rows,
      });
      bodyHeight += height;
      maximumWidth = Math.max(maximumWidth, 2 * plan.display.horizontalMargin + tagLaneWidth + tagGap + contentWidth);
      columnContentWidth = Math.max(columnContentWidth, tagLaneWidth + tagGap + contentWidth);
      continue;
    }

    const grid = occurrence.kind === "grid" ? layoutGrid(plan, occurrence, measured) : undefined;
    // A comment's background hugs its text (the canvas painted it per glyph)
    // with a small inset, instead of banding the whole content column.
    const commentInset = occurrence.kind === "comment" ? commentChipInset(plan.display) : 0;
    const comment = occurrence.kind === "comment" ? layoutComment(plan, occurrence, measured, commentInset) : undefined;
    const blockSize = grid ?? comment ?? measured.get(`${occurrence.id}:block`) ?? { width: 0, height: 0 };
    const extraCommentHeight = occurrence.kind === "comment" ? plan.display.chordLineHeight / 2 : 0;
    const textHeight = Math.max(plan.display.lyricsLineHeight, blockSize.height);
    const measuredAbcHeight = occurrence.kind === "abc" ? options.abcHeights?.get(occurrence.id) : undefined;
    const blockHeight =
      occurrence.kind === "abc"
        ? (measuredAbcHeight ?? Math.max(plan.display.lyricsLineHeight, 2 * plan.display.chordLineHeight))
        : textHeight + extraCommentHeight;
    const blockWidth = occurrence.style.indent + blockSize.width;
    // A comment's text is centred in its spacing and a grid starts with chords,
    // so neither needs the accent clearance of a lyric row.
    const labelGap = inlineLabelGap(plan, labelHeight, true);
    const tagSeparation = separationAbove + labelGap;
    const labelFields = labelFieldsFor(labelGap);
    const height = tagSeparation + blockHeight;
    occurrences.push({
      id: occurrence.id,
      source: occurrence,
      height,
      contentWidth: Math.max(blockWidth, labelWidth),
      tagWidth,
      tagSeparation,
      ...labelFields,
      ...(grid ? { grid } : {}),
      ...(comment
        ? {
            blockCaretStops: comment.caretStops,
            blockTextTop: extraCommentHeight / 2,
            blockTextInset: commentInset,
            blockTextHeight: textHeight,
            ...(comment.runs ? { blockRuns: comment.runs } : {}),
          }
        : {}),
      blockWidth,
      blockHeight,
    });
    bodyHeight += height;
    maximumWidth = Math.max(maximumWidth, 2 * plan.display.horizontalMargin + tagLaneWidth + tagGap + Math.max(blockWidth, labelWidth));
    columnContentWidth = Math.max(columnContentWidth, tagLaneWidth + tagGap + Math.max(blockWidth, labelWidth));
  }

  const pageHeight = options.pageHeight && options.pageHeight > 0 ? options.pageHeight : 0;
  if (columnCount > 1 || pageHeight)
    return layoutColumns(plan, options, {
      pending,
      columnCount,
      gap,
      constrainedWidth,
      fillsConstrainedWidth,
      widthPolicy,
      bodyMeasure,
      columnContentWidth,
      metaWidth: maximumWidth,
      metaHeight,
      tagLaneWidth,
      tagGap,
      meta,
      occurrences,
    });

  const width = Math.max(1, Math.ceil(maximumWidth));
  const placedMeta = placeMeta(plan, meta, metaHeight, width);
  return {
    pending,
    width,
    height: Math.max(1, Math.ceil(2 * plan.display.verticalMargin + placedMeta.height + bodyHeight)),
    bodyWidth:
      Number.isFinite(bodyMeasure) && widthPolicy !== "WRAP_CONTENT"
        ? Math.max(0, bodyMeasure)
        : Math.max(0, width - 2 * plan.display.horizontalMargin - tagLaneWidth - tagGap),
    tagLaneWidth,
    tagGap,
    meta: placedMeta.meta,
    metaHeight: placedMeta.height,
    ...(placedMeta.separators.length ? { metaSeparators: placedMeta.separators } : {}),
    occurrences,
  };
}

/**
 * Places the metadata in the song's final width when the plan asks for a meta
 * layout; otherwise every entry is a row of its own, as tall as its style says.
 * The block may widen the song only by its widest single value (the loop in
 * `layoutSong`), so several values share a row only when they fit beside the
 * body's width.
 */
function placeMeta(plan: DisplayPlan, meta: readonly LayoutMeta[], stackedHeight: number, songWidth: number) {
  const layout = plan.metaLayout;
  if (!layout) return { meta, height: stackedHeight, separators: [] as MetaSeparator[] };
  const available = Math.max(0, songWidth - 2 * plan.display.horizontalMargin);
  const sizes = new Map(meta.map((entry) => [entry.id, entry] as const));
  const titleEntry = plan.meta.find((entry) => entry.name === "title");
  const title = titleEntry
    ? {
        id: titleEntry.id,
        width: sizes.get(titleEntry.id)?.width ?? 0,
        height: titleEntry.height,
        baseline: estimateBaseline(titleEntry.height, titleEntry.font),
        align: titleEntry.align,
      }
    : null;
  const items = plan.meta
    .filter((entry) => entry !== titleEntry)
    .map((entry) => ({
      id: entry.id,
      width: sizes.get(entry.id)?.width ?? 0,
      height: entry.height,
      baseline: estimateBaseline(entry.height, entry.font),
      align: entry.align,
      side: entry.side ?? "left",
      ...(entry.pinned ? { pinned: true } : {}),
      ...(entry.priority !== undefined ? { priority: entry.priority } : {}),
    }));
  const result = layoutMetaItems(title, items, available, layout);
  const boxes = new Map(result.boxes.map((box) => [box.id, box] as const));
  return {
    meta: meta.map((entry) => {
      const box = boxes.get(entry.id);
      if (box) return { ...entry, x: box.slotX, y: box.y, boxWidth: box.slotWidth, textAlign: box.textAlign };
      // A value the layout left out (`single`); the title is never placed absolutely.
      return entry.id === titleEntry?.id ? entry : { ...entry, hidden: true as const };
    }),
    height: result.height,
    separators: [...result.separators],
  };
}

interface ColumnLayoutInput {
  readonly pending: boolean;
  readonly columnCount: number;
  readonly gap: number;
  readonly constrainedWidth: number;
  readonly fillsConstrainedWidth: boolean;
  readonly widthPolicy: SongWidthPolicy;
  readonly bodyMeasure: number;
  readonly columnContentWidth: number;
  /** The single-column width so far, which the metadata may widen. */
  readonly metaWidth: number;
  readonly metaHeight: number;
  readonly tagLaneWidth: number;
  readonly tagGap: number;
  readonly meta: readonly LayoutMeta[];
  readonly occurrences: readonly LayoutOccurrence[];
}

/** The multi-column result: the occurrences split by `planColumns`, the metadata above all columns. */
function layoutColumns(plan: DisplayPlan, options: SongLayoutOptions, input: ColumnLayoutInput): SongLayoutResult {
  const margin = plan.display.horizontalMargin;
  const lane = input.tagLaneWidth + input.tagGap;
  // A filled width gives every column its share; otherwise a column is as wide
  // as its widest occurrence. A row that cannot break widens every column alike.
  const constrainedColumn = Number.isFinite(input.bodyMeasure) ? input.bodyMeasure + lane : 0;
  const columnWidth = input.fillsConstrainedWidth ? Math.max(constrainedColumn, input.columnContentWidth) : input.columnContentWidth;
  const pageHeight = options.pageHeight && options.pageHeight > 0 ? options.pageHeight : 0;
  const filled = input.fillsConstrainedWidth && input.constrainedWidth > 0 ? input.constrainedWidth : 0;
  const items = columnSplitItems(input.occurrences);
  let columns: LayoutColumn[];
  let width: number;
  let placedMeta: ReturnType<typeof placeMeta>;
  let height: number;
  let pages: number | undefined;
  if (pageHeight) {
    // A page holds `columnCount` columns; the metadata (first page only) is
    // placed first, since it decides how much of the first page is left.
    const columnsWidth = 2 * margin + input.columnCount * columnWidth + (input.columnCount - 1) * input.gap;
    width = Math.max(1, Math.ceil(Math.max(filled, columnsWidth, input.metaWidth)));
    placedMeta = placeMeta(plan, input.meta, input.metaHeight, width);
    const verticalMargin = plan.display.verticalMargin;
    const bodyTop = verticalMargin + placedMeta.height;
    const pageOf = (slot: number) => Math.floor(slot / input.columnCount);
    const regionTop = (page: number) => (page === 0 ? bodyTop : page * pageHeight + verticalMargin);
    const regionBottom = (page: number) => (page + 1) * pageHeight - verticalMargin;
    const fullCapacity = Math.max(0, pageHeight - 2 * verticalMargin);
    const paged = planPagedColumns(
      items,
      input.columnCount,
      (slot) => Math.max(0, regionBottom(pageOf(slot)) - regionTop(pageOf(slot))),
      fullCapacity,
      options.columnBreak
    );
    columns = paged.map((column) => ({
      start: column.start,
      end: column.end,
      left: (column.slot % input.columnCount) * (columnWidth + input.gap),
      top: regionTop(pageOf(column.slot)) - bodyTop,
      height: column.height,
    }));
    const lastPage = paged.length ? pageOf(paged[paged.length - 1].slot) : 0;
    const bodyBottom = columns.reduce((maximum, column) => Math.max(maximum, bodyTop + (column.top ?? 0) + column.height), bodyTop);
    height = Math.max(1, Math.ceil(bodyBottom + verticalMargin));
    pages = Math.max(lastPage + 1, Math.ceil(height / pageHeight - 1e-6));
  } else {
    const split = planColumns(items, input.columnCount, options.columnBreak);
    columns = split.starts.map((start, index) => ({
      start,
      end: split.starts[index + 1] ?? input.occurrences.length,
      left: index * (columnWidth + input.gap),
      height: split.heights[index],
    }));
    const columnsWidth = 2 * margin + columns.length * columnWidth + (columns.length - 1) * input.gap;
    // Metadata spans the columns, so it widens the song only beyond all of them.
    width = Math.max(1, Math.ceil(Math.max(filled, columnsWidth, input.metaWidth)));
    const bodyHeight = columns.reduce((maximum, column) => Math.max(maximum, column.height), 0);
    placedMeta = placeMeta(plan, input.meta, input.metaHeight, width);
    height = Math.max(1, Math.ceil(2 * plan.display.verticalMargin + placedMeta.height + bodyHeight));
  }
  return {
    pending: input.pending,
    width,
    height,
    bodyWidth:
      Number.isFinite(input.bodyMeasure) && input.widthPolicy !== "WRAP_CONTENT" ? Math.max(0, input.bodyMeasure) : Math.max(0, columnWidth - lane),
    tagLaneWidth: input.tagLaneWidth,
    tagGap: input.tagGap,
    meta: placedMeta.meta,
    metaHeight: placedMeta.height,
    ...(placedMeta.separators.length ? { metaSeparators: placedMeta.separators } : {}),
    occurrences: input.occurrences,
    columns,
    columnWidth,
    ...(pages !== undefined ? { pages } : {}),
  };
}
