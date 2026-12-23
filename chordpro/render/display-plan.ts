import { analyzeDocumentKeys, projectedKeyName, type DocumentKeyAnalysis } from "../key-analysis";
import { readableTextColour } from "../text-colour";
import { UnicodeSymbol } from "../../common/symbols";
import type { AbcRange } from "../../common/pp-types";
import { matchesAbcRange } from "../abc-range";
import { DifferentialText } from "../../common/utils";
import {
  ChordProAbc,
  ChordProChord,
  ChordProChordBase,
  ChordProCommentType,
  ChordProDocument,
  ChordProLine,
  ChordProSectionInfo,
  ChordSystem,
  fixChordProText,
} from "../chordpro_base";
import { Instructions, isInstructionColourLine, lazyAbcExpansion, type InstructionItem, type SectionOccurrence } from "../chordpro_instructions";
import {
  localizeTransitionChord,
  parseTransitionInstruction,
  shiftTransitionChord,
  transitionInstructionLabel,
  transitionShiftTo,
  type TransitionInstruction,
} from "../transition-instruction";
import type { ChordProDirectiveStyles, ChordProDisplayProperties } from "../chordpro_styles";
import { buildChordVisualModel, CHORDFORMAT_NOCHORDS, CHORDFORMAT_NOSECTIONDUP, CHORDFORMAT_SIMPLIFIED, type ChordVisualModel } from "./chord-visual";
import {
  differentialCoordinateToSource,
  differentialTextUnits,
  flattenDifferentialUnits,
  prefixDifferentialTextUnits,
  type DifferentialTextUnit,
} from "./differential";
import type { MergedLine } from "./merge-section-lines";
import type { MetaLayoutOptions } from "../layout/meta-layout";

export type DisplayLineKind = "lyrics" | "comment" | "grid" | "abc";

/** Mirrors `InstructionsRenderMode` without importing the editor controller. */
export type DisplayInstructionsMode = "" | "COMMENT" | "FIRST_LINE" | "FULL";
export type InstructionsPane = "source" | "preview";

/**
 * Why a projected row exists. `document` is the raw (non-instructed) sequence;
 * `section` is an instructed section body line; `label` and `ellipsis` are the
 * synthetic rows a repeat collapses to and carry instruction identity plus this
 * role instead of a source-line identity.
 */
export type DisplayOccurrenceRole = "document" | "section" | "label" | "ellipsis";

export interface SourceSpan {
  readonly start: number;
  readonly end: number;
  readonly duplicateOrdinal: number;
}

export interface SourceLineIdentity {
  readonly id: string;
  readonly sourceLineIndex: number;
}

export interface SourceChordIdentity {
  readonly id: string;
  readonly lineId: string;
  readonly span: SourceSpan;
}

export interface ResolvedLineVisualStyle {
  readonly font: string;
  readonly color: string;
  readonly indent: number;
  readonly align: "left" | "center" | "right";
}

export interface DisplayMeta {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly textUnits: readonly DifferentialTextUnit[];
  readonly font: string;
  readonly color: string;
  /** The vertical space the row takes in the metadata stack. */
  readonly height: number;
  readonly indent: number;
  readonly align: "left" | "center" | "right";
  /**
   * Several values side by side in this one row, each in its own style
   * (`MusicMetaPlacement` "corner"). `text`/`textUnits`/`font` then only
   * summarize them; layout and rendering use the parts.
   */
  readonly parts?: readonly DisplayMetaPart[];
  /** Its column in the `sides` meta layout: how to play it on the right, the rest on the left. */
  readonly side?: "left" | "right";
  /** The key/time/tempo/capo block of `MusicMetaPlacement` "corner": the top right corner of every meta layout. */
  readonly pinned?: true;
  /** The label left out of `text` (`MetaLayoutOptions.hideLabels`), for the row's accessible name. */
  readonly label?: string;
  /** Its rank in the `single` meta layout, the most important lowest. */
  readonly priority?: number;
}

/** One value of a {@link DisplayMeta} row that holds several. */
export interface DisplayMetaPart {
  readonly name: string;
  readonly text: string;
  readonly textUnits: readonly DifferentialTextUnit[];
  readonly font: string;
  readonly color: string;
}

/**
 * Where a read-only view shows the song's key, time signature, tempo and capo:
 * - `stacked`: among the other metadata rows, as their directive styles say;
 * - `corner`: their bare values side by side in one block in the top right
 *   corner of the metadata (`MetaLayoutOptions`), whatever the other metadata does;
 * - `hidden`: not at all.
 */
export type MusicMetaPlacement = "stacked" | "corner" | "hidden";

/** The metadata `MusicMetaPlacement` moves, in their corner order. */
export const MUSIC_META_NAMES: readonly string[] = ["key", "time", "tempo", "capo"];

/** The metadata the `sides` meta layout puts on the right: how to play the song. */
const RIGHT_SIDE_META_NAMES: readonly string[] = [...MUSIC_META_NAMES, "duration"];

/**
 * What the `single` meta layout keeps first when its row is full, the most
 * important first; any other value comes after these. The corner block always stays.
 */
const SINGLE_ROW_META_PRIORITY: readonly string[] = ["composer", "lyricist", "artist", "subtitle", "copyright", "album", "year", "duration"];

/** The descriptive metadata whose labels `MetaLayoutOptions.hideLabels` leaves out; a bare key or capo would say nothing. */
const LABEL_OPTIONAL_META_NAMES: readonly string[] = ["subtitle", "artist", "composer", "lyricist", "copyright", "album", "year"];

function singleRowPriority(name: string) {
  const index = SINGLE_ROW_META_PRIORITY.indexOf(name);
  return index < 0 ? SINGLE_ROW_META_PRIORITY.length : index;
}

export interface DisplayTag {
  readonly name: string;
  readonly text: string;
  readonly textUnits: readonly DifferentialTextUnit[];
  readonly identity: string;
  readonly visible: boolean;
  /** The label of a comment's section reference ({@link ProjectedLine.reference}), drawn on the comment background. */
  readonly reference?: boolean;
}

export interface DisplayChord {
  readonly id: string;
  readonly origin: SourceChordIdentity;
  readonly source: ChordProChord;
  readonly anchor: number;
  readonly previousAnchor?: number;
  readonly beforeStart?: number;
  readonly beforeEnd?: number;
  readonly afterStart?: number;
  readonly afterEnd?: number;
  readonly change: "equal" | "added" | "removed" | "moved";
  readonly visual: ChordVisualModel;
}

/** Thin instructions-view metadata; lyric/chord DOM remains renderer-owned. */
export interface InstructionsOccurrenceAdapter {
  readonly pane: InstructionsPane;
  readonly section: string;
  readonly dragTagName: string;
}

export type DisplayGridRun =
  | { readonly kind: "text"; readonly id: string; readonly text: string; readonly sourceStart: number; readonly sourceEnd: number }
  | {
      readonly kind: "chord";
      readonly id: string;
      readonly text: string;
      readonly sourceStart: number;
      readonly sourceEnd: number;
      readonly duplicateOrdinal: number;
      readonly visual: ChordVisualModel;
    };

export interface DisplayOccurrence {
  readonly id: string;
  readonly logicalLineId: string;
  /** Differential rows retain BOTH logical line identities in their occurrence key. */
  readonly beforeLogicalLineId?: string;
  readonly afterLogicalLineId?: string;
  readonly instructionItemId: string;
  readonly instructionGroupId: string;
  readonly repeatOrdinal: number;
  readonly role: DisplayOccurrenceRole;
  readonly displayOrdinal: number;
  readonly sourceLineIndex: number;
  /** The line actually rendered. For projections this is a clone, never a document object. */
  readonly source: ChordProLine;
  /** The persistent document line a projection came from, when one exists. */
  readonly origin: ChordProLine | null;
  /** Canvas-compatible instruction item index, used by highlight/section grouping. */
  readonly instructedSectionIndex?: number;
  readonly instructionColourRow?: number;
  /** Instructions editor's Preview: which time in the whole order a section sounds (`Instructions.sectionPasses`). */
  readonly instructionPass?: number;
  readonly kind: DisplayLineKind;
  /** Effective key used to format the chords in this occurrence. */
  readonly key?: string;
  readonly style: ResolvedLineVisualStyle;
  readonly tag: DisplayTag | null;
  readonly text: string;
  readonly textUnits: readonly DifferentialTextUnit[];
  readonly commentType?: "normal" | "italic" | "box";
  /** Editing only: a comment naming a section from inside another section, which is never an instruction. */
  readonly misplacedReference?: boolean;
  readonly chords: readonly DisplayChord[];
  /** Text and inline chord runs of a grid row, or of a transition comment ({@link projectedTransition}). */
  readonly gridRuns: readonly DisplayGridRun[];
  readonly suppressChords: boolean;
  readonly instructionsAdapter: InstructionsOccurrenceAdapter | null;
  /**
   * A paragraph of several source lines (`mergeSectionLines`): each line and its
   * range in `text`. `source` is then the first of them. Absent for one line.
   */
  readonly mergedLines?: readonly MergedLine[];
  /** Paragraphs only: where a joined line starts in `text`, the preferred breaks. */
  readonly seamOffsets?: readonly number[];
}

export interface DisplayPlan {
  readonly epoch: number;
  readonly documentId: string;
  readonly meta: readonly DisplayMeta[];
  readonly occurrences: readonly DisplayOccurrence[];
  readonly display: ChordProDisplayProperties;
  readonly chordFormat: number;
  readonly noteSystemCode: string;
  readonly key?: string;
  readonly showTags: boolean;
  /**
   * Where visible section labels go: beside the rows in a lane (absent, the
   * default) or `inline`, in a band above the section's first row, which leaves
   * the lyrics the full width.
   */
  readonly tagPlacement?: "inline";
  /** Visible section labels sit on a chip (`tagChipStyle` of their placement). */
  readonly tagChips?: true;
  readonly instructionsPane: InstructionsPane | null;
  /** Present only for an instructed projection. */
  readonly sectionGroups?: readonly number[];
  readonly sectionLabels?: readonly string[];
  /** The song's language (`common/song-language.ts`): where its words may be split into syllables. */
  readonly language?: string;
  /**
   * The metadata is placed by `layoutMetaItems` (`meta-layout.ts`): the title
   * stays a row of its own, the other values get positioned boxes. Absent: one
   * row each in document flow, as the editor shows them.
   */
  readonly metaLayout?: MetaLayoutOptions;
}

interface IndexedChord {
  readonly source: ChordProChord;
  readonly identity: SourceChordIdentity;
}

/**
 * Persistent identity is owned by one renderer instance. Array indices are
 * retained only as source data; they are never part of a line/chord key.
 */
export class DisplayIdentityRegistry {
  private epochValue = 0;
  private nextLine = 0;
  private nextChord = 0;
  private nextInstruction = 0;
  private readonly lines = new WeakMap<ChordProLine, SourceLineIdentity>();
  private readonly chords = new WeakMap<ChordProChord, SourceChordIdentity>();
  private readonly chordsBySpan = new Map<string, IndexedChord>();
  private instructionItems = new WeakMap<InstructionItem, string>();
  private documentRef: ChordProDocument | null = null;

  get epoch() {
    return this.epochValue;
  }

  get documentId() {
    return `e${this.epochValue}:document`;
  }

  /**
   * Stable identity for an instruction item object. Instruction items are keyed
   * by object identity rather than by their position in `Instructions.items`, so
   * inserting an earlier instruction does not rewrite the IDs of later ones.
   */
  instructionItem(item: InstructionItem): string {
    const existing = this.instructionItems.get(item);
    if (existing) return existing;
    const id = `e${this.epochValue}:i${this.nextInstruction++}`;
    this.instructionItems.set(item, id);
    return id;
  }

  /** Identity of a synthetic row that has instruction identity but no source line. */
  syntheticLineId(role: DisplayOccurrenceRole) {
    return `${this.documentId}:synthetic:${role}`;
  }

  startEpoch(document: ChordProDocument) {
    this.epochValue += 1;
    this.nextLine = 0;
    this.nextChord = 0;
    this.nextInstruction = 0;
    this.instructionItems = new WeakMap<InstructionItem, string>();
    this.indexDocument(document, true);
  }

  /**
   * Rebuilds the span index over the CURRENT state of the same document object.
   *
   * The editor mutates its `ChordProDocument` in place — inserting a chord,
   * moving one across lines, editing a label — so object identity alone cannot
   * tell the registry that `chordsBySpan` has gone stale. Lines and chords that
   * still exist keep their id, so the DOM reconciles rather than tearing down;
   * only genuinely new objects mint one.
   *
   * Without this, a chord created after the epoch began (template drop, `[`,
   * Alt+note, paste, the context menu) missed the WeakMap and then missed the
   * stale span index too, so `chord()` threw on the very next frame.
   */
  private indexDocument(document: ChordProDocument, fresh: boolean) {
    this.documentRef = document;
    this.chordsBySpan.clear();

    for (let sourceLineIndex = 0; sourceLineIndex < document.lines.length; sourceLineIndex += 1) {
      const line = document.lines[sourceLineIndex];
      const previousLine = fresh ? undefined : this.lines.get(line);
      const lineIdentity: SourceLineIdentity = { id: previousLine?.id ?? `e${this.epochValue}:l${this.nextLine++}`, sourceLineIndex };
      this.lines.set(line, lineIdentity);
      const duplicates = new Map<string, number>();
      for (const chord of line.chords) {
        const spanKey = `${chord.pos}:${chord.pos}`;
        const duplicateOrdinal = duplicates.get(spanKey) ?? 0;
        duplicates.set(spanKey, duplicateOrdinal + 1);
        const previousChord = fresh ? undefined : this.chords.get(chord);
        const identity: SourceChordIdentity = {
          id: previousChord?.id ?? `e${this.epochValue}:c${this.nextChord++}`,
          lineId: lineIdentity.id,
          span: { start: chord.pos, end: chord.pos, duplicateOrdinal },
        };
        this.chords.set(chord, identity);
        this.chordsBySpan.set(this.spanKey(identity.lineId, identity.span), { source: chord, identity });
      }
    }
  }

  ensureDocument(document: ChordProDocument) {
    if (this.documentRef !== document) this.startEpoch(document);
    else this.indexDocument(document, false);
  }

  line(line: ChordProLine): SourceLineIdentity {
    const identity = this.lines.get(line);
    if (!identity) throw new Error("Display identity requested for a line outside the current document epoch");
    return identity;
  }

  chord(chord: ChordProChord): SourceChordIdentity {
    const identity = this.chords.get(chord);
    if (identity) return identity;

    // A parser/controller refresh may replace a chord object while retaining
    // its logical source location. Remap only by the explicit UTF-16 span and
    // duplicate ordinal within that span — never by label or anchor alone.
    const lineIdentity = this.line(chord.line);
    let duplicateOrdinal = 0;
    for (const candidate of chord.line.chords) {
      if (candidate === chord) break;
      if (candidate.pos === chord.pos) duplicateOrdinal += 1;
    }
    const span = { start: chord.pos, end: chord.pos, duplicateOrdinal };
    const indexed = this.chordsBySpan.get(this.spanKey(lineIdentity.id, span));
    if (!indexed) throw new Error("Display identity requested for a chord outside the current document epoch");
    this.chords.set(chord, indexed.identity);
    this.chordsBySpan.set(this.spanKey(lineIdentity.id, span), { source: chord, identity: indexed.identity });
    return indexed.identity;
  }

  remapChord(lineId: string, span: SourceSpan): ChordProChord | null {
    return this.chordsBySpan.get(this.spanKey(lineId, span))?.source ?? null;
  }

  private spanKey(lineId: string, span: SourceSpan) {
    return `${lineId}:${span.start}:${span.end}:${span.duplicateOrdinal}`;
  }
}

/** Projection range currently highlighted by the controller. */
export interface DisplayHighlight {
  readonly from: number;
  readonly to: number;
  readonly section?: number;
  readonly abcRange?: AbcRange;
  readonly repeatIndex?: number;
  readonly repeatTotal?: number;
}

/**
 * Returns true if a displayed occurrence is covered by the stored projection
 * range:
 *
 * - Occurrences with no `instructedSectionIndex` (raw rendering) ignore the
 *   section filter and match on the source-line range alone.
 * - Ellipsis-preview rows (`sourceLineNumber === -1`) light up ONLY when the
 *   projection targets that exact preview's instruction item, never when it
 *   targets the original expanded block or another repeat.
 * - Normal instructed rows light up when their repeat group matches the
 *   projected section's group AND the source line falls in `[from, to)`.
 */
export function isHighlightedOccurrence(
  occurrence: DisplayOccurrence,
  highlight: DisplayHighlight | null,
  groups: readonly number[] | undefined
): boolean {
  if (!highlight) return false;
  const line = occurrence.source;
  const hlSection = highlight.section;
  if (line.sourceLineNumber === -1) {
    // Ellipsis-preview rows: exact instruction-item match only.
    return hlSection != null && line.instructedSectionIndex === hlSection;
  }
  if (hlSection != null && line.instructedSectionIndex != null) {
    const lineGroup = groups?.[line.instructedSectionIndex] ?? line.instructedSectionIndex;
    const hlGroup = groups?.[hlSection] ?? hlSection;
    if (lineGroup !== hlGroup) return false;
  }
  // A paragraph is lit when any of its lines is (see `highlightedMergedSpan`).
  const lines = occurrence.mergedLines?.map((entry) => entry.line) ?? [line];
  return lines.some((candidate) => isHighlightedLine(candidate, highlight));
}

function isHighlightedLine(line: ChordProLine, highlight: DisplayHighlight) {
  return line.sourceLineNumber >= highlight.from && line.sourceLineNumber < highlight.to && matchesAbcRange(line, highlight.abcRange);
}

/**
 * The `[start, end)` text range of a paragraph's highlighted lines, or null when
 * every line is lit (or the occurrence is no paragraph), so the whole occurrence
 * is. The projector pages a long section, so a page can light part of one.
 */
export function highlightedMergedSpan(occurrence: DisplayOccurrence, highlight: DisplayHighlight | null): { start: number; end: number } | null {
  const merged = occurrence.mergedLines;
  if (!merged || !highlight) return null;
  const lit = merged.filter((entry) => isHighlightedLine(entry.line, highlight));
  if (lit.length === 0 || lit.length === merged.length) return null;
  return { start: lit[0].start, end: lit[lit.length - 1].end };
}

/** One row of the resolved display sequence, before any measurement exists. */
export interface ProjectedLine {
  /** The line to render. For an instructed/transposed projection this is a clone. */
  readonly line: ChordProLine;
  /** The persistent document line this row was projected from, if any. */
  readonly origin: ChordProLine | null;
  readonly item: InstructionItem | null;
  readonly instructionIndex?: number;
  readonly textColour?: string;
  readonly instructionColourRow?: number;
  readonly instructionPass?: number;
  /** The occurrence of the instructed section the row belongs to. */
  readonly occurrence?: SectionOccurrence;
  readonly role: DisplayOccurrenceRole;
  /**
   * An authored comment's section reference, previewed in its place
   * ({@link CommentDisplayMode} PREVIEW): the label it shows in the tag lane.
   */
  readonly reference?: string;
}

/** The key-change transition a synthetic comment row shows, if it is one. */
export function projectedTransition(projected: ProjectedLine): TransitionInstruction | null {
  return projected.role === "label" && projected.item && projected.item.multiplier == null ? parseTransitionInstruction(projected.item.value) : null;
}

export interface DisplaySequence {
  /** A cached readonly ABC expansion, when this projection needs partial ChordPro. */
  readonly document?: ChordProDocument;
  readonly lines: readonly ProjectedLine[];
  /** True when an instruction list produced the sequence, false for raw document order. */
  readonly instructed: boolean;
  /** Canvas-compatible highlight grouping, present only for an instructed sequence. */
  readonly groups?: number[];
  readonly labels?: string[];
}

/**
 * How a readonly projection shows `{start_of_abc}` blocks. AUTO is the legacy
 * rule: notation in plain document order, but a chord grid wherever the block is
 * cloned (instructed or transposed sections). The others apply everywhere:
 * NOTATION renders abcjs unless instructions address its individual parts;
 * CHORDS converts to partial ChordPro (a grid for instrumental ABC); HIDDEN drops the
 * block (and an instruction item whose section is nothing but ABC).
 */
export type AbcDisplayMode = "AUTO" | "NOTATION" | "CHORDS" | "HIDDEN";

/**
 * How readonly raw order (no instructions displayed) shows the song's comments,
 * which are its default instructions. SHOW renders them as authored; PREVIEW
 * also replaces a comment naming a section with that section's first line
 * (the full editor, and the client view's comments state); HIDE drops them all
 * (the client view with instructions off).
 */
export type CommentDisplayMode = "SHOW" | "PREVIEW" | "HIDE";

export interface ProjectDisplaySequenceOptions {
  readonly document: ChordProDocument;
  readonly readOnly: boolean;
  readonly instructionsMode: DisplayInstructionsMode;
  readonly instructions?: Instructions | null;
  readonly useTextColours?: boolean;
  readonly colourEditing?: boolean;
  readonly abcMode?: AbcDisplayMode;
  /** Raw readonly order only; SHOW when omitted. */
  readonly commentDisplay?: CommentDisplayMode;
  /**
   * Semitones the host has transposed the document since loading it (its
   * transpose minus any capo). A transition comment of a song without a key
   * (see `transitionShiftTo`) moves its chords by this, as the song's move.
   */
  readonly transitionShift?: number;
}

function genInstructionComment(document: ChordProDocument, text: string, type: ChordProCommentType = "") {
  const line = new ChordProLine(document);
  line.setCommentDirectiveType(type);
  line.setLyrics(fixChordProText(text));
  line.genText();
  return line;
}

/** A projection's own copy of a document line; HIDDEN ABC blocks never get this far. */
function cloneForProjection(origin: ChordProLine) {
  return origin.clone(true);
}

/**
 * A section label as readonly rendering shows it: the authored name plus the
 * effective repeat count. The transpose modifier is left out, since the displayed
 * chords or notation already reflect it.
 */
function readonlySectionLabel(line: ChordProLine) {
  const section = line.getSectionInfo();
  let label = section.withoutModifiers();
  const multiplier = line.multiplierOverride ?? section.multiplier;
  if (multiplier != null && multiplier > 1) label += ` ${multiplier}x`;
  return label;
}

/** The key a song's transition rows anchor on: its `{key}`, else the key estimated
 *  from its chords, as the transition dialog anchors it (`songTransitions.ts`). */
export function transitionAnchorKey(document: ChordProDocument): string {
  return document.key || analyzeDocumentKeys(document.expandAbc()).key || "";
}

/**
 * A transition instruction's chord row as the song shows it. Saved with English note
 * names for the song's key, the chords move onto the key the song now shows
 * (`anchorKey`, see {@link transitionAnchorKey}; its transpose and capo included) and
 * are spelt in its note system. Without any key they move by `fallbackShift`, the
 * host's transposition.
 */
export function shownTransitionLabel(transition: TransitionInstruction, system: ChordSystem, anchorKey: string, fallbackShift = 0): string {
  const shift = transitionShiftTo(transition, system, anchorKey) ?? fallbackShift;
  return transitionInstructionLabel(
    transition.chords.map((chord) => localizeTransitionChord(shiftTransitionChord(chord, shift, transition.targetKey), system.systemCode))
  );
}

/** A section line as an instruction item plays it: its repeat count (the item's, or the
 *  share of it one shown occurrence takes) and the item's transpose. */
function projectSectionLine(origin: ChordProLine, item: InstructionItem, multiplier = item.multiplier) {
  const line = cloneForProjection(origin);
  line.multiplierOverride = multiplier;
  if (item.transpose) {
    line.transposeOverride = item.transpose;
    line.transpose(item.transpose);
  }
  labelAbcClone(line);
  return line;
}

/** A repeat's preview: a copy of the section's first projected line, ending in " ...". */
function firstLinePreview(first: ChordProLine, multiplier: number | undefined) {
  const line = first.clone();
  line.insertString(line.text.length, " ...");
  line.multiplierOverride = multiplier;
  return line;
}

/**
 * An authored comment naming a section (`Instructions.commentReference`, the
 * reading the default instructions use) previews that section's first line
 * instead, labelled with the comment as written, so `{c: Chorus softly}` keeps
 * its words. It stays a comment inside a section, where no comment is an
 * instruction, and when its section starts with notation, which has no first line.
 */
function sectionReferencePreview(
  document: ChordProDocument,
  authored: ChordProDocument,
  comment: ChordProLine,
  abcExpansion: () => ChordProDocument
): ProjectedLine | null {
  if (comment.getSectionInfo().name) return null;
  const item = Instructions.commentReference(comment, authored, abcExpansion);
  if (!item) return null;
  const origin = document.lines.find((line) => Instructions.matchesSection(line, item));
  if (!origin || origin instanceof ChordProAbc) return null;
  // The previewed chords already show a transpose, so the label leaves it out.
  const label = new ChordProSectionInfo("start_of_chorus:" + comment.text.trim()).withoutTranspose();
  // The preview keeps the first line's source line number, so selecting it
  // selects the referenced section and projecting that section highlights it.
  return { line: firstLinePreview(projectSectionLine(origin, item), item.multiplier), origin, item: null, role: "ellipsis", reference: label };
}

/** Notation carries its label in its own R: header rather than in the tag lane, so
 *  a cloned block gets the readonly label there. Call it once the overrides are set. */
function labelAbcClone(line: ChordProLine) {
  // An unlabelled block keeps whatever R: lines it authored itself.
  if (line instanceof ChordProAbc && line.getSectionInfo().withoutModifiers()) line.headerLabel = readonlySectionLabel(line);
}

/**
 * Whether the instructions' colours (colour switches, colour ranges) show. A
 * repeated section may carry a different colour on every pass: FULL shows every
 * pass, and FIRST_LINE collapses a repeat only when it has the colours of the
 * pass it repeats (the colours are part of the repeat's key), so its first-line
 * row carries them. COMMENT and raw order cannot tell the passes apart: they
 * show the song's own colours only.
 */
function showsInstructionColours(options: ProjectDisplaySequenceOptions) {
  return !!options.useTextColours && (options.instructionsMode === "FULL" || options.instructionsMode === "FIRST_LINE" || !!options.colourEditing);
}

function projectInstructedSequence(options: ProjectDisplaySequenceOptions, instructions: Instructions, abcMode: AbcDisplayMode): DisplaySequence {
  const document = options.document;
  const firstLines = new Map<string, ProjectedLine | null>();
  // Sections that consist solely of hidden ABC blocks: every repeat is dropped too,
  // instead of falling back to a label row.
  const hiddenSections = new Set<string>();
  const groupFirstIndex = new Map<string, number>();
  const groups: number[] = new Array(instructions.items.length);
  const labels: string[] = new Array(instructions.items.length);
  const lines: ProjectedLine[] = [];
  const occurrences = Instructions.itemOccurrences(document, instructions.items);
  const instructionColours = showsInstructionColours(options);
  const textColours = instructionColours ? instructions.textColours() : [];
  let anchorKey: string | undefined;
  let colourRow = 0;
  let pass = 0;

  for (let i = 0; i < instructions.items.length; ++i) {
    const item = instructions.items[i];
    groups[i] = i;
    labels[i] = (item.value ?? "").trim();
    if (item.textColour) continue;
    if (item.multiplier == null) {
      const transition = parseTransitionInstruction(item.value);
      if (transition && instructions.transitionVisible?.(transition) === false) continue;
      // The display plan formats the row's chords like the song's.
      const label = transition
        ? shownTransitionLabel(transition, document.system, (anchorKey ??= transitionAnchorKey(document)), options.transitionShift)
        : item.value;
      labels[i] = label.trim();
      const line = genInstructionComment(document, label, "italic");
      line.instructedSectionIndex = i;
      lines.push({ line, origin: null, item, instructionIndex: i, role: "label" });
      continue;
    }

    // Repeats are tracked per shown occurrence: section value, effective transpose and
    // block. A same-section repeat with a different transpose, or another block of a
    // shared name, still emits its full block, while an item showing only blocks
    // already shown at the same transpose collapses to the first-line preview / label
    // comment. An unknown section shows no occurrence and keeps one key of its own.
    const shown = occurrences[i] ?? [];
    const textColour = textColours[i];
    const colourPattern = instructionColours ? item.lineColours : undefined;
    const base = JSON.stringify([item.value, item.transpose ?? 0, textColour, colourPattern]);
    const keys = shown.length ? shown.map(({ index }) => base + index) : [base];
    if (keys.every((key) => hiddenSections.has(key))) continue;
    const repeat = keys.every((key) => firstLines.has(key));
    // FULL renders each repeat as its own full section, so every occurrence keeps
    // its own highlight group; other modes share the first occurrence's group so
    // the highlight covers the original block and its preview/label together.
    if (repeat && options.instructionsMode !== "FULL") groups[i] = groupFirstIndex.get(keys[0]) ?? i;
    for (const key of keys) if (!groupFirstIndex.has(key)) groupFirstIndex.set(key, i);

    if (!repeat || options.instructionsMode === "FULL") {
      const blocks = options.colourEditing ? Instructions.expandedColourPasses(shown, item.multiplier) : shown;
      blocks.forEach((occurrence) => {
        const { index, lines: blockLines, multiplier } = occurrence;
        let firstLine: ProjectedLine | null = null;
        let row = 0;
        const instructionPass = options.colourEditing ? pass++ : undefined;
        for (const origin of blockLines) {
          if (abcMode === "HIDDEN" && (origin instanceof ChordProAbc || origin.abcSource)) continue;
          const line = projectSectionLine(origin, item, multiplier);
          line.instructedSectionIndex = i;
          const eligible = isInstructionColourLine(origin);
          const colour = eligible ? (colourPattern?.[row++] ?? textColour) : textColour;
          const projected: ProjectedLine = {
            line,
            origin,
            item,
            instructionIndex: i,
            role: "section",
            textColour: colour,
            instructionPass,
            occurrence,
            instructionColourRow: eligible && options.colourEditing ? colourRow++ : undefined,
          };
          firstLine ??= projected;
          lines.push(projected);
        }
        const key = base + index;
        if (!firstLine) hiddenSections.add(key);
        if (!firstLines.has(key)) firstLines.set(key, firstLine);
      });
      if (!shown.length && !firstLines.has(keys[0])) firstLines.set(keys[0], null);
      continue;
    }

    if (options.instructionsMode === "FIRST_LINE") {
      const first = keys.map((key) => firstLines.get(key)).find((projected) => !!projected);
      // Notation has no "first line" to preview; such a repeat gets the label row.
      if (first && !(first.line instanceof ChordProAbc)) {
        const line = firstLinePreview(first.line, item.multiplier);
        line.sourceLineNumber = -1; // to prevent from highlight via from/to
        line.instructedSectionIndex = i;
        lines.push({ line, origin: first.origin, item, instructionIndex: i, role: "ellipsis", textColour: first.textColour });
        continue;
      }
    }
    const line = genInstructionComment(document, item.value + (item.multiplier > 1 ? ` ${item.multiplier}x` : ""));
    line.instructedSectionIndex = i;
    lines.push({ line, origin: null, item, instructionIndex: i, role: "label" });
  }

  return { lines, instructed: true, groups, labels };
}

/**
 * True when an instructed sequence collapses a repeated section to a first-line
 * preview or a label row, which FULL would show in full; FULL then differs from it.
 */
export function hasCollapsedRepeats(sequence: DisplaySequence): boolean {
  return sequence.instructed && sequence.lines.some(({ role, item }) => (role === "ellipsis" || role === "label") && item?.multiplier != null);
}

/**
 * Resolves the readonly display sequence: the instructed projection when one
 * applies, otherwise raw document order with authored section-tag transpose
 * modifiers (e.g. `{soc: Chorus +2}`) applied so displayed chords reflect the
 * transpose without requiring the instructions feature.
 *
 * This is the single owner of that decision, and of how ABC blocks appear in it
 * ({@link AbcDisplayMode}).
 */
export function projectDisplaySequence(options: ProjectDisplaySequenceOptions): DisplaySequence {
  let document = options.document;
  const rawSequence = (): DisplaySequence => ({
    lines: document.lines.map((origin) => ({ line: origin, origin, item: null, role: "document" as const })),
    instructed: false,
  });

  if (!options.readOnly) return rawSequence();
  const abcMode = options.abcMode ?? "AUTO";

  let instructions = options.instructionsMode ? (options.instructions ?? null) : null;
  // Instruction indices are wire identities. Defaults must be bound against
  // the authored document before a view chooses notation or expanded lyrics.
  if (options.instructionsMode && !instructions) {
    const defaults = Instructions.defaultsFor(document);
    if (defaults) {
      instructions = new Instructions();
      instructions.parse(defaults, document);
    }
  }
  const expanded = instructions ? document.expandAbc() : null;
  // Deliberately rebinds the CALLER's instruction items in place: names that
  // only exist once abcjs has loaded become sections, while the editor keeps the
  // same item objects for highlighting and DOM reuse.
  if (instructions && expanded) instructions.resolveAbcSections(document, () => expanded);
  document = document.expandAbc((abc) => {
    if (abcMode === "CHORDS") return true;
    if (abcMode === "AUTO") return !!options.instructionsMode || !!abc.getSectionInfo().transpose;
    if (!instructions) return false;
    const converted = expanded?.lines.filter((line) => line.abcSource === abc) ?? abc.toChordPro();
    const names = new Set(converted.map((line) => line.getSectionInfo().instructionName().toLocaleLowerCase()));
    const parent = abc.getSectionInfo().instructionName().toLocaleLowerCase();
    return instructions.items.some((item) => {
      const name = (item.info?.instructionName() ?? item.value).toLocaleLowerCase();
      return name !== parent && names.has(name);
    });
  });
  const authoredColours = options.useTextColours ? options.document.textColours() : null;
  const instructionColours = showsInstructionColours(options);
  const finish = (sequence: DisplaySequence): DisplaySequence => {
    const expandedSequence = document === options.document ? sequence : { ...sequence, document };
    if (!authoredColours && !options.colourEditing) return expandedSequence;
    const plan = options.instructions;
    const rawColours = new Map<ChordProLine, string | undefined>();
    let defaultColour: string | undefined;
    if (
      authoredColours &&
      instructionColours &&
      plan &&
      (!sequence.instructed || plan.hasOnlyAnnotations) &&
      (plan.hasColourRanges || plan.items.some((item) => item.textColour))
    ) {
      const colours = plan.textColours();
      const occurrences = Instructions.itemOccurrences(document, plan.items);
      if (plan.hasOnlyAnnotations) defaultColour = colours.at(-1);
      for (let i = 0; i < occurrences.length; ++i) {
        for (const occurrence of occurrences[i] ?? []) {
          let colourIndex = 0;
          for (const origin of occurrence.lines) {
            if (!isInstructionColourLine(origin)) continue;
            const colour = plan.items[i].lineColours?.[colourIndex++] ?? colours[i];
            if (!rawColours.has(origin)) rawColours.set(origin, colour);
          }
        }
      }
    }
    const raw = !sequence.instructed || plan?.hasOnlyAnnotations;
    let rawIndex = 0;
    return {
      ...expandedSequence,
      lines: sequence.lines.map((entry) => {
        const origin = entry.origin;
        if (!origin || entry.line.isComment || entry.line.isInstrumental) return entry;
        const row = raw && entry.role === "document" && isInstructionColourLine(origin) ? rawIndex++ : undefined;
        const authored = authoredColours?.get(origin) ?? (origin.abcSource && authoredColours?.get(origin.abcSource));
        const rawRangeColour = row !== undefined && authoredColours && instructionColours ? plan?.rawLineColour(row) : undefined;
        const override =
          origin.textColourTarget === "tab" ? undefined : (entry.textColour ?? rawRangeColour ?? rawColours.get(origin) ?? defaultColour);
        const textColour = override ?? authored;
        const instructionColourRow = options.colourEditing ? (entry.instructionColourRow ?? row) : undefined;
        return textColour || instructionColourRow !== undefined ? { ...entry, textColour, instructionColourRow } : entry;
      }),
    };
  };

  let transitionComments: DisplaySequence | undefined;
  if (options.instructionsMode) {
    if (!instructions) {
      // With no explicit instructions bound, fall back to the song's built-in
      // defaults (comments + section list) so `{c: …}` directive comments are
      // still honored without the playlist carrying an instructions string.
      const defaultStr = Instructions.defaultsFor(document);
      if (defaultStr) {
        instructions = new Instructions();
        instructions.parse(defaultStr, document);
      }
    }
    if (instructions) {
      const sequence = projectInstructedSequence({ ...options, document }, instructions, abcMode);
      if (!instructions.hasOnlyAnnotations && !(options.colourEditing && !instructions.items.some((item) => item.multiplier != null)))
        return finish(sequence);
      // Adding an annotation to an unsectioned song must keep its raw rows.
      transitionComments = sequence;
    }
  }

  let mutated = false;
  const lines: ProjectedLine[] = [];
  const abcExpansion = lazyAbcExpansion(options.document);
  for (const origin of document.lines) {
    const abc = origin instanceof ChordProAbc;
    if (abc && abcMode === "HIDDEN") {
      mutated = true;
      continue;
    }
    if (origin.isComment && options.commentDisplay === "HIDE") {
      mutated = true;
      continue;
    }
    const preview =
      options.commentDisplay === "PREVIEW" && origin.isComment ? sectionReferencePreview(document, options.document, origin, abcExpansion) : null;
    if (preview) {
      lines.push(preview);
      mutated = true;
      continue;
    }
    const transpose = origin.getSectionInfo().transpose;
    if (!transpose && !(abc && abcMode === "CHORDS")) {
      lines.push({ line: origin, origin, item: null, role: "document" });
      continue;
    }
    const line = cloneForProjection(origin);
    if (transpose) line.transpose(transpose);
    labelAbcClone(line);
    mutated = true;
    lines.push({ line, origin, item: null, role: "document" });
  }
  if (transitionComments?.lines.length) {
    const before = transitionComments.lines.filter(({ item }) => parseTransitionInstruction(item?.value ?? "")?.placement === "next");
    const after = transitionComments.lines.filter(({ item }) => parseTransitionInstruction(item?.value ?? "")?.placement === "previous");
    return finish({ ...transitionComments, lines: [...before, ...lines, ...after] });
  }
  return finish(mutated ? { lines, instructed: false } : rawSequence());
}

export interface BuildDisplayPlanOptions {
  readonly document: ChordProDocument;
  readonly identities: DisplayIdentityRegistry;
  readonly system: ChordSystem;
  readonly display: ChordProDisplayProperties;
  readonly darkBackground?: boolean;
  readonly directives: ChordProDirectiveStyles;
  readonly chordFormat: number;
  readonly showTitle: boolean;
  readonly showMeta: boolean;
  readonly showTags: boolean;
  readonly abbreviateTags: boolean;
  /** Section labels above their rows instead of in a lane; see `DisplayPlan.tagPlacement`. */
  readonly inlineTags?: boolean;
  /** Section labels on a chip; see `DisplayPlan.tagChips`. */
  readonly tagChips?: boolean;
  /** Key, time, tempo and capo placement (default `stacked`); honoured only read-only and outside Compare. */
  readonly musicMeta?: MusicMetaPlacement;
  /**
   * Where the metadata goes under the title (`DisplayPlan.metaLayout`); honoured
   * only read-only and outside Compare. Absent: one row each, as the styles say,
   * unless `musicMeta` is "corner", which needs the `stacked` placement at least.
   */
  readonly metaLayout?: MetaLayoutOptions;
  readonly readOnly: boolean;
  /** Enables explicit before/after coordinates for the Compare middle pane. */
  readonly differential?: boolean;
  readonly instructionsMode?: DisplayInstructionsMode;
  readonly instructions?: Instructions | null;
  readonly instructionsPane?: InstructionsPane;
  /** Only consulted when no pre-resolved `sequence` is supplied. */
  readonly abcMode?: AbcDisplayMode;
  /** Pre-resolved sequence. Supplied by the controller so the projection is computed once. */
  readonly sequence?: DisplaySequence;
  readonly keyAnalysis?: DocumentKeyAnalysis;
  /** The key estimate of the `musicMeta` corner, which shows a key even where `keyAnalysis` is off; falls back to `keyAnalysis`. */
  readonly musicMetaKeyAnalysis?: DocumentKeyAnalysis;
  readonly localize?: (key: string) => string;
  readonly language?: string;
}

function safeNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function alignment(value: string | undefined): "left" | "center" | "right" {
  return value === "center" || value === "right" ? value : "left";
}

function abbreviate(full: string) {
  let result = "";
  const multiplier = full.match(/(.*)[ \t]+([0-9]+)[xX*]$/);
  const parts = (multiplier ? multiplier[1] : full).split(" ");
  for (const part of parts) if (part.trim()) result += part.trim().slice(0, 1);
  if (multiplier) result += ` ${multiplier[2]}x`;
  return result;
}

function resolveLineStyle(line: ChordProLine, display: ChordProDisplayProperties, directives: ChordProDirectiveStyles): ResolvedLineVisualStyle {
  let font = display.lyricsFont;
  let color = display.lyricsTextColor;
  let indent = 0;
  let align: "left" | "center" | "right" = "left";
  line.styles.forEach((_value, name) => {
    const style = directives[name];
    if (!style) return;
    if (style.font) font = style.font;
    if (style.fg) color = style.fg;
    indent += safeNumber(style.indent);
    if (style.align) align = alignment(style.align);
  }, true);
  const commentType = line.getCommentType();
  if (commentType) {
    color = display.commentFg;
    if (commentType === "italic" && !/^italic\b/i.test(font)) font = `italic ${font}`;
  }
  return { font, color, indent, align };
}

function formatMetaKey(system: ChordSystem, value: string, keyIsAuto: boolean) {
  const key = system.getKey(value);
  let text = value.replace(/[#b]/g, (part) => (part === "#" ? UnicodeSymbol.sharp : UnicodeSymbol.flat));
  if (key?.signature) {
    const sign = key.signature > 0 ? UnicodeSymbol.sharp : UnicodeSymbol.flat;
    const count = Math.abs(key.signature) < 2 ? "" : String(Math.abs(key.signature));
    text += ` ${UnicodeSymbol.musicScore}${count}${sign}`;
  }
  if (keyIsAuto) text += ` ${UnicodeSymbol.robot}`;
  return text;
}

/** A bare corner value: the key as the key row shows it, a plain tempo as "♩=N", the capo with its short label. */
function musicMetaPart(options: BuildDisplayPlanOptions, name: string): DisplayMetaPart | null {
  const style = options.directives[name];
  const inferredKey = name === "key" && !options.document.key ? (options.musicMetaKeyAnalysis ?? options.keyAnalysis)?.key : null;
  let text = inferredKey || (options.document.getMeta(name) ?? "").trim();
  if (!text) return null;
  if (name === "key") text = formatMetaKey(options.system, text, !!inferredKey);
  else if (name === "tempo" && /^\d+(\.\d+)?$/.test(text)) text = `♩=${text}`;
  else if (name === "capo") {
    if (/^0*$/.test(text)) return null;
    text = `${style?.prefix || "Capo"}\u00a0${text}`;
  }
  return {
    name,
    text,
    textUnits: differentialTextUnits(text),
    font: style?.font || options.display.lyricsFont,
    color: style?.fg || options.display.lyricsTextColor,
  };
}

/** The corner row of `MusicMetaPlacement` "corner", or null when the song has none of its values. */
function musicMetaCorner(options: BuildDisplayPlanOptions): DisplayMeta | null {
  const parts = MUSIC_META_NAMES.map((name) => musicMetaPart(options, name)).filter((part): part is DisplayMetaPart => !!part);
  if (!parts.length) return null;
  const height = Math.max(...parts.map((part) => options.directives[part.name]?.height || 0), 14);
  const text = parts.map((part) => part.text).join("  ");
  return {
    id: `${options.identities.documentId}:meta:music`,
    name: "music",
    text,
    textUnits: differentialTextUnits(text),
    font: parts[0].font,
    color: parts[0].color,
    height,
    indent: 0,
    align: "right",
    parts,
    side: "right",
    pinned: true,
  };
}

/** The value of a meta row: its label in front unless `hideLabels` drops it (a copyright then keeps a "©"). */
function metaRowText(name: string, value: string | DifferentialText, prefix: string | undefined, hideLabels: boolean) {
  const units = differentialTextUnits(value);
  if (!prefix) return { textUnits: units };
  if (hideLabels && LABEL_OPTIONAL_META_NAMES.includes(name)) {
    const flat = typeof value === "string" ? value : value.flatten();
    const mark = name === "copyright" && !/©|\(c\)/i.test(flat) ? "©\u00a0" : "";
    return { textUnits: mark ? prefixDifferentialTextUnits(mark, units) : units, label: prefix };
  }
  return { textUnits: prefixDifferentialTextUnits(`${prefix}:\u00a0`, units) };
}

/** The meta layout a plan gets: only plain read-only views place the metadata; a corner block needs it. */
function effectiveMetaLayout(options: BuildDisplayPlanOptions): MetaLayoutOptions | undefined {
  if (!options.readOnly || options.differential) return undefined;
  return options.metaLayout ?? (options.musicMeta === "corner" ? { mode: "stacked" } : undefined);
}

function buildMeta(options: BuildDisplayPlanOptions): DisplayMeta[] {
  const result: DisplayMeta[] = [];
  const musicPlacement = options.readOnly && !options.differential ? (options.musicMeta ?? "stacked") : "stacked";
  const layout = effectiveMetaLayout(options);
  const hideLabels = !!layout?.hideLabels;
  for (const [name, style] of Object.entries(options.directives)) {
    if (musicPlacement !== "stacked" && MUSIC_META_NAMES.includes(name)) continue;
    const inferredKey = name === "key" && !options.differential && !options.document.key ? options.keyAnalysis?.key : null;
    if (
      name.startsWith("start_of_") ||
      !style ||
      style.hidden ||
      !style.height ||
      (!inferredKey && !options.document.hasMeta(name) && !(options.differential && options.document.hasMeta(name, false)))
    )
      continue;
    if (name === "title" ? !options.showTitle : !options.showMeta) continue;
    let value: string | DifferentialText = options.differential ? options.document.differentialMeta(name) : options.document.getMeta(name);
    if (name === "key" && typeof value === "string") value = formatMetaKey(options.system, inferredKey || value, !!inferredKey);
    const { textUnits, label } = metaRowText(name, value, style.prefix, hideLabels);
    result.push({
      id: `${options.identities.documentId}:meta:${name}`,
      name,
      text: flattenDifferentialUnits(textUnits),
      textUnits,
      font: style.font || options.display.lyricsFont,
      color: style.fg || options.display.lyricsTextColor,
      height: style.height,
      indent: safeNumber(style.indent),
      align: alignment(style.align),
      ...(layout ? { side: RIGHT_SIDE_META_NAMES.includes(name) ? ("right" as const) : ("left" as const) } : {}),
      ...(label ? { label } : {}),
      ...(layout?.mode === "single" ? { priority: singleRowPriority(name) } : {}),
    });
  }
  if (!layout) return result;
  // Placed metadata reads title, subtitle, then the rest; the corner block is placed by the layout.
  const order = (entry: DisplayMeta) => (entry.name === "title" ? 0 : entry.name === "subtitle" ? 1 : 2);
  result.sort((a, b) => order(a) - order(b));
  const corner = musicPlacement === "corner" ? musicMetaCorner(options) : null;
  if (corner) result.splice(result.findIndex((entry) => entry.name === "title") + 1, 0, corner);
  return result;
}

function tagForLine(line: ChordProLine, options: BuildDisplayPlanOptions, sectionLabels: readonly string[] | undefined, previousIdentity: string) {
  // ABC blocks never show a section label; they carry their own R: header.
  if (line instanceof ChordProAbc) return null;
  const info = line.getTagInfo(!!options.differential);
  if (!info.name) return null;
  let sourceText: string | DifferentialText = info.tag;
  let text = typeof sourceText === "string" ? sourceText : sourceText.flatten();
  let identity = text;

  // Grid sections often use `{start_of_grid}` without an explicit label. Prefer
  // the instruction label for the section, then a localized fallback, so the
  // section still appears in the tag column.
  if (info.name === "start_of_grid" && !text.trim()) {
    const instructedLabel = line.instructedSectionIndex != null ? (sectionLabels?.[line.instructedSectionIndex] ?? "").trim() : "";
    text = instructedLabel || options.localize?.("Grid") || "Grid";
    sourceText = text;
    identity = text;
  }

  // In readonly rendering the transpose modifier is hidden from the label (the
  // transpose is already reflected in the displayed chords) while multiplier
  // overrides stay visible. The identity keeps the transpose so a same-section
  // repeat at a different transpose still emits a fresh header.
  if (options.readOnly) {
    const section = line.getSectionInfo();
    const effectiveTranspose = line.transposeOverride ?? section.transpose;
    if (effectiveTranspose != null) {
      const stripped = readonlySectionLabel(line);
      text = stripped;
      sourceText = text;
      identity = `${stripped}@${effectiveTranspose}`;
    }
  }

  if (options.abbreviateTags) {
    text = abbreviate(text);
    sourceText = text;
  }
  return {
    name: info.name,
    text,
    textUnits: differentialTextUnits(sourceText),
    identity,
    visible: !!text && identity !== previousIdentity,
  } satisfies DisplayTag;
}

function occurrenceId(
  logicalLineId: string,
  instructionItemId: string,
  instructionGroupId: string,
  repeatOrdinal: number,
  differential?: { readonly before?: string; readonly after?: string }
) {
  const differentialKey = differential ? `|before:${differential.before ?? "none"}|after:${differential.after ?? "none"}` : "";
  return `${logicalLineId}${differentialKey}|instruction:${instructionItemId}|group:${instructionGroupId}|repeat:${repeatOrdinal}`;
}

function instructionsAdapterForLine(line: ChordProLine, pane: InstructionsPane | undefined): InstructionsOccurrenceAdapter | null {
  if (!pane) return null;
  const info = line.getTagInfo();
  const section = (typeof info.tag === "string" ? info.tag : info.tag.flatten()) || line.abcSource?.getSectionInfo().normalizedInstructionName();
  if (!section) return null;
  return { pane, section, dragTagName: section };
}

function buildGridRuns(id: string, line: ChordProLine, options: BuildDisplayPlanOptions, actualKey: string): DisplayGridRun[] {
  const runs: DisplayGridRun[] = [];
  let sourceOffset = 0;
  const duplicates = new Map<string, number>();
  const pushText = (text: string) => {
    if (!text) return;
    const start = sourceOffset;
    sourceOffset += text.length;
    runs.push({ kind: "text", id: `${id}|grid:text:${start}-${sourceOffset}`, text, sourceStart: start, sourceEnd: sourceOffset });
  };
  options.system.findAllChords(line.lyrics, (chordText, prefix, suffix) => {
    pushText(prefix);
    const start = sourceOffset;
    sourceOffset += chordText.length;
    const spanKey = `${start}:${sourceOffset}`;
    const duplicateOrdinal = duplicates.get(spanKey) ?? 0;
    duplicates.set(spanKey, duplicateOrdinal + 1);
    const chord = new ChordProChordBase(options.system, chordText);
    runs.push({
      kind: "chord",
      id: `${id}|grid:chord:${start}-${sourceOffset}:${duplicateOrdinal}`,
      text: chordText,
      sourceStart: start,
      sourceEnd: sourceOffset,
      duplicateOrdinal,
      visual: buildChordVisualModel({
        chord,
        chordDetails: options.system.getChordDetails(chord, (options.chordFormat & CHORDFORMAT_SIMPLIFIED) === CHORDFORMAT_SIMPLIFIED),
        system: options.system,
        chordFormat: options.chordFormat,
        readOnly: true,
        actualKey,
      }),
    });
    pushText(suffix);
  });
  if (runs.length === 0) pushText(line.lyrics);
  return runs;
}

/**
 * Builds the readonly display plan for the raw or instructed sequence. No DOM is
 * read or written.
 *
 * Identity rule: projected rows render a clone, but every identity is resolved
 * from the persistent document object the clone came from, which the registry
 * indexed before any projection existed. Clone identity is never a key.
 */
export function buildDisplayPlan(options: BuildDisplayPlanOptions): DisplayPlan {
  const sequence =
    options.sequence ??
    projectDisplaySequence({
      document: options.document,
      readOnly: options.readOnly,
      instructionsMode: options.instructionsMode ?? "",
      instructions: options.instructions,
      abcMode: options.abcMode,
    });
  const document = sequence.document ?? options.document;
  options.identities.ensureDocument(document);
  const identities = options.identities;
  const occurrences: DisplayOccurrence[] = [];
  let previousTagIdentity = "";
  let previousInstructionPass: number | undefined;
  const noChords = (options.chordFormat & CHORDFORMAT_NOCHORDS) === CHORDFORMAT_NOCHORDS;
  const noSectionDuplicates = (options.chordFormat & CHORDFORMAT_NOSECTIONDUP) === CHORDFORMAT_NOSECTIONDUP;
  const repeatOrdinals = new Map<string, number>();
  // Editing marks misplaced section references (see `Instructions.isMisplacedReference`).
  // This runs on every editing frame, so it skips the ABC expansion (whose cache
  // check serializes the song): a reference to a notation part goes unmarked.
  const marksMisplaced = !options.readOnly && !options.differential;
  const withoutAbcExpansion = () => document;
  const itemByInstructionIndex = new Map<number, InstructionItem>();
  for (const entry of sequence.lines)
    if (entry.instructionIndex != null && entry.item) itemByInstructionIndex.set(entry.instructionIndex, entry.item);

  for (const projected of sequence.lines) {
    const line = projected.line;
    if (noChords && line.isInstrumental) continue;
    const displayOrdinal = occurrences.length;
    const kind: DisplayLineKind = line instanceof ChordProAbc ? "abc" : line.isComment ? "comment" : line.isGrid ? "grid" : "lyrics";
    const sourceText: string | DifferentialText =
      kind === "abc" ? (line as ChordProAbc).getAbc() : options.differential ? line.lyricsData : line.lyrics;
    const textUnits = differentialTextUnits(sourceText);
    const text = flattenDifferentialUnits(textUnits);

    // Synthetic instruction rows have no source-line identity, so they are keyed
    // by instruction identity plus their semantic role. An ellipsis preview is
    // still a clone of a real section line, so its CHORDS keep resolving through
    // that persistent origin — only the row identity is synthetic.
    const synthetic = projected.role === "label" || projected.role === "ellipsis";
    const originLine = synthetic ? null : projected.origin;
    const chordOriginLine = projected.origin;
    const writtenKey =
      (chordOriginLine && options.keyAnalysis?.writtenKeyByLine.get(chordOriginLine)) || options.document.key || options.keyAnalysis?.key || "";
    // Projection transposes the chord pitches exactly once. Use its applied shift
    // only for enharmonic spelling; an inferred written lift is already in the chords.
    const shift =
      line.transposeOverride ?? (projected.role === "document" && line !== chordOriginLine ? chordOriginLine?.getSectionInfo().transpose : 0);
    const actualKey = options.keyAnalysis ? projectedKeyName(options.system, writtenKey, shift) : writtenKey;
    const originIdentity = originLine ? identities.line(originLine) : null;
    const logicalLineId = originIdentity?.id ?? identities.syntheticLineId(projected.role);
    const differentialLines = options.differential
      ? {
          before: textUnits.some((unit) => unit.beforeStart != null)
            ? `e${identities.epoch}:before:l${originIdentity?.sourceLineIndex ?? displayOrdinal}`
            : undefined,
          after: textUnits.some((unit) => unit.afterStart != null)
            ? `e${identities.epoch}:after:l${originIdentity?.sourceLineIndex ?? displayOrdinal}`
            : undefined,
        }
      : undefined;
    const instructionItemId = projected.item ? identities.instructionItem(projected.item) : "document";
    const groupIndex = projected.instructionIndex != null ? (sequence.groups?.[projected.instructionIndex] ?? projected.instructionIndex) : null;
    const groupItem = groupIndex != null ? itemByInstructionIndex.get(groupIndex) : null;
    const instructionGroupId = groupItem ? identities.instructionItem(groupItem) : instructionItemId;
    const repeatKey = `${logicalLineId}|${instructionItemId}`;
    const repeatOrdinal = repeatOrdinals.get(repeatKey) ?? 0;
    repeatOrdinals.set(repeatKey, repeatOrdinal + 1);
    const id = occurrenceId(logicalLineId, instructionItemId, instructionGroupId, repeatOrdinal, differentialLines);

    if (projected.instructionPass !== previousInstructionPass) previousTagIdentity = "";
    previousInstructionPass = projected.instructionPass;
    let tag: DisplayTag | null = noChords ? null : tagForLine(line, options, sequence.labels, previousTagIdentity);
    // A reference always shows its label, and its own identity makes the
    // section after it show its label again too.
    if (!noChords && projected.reference != null) {
      const text = options.abbreviateTags ? abbreviate(projected.reference) : projected.reference;
      tag = { name: tag?.name ?? "", text, textUnits: differentialTextUnits(text), identity: `reference:${id}`, visible: !!text, reference: true };
    }
    if (tag?.text && tag.identity) previousTagIdentity = tag.identity;
    const duplicateSection = noSectionDuplicates && !!document.sectionInfo.get(line.getTagInfo().key)?.duplicate;
    const suppressChords = noChords || duplicateSection;
    // A transition comment's chords are formatted like the song's, as inline chord runs.
    const chordRuns = kind === "grid" || (kind === "comment" && !noChords && !options.differential && !!projectedTransition(projected));
    const chords = suppressChords
      ? []
      : line.chords.map((chord, chordIndex) => {
          // `copyLineData` clones chords positionally, so index `chordIndex` in a
          // projection always corresponds to the same index on the origin line.
          // Identity therefore comes from the origin chord, never from the clone.
          const identitySource = chordOriginLine ? (chordOriginLine.chords[chordIndex] ?? chord) : chord;
          const origin = identities.chord(identitySource);
          const beforeStart = options.differential ? (chord.added === true ? undefined : chord.prevPos) : chord.pos;
          const afterStart = options.differential ? (chord.added === false ? undefined : chord.pos) : chord.pos;
          const anchorSide = afterStart != null ? "after" : "before";
          const anchorOffset = afterStart ?? beforeStart ?? chord.pos;
          const change = chord.moved ? "moved" : chord.added === true ? "added" : chord.added === false ? "removed" : "equal";
          return {
            id: `${id}|${origin.id}`,
            origin,
            source: chord,
            anchor: differentialCoordinateToSource(textUnits, anchorSide, anchorOffset),
            ...(chord.moved && beforeStart != null ? { previousAnchor: differentialCoordinateToSource(textUnits, "before", beforeStart) } : {}),
            ...(beforeStart != null ? { beforeStart, beforeEnd: beforeStart } : {}),
            ...(afterStart != null ? { afterStart, afterEnd: afterStart } : {}),
            change,
            visual: buildChordVisualModel({
              chord,
              chordDetails: options.system.getChordDetails(chord, (options.chordFormat & CHORDFORMAT_SIMPLIFIED) === CHORDFORMAT_SIMPLIFIED),
              system: options.system,
              chordFormat: options.chordFormat,
              readOnly: true,
              actualKey,
            }),
          } satisfies DisplayChord;
        });
    occurrences.push({
      id,
      logicalLineId,
      ...(differentialLines?.before ? { beforeLogicalLineId: differentialLines.before } : {}),
      ...(differentialLines?.after ? { afterLogicalLineId: differentialLines.after } : {}),
      instructionItemId,
      instructionGroupId,
      repeatOrdinal,
      role: projected.role,
      displayOrdinal,
      sourceLineIndex: originIdentity?.sourceLineIndex ?? -1,
      source: line,
      origin: projected.origin,
      instructedSectionIndex: line.instructedSectionIndex,
      kind,
      key: actualKey || undefined,
      style: {
        ...resolveLineStyle(line, options.display, options.directives),
        ...(projected.textColour && kind === "lyrics"
          ? {
              color:
                readableTextColour(projected.textColour, options.display.backgroundColor, options.darkBackground) ?? options.display.lyricsTextColor,
            }
          : {}),
      },
      tag,
      text,
      textUnits,
      commentType: line.getCommentType(),
      ...(marksMisplaced && kind === "comment" && Instructions.isMisplacedReference(line, document, withoutAbcExpansion)
        ? { misplacedReference: true }
        : {}),
      chords,
      gridRuns: chordRuns ? buildGridRuns(id, line, options, actualKey) : [],
      suppressChords,
      instructionColourRow: projected.instructionColourRow,
      instructionPass: projected.instructionPass,
      instructionsAdapter: (() => {
        const adapter = instructionsAdapterForLine(line, options.instructionsPane);
        return adapter && projected.instructionPass !== undefined
          ? { ...adapter, section: `${adapter.section}:${projected.instructionPass}` }
          : adapter;
      })(),
    });
  }

  const metaLayout = effectiveMetaLayout(options);
  return {
    epoch: identities.epoch,
    documentId: identities.documentId,
    meta: buildMeta(options),
    ...(metaLayout ? { metaLayout } : {}),
    occurrences,
    display: options.display,
    chordFormat: options.chordFormat,
    noteSystemCode: options.system.systemCode,
    key: options.document.key || options.keyAnalysis?.key || undefined,
    showTags: options.showTags,
    ...(options.inlineTags ? { tagPlacement: "inline" as const } : {}),
    ...(options.tagChips ? { tagChips: true as const } : {}),
    instructionsPane: options.instructionsPane ?? null,
    sectionGroups: sequence.groups,
    sectionLabels: sequence.labels,
    ...(options.language ? { language: options.language } : {}),
  };
}
