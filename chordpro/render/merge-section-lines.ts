import type { ChordProLine } from "../chordpro_base";
import { differentialTextUnits } from "./differential";
import type { DisplayChord, DisplayOccurrence, DisplayPlan } from "./display-plan";

/**
 * One source line inside a merged paragraph ({@link mergeSectionLines}):
 * the line it renders and its `[start, end)` range in the paragraph's text.
 */
export interface MergedLine {
  readonly line: ChordProLine;
  readonly start: number;
  readonly end: number;
}

/** True when a lyric occurrence has visible lyrics, so it can join a paragraph. */
function hasLyrics(occurrence: DisplayOccurrence) {
  return occurrence.text.trim().length > 0;
}

/**
 * A line that can join a paragraph: an ordinary lyric line with words. Chord-only
 * and empty lines (stanza spacing), comments, grids, ABC blocks and their
 * converted rows, and the synthetic repeat rows always stay on their own.
 */
function mergeable(occurrence: DisplayOccurrence) {
  return (
    occurrence.kind === "lyrics" &&
    (occurrence.role === "document" || occurrence.role === "section") &&
    occurrence.source.abcSource == null &&
    occurrence.source.sourceLineNumber >= 0 &&
    hasLyrics(occurrence)
  );
}

const markedOf = (occurrence: DisplayOccurrence) => !!(occurrence.origin ?? occurrence.source).marked;

/**
 * Whether `next` continues the paragraph that ends with `previous`. The section
 * itself is compared too: labels are absent when chords are hidden, and two
 * blocks of the same section name still start anew (`startsSection`).
 */
function continues(previous: DisplayOccurrence, next: DisplayOccurrence) {
  if (next.tag?.visible || next.source.startsSection) return false;
  if (previous.source.getTagInfo().key !== next.source.getTagInfo().key) return false;
  const a = previous.style;
  const b = next.style;
  return (
    a.font === b.font &&
    a.color === b.color &&
    a.indent === b.indent &&
    a.align === b.align &&
    previous.key === next.key &&
    previous.role === next.role &&
    previous.instructionItemId === next.instructionItemId &&
    previous.instructionGroupId === next.instructionGroupId &&
    previous.repeatOrdinal === next.repeatOrdinal &&
    previous.instructedSectionIndex === next.instructedSectionIndex &&
    previous.suppressChords === next.suppressChords &&
    markedOf(previous) === markedOf(next)
  );
}

function merge(group: readonly DisplayOccurrence[]): DisplayOccurrence {
  const first = group[0];
  let text = "";
  const mergedLines: MergedLine[] = [];
  const seamOffsets: number[] = [];
  const chords: DisplayChord[] = [];
  group.forEach((occurrence, index) => {
    const raw = occurrence.text;
    // The first line keeps its leading indent; every seam is one space.
    const lead = index === 0 ? 0 : raw.length - raw.trimStart().length;
    const trailEnd = raw.trimEnd().length;
    if (index > 0) {
      text += " ";
      seamOffsets.push(text.length);
    }
    const base = text.length;
    text += raw.slice(lead, trailEnd);
    mergedLines.push({ line: occurrence.source, start: base, end: text.length });
    const shift = (offset: number) => base + Math.max(0, Math.min(trailEnd, offset) - lead);
    for (const chord of occurrence.chords)
      chords.push({
        ...chord,
        anchor: shift(chord.anchor),
        ...(chord.previousAnchor != null ? { previousAnchor: shift(chord.previousAnchor) } : {}),
      });
  });
  return { ...first, text, textUnits: differentialTextUnits(text), chords, mergedLines, seamOffsets };
}

/**
 * Joins the lines of each section into paragraphs, so the layout re-wraps them
 * to its own width instead of keeping the song's line breaks. A pure plan
 * transform for plain read-only views (see `flowOptionsApply`):
 *
 * - Chord identities were resolved by `buildDisplayPlan`; the paragraph keeps
 *   them and only shifts their anchors into its text.
 * - The paragraph is the first line's occurrence (same id, tag and source) plus
 *   `mergedLines`, which maps it back to every source line for highlights,
 *   taps and scrolling, and `seamOffsets`, where the layout prefers to break.
 * - A paragraph breaks wherever the display would change: a new label, a
 *   different style, key, instruction item or repeat, a marked line, and every
 *   line that is not ordinary lyrics (see {@link mergeable}).
 */
export function mergeSectionLines(plan: DisplayPlan): DisplayPlan {
  const occurrences: DisplayOccurrence[] = [];
  let group: DisplayOccurrence[] = [];
  const flush = () => {
    if (group.length === 1) occurrences.push(group[0]);
    else if (group.length > 1) occurrences.push(merge(group));
    group = [];
  };
  for (const occurrence of plan.occurrences) {
    if (!mergeable(occurrence)) {
      flush();
      occurrences.push(occurrence);
      continue;
    }
    if (group.length && !continues(group[group.length - 1], occurrence)) flush();
    group.push(occurrence);
  }
  flush();
  return occurrences.length === plan.occurrences.length ? plan : { ...plan, occurrences };
}

/** The source lines an occurrence renders: its merged lines, or just its own. */
export function occurrenceLines(occurrence: DisplayOccurrence): readonly ChordProLine[] {
  return occurrence.mergedLines?.map((entry) => entry.line) ?? [occurrence.source];
}
