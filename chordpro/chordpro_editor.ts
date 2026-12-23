import { ChordProDocument, ChordProChord, ChordProChordBase, ChordProLine, ChordSystem, ChordProProperties, ChordProAbc } from "./chordpro_base";
import {
  ChordProDirectiveStyles,
  ChordProDisplayProperties,
  ChordProStylesSettings,
  cloneDirectiveStyles,
  cloneDisplayProperties,
  createDefaultChordProStylesSettings,
  DEFAULT_INLINE_TAG_SPACE_BEFORE,
  defaultDisplayProperties,
  defaultStyles,
  normalizeChordProStyles,
} from "./chordpro_styles";
import { getKeyCodeString } from "./keycodes";
import { subscribeHyphenation } from "../common/hyphenation/syllables";
import { ChordSelector } from "./chord_selector";
import { Instrument, playChord } from "./midi";
import { parseTransitionInstruction } from "./transition-instruction";
import { bindInstructionsColourRail } from "./instructions-colour-rail";
import {
  ownPicture,
  pictureFor,
  withPicture,
  type InstructionPictureHost,
  type InstructionPictureTarget,
  type PlannedPicture,
} from "./instruction-pictures";
import type { AbcWysiwygEditor } from "./abc_editor";
import type { NoteTimingEvent, SynthOptions, TimingCallbacks, TuneObject, TuneObjectArray } from "abcjs";
import { abcjs, isAbcjsLoaded, loadAbcjs } from "./abcjs-lazy";
import { trackAbcPlayback } from "./abc-playback-registry";
import { abcEventAt, abcScorePoint, abcStartMilliseconds } from "./abc-playback-position";
import { lineAbcRange, matchesAbcRange } from "./abc-range";
import { sameAbcRange } from "../common/abc-range";
import { readPersistedTextColourContrast } from "../common/text-colour-contrast";
import type { AbcRange, SectionRepeatCount as SharedSectionRepeatCount } from "../common/pp-types";
import { abcHeaderDefaults, resolveAbcOptions, scoreOptionValues } from "./abc-options";
import { createDivElement, DifferentialText, DiffTextPreProcessor, VersionedMap, virtualKeyboard } from "../common/utils";
import * as clipboard from "./clipboard";
import { convertChordProNotation, type ChordNotationIssue } from "./chord-system-conversion";
import { ChordDetails } from "./note_system";
import { analyzeDocumentKeys, type DocumentKeyAnalysis } from "./key-analysis";
import { Settings } from "../common/settings";
import { NoteHitBox, Point, Rectangle } from "./ui_base";
import { ChordBoxType, ChordDrawer, CHORDFORMAT_INKEY, CHORDFORMAT_SUBSCRIPT } from "./chord_drawer";
import { CHORDFORMAT_ROMAN_MASK } from "./render/chord-visual";
import {
  hasCollapsedRepeats,
  projectDisplaySequence,
  shownTransitionLabel,
  transitionAnchorKey,
  type AbcDisplayMode,
  type CommentDisplayMode,
  type DisplaySequence,
  type MusicMetaPlacement,
} from "./render/display-plan";
import { buildChordVisualModel } from "./render/chord-visual";
import { collectChordDiagramLabels } from "./render/diagram-chords";
import { safeMetaAlignment } from "./layout/meta-alignment";
import type { ColumnBreak } from "./layout/column-split";
import type { MetaLayoutOptions } from "./layout/meta-layout";
import {
  hitTestChord,
  hitTestDiagram,
  hitTestGridChord,
  hitTestOccurrence,
  isInStripZone,
  hitTestTag,
  isTagColumnPoint,
  normalizeClientPoint,
  resolveChordDropTarget,
  resolveLineCaretHit,
  resolveSectionReferenceDrop,
  type ChordDropTarget,
  type GridChordGeometry,
} from "./render/dom-interaction";
import {
  DomSongRenderer,
  LayoutSnapshotCoordinator,
  type DomChordStripInput,
  type DomDiagramInput,
  type DomEditingInput,
  type DomMetaInputHost,
  type DomSongRendererInput,
  type InvalidationCategory,
  type LayoutListener,
  type LayoutProbe,
  type LayoutSnapshot,
  type ChordDragOutcome,
} from "./render/dom-song-renderer";

export {
  CHORDFORMAT_LCMOLL,
  CHORDFORMAT_NOMMOL,
  CHORDFORMAT_SUBSCRIPT,
  CHORDFORMAT_BB,
  CHORDFORMAT_SIMPLIFIED,
  CHORDFORMAT_NOSECTIONDUP,
  CHORDFORMAT_NOCHORDS,
  CHORDFORMAT_INKEY,
} from "./chord_drawer";

type MidiPlaybackState = { stop: () => void; playing: boolean; currentTime: number; endTime: number };

function ensureAbcMidiPlaybackStyles() {
  const styleId = "pp-abc-midi-playback-style";
  let style = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = styleId;
    document.head.appendChild(style);
  }
  style.textContent = `
    .pp-abc-midi-current {
      fill: rgb(224, 57, 57) !important;
      stroke: rgb(224, 57, 57) !important;
      filter: drop-shadow(0 0 1.5px rgba(80, 220, 255, 0.85));
    }
  `;
}

const static_ChordProEditor_diacritics = [
  { char: "A", base: /[\u00c0-\u00c6]/g },
  { char: "a", base: /[\u00e0-\u00e6]/g },
  { char: "E", base: /[\u00c8-\u00cb]/g },
  { char: "e", base: /[\u00e8-\u00eb]/g },
  { char: "I", base: /[\u00cc-\u00cf]/g },
  { char: "i", base: /[\u00ec-\u00ef]/g },
  { char: "O", base: /[\u00d2-\u00d8]/g },
  { char: "o", base: /[\u00f2-\u00f8]/g },
  { char: "U", base: /[\u00d9-\u00dc]/g },
  { char: "u", base: /[\u00f9-\u00fc]/g },
  { char: "N", base: /[\u00d1]/g },
  { char: "n", base: /[\u00f1]/g },
  { char: "C", base: /[\u00c7]/g },
  { char: "c", base: /[\u00e7]/g },
];

function remove_diacritics(str: string) {
  static_ChordProEditor_diacritics.forEach((letter) => {
    str = str.replace(letter.base, letter.char);
  });
  return str;
}

function is_word_boundary_char(ch: string) {
  return !/\b/gi.exec(remove_diacritics(ch));
}

/** Left or Right without a modifier: it ends a selection instead of moving past it. */
function isPlainHorizontalArrow(e: KeyboardEvent, code: string) {
  return (code === "LEFT" || code === "RIGHT") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/**
 * The transposition shortcut: Alt+Up/Down, or Shift with the numeric keypad's
 * + and -. A typed + never transposes, since some layouts need Shift for it.
 */
function transposeShortcutStep(e: KeyboardEvent, code: string) {
  if (e.ctrlKey || e.metaKey) return 0;
  if (e.altKey && !e.shiftKey && (code === "UP" || code === "DOWN")) return code === "UP" ? 1 : -1;
  if (e.shiftKey && !e.altKey && (e.code === "NumpadAdd" || e.code === "NumpadSubtract")) return e.code === "NumpadAdd" ? 1 : -1;
  return 0;
}

/** The abcjs playback classes; injectable so tests can drive the async start. */
export type AbcPlaybackEngine = {
  CreateSynth: typeof import("abcjs").synth.CreateSynth;
  TimingCallbacks: typeof import("abcjs").TimingCallbacks;
};

export interface AbcPlaybackOptions {
  onError?: (error?: unknown) => void;
  /**
   * The tune object on screen, or a function returning the CURRENT one:
   * re-rendering the score (a window resize, or the zoom view showing it as
   * lyrics in between) replaces its SVG, and the marker then follows the new
   * rendering while the audio plays on.
   */
  visual?: TuneObject | (() => TuneObject | undefined);
  /** Chooses the starting position (ms) from the score's note timings; the whole score plays without it. */
  startAt?: (timings: readonly NoteTimingEvent[]) => number;
  /**
   * Subscribes to the host's re-renders and returns the unsubscribe call. Each
   * one moves the marker to the current tune at once, not only at the next note.
   */
  watchScore?: (listener: () => void) => () => void;
  engine?: AbcPlaybackEngine;
}

/** Plays an ABC score and marks the notes being played. */
export function playAbcWithSynth(abcSource: string, options: SynthOptions, playback: AbcPlaybackOptions = {}): MidiPlaybackState {
  const { onError, visual: playbackVisual, startAt, watchScore, engine } = playback;
  const state: MidiPlaybackState = {
    stop: () => {
      // Replaced after synth initialization.
    },
    playing: false,
    currentTime: 0,
    endTime: 0,
  };

  if (!isAbcjsLoaded()) {
    // abcjs chunk not loaded yet: kick off the load and return inert playback
    // state. The triggering ABC must already be rendered for the user to start
    // playback, so this path is effectively unreachable in practice.
    void loadAbcjs();
    return state;
  }

  ensureAbcMidiPlaybackStyles();

  let progressTimer: ReturnType<typeof setInterval> | null = null;
  let timingCallbacks: TimingCallbacks | null = null;
  let activeElements: Element[] = [];
  let startTime = 0;
  let unwatchScore: (() => void) | null = null;
  const stopTimer = () => {
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
    unwatchScore?.();
    unwatchScore = null;
  };

  const clearPlaybackMarker = () => {
    for (const el of activeElements) el.classList.remove("pp-abc-midi-current");
    activeElements = [];
  };

  const applyPlaybackMarker = (event: NoteTimingEvent | null) => {
    clearPlaybackMarker();
    if (!event) return;

    for (const group of event.elements ?? []) {
      for (const el of group ?? []) {
        if (el instanceof Element && el.classList) {
          el.classList.add("pp-abc-midi-current");
          activeElements.push(el);
        }
      }
    }
  };

  const cleanupContainer = (container: HTMLDivElement) => {
    if (container.parentElement) container.parentElement.removeChild(container);
  };

  // init() and prime() are asynchronous: a stop (double-click, view switch)
  // that arrives before they settle must also cancel the pending start.
  let stopped = false;
  const resolveVisual = typeof playbackVisual === "function" ? playbackVisual : undefined;

  try {
    let visualObj: TuneObject | undefined = typeof playbackVisual === "function" ? playbackVisual() : playbackVisual;
    if (!visualObj) {
      const renderContainer = document.createElement("div");
      renderContainer.style.display = "none";
      document.body.appendChild(renderContainer);

      const rendered = abcjs().renderAbc(renderContainer, abcSource, {
        add_classes: true,
        responsive: "resize",
      }) as TuneObjectArray;

      cleanupContainer(renderContainer);
      visualObj = rendered?.[0];
    }

    if (!visualObj) {
      throw new Error("Could not render ABC for synth playback.");
    }

    const { CreateSynth, TimingCallbacks } = engine ?? { CreateSynth: abcjs().synth.CreateSynth, TimingCallbacks: abcjs().TimingCallbacks };
    const audioSeconds = () => Math.max(0, (performance.now() - startTime) / 1000);

    // Starts a note animation at `seconds` of the audio. Seeking makes abcjs
    // announce the NEXT note, so the one sounding now is marked explicitly.
    const startAnimation = (timing: TimingCallbacks, seconds: number) => {
      if (seconds <= 0) {
        timing.start();
        return;
      }
      timing.start(seconds, "seconds");
      const sounding = abcEventAt(timing.noteTimings ?? [], seconds * 1000 + 1);
      if (sounding) applyPlaybackMarker(sounding);
    };

    // Moves the animation to the current tune object at the audio's position.
    // A tune that cannot be animated leaves the running animation untouched.
    const retarget = (current: TuneObject) => {
      try {
        const next = new TimingCallbacks(current, timingOptions);
        // Not engraved: no timings, and abcjs would throw while seeking in them.
        if (next.noteTimings?.length === 0) return;
        timingCallbacks?.stop();
        clearPlaybackMarker();
        visualObj = current;
        timingCallbacks = next;
        startAnimation(next, audioSeconds());
      } catch (error) {
        console.warn("ABC playback marker could not follow the re-rendered score", error);
      }
    };

    // A re-render of the host (e.g. a window resize) replaces the tune object.
    const followScore = () => {
      if (stopped || !state.playing || !resolveVisual) return;
      const current = resolveVisual();
      if (current && current !== visualObj) retarget(current);
    };

    // Fallback for hosts that do not report re-renders: detached marker targets
    // mean the score was re-rendered. Deferred, because the timing loop is still
    // iterating the old event list.
    let retargeting = false;
    const followRenderedScore = (event: NoteTimingEvent) => {
      if (retargeting || !resolveVisual) return false;
      const elements = (event.elements ?? []).flat();
      if (!elements.length || elements.some((el) => (el as Element | undefined)?.isConnected !== false)) return false;
      const current = resolveVisual();
      if (!current || current === visualObj) return false;
      retargeting = true;
      setTimeout(() => {
        retargeting = false;
        if (stopped || !state.playing || current === visualObj) return;
        retarget(current);
      }, 0);
      return true;
    };
    const timingOptions = {
      ...(options.qpm ? { qpm: options.qpm } : !visualObj.metaText?.tempo && options.defaultQpm ? { qpm: options.defaultQpm } : {}),
      eventCallback: (event: NoteTimingEvent | null) => {
        if (!event || !followRenderedScore(event)) applyPlaybackMarker(event);
        return undefined;
      },
    };
    timingCallbacks = new TimingCallbacks(visualObj, timingOptions);
    const startMilliseconds = startAt ? startAt(timingCallbacks.noteTimings ?? []) : 0;

    const midiBuffer = new CreateSynth();
    const untrack = trackAbcPlayback(() => state.stop());

    state.stop = () => {
      stopped = true;
      untrack();
      stopTimer();
      timingCallbacks?.stop();
      clearPlaybackMarker();
      try {
        midiBuffer.stop();
      } catch {
        // Ignore stop errors during teardown.
      }
      state.playing = false;
      state.currentTime = Math.min(state.currentTime, state.endTime || state.currentTime);
    };

    void midiBuffer
      .init({
        visualObj,
        options,
        onEnded: () => {
          untrack();
          stopTimer();
          timingCallbacks?.stop();
          clearPlaybackMarker();
          state.playing = false;
          state.currentTime = state.endTime;
        },
      })
      .then(() => (stopped ? undefined : midiBuffer.prime()))
      .then((primed) => {
        if (stopped || !primed) return;
        state.endTime = primed.duration;
        const offset = startMilliseconds > 0 && startMilliseconds / 1000 < primed.duration ? startMilliseconds / 1000 : 0;
        state.currentTime = offset;
        startTime = performance.now() - offset * 1000;
        state.playing = true;
        // Not running yet: the seek only sets where start() begins.
        if (offset > 0) midiBuffer.seek(offset, "seconds");
        midiBuffer.start();
        if (timingCallbacks) startAnimation(timingCallbacks, offset);
        if (watchScore && resolveVisual) unwatchScore = watchScore(followScore);

        progressTimer = setInterval(() => {
          if (!state.playing) return;
          const elapsedSeconds = (performance.now() - startTime) / 1000;
          state.currentTime = Math.min(elapsedSeconds, state.endTime || elapsedSeconds);
          if (state.endTime > 0 && state.currentTime >= state.endTime) {
            state.playing = false;
            stopTimer();
          }
        }, 100);
      })
      .catch((error) => {
        untrack();
        state.playing = false;
        stopTimer();
        timingCallbacks?.stop();
        clearPlaybackMarker();
        // A stopped playback may already have been replaced by the caller.
        if (!stopped) onError?.(error);
      });
  } catch (error) {
    clearPlaybackMarker();
    onError?.(error);
  }

  return state;
}

/*
function parseTag(tag: string | DifferentialText) {
  const split = (s: string) => {
    const m = /^(.*) ([0-9]+)[*xX]$/.exec(s);
    return m ? { section: m[1], multiplier: parseInt(m[2]) } : { section: s };
  };
  if (typeof tag === "string") return split(tag);
  const c = split(tag.toString(true));
  const p = split(tag.toString(false));
  return {
    section: DifferentialText.create(p.section, c.section),
    multiplier:
      c.multiplier === p.multiplier ? c.multiplier : DifferentialText.create(p.multiplier?.toString() ?? "", c.multiplier?.toString() ?? ""),
  };
}
*/
type ChordProEditorState = {
  data: string;
  cursorTarget: number | string | ChordPosition | TagPosition;
  cursorPos: number;
  /** Chord ordinals survive rebuilding the document on undo and redo. */
  caretChords?: { before: number[]; keptBreak: boolean };
  /** The directive parser trims whitespace that can still be significant mid-edit. */
  untrimmedComments?: [number, string][];
  /** The transposition the song shows since it was opened. */
  shift?: number;
};

type ChordPosition = { line: number; chord: number };
/** A section label being edited: the line that shows it and the label's directive. */
type TagPosition = { line: number; tag: string };

/**
 * A run of keystrokes that one undo step takes back. `trailing`: chords at the
 * caret that stay after the typed text (they followed an erased selection).
 */
type TypingRun = {
  kind: "insert" | "backspace" | "delete";
  target: ActionTarget;
  pos: number | null;
  time: number;
  lastChar?: string;
  trailing?: ChordProChord[];
};

/**
 * What an erased selection left at the caret: the chords there that belong to
 * the text before it (the others belong to the text after it), and whether a
 * selected line break between lines of different kinds had to stay. Valid
 * while the song text and the caret are unchanged (`code`).
 */
type CaretChords = { line: ChordProLine; column: number; before: ChordProChord[]; keptBreak: boolean; code: string };

/**
 * How a copied line sat in its song: its sections, whether it opened one,
 * whether all of its text was copied, and whether its whole section was.
 */
type CopiedLineKind = { whole: boolean; sections: [string, string][]; startsSection?: string; wholeSection: boolean };
/** What a deferred clipboard action needs unchanged since it started. */
type EditSnapshot = { document: ChordProDocument | null; target: ActionTarget; cursorPos: number | null; selection: string; text: string };

/** A typing run ends after this long without a keystroke. */
const TYPING_RUN_PAUSE_MS = 1500;

/** A pasted line that keeps a line of its own: a score, a grid row, a comment or a line of a whole section. */
function isPastedUnit(line: ChordProLine) {
  return line instanceof ChordProAbc || line.isComment || Array.from(line.styles.keys()).some((name) => name.startsWith("start_of_"));
}

/**
 * The line kinds of the last ChordPro text this app copied. Pasting the same
 * text gives a whole copied line that gets a line of its own the kind it had
 * (lyrics stay lyrics, a line outside a section stays outside), when that fits
 * its new neighbours.
 */
let copiedLineKinds: { text: string; kinds: CopiedLineKind[] } | null = null;

/** The sections a line belongs to, as a comparable key; a score's own block does not count. */
function sectionKeyOf(line: ChordProLine | null | undefined) {
  if (!line) return "";
  return sectionKey(Array.from(line.styles.keys()).map((name) => [name, line.styles.get(name)] as [string, string]));
}

function sectionKey(sections: [string, string][]) {
  return sections
    .filter(([name]) => name.startsWith("start_of_") && name !== "start_of_abc")
    .map(([name, value]) => name + ":" + value)
    .sort()
    .join("|");
}

/** A line without text, chords or source comments. */
function isBlankLine(line: ChordProLine) {
  return !(line instanceof ChordProAbc) && !line.lyrics && !line.chords.length && !line.comments.toString();
}

/** Adds source comments (`# …` lines) before or after the ones before a line. */
function addComments(line: ChordProLine, comments: string, before: boolean) {
  if (!comments) return;
  const own = line.comments.toString();
  line.comments = new DifferentialText(before ? comments + own : own + comments);
}

/** The section directive a line belongs to, if any. */
function sectionDirectiveOf(line: ChordProLine) {
  for (const name of line.styles.keys()) if (name.startsWith("start_of_")) return name;
  return undefined;
}

/** Lyrics without the `[chord]` markers of a plain text. */
/** A pasted line as grid row text: its chords become names in the text. */
function gridTextOf(piece: ChordProLine) {
  let text = "";
  let ci = 0;
  const addChord = (name: string) => {
    if (text && !/\s$/.test(text)) text += " ";
    text += name;
  };
  for (let i = 0; i <= piece.lyrics.length; ++i) {
    let placed = false;
    while (ci < piece.chords.length && (piece.chords[ci].pos <= i || i === piece.lyrics.length)) {
      addChord(piece.chords[ci++].text);
      placed = true;
    }
    if (i === piece.lyrics.length) break;
    const char = piece.lyrics.charAt(i);
    if (placed && !/\s/.test(char)) text += " ";
    text += char;
  }
  return text;
}

function stripChordMarkers(text: string) {
  return text.replace(/\[[^\]\n]*\]/g, "");
}
class ChordProSelection {
  constructor(
    public line: number,
    public col: number
  ) {}

  static fromPos(doc: ChordProDocument, pos: number) {
    for (let i = 0; i < doc.lines.length; ++i) {
      const line = doc.lines[i];
      if (pos < line.lyrics.length) return new ChordProSelection(i, pos);
      pos -= line.lyrics.length;
    }
    return null;
  }

  getPos(doc: ChordProDocument) {
    let count = 0;
    for (let i = 0; i < doc.lines.length; ++i) {
      const line = doc.lines[i];
      if (i === this.line) return count + Math.min(this.col, line.lyrics.length);
      count += line.lyrics.length;
    }
    return count;
  }
}

class ChordProDragStart {
  constructor(
    public readonly startX: number,
    public readonly startY: number,
    public readonly dragStartX: number,
    public readonly dragStartY: number
  ) {}
}

class ChordProHitBox {
  constructor(
    public left: number,
    public top: number,
    public readonly width: number,
    public readonly height: number
  ) {}
}
class ChordProChordHitBox extends ChordProHitBox {
  constructor(
    left: number,
    top: number,
    width: number,
    height: number,
    public readonly chord: ChordProChord
  ) {
    super(left, top, width, height);
  }
}

class GridChordHitBox extends ChordProHitBox {
  constructor(
    left: number,
    top: number,
    width: number,
    height: number,
    public readonly target: GridChordGeometry
  ) {
    super(left, top, width, height);
  }
}

class ChordTemplateHitBox extends ChordProHitBox {
  constructor(
    left: number,
    top: number,
    width: number,
    height: number,
    public readonly chord: string
  ) {
    super(left, top, width, height);
  }
}

class ChordProTagHitBox extends ChordProHitBox {
  constructor(
    left: number,
    top: number,
    width: number,
    height: number,
    public readonly target: ChordProLine,
    public readonly parameter: string,
    public readonly label: string
  ) {
    super(left, top, width, height);
  }
}

class ChordProLineHitBox extends ChordProHitBox {
  constructor(
    left: number,
    top: number,
    width: number,
    height: number,
    public readonly target: ChordProLine,
    public readonly column: number
  ) {
    super(left, top, width, height);
  }
}

class ChordBoxHitBox extends ChordProHitBox {
  notes: number[] | null = null;
  constructor(
    left: number,
    top: number,
    width: number,
    height: number,
    public readonly chord: string
  ) {
    super(left, top, width, height);
  }
}
class PianoChordHitBox extends ChordBoxHitBox {
  constructor(left: number, top: number, width: number, height: number, chord: string) {
    super(left, top, width, height, chord);
  }
}

class GuitarChordHitBox extends ChordBoxHitBox {
  constructor(left: number, top: number, width: number, height: number, chord: string) {
    super(left, top, width, height, chord);
  }
}

class AbcHitBox extends ChordProHitBox {
  constructor(
    left: number,
    top: number,
    width: number,
    height: number,
    readonly abc: ChordProAbc
  ) {
    super(left, top, width, height);
  }
}

type ActionTarget = ChordProChord | ChordProLine | ChordProChordHitBox | ChordProTagHitBox | ChordTemplateHitBox | null;

export { Instructions } from "./chordpro_instructions";
export type { InstructionItem } from "./chordpro_instructions";
import { clampTranspose, InstructionItem, Instructions } from "./chordpro_instructions";
import { rootFontSizePx as getRootFontSizePx } from "./root-font-size";

export type InstructionsRenderMode = "" | "COMMENT" | "FIRST_LINE" | "FULL";
export type HighlightingParams = { lyrics: string; from: number; to: number; section?: number; abcRange?: AbcRange };
export type SectionRepeatCount = SharedSectionRepeatCount;
export type ChordProSelectionState = { commentBlocked: boolean };
export type { MusicMetaPlacement, MetaLayoutOptions };
/** Read-only flow options; see `ChordProEditor.setFlowOptions`. */
export interface ChordProFlowOptions {
  readonly useTextColours?: boolean;
  readonly inlineTags?: boolean;
  readonly mergeSectionLines?: boolean;
  readonly musicMeta?: MusicMetaPlacement;
  readonly metaLayout?: MetaLayoutOptions;
}

function sameMetaLayout(a: MetaLayoutOptions | undefined, b: MetaLayoutOptions | undefined) {
  if (!a || !b) return a === b;
  return a.mode === b.mode && !!a.musicBesideTitle === !!b.musicBesideTitle && !!a.hideLabels === !!b.hideLabels;
}

export interface ChordProEditorEventHandlers {
  UpdateChordProData?: (text: string) => void;
  LogFromWebEditor?: (message: string) => void;
  OnLineSel?: (line: number) => void;
  OnLineDblclk?: (line: number) => void;
  OnCopy?: (chordProText: string) => unknown;
  OnChordNotationPasteError?: (issue: ChordNotationIssue) => void;
  OnPaste?: () => unknown;
  OnSelectionChange?: (state: ChordProSelectionState) => void;
}

export interface ChordProEditorOptions {
  readonly system?: ChordSystem["systemCode"];
  /**
   * Align the title metadata row to the host viewport instead of the song's
   * natural-width surface. Used by the full editor, whose song body stays
   * centred independently of an over-long title.
   */
  readonly viewportAlignedTitle?: boolean;
  /**
   * Install the legacy touch-to-mouse interaction router. Read-only previews
   * that have no line selection or page-turn actions leave this disabled so
   * the browser owns native touch scrolling over the rendered song text.
   */
  readonly routeTouch?: boolean;
  /**
   * Readonly, without instructions displayed: how the song's comments show (see
   * `CommentDisplayMode`). The full editor previews section references; the
   * client view switches it at runtime with `setCommentDisplay`.
   */
  readonly commentDisplay?: CommentDisplayMode;
  /** The song's language (`common/song-language.ts`): where its words may be split into syllables. */
  readonly language?: string;
  /**
   * A print surface: the song is laid out for paper (the print window), so the
   * title stays in the song and the chord diagrams are drawn without their
   * tap and drag handling. The width policies are those of any other host.
   */
  readonly print?: boolean;
}

/**
 * Caret column for a click at `x` inside a chord/tag text box: the boundary
 * whose prefix width is NEAREST to the click, a tie preferring the later
 * boundary (standard past-the-midpoint placement). The previous strict
 * `width < x` scan could never return the final boundary from inside a
 * text-tight hitbox, so the caret was unreachable after the last character.
 * Boundaries are UTF-16 indices, exactly like the editing model it feeds.
 */
export function caretColumnForClick(text: string, measurePrefixWidth: (endIndex: number) => number, x: number) {
  let best = 0;
  let bestDistance = Math.abs(x);
  for (let end = 1; end <= text.length; ++end) {
    const distance = Math.abs(measurePrefixWidth(end) - x);
    if (distance <= bestDistance) {
      best = end;
      bestDistance = distance;
    }
  }
  return best;
}

const TOUCH_LONG_PRESS_MS = 650;

/** Keep native touch context menus from turning an ordinary tap into a long press. */
export function shouldSuppressTouchContextMenu(now: number, touchStartedAt: number, suppressUntil: number) {
  return now < suppressUntil || (touchStartedAt > 0 && now - touchStartedAt < TOUCH_LONG_PRESS_MS);
}

export class ChordProEditor extends ChordDrawer {
  private chordPro: ChordProDocument | null = null;
  private textarea: HTMLTextAreaElement | null = null;
  private maxUndoSize = 1000;
  private undoBuffer: ChordProEditorState[] = [];
  private redoBuffer: ChordProEditorState[] = [];
  private currentShift = 0;
  private instructions?: Instructions;
  /** Cached result of the shared raw/instructed projection. */
  private displaySequence?: DisplaySequence;
  /** The projected lines actually displayed, derived from `displaySequence`. */
  private displayLines?: ChordProLine[];
  /**
   * For each `Instructions.items[i]`, the index of the first instruction item
   * that shares its repeat group (same section value + transpose). Used by
   * highlight matching so that a projection targeting one occurrence of a
   * repeated section also lights up other occurrences (e.g. the original
   * expanded block when projecting onto its ellipsis preview, and vice versa).
   */
  private instructedSectionGroups?: number[];
  /**
   * Label text for each instructed item (same index as
   * `instructedSectionGroups`). Used as fallback for empty grid tags.
   */
  private instructedSectionLabels?: string[];

  private systemPasteContent = "";
  private clipboardTextArea: HTMLTextAreaElement | null = null;
  private ownsClipboardTextArea = false;
  private removeTouchEvents: (() => void) | null = null;
  private lastMouseDownHadHit = false;
  private touchActive = false;
  private suppressNextClickTs = false;
  private lastTouchTapTime = 0;
  private lastTouchTapPos: Point | null = null;
  /** Touch long-press → context menu (timer fallback for platforms whose native
   *  touch `contextmenu` we suppress via preventDefault, and for iOS/WebKit which
   *  never fires it). */
  private longPressTimer: number | null = null;
  private longPressFired = false;
  private longPressStart: { x: number; y: number } | null = null;
  private longPressSelection: { start: number | ChordProSelection | null; end: number | ChordProSelection | null } | null = null;
  private lastLongPressTime = 0;
  private touchPressStartedAt = 0;
  private suppressTouchContextMenuUntil = 0;
  private touchChordContextMenuBlocked = false;
  private lastTouchChordContextMenuBlockTime = 0;
  /** A second finger turned the touch into a multi-touch gesture (pinch, the
   *  client view's two-finger hold): no context menu until every finger lifts. */
  private multiTouchActive = false;
  private multiTouchFenceUntil = 0;
  private keyEventTarget: HTMLElement | null = null;
  private composing = false;
  private pendingCanvasFocusAfterMetaBlur = false;
  private windowPasteListenerAttached = false;
  private disposed = false;
  private documentRevision = 0;
  private displayRevision = 0;
  private styleRevision = 0;
  private semanticDocumentText = "";
  /** PRINT is a per-instance host mode; it never persists in global settings. */
  private readonly printSurface: boolean;
  private domRenderer: DomSongRenderer | null = null;
  private readonly canvasLayout = new LayoutSnapshotCoordinator();
  private readonly viewportAlignedTitle: boolean;
  private commentDisplay: CommentDisplayMode;
  private domMetaInputHost: DomMetaInputHost | null = null;
  /** Post-commit hook that keeps the DOM caret in view; owned with the renderer. */
  private domCaretScrollUnsubscribe: (() => void) | null = null;
  /** Set only by keyboard/text editing, never by rendering or pointer scrolling. */
  private domCaretScrollPending = false;
  /** Extra scroll range while an overlay soft keyboard covers the editor. */
  private domCaretScrollSpacer: HTMLDivElement | null = null;
  private domCaretScrollSpacerTarget: HTMLElement | null = null;
  private domCaretViewportRaf: number | null = null;
  private readonly handleDomCaretViewportChange = () => {
    if (this.domCaretViewportRaf != null) cancelAnimationFrame(this.domCaretViewportRaf);
    this.domCaretViewportRaf = requestAnimationFrame(() => {
      this.domCaretViewportRaf = null;
      if (!this.parent_div.contains(document.activeElement)) {
        this.clearDomCaretScrollSpacer();
        return;
      }
      this.scrollDomCaretIntoView();
    });
  };
  private chordDropTarget: ChordDropTarget | null = null;
  /** The pointer of a chord drag is over the chord strip's column. */
  private chordDragOverStrip = false;
  private sectionReferenceDrag: { point: Point; target: ReturnType<typeof resolveSectionReferenceDrop> } | null = null;
  private contextMenuElement: HTMLDivElement | null = null;
  /** Whether an event belongs to the chord dialog, which sits inside the editor root. */
  private isChordSelectorTarget(target: EventTarget | null) {
    return !!this.chordSelector && target instanceof Node && this.chordSelector.parent.contains(target);
  }
  private readonly handleContextMenu = (e: MouseEvent) => {
    // The chord dialog's own fields keep their native menu (paste); the
    // editor's menu never opens over the dialog, nor while it is open.
    if (this.isChordSelectorTarget(e.target)) return;
    if (this.chordSelector?.inModal) {
      e.preventDefault();
      return;
    }
    const now = Date.now();
    // A multi-touch gesture is never a long press, nor is the native
    // contextmenu that may trail it after the fingers lift.
    if (this.multiTouchActive || now < this.multiTouchFenceUntil) {
      e.preventDefault();
      return;
    }
    // Chord touches are reserved for chord interaction and drag-and-drop. Keep
    // swallowing a possible trailing native contextmenu briefly after touchend.
    if (this.touchChordContextMenuBlocked || now - this.lastTouchChordContextMenuBlockTime < 700) {
      e.preventDefault();
      return;
    }
    // Some Android WebViews emit a native contextmenu before a short tap has
    // completed, or immediately after touchend. Neither is proof of a long
    // press: keep the fallback timer authoritative until its threshold.
    if (shouldSuppressTouchContextMenu(now, this.touchPressStartedAt, this.suppressTouchContextMenuUntil)) {
      e.preventDefault();
      return;
    }
    // A native contextmenu (desktop right-click, or an OS touch long-press that
    // beat our fallback timer) is authoritative — cancel the pending timer.
    if (this.longPressTimer != null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    // Our timer already opened the menu for this touch: swallow the OS's
    // trailing native contextmenu so it doesn't reopen it.
    if (this.longPressFired || now - this.lastLongPressTime < 700) {
      e.preventDefault();
      return;
    }
    // Native touch long-press in progress: restore the selection the synthetic
    // mousedown cleared (mouse right-click never clears it) and suppress the
    // trailing tap on release.
    if (this.longPressSelection) {
      this.selectionStart = this.longPressSelection.start;
      this.selectionEnd = this.longPressSelection.end;
      this.longPressFired = true;
      this.lastLongPressTime = now;
    }
    this.onContextMenu(e);
  };
  private readonly dismissContextMenu = (e: Event) => {
    if (e instanceof MouseEvent && this.contextMenuElement?.contains(e.target as Node)) return;
    this.hideContextMenu();
  };
  private readonly handleMouseUp = (e: MouseEvent) => {
    this.onMouseUp(e);
  };
  private readonly handleMouseDown = (e: MouseEvent) => {
    this.onMouseDown(e);
  };
  private readonly handleMouseMove = (e: MouseEvent) => {
    this.onMouseMove(e);
  };
  private readonly handleMouseLeave = (e: MouseEvent) => {
    this.onMouseLeave(e);
  };
  private readonly handleMouseEnter = (e: MouseEvent) => {
    this.onMouseEnter(e);
  };
  private readonly handleKeyDown = (evt: Event) => {
    const e = evt as KeyboardEvent;
    const handled = this.onKeyDown(e);
    if (handled) e.preventDefault();
  };
  private readonly handleKeyPress = (evt: Event) => {
    const e = evt as KeyboardEvent;
    const handled = this.onKeyPressed(e);
    if (handled) e.preventDefault();
  };
  private readonly handleCompositionStart = () => {
    this.composing = true;
  };
  private readonly handleCompositionEnd = () => {
    this.composing = false;
    // Process the composed text from the textarea
    if (this.textarea) {
      const text = this.textarea.value;
      if (text) {
        for (const ch of text) {
          this.insertCharFromInput(ch);
        }
        this.textarea.value = "";
      }
    }
  };
  private readonly handleTextareaInput = () => {
    if (this.composing || !this.textarea) return;
    const text = this.textarea.value;
    if (!text) return;
    this.textarea.value = "";
    for (const ch of text) {
      this.insertCharFromInput(ch);
    }
  };
  private insertCharFromInput(ch: string) {
    if (this.readOnly || !this.chordPro) return;
    if (this.typeCharacter(ch)) {
      this.draw();
      this.requestDomCaretScroll();
    }
  }

  /** Types one character at the caret in place of the selection; false when nothing changed. */
  private typeCharacter(s: string) {
    if (s === "\t") s = " ";
    if (s !== " ") s = s.trim();
    if (s === "" || s.length !== 1) return false;

    const erased = !!this.eraseSelection();
    const target = this.actionTarget;
    const cursorPos = this.cursorPos || 0;
    let trailing: ChordProChord[] = [];
    if (target instanceof ChordProTagHitBox) {
      if (!erased) this.beginTypingEdit("insert", s);
      const value = target.target.styles.get(target.parameter);
      this.setTagName(target.target, target.parameter, value.substr(0, cursorPos) + s + value.substr(cursorPos));
      this.cursorPos = cursorPos + 1;
    } else if (target instanceof ChordProAbc) {
      // A score takes no text: typing at it starts a line before it.
      if (!erased) this.saveState();
      const line = this.lineBeforeScore(target);
      line.insertString(0, s);
      this.changeActionTarget(line);
      this.cursorPos = 1;
      this.completeDocumentMutation();
    } else if (target && !(target instanceof ChordProHitBox)) {
      // A chord at the caret stays before typed text, unless it followed an erased selection.
      if (target instanceof ChordProLine) trailing = this.trailingChordsAt(target, cursorPos);
      if (!erased) this.beginTypingEdit("insert", s);
      target.insertString(cursorPos, s);
      if (trailing.length && target instanceof ChordProLine) {
        for (const chord of trailing) chord.pos += s.length;
        target.genText();
      }
      this.cursorPos = cursorPos + 1;
      if (target instanceof ChordProChord) this.convertChordPrefixToPos(target);
    } else return erased;
    this.endTypingEdit("insert", s, trailing);
    return true;
  }

  /** The chords at a lyric caret that stay after text typed there, also across a corrected typo. */
  private trailingChordsAt(line: ChordProLine, column: number) {
    const run = this.typingRun;
    if (run && run.target === line && run.pos === column && run.trailing)
      return run.trailing.filter((chord) => chord.line === line && chord.pos === column && line.chords.includes(chord));
    const caret = this.currentCaretChords(line, column);
    return caret ? line.chords.filter((chord) => chord.pos === column && !caret.before.includes(chord)) : [];
  }

  /** The caret record of the last erase, when the caret and the song are still where it left them. */
  private currentCaretChords(line: ActionTarget, column: number | null) {
    const caret = this.caretChords;
    if (!caret || caret.line !== line || caret.column !== column || caret.code !== this.chordProCode) return null;
    return caret;
  }

  private takeCaretChords(line: ChordProLine, column: number) {
    const caret = this.currentCaretChords(line, column);
    this.caretChords = null;
    return caret;
  }

  /** A new lyric line right before a score, in the score's section. */
  private lineBeforeScore(score: ChordProAbc) {
    const line = this.lyricLineFor(score);
    score.doc.lines.splice(score.getLineIndex(), 0, line);
    return line;
  }

  /** A new empty lyric line (not in the song yet) in the section a score is in. */
  private lyricLineFor(score: ChordProAbc) {
    const line = new ChordProLine(score.doc);
    score.styles.forEach((value, name) => {
      if (name.startsWith("start_of_") && name !== "start_of_abc") line.styles.set(name, value);
    });
    return line;
  }

  /** Whether lyric lines are selected (a selection in a chord name or a label does not count). */
  private hasLineSelection() {
    return (
      this.selectionStart instanceof ChordProSelection &&
      this.selectionEnd instanceof ChordProSelection &&
      this.comparePositions(this.selectionStart, this.selectionEnd) !== 0
    );
  }

  /**
   * Opens an undo step for one typed or deleted character unless it continues
   * the current run: the same kind of key on the same target where the previous
   * one left the caret, without a long pause and, when typing, not at the start
   * of a new word.
   */
  private beginTypingEdit(kind: TypingRun["kind"], char?: string) {
    const run = this.typingRun;
    const continues =
      !!run &&
      run.kind === kind &&
      run.target === this.actionTarget &&
      run.pos === this.cursorPos &&
      Date.now() - run.time < TYPING_RUN_PAUSE_MS &&
      !(kind === "insert" && run.lastChar === " " && char !== " ");
    if (!continues) this.saveState();
  }

  /** Records where a typed or deleted character left the caret. */
  private endTypingEdit(kind: TypingRun["kind"], char?: string, trailing?: ChordProChord[]) {
    // Keep the erase information until beginTypingEdit has saved the undo state.
    this.caretChords = null;
    this.typingRun = { kind, target: this.actionTarget, pos: this.cursorPos, time: Date.now(), lastChar: char, trailing };
  }
  private readonly handleWindowPaste = (evt: ClipboardEvent) => {
    this.systemPasteContent = evt.clipboardData?.getData("text/plain") || "";
    // Only prevent default if the paste target is the editor canvas or its proxy textarea.
    // Allow native paste in standard input/textarea elements (e.g. the ChordPro code tab).
    const target = evt.target as HTMLElement | null;
    const isExternalInput = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;
    if (!isExternalInput) {
      evt.preventDefault();
    }
  };
  /** Replaces the system clipboard write; a rejection means nothing was copied. */
  onCopy: ((plain: string, chordpro: string) => void | Promise<void>) | null = null;
  /** Told what was copied once the clipboard holds it. */
  private copyNotification?: (chordpro: string) => unknown;
  private readonly onChordNotationPasteError?: (issue: ChordNotationIssue) => void;
  onPaste: (() => void) | null = null;

  onLog: ((s: string) => void) | null = null;
  onLineSel: ((line: number) => void) | null = null;
  onLineDblclk: ((line: number) => void) | null = null;
  onChange: ((chordProCode: string) => void) | null = null;
  onLyricsHit: ((hit: HighlightingParams) => void) | null = null;

  targetRatio = 0;
  /**
   * Set by `fitToPane`: this instance's host scales the rendered song to fit a
   * fixed pane box, so the song's natural width decides how small the lyrics get.
   * Metadata is then clipped to the song width instead of inflating it (see
   * `layoutSong`). A host that renders at natural size in a scrollable pane — the
   * full-view editor — leaves this false and lets a long title simply overflow.
   */
  private fitsToPane = false;
  displayProps: ChordProDisplayProperties;
  scale: number;
  /**
   * Opacity multiplier applied to the highlighted-line background fill.
   * 0 = invisible, 1 = fully opaque. Persisted by the host app via
   * displaySettings.highlightOpacity.
   */
  highlightOpacity = 1.0;

  private showTitle = true;
  private showMeta = true;
  private showTag = true;
  private abbrevTag = false;
  /** Read-only flow option: section labels above their rows (see `setFlowOptions`). */
  private inlineTags = false;
  private useTextColours = false;
  /** Read-only flow option: each section's lines re-wrapped as paragraphs. */
  private mergeSectionLines = false;
  /** Read-only flow option: where key, time and tempo show (see `setFlowOptions`). */
  private musicMeta: MusicMetaPlacement = "stacked";
  private metaLayout: MetaLayoutOptions | undefined = undefined;
  /** Read-only flow option: the body in side-by-side columns (see `setColumns`). */
  private columns: { readonly count: number; readonly breakAt: ColumnBreak; readonly paging?: { readonly pageHeight: number } } | null = null;
  private autoSplitLines = false;
  private shrinkWrappedContent = false;
  private displayNormalizedChord = false;
  private differentialDisplay = false;
  private instructionsRenderMode: InstructionsRenderMode = "";
  private abcDisplayMode: AbcDisplayMode = "AUTO";
  private instructionEditorActive = false;
  private instructionsPaneCleanup: (() => void) | null = null;
  private instructionsCoordinatorCleanup: (() => void) | null = null;
  private instructionsThemeUpdater: (() => void) | null = null;
  private instructionsAbcUpdater: (() => void) | null = null;
  private instructionsInteractionUnlockAt = 0;
  private instructionsInteractionUnlockTimer: number | null = null;

  private directiveStyles: ChordProDirectiveStyles;
  private customStyles: ChordProStylesSettings | null = null;
  private customStylesSource: ChordProStylesSettings | null = null;
  private styleNormalizationDefaults: { rootFontPx: number; styles: ChordProStylesSettings } | null = null;
  private keyAnalysisCache?: { document: ChordProDocument; analysis: DocumentKeyAnalysis };

  private inApplyState = false;
  /** Consecutive keystrokes that share one undo step. */
  private typingRun: TypingRun | null = null;
  /**
   * A chord or score just inserted with a placeholder: its first edit belongs
   * to the insertion's undo step.
   */
  private freshInsertion: ChordProChord | ChordProAbc | null = null;
  /** What the last erased selection left at the caret (see `CaretChords`). */
  private caretChords: CaretChords | null = null;
  private multiChordChangeEnabled = true;
  private currentlyMarked?: Set<ChordProLine | ChordProChord>;
  private chordBoxType: ChordBoxType = "";
  private chordVariantRevision = 0;
  private highlighted: {
    from: number;
    to: number;
    section?: number;
    abcRange?: AbcRange;
    repeatIndex?: number;
    repeatTotal?: number;
    repeatNonce?: number;
  } | null = null;
  private highlightScrollPending = false;
  private highlightScrollRenderer: DomSongRenderer | null = null;
  private sectionRepeatCounts?: SectionRepeatCount[];
  private lastMouseDown: { x: number; y: number } | null = null;
  private prevClickTime = 0;

  private prevText = "";
  private metaMeasureSpan: HTMLSpanElement | null = null;
  private actionTarget: ActionTarget = null;
  /** Grid chords live in the line's plain source text rather than `line.chords`. */
  private gridChordSelectorTarget: GridChordGeometry | null = null;

  private cursorPos: number | null = null;
  private selectionStart: number | ChordProSelection | null = null;
  private selectionEnd: number | ChordProSelection | null = null;
  private onSelectionChange: ((state: ChordProSelectionState) => void) | null = null;
  private lastCommentBlocked: boolean | null = null;
  /**
   * The lines currently displayed, in display order.
   *
   * Derived from the shared projection rather than written by any paint pass, so
   * rendering is never what populates controller state.
   */
  private get displayedLines(): ChordProLine[] {
    return this.getDisplayLines() ?? this.chordPro?.lines ?? [];
  }
  private dragData: ChordProDragStart | ChordProSelection | number | null = null;

  private metaInputs = new Map<string, { row: HTMLDivElement; prefix: HTMLSpanElement; value: HTMLInputElement }>();

  private abcEditor: AbcWysiwygEditor | null = null;
  private activeAbcBlock: ChordProAbc | null = null;
  private abcjsLoadPending = false;
  private scoreDefaultsKey = JSON.stringify(scoreOptionValues());
  private textColourContrast = readPersistedTextColourContrast();
  /** Saved score defaults or text colour contrast changed: redraw with them. */
  private handlePersistedSettingsChanged = () => {
    const key = JSON.stringify(scoreOptionValues());
    const contrast = readPersistedTextColourContrast();
    const scoreChanged = key !== this.scoreDefaultsKey;
    if (!scoreChanged && contrast === this.textColourContrast) return;
    this.textColourContrast = contrast;
    if (scoreChanged) {
      this.scoreDefaultsKey = key;
      this.midiPlayer?.stop();
      this.refreshAbcEditorDefaults();
    }
    this.invalidateDisplaySemantics();
    // The instruction panes keep their own renderers: repaint their colours too.
    this.instructionsThemeUpdater?.();
    this.draw();
  };
  /** An installed or removed hyphenation module changes where words may split. */
  private handleHyphenationChanged = () => {
    if (this.disposed) return;
    this.invalidateDisplaySemantics();
    this.draw();
  };
  private hyphenationUnsubscribe: (() => void) | null = null;
  private songLanguage: string | undefined;
  private readonly rxStartsWithChord: RegExp;

  private midiPlayer?: MidiPlaybackState;
  private localeHandler?: (s: string) => string;
  private tooltipHandler?: (key: string) => string | undefined;
  private abcLocale: "en" | "hu" = "en";
  private stylesBaseRootFontPx = getRootFontSizePx();
  /**
   * Per-editor lyrics font size. Unlike the legacy root-font preference this
   * affects only this editor instance. The rest of the ChordPro typography is
   * scaled proportionally so chords, tags and directive rows keep their visual
   * relationship to the lyrics.
   */
  private contentFontSizePx: number | null = null;

  log(s: string) {
    if (this.onLog) this.onLog(s.toString());
    else console.log(s);
  }

  constructor(
    system: ChordSystem,
    private parent_div: HTMLDivElement,
    chp: string,
    editable: boolean,
    scale?: number,
    chordSelector?: ChordSelector,
    private drawingSuppressed?: boolean,
    referenceChp?: string,
    routeTouch = true,
    _bCorrectParentScroll = true,
    eventHandlers?: ChordProEditorEventHandlers,
    options?: ChordProEditorOptions
  ) {
    super(system, chordSelector, !editable);
    this.onChordNotationPasteError = eventHandlers?.OnChordNotationPasteError;
    window.addEventListener("pp-settings-changed", this.handlePersistedSettingsChanged);
    this.hyphenationUnsubscribe = subscribeHyphenation(this.handleHyphenationChanged);
    this.songLanguage = options?.language || undefined;
    this.printSurface = !!options?.print;
    this.viewportAlignedTitle = !!options?.viewportAlignedTitle && !this.printSurface;
    this.commentDisplay = options?.commentDisplay ?? "SHOW";
    this.rxStartsWithChord = new RegExp("^" + system.chordLikeRegexPattern);

    if (eventHandlers) {
      this.onChange = eventHandlers.UpdateChordProData ? (s) => eventHandlers.UpdateChordProData?.(s) : null;
      this.onLog = eventHandlers.LogFromWebEditor ? (s) => eventHandlers.LogFromWebEditor?.(s) : null;
      this.onLineSel = eventHandlers.OnLineSel ? (p) => eventHandlers.OnLineSel?.(p) : null;
      this.onLineDblclk = eventHandlers.OnLineDblclk ? (p) => eventHandlers.OnLineDblclk?.(p) : null;
      this.onSelectionChange = eventHandlers.OnSelectionChange ? (state) => eventHandlers.OnSelectionChange?.(state) : null;
      this.copyNotification = eventHandlers.OnCopy;
      this.onPaste = eventHandlers.OnPaste
        ? () => {
            eventHandlers.OnPaste?.();
          }
        : null;
    }

    this.parent_div.tabIndex = -1;

    // Create hidden textarea for mobile soft keyboard support and as key event target.
    // On touch devices, focusing this textarea triggers the soft keyboard.
    // Characters typed via soft keyboard are captured via the 'input' event.
    const inputProxy = document.createElement("textarea");
    inputProxy.setAttribute("autocapitalize", "off");
    inputProxy.setAttribute("autocomplete", "off");
    inputProxy.setAttribute("autocorrect", "off");
    inputProxy.setAttribute("spellcheck", "false");
    inputProxy.style.position = "absolute";
    inputProxy.style.opacity = "0";
    inputProxy.style.height = "1px";
    inputProxy.style.width = "1px";
    inputProxy.style.top = "0";
    inputProxy.style.left = "0";
    inputProxy.style.padding = "0";
    inputProxy.style.border = "none";
    inputProxy.style.outline = "none";
    inputProxy.style.resize = "none";
    inputProxy.style.overflow = "hidden";
    inputProxy.style.zIndex = "-1";
    inputProxy.style.pointerEvents = "none";
    inputProxy.tabIndex = -1;
    this.parent_div.appendChild(inputProxy);
    this.textarea = inputProxy;
    /*    
    //this.parent_div.contentEditable = "true";
    this.parent_div.ondrop = null;
    this.parent_div.ondragover = (e) => {
      e.preventDefault();
      return false;
    };
    this.parent_div.draggable = false;
    this.parent_div.ondragstart = (e) => {
      e.preventDefault();
      return false;
    };
*/
    this.metaInputs.clear();

    if (this.abcEditor) {
      this.abcEditor.dispose();
      this.abcEditor = null;
    }
    this.activeAbcBlock = null;

    const computedPosition = getComputedStyle(this.parent_div).position;
    if (!computedPosition || computedPosition === "static") {
      this.parent_div.style.position = "relative";
    }

    this.scale = scale || 1.0;

    if (this.scale > 1) {
      this.showTitle = false;
      this.showMeta = false;
      this.abbrevTag = true;
    }

    this.displayProps = defaultDisplayProperties();
    this.directiveStyles = defaultStyles(this.displayProps.lyricsFont, this.isDark, (key) => this.localeHandler?.(key) ?? key);

    this.clearActionState();

    this.parent_div.addEventListener("mouseup", this.handleMouseUp);
    this.parent_div.addEventListener("mousedown", this.handleMouseDown);
    this.parent_div.addEventListener("mousemove", this.handleMouseMove);
    this.parent_div.addEventListener("mouseleave", this.handleMouseLeave);
    this.parent_div.addEventListener("mouseenter", this.handleMouseEnter);
    this.parent_div.addEventListener("contextmenu", this.handleContextMenu);

    const keytarget = (this.textarea || this.parent_div) as HTMLElement;
    this.keyEventTarget = keytarget;
    keytarget.addEventListener("keydown", this.handleKeyDown);
    keytarget.addEventListener("keypress", this.handleKeyPress);

    // Listen for input/composition events on the textarea for mobile soft keyboard support
    if (this.textarea) {
      this.textarea.addEventListener("input", this.handleTextareaInput);
      this.textarea.addEventListener("compositionstart", this.handleCompositionStart);
      this.textarea.addEventListener("compositionend", this.handleCompositionEnd);
    }

    if (routeTouch && options?.routeTouch !== false) this.installTouchHandlers();
    else this.removeTouchEvents = null;

    window.visualViewport?.addEventListener("resize", this.handleDomCaretViewportChange);
    window.visualViewport?.addEventListener("scroll", this.handleDomCaretViewportChange);
    window.addEventListener("resize", this.handleDomCaretViewportChange);

    if (!Object.prototype.hasOwnProperty.call(window, "clipboardData")) {
      const id = "ChordProEditor_SelfGen_TextArea";

      const existingClipboard = document.getElementById(id) as HTMLTextAreaElement | null;
      if (existingClipboard) {
        this.clipboardTextArea = existingClipboard;
        this.ownsClipboardTextArea = false;
      } else {
        const textarea = document.createElement("textarea");
        textarea.id = id;
        textarea.style.position = "fixed";
        textarea.style.left = "-999999px";
        this.parent_div.appendChild(textarea);
        this.clipboardTextArea = textarea;
        this.ownsClipboardTextArea = true;
      }

      this.systemPasteContent = "";
      window.addEventListener("paste", this.handleWindowPaste);
      this.windowPasteListenerAttached = true;
    }

    if (chp) {
      if (referenceChp) {
        const substitutor = new DiffTextPreProcessor();
        const old = new ChordProDocument(this.system, referenceChp).generateDocument();
        const act = new ChordProDocument(this.system, chp).generateDocument();
        const diff = DifferentialText.create(old, act, { preprocessor: substitutor });
        const lines: DifferentialText[] = [];
        let line = new DifferentialText();
        diff.forEachChunk((chunk) => {
          let first = true;
          for (let text of chunk.text.split("\n")) {
            if (!first) {
              lines.push(line);
              line = new DifferentialText();
            }
            if (!text && first) text = String.fromCharCode(0x23ce);
            if (text) line.append(text, chunk.added);
            first = false;
          }
        });
        if (line.count) lines.push(line);
        this.differentialDisplay = true;
        this.chordPro = new ChordProDocument(this.system, lines);
      } else this.chordPro = new ChordProDocument(this.system, chp);

      this.invalidateDisplaySequence();

      this.applyMarks(chp);

      this.prevText = this.chordProCode;
      this.completeDocumentMutation();
    }

    this.reconcileRenderBackend();
    this.draw();
  }

  /** Restores the marks a `# notes:` line of the text lists (see `marks`). */
  private applyMarks(text: string) {
    if (!this.chordPro) return;
    let m = /# notes:(.*)/.exec(text);
    if (!m || !m[1]) return;
    const value = m[1].trim();
    const rx = /M([0-9]+)(?:\/([0-9]+))?/g;
    while ((m = rx.exec(value))) {
      const lineIndex = parseInt(m[1]);
      if (lineIndex >= 0 && lineIndex < this.chordPro.lines.length) {
        const line_obj = this.chordPro.lines[lineIndex];
        if (m[2]) {
          const chordIndex = parseInt(m[2]);
          if (chordIndex >= 0 && chordIndex < line_obj.chords.length) line_obj.chords[chordIndex].marked = -1;
        } else line_obj.marked = -1;
      }
    }
  }

  installLocaleHandler(handler: (s: string) => string) {
    this.localeHandler = handler;
    this.styleNormalizationDefaults = null;
    if (this.customStylesSource) {
      this.customStyles = normalizeChordProStyles(this.customStylesSource, undefined, this.getStyleNormalizationDefaults(this.stylesBaseRootFontPx));
    }
    this.applyStylesForCurrentTheme();
    this.invalidateStyleSemantics();
    this.draw();
  }

  installTooltipHandler(handler: (key: string) => string | undefined) {
    this.tooltipHandler = handler;
  }

  /** The song's language, which decides where its words may be split into syllables. */
  setSongLanguage(language: string | undefined, draw = true) {
    const next = language || undefined;
    if (next === this.songLanguage) return;
    this.songLanguage = next;
    this.invalidateDisplaySemantics();
    if (draw) this.draw();
  }

  setAbcLocale(locale: "en" | "hu") {
    this.abcLocale = locale;
    this.abcEditor?.setLocale(locale);
  }

  private localize(s: string, prefix = "ChpMenu"): string {
    return this.localeHandler?.(prefix + s.replace(/_/g, " ")) ?? s;
  }

  /**
   * Install touch event handlers that selectively claim touch gestures.
   * When a touch hits an interactive editor element (chord, line, meta, etc.),
   * the gesture is claimed: touch events are converted to mouse events and
   * browser default behaviour (scrolling) is prevented.
   * When no element is hit, touch events are left alone so the browser
   * can scroll the container normally.
   */
  private installTouchHandlers() {
    const listenerOpts: AddEventListenerOptions = { capture: true, passive: false };

    const isFormElement = (e: TouchEvent): boolean => {
      if (e.changedTouches.length !== 1) return true;
      const target = e.target as HTMLElement;
      const tag = target.tagName?.toUpperCase();
      if (tag === "SELECT" || tag === "OPTION" || tag === "INPUT" || tag === "BUTTON") return true;
      for (const el of e.composedPath?.() || []) {
        if (el instanceof HTMLElement) {
          const t = el.tagName.toUpperCase();
          if (t === "SELECT" || t === "INPUT" || t === "BUTTON") return true;
        }
      }
      return false;
    };

    const dispatchMouse = (type: string, touch: Touch) => {
      const ev = document.createEvent("MouseEvent");
      ev.initMouseEvent(type, true, true, window, 1, touch.screenX, touch.screenY, touch.clientX, touch.clientY, false, false, false, false, 0, null);
      // Mousedown must reach the touched node (templates and diagrams have
      // target-local handlers). Move/up go to the stable editor root: a drag
      // repaint replaces the original chord node, so dispatching later events
      // to `touch.target` would strand them on a detached element.
      (type === "mousedown" ? touch.target : this.parent_div).dispatchEvent(ev);
    };

    // Long-press → context menu. Sits above the platform's default touch-hold
    // delay; movement past the slop voids it (that's a scroll/drag/selection).
    const MOVE_SLOP_PX = 10;

    const chordTouchKind = (touch: Touch): "drag" | "diagram" | null => {
      const target = touch.target;
      if (target instanceof Element) {
        if (target.closest(".chp-dom-chord-diagrams")) return "diagram";
        if (target.closest(".chp-dom-chord")) return "drag";
      }
      const box = this.HitTestCoords(this.normalizeClientPos(touch.clientX, touch.clientY));
      if (box instanceof ChordBoxHitBox) return "diagram";
      if (box instanceof ChordProChordHitBox || box instanceof ChordTemplateHitBox) return "drag";
      return null;
    };

    const touchTargetOpts: AddEventListenerOptions = { passive: false };
    // Editor content can be re-rendered as soon as its synthetic mousedown
    // selects a caret, tag or chord. Keep listening on the original target as
    // well as the stable editor root; otherwise touchend may be delivered to a
    // detached node, leaving the long-press timer alive after a short tap.
    let touchEventTarget: HTMLElement | null = null;

    const releaseTouchEventTarget = () => {
      if (!touchEventTarget) return;
      touchEventTarget.removeEventListener("touchmove", onTouchMove, touchTargetOpts);
      touchEventTarget.removeEventListener("touchend", onTouchEnd, touchTargetOpts);
      touchEventTarget.removeEventListener("touchcancel", onTouchCancel, touchTargetOpts);
      touchEventTarget = null;
    };

    const cancelLongPressTimer = () => {
      if (this.longPressTimer != null) {
        window.clearTimeout(this.longPressTimer);
        this.longPressTimer = null;
      }
    };

    const fireLongPress = () => {
      this.longPressTimer = null;
      const start = this.longPressStart;
      if (!start || this.multiTouchActive) return;
      this.longPressFired = true;
      this.lastLongPressTime = Date.now();
      // Restore the selection the synthetic mousedown cleared so Cut/Copy act on
      // it — mouse right-click (button 2) never clears it in onMouseDown.
      if (this.longPressSelection) {
        this.selectionStart = this.longPressSelection.start;
        this.selectionEnd = this.longPressSelection.end;
      }
      this.dragData = null;
      this.touchActive = false;
      this.draw();
      const menuEvent = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 2,
        buttons: 2,
        clientX: start.x,
        clientY: start.y,
        screenX: start.x,
        screenY: start.y,
      });
      this.onContextMenu(menuEvent);
    };

    // Once a second finger lands, the gesture belongs to the host (pinch zoom,
    // the client view's two-finger hold opening the zoom panel): no long-press
    // menu, no synthetic mouse events, until every finger has lifted. The flag
    // is reset by the next single-finger touchstart in case the last touchend
    // was delivered to a re-rendered (detached) node.
    // The first finger's synthetic mousedown gets no mouseup from here on. A
    // read-only press is dropped (a two-finger tap must not highlight a line or
    // play a chord diagram); an editable press ends the way leaving the editor
    // does, so no half-finished caret/selection press is left for a later move.
    const abandonSyntheticPress = (e: TouchEvent) => {
      if (!this.touchActive) return;
      if (this.readOnly) {
        this.lastMouseDown = null;
        return;
      }
      const landed = new Set(Array.from(e.changedTouches, (touch) => touch.identifier));
      const first = Array.from(e.touches).find((touch) => !landed.has(touch.identifier)) ?? e.changedTouches[0];
      this.onMouseLeave(
        new MouseEvent("mouseup", {
          view: window,
          clientX: first.clientX,
          clientY: first.clientY,
          screenX: first.screenX,
          screenY: first.screenY,
        })
      );
    };
    const beginMultiTouch = (e: TouchEvent) => {
      if (!this.multiTouchActive) abandonSyntheticPress(e);
      this.multiTouchActive = true;
      cancelLongPressTimer();
      this.longPressStart = null;
      this.longPressSelection = null;
      this.longPressFired = false;
      this.touchPressStartedAt = 0;
      this.lastTouchTapTime = 0;
      this.lastTouchTapPos = null;
      this.cancelDrag();
      if (this.touchActive) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const continueMultiTouch = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        this.multiTouchActive = false;
        this.multiTouchFenceUntil = Date.now() + 700;
        releaseTouchEventTarget();
        this.touchActive = false;
        this.touchChordContextMenuBlocked = false;
        this.suppressTouchContextMenuUntil = Date.now() + 700;
      }
      if (e.cancelable) e.preventDefault();
    };

    const onTouchStart = (e: TouchEvent) => {
      // The chord dialog lives inside the editor root but handles its own
      // touches, and stops their propagation before they reach the touched
      // element. A long-press timer started here would then never see the
      // touchend and open the context menu after a short tap on the dialog.
      // While the dialog is open the song takes no taps, drags or long presses
      // (a touch beside the dialog only scrolls).
      if (this.isChordSelectorTarget(e.target) || this.chordSelector?.inModal) {
        cancelLongPressTimer();
        this.longPressStart = null;
        this.longPressSelection = null;
        this.touchActive = false;
        return;
      }
      // Ahead of the form-element filter, which drops a touchstart whose fingers
      // landed together (more than one changed touch).
      if (e.touches.length > 1) {
        beginMultiTouch(e);
        return;
      }
      if (this.multiTouchActive) {
        // A lone finger: the multi-touch gesture is over even if its last
        // touchend was missed. A form element's touch too, or its own touchend
        // would be swallowed as the end of that gesture.
        this.multiTouchActive = false;
        releaseTouchEventTarget();
        this.touchActive = false;
      }
      if (isFormElement(e)) return;
      this.suppressNextClickTs = true;
      // Snapshot state for a possible long-press BEFORE the synthetic mousedown
      // mutates it (onMouseDown clears the selection).
      const t0 = e.changedTouches[0];
      const touchKind = chordTouchKind(t0);
      this.touchPressStartedAt = Date.now();
      this.suppressTouchContextMenuUntil = 0;
      this.longPressFired = false;
      this.touchChordContextMenuBlocked = touchKind !== null;
      this.longPressStart = this.touchChordContextMenuBlocked ? null : { x: t0.clientX, y: t0.clientY };
      this.longPressSelection = this.touchChordContextMenuBlocked ? null : { start: this.selectionStart, end: this.selectionEnd };
      releaseTouchEventTarget();
      // A touch beside the text targets the editor root itself. Both root
      // listeners would then see currentTarget === parent_div and drop the
      // event, so touchend never cancels the long-press timer.
      if (t0.target instanceof HTMLElement && t0.target !== this.parent_div) {
        touchEventTarget = t0.target;
        touchEventTarget.addEventListener("touchmove", onTouchMove, touchTargetOpts);
        touchEventTarget.addEventListener("touchend", onTouchEnd, touchTargetOpts);
        touchEventTarget.addEventListener("touchcancel", onTouchCancel, touchTargetOpts);
      }
      dispatchMouse("mousedown", e.changedTouches[0]);
      cancelLongPressTimer();
      if (!this.touchChordContextMenuBlocked) this.longPressTimer = window.setTimeout(fireLongPress, TOUCH_LONG_PRESS_MS);
      // After onMouseDown ran, check if an interactive element was hit. In
      // read-only display mode, also claim blank canvas/page touches so the
      // outer page-flip controller receives the full synthetic mouse gesture.
      this.touchActive = this.readOnly || this.lastMouseDownHadHit || touchKind === "drag";
      if (this.touchActive) {
        e.preventDefault();
        e.stopPropagation();
      }
      // If not active, browser handles scrolling normally
    };

    const onTouchMove = (e: TouchEvent) => {
      if (this.isChordSelectorTarget(e.target)) return;
      if (this.multiTouchActive) {
        if (this.touchActive && e.cancelable) e.preventDefault();
        return;
      }
      // A dragged chord or an editing tag can be repainted away before touchend.
      // Let its original target own the real touch stream consistently.
      if (touchEventTarget && e.currentTarget === this.parent_div) return;
      // Void a pending long-press on any real movement, regardless of whether
      // the canvas claimed the gesture (scroll on a blank area also cancels).
      if (this.longPressTimer != null && this.longPressStart && e.changedTouches.length >= 1) {
        const t = e.changedTouches[0];
        if (Math.hypot(t.clientX - this.longPressStart.x, t.clientY - this.longPressStart.y) > MOVE_SLOP_PX) {
          cancelLongPressTimer();
          this.longPressStart = null;
          this.longPressSelection = null;
        }
      }
      if (!this.touchActive || e.changedTouches.length !== 1) return;
      dispatchMouse("mousemove", e.changedTouches[0]);
      e.preventDefault();
      e.stopPropagation();
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (this.isChordSelectorTarget(e.target)) return;
      if (this.multiTouchActive) {
        continueMultiTouch(e);
        return;
      }
      if (touchEventTarget && e.currentTarget === this.parent_div) return;
      releaseTouchEventTarget();
      cancelLongPressTimer();
      this.longPressStart = null;
      this.longPressSelection = null;
      if (this.touchChordContextMenuBlocked) this.lastTouchChordContextMenuBlockTime = Date.now();
      this.touchChordContextMenuBlocked = false;
      if (this.longPressFired) {
        // The long-press already opened the context menu; swallow this release
        // so it isn't treated as a tap/double-tap and no mouseup is sent. The
        // preventDefault also suppresses the compat click that would otherwise
        // land on the freshly opened menu.
        this.longPressFired = false;
        this.touchActive = false;
        this.touchPressStartedAt = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Android may enqueue its native contextmenu after touchend. Fence that
      // compatibility event while allowing this tap's synthetic mouseup below
      // to position the caret normally.
      this.touchPressStartedAt = 0;
      this.suppressTouchContextMenuUntil = Date.now() + 700;
      if (e.changedTouches.length !== 1) return;
      if (this.touchActive) {
        const touch = e.changedTouches[0];
        dispatchMouse("mouseup", touch);

        // Mobile browsers don't reliably emit dblclick; detect a local double-tap.
        const now = Date.now();
        const pos = this.lastMouseDown ?? this.normalizeClientPos(touch.clientX, touch.clientY);
        const prev = this.lastTouchTapPos;
        const isDoubleTap =
          this.lastTouchTapTime > 0 &&
          now - this.lastTouchTapTime <= 500 &&
          !!prev &&
          Math.abs(prev.x - pos.x) <= 32 &&
          Math.abs(prev.y - pos.y) <= 32;

        if (isDoubleTap) {
          this.lastTouchTapTime = 0;
          this.lastTouchTapPos = null;
          const dbl = new MouseEvent("dblclick", {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 0,
            clientX: touch.clientX,
            clientY: touch.clientY,
            screenX: touch.screenX,
            screenY: touch.screenY,
          });
          // Route the double-tap through the same handler the mouse
          // double-click uses so touch and mouse behave identically:
          // readOnly ABC → MIDI, readOnly line → onLineDblclk, editable ABC →
          // editor, editable chord/template → chord dialog.
          this.onDoubleClick(dbl);
        } else {
          this.lastTouchTapTime = now;
          this.lastTouchTapPos = pos;
        }

        e.preventDefault();
        e.stopPropagation();
      }
      this.touchActive = false;
    };

    const onTouchCancel = (e: TouchEvent) => {
      if (this.isChordSelectorTarget(e.target)) return;
      if (this.multiTouchActive) {
        continueMultiTouch(e);
        return;
      }
      if (touchEventTarget && e.currentTarget === this.parent_div) return;
      releaseTouchEventTarget();
      cancelLongPressTimer();
      this.longPressStart = null;
      this.longPressSelection = null;
      this.longPressFired = false;
      if (this.touchChordContextMenuBlocked) this.lastTouchChordContextMenuBlockTime = Date.now();
      this.touchChordContextMenuBlocked = false;
      this.touchActive = false;
      this.touchPressStartedAt = 0;
      this.suppressTouchContextMenuUntil = Date.now() + 700;
      this.suppressNextClickTs = false;
      this.lastTouchTapTime = 0;
      this.lastTouchTapPos = null;
      this.cancelDrag();
    };

    this.parent_div.addEventListener("touchstart", onTouchStart, listenerOpts);
    this.parent_div.addEventListener("touchmove", onTouchMove, listenerOpts);
    this.parent_div.addEventListener("touchend", onTouchEnd, listenerOpts);
    this.parent_div.addEventListener("touchcancel", onTouchCancel, listenerOpts);

    this.removeTouchEvents = () => {
      releaseTouchEventTarget();
      cancelLongPressTimer();
      this.parent_div.removeEventListener("touchstart", onTouchStart, listenerOpts);
      this.parent_div.removeEventListener("touchmove", onTouchMove, listenerOpts);
      this.parent_div.removeEventListener("touchend", onTouchEnd, listenerOpts);
      this.parent_div.removeEventListener("touchcancel", onTouchCancel, listenerOpts);
    };
  }

  /** `handOverPicture`: see `DomSongRenderer.dispose`; the host gets a new editor right away. */
  dispose(options?: { readonly handOverPicture?: boolean }) {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener("pp-settings-changed", this.handlePersistedSettingsChanged);
    this.hyphenationUnsubscribe?.();
    this.hyphenationUnsubscribe = null;
    this.instructionsCoordinatorCleanup?.();
    this.instructionsCoordinatorCleanup = null;
    this.instructionsPaneCleanup?.();
    this.instructionsPaneCleanup = null;
    this.instructionsThemeUpdater = null;
    if (this.instructionsInteractionUnlockTimer != null) {
      window.clearTimeout(this.instructionsInteractionUnlockTimer);
      this.instructionsInteractionUnlockTimer = null;
    }
    this.domCaretScrollUnsubscribe?.();
    this.domCaretScrollUnsubscribe = null;
    window.visualViewport?.removeEventListener("resize", this.handleDomCaretViewportChange);
    window.visualViewport?.removeEventListener("scroll", this.handleDomCaretViewportChange);
    window.removeEventListener("resize", this.handleDomCaretViewportChange);
    if (this.domCaretViewportRaf != null) {
      cancelAnimationFrame(this.domCaretViewportRaf);
      this.domCaretViewportRaf = null;
    }
    this.clearDomCaretScrollSpacer();
    this.domRenderer?.dispose(options);
    this.domRenderer = null;
    this.highlightScrollPending = false;
    this.highlightScrollRenderer = null;
    this.canvasLayout.dispose();

    this.parent_div.removeEventListener("mouseup", this.handleMouseUp);
    this.parent_div.removeEventListener("mousedown", this.handleMouseDown);
    this.parent_div.removeEventListener("mousemove", this.handleMouseMove);
    this.parent_div.removeEventListener("mouseleave", this.handleMouseLeave);
    this.parent_div.removeEventListener("mouseenter", this.handleMouseEnter);
    this.parent_div.removeEventListener("contextmenu", this.handleContextMenu);
    this.hideContextMenu();

    if (this.keyEventTarget) {
      this.keyEventTarget.removeEventListener("keydown", this.handleKeyDown);
      this.keyEventTarget.removeEventListener("keypress", this.handleKeyPress);
      this.keyEventTarget = null;
    }

    this.metaInputs.clear();

    // Clean up abc editor
    if (this.abcEditor) {
      this.abcEditor.dispose();
      this.abcEditor = null;
    }
    this.activeAbcBlock = null;

    // Clean up mobile input proxy textarea
    if (this.textarea) {
      this.textarea.removeEventListener("input", this.handleTextareaInput);
      this.textarea.removeEventListener("compositionstart", this.handleCompositionStart);
      this.textarea.removeEventListener("compositionend", this.handleCompositionEnd);
      if (this.textarea.parentElement) {
        this.textarea.parentElement.removeChild(this.textarea);
      }
      this.textarea = null;
    }

    if (this.removeTouchEvents) {
      this.removeTouchEvents();
      this.removeTouchEvents = null;
    }

    if (this.windowPasteListenerAttached) {
      window.removeEventListener("paste", this.handleWindowPaste);
      this.windowPasteListenerAttached = false;
    }

    if (this.ownsClipboardTextArea && this.clipboardTextArea?.parentElement) {
      this.clipboardTextArea.parentElement.removeChild(this.clipboardTextArea);
    }
    this.clipboardTextArea = null;
    this.ownsClipboardTextArea = false;

    if (this.midiPlayer) {
      this.midiPlayer.stop();
      this.midiPlayer = undefined;
    }
  }

  private isDark = false;

  darkMode(dark: boolean) {
    if (this.isDark !== dark) {
      this.isDark = dark;
      // The colours first: the open chord dialog redraws its diagrams with them.
      this.applyStylesForCurrentTheme();
      this.chordSelector?.setDarkMode(dark);
      this.invalidateStyleSemantics();
      const input = this.createDomRendererInput();
      if (this.domRenderer && input) this.domRenderer.updateTheme(input);
      this.instructionsThemeUpdater?.();
      this.draw();
    }
  }

  setStyles(styles: ChordProStylesSettings | null, draw = true) {
    // Remember the root font size at which these styles were authored/applied.
    this.stylesBaseRootFontPx = getRootFontSizePx();
    this.customStylesSource = styles;
    this.customStyles = styles ? normalizeChordProStyles(styles, undefined, this.getStyleNormalizationDefaults(this.stylesBaseRootFontPx)) : null;
    this.applyStylesForCurrentTheme();
    this.chordsSizeCache = new VersionedMap<string, number, number>(-1);
    for (const lo of this.chordPro?.lines || []) lo.invalidateCache();
    this.invalidateStyleSemantics();
    if (draw) this.draw();
  }

  private getStyleNormalizationDefaults(rootFontPx = getRootFontSizePx()) {
    const cached = this.styleNormalizationDefaults;
    if (cached && Math.abs(cached.rootFontPx - rootFontPx) < 0.0001) return cached.styles;

    const styles = createDefaultChordProStylesSettings((key) => this.localeHandler?.(key) ?? key);
    // Factory defaults are created at the live root size. Store them at the
    // requested base size so applyRootFontScale scales defaults and authored
    // values exactly once using the same current/base factor.
    const liveRootFontPx = getRootFontSizePx();
    if (Number.isFinite(liveRootFontPx) && liveRootFontPx > 0 && Number.isFinite(rootFontPx) && rootFontPx > 0) {
      const factor = rootFontPx / liveRootFontPx;
      for (const theme of [styles.light, styles.dark]) {
        this.applyMetricScale(theme.display, theme.directives, factor);
      }
    }
    this.styleNormalizationDefaults = { rootFontPx, styles };
    return styles;
  }

  private scalePxTokens(value: string, factor: number): string {
    if (!value || !Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 0.0001) return value;
    return value.replace(/(\d+(?:\.\d+)?)px/gi, (_match, num) => {
      const parsed = parseFloat(num);
      if (!Number.isFinite(parsed)) return _match;
      return `${Math.max(1, Math.round(parsed * factor))}px`;
    });
  }

  private fontSizeFromCssFont(value: string): number | null {
    const match = /(?:^|\s)(\d+(?:\.\d+)?)px(?:\s|$)/i.exec(value);
    const parsed = match ? parseFloat(match[1]) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  private applyMetricScale(display: ChordProDisplayProperties, directives: ChordProDirectiveStyles, factor: number) {
    if (Math.abs(factor - 1) < 0.0001) return;

    display.tagFont = this.scalePxTokens(display.tagFont, factor);
    display.chordFont = this.scalePxTokens(display.chordFont, factor);
    display.lyricsFont = this.scalePxTokens(display.lyricsFont, factor);
    display.commentBorder = this.scalePxTokens(display.commentBorder, factor);
    display.chordLineHeight = Math.max(1, Math.round(display.chordLineHeight * factor));
    display.lyricsLineHeight = Math.max(1, Math.round(display.lyricsLineHeight * factor));
    display.tagLyricsGap = Math.max(0, Math.round(display.tagLyricsGap * factor));
    display.chordLyricSep = Math.max(0, Math.round(display.chordLyricSep * factor));
    display.chordBorder = Math.max(0, Math.round(display.chordBorder * factor));
    // Older styles may lack the label spacing; scale its fallback so it follows the fonts too.
    display.inlineTagSpaceBefore = Math.max(0, Math.round((display.inlineTagSpaceBefore ?? DEFAULT_INLINE_TAG_SPACE_BEFORE) * factor));
    display.inlineTagSpaceAfter = Math.max(0, Math.round((display.inlineTagSpaceAfter ?? 0) * factor));

    for (const key of Object.keys(directives)) {
      const style = directives[key];
      if (!style) continue;
      if (style.font) style.font = this.scalePxTokens(style.font, factor);
      if (typeof style.height === "number") style.height = Math.max(0, Math.round(style.height * factor));
      if (typeof style.indent === "number") style.indent = Math.max(0, Math.round(style.indent * factor));
    }
  }

  private applyRootFontScale(display: ChordProDisplayProperties, directives: ChordProDirectiveStyles) {
    const base = this.stylesBaseRootFontPx || 16;
    const current = getRootFontSizePx();
    if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(current) || current <= 0) return;
    this.applyMetricScale(display, directives, current / base);
  }

  private applyContentFontSize(display: ChordProDisplayProperties, directives: ChordProDirectiveStyles) {
    if (this.contentFontSizePx == null) return;
    const naturalSize = this.fontSizeFromCssFont(display.lyricsFont);
    if (naturalSize == null) return;
    const factor = this.contentFontSizePx / naturalSize;
    this.applyMetricScale(display, directives, factor);
    // Include diagrams in every font-size trial so fitting measures their final
    // footprint. These are fresh theme sizes, never a previous trial's sizes.
    for (const size of [display.guitarChordSize, display.pianoChordSize]) {
      size.width = Math.max(1, size.width * factor);
      size.height = Math.max(1, size.height * factor);
    }
  }

  private applyStylesForCurrentTheme() {
    const currentTheme = this.isDark ? this.customStyles?.dark : this.customStyles?.light;

    if (currentTheme) {
      this.displayProps = cloneDisplayProperties(currentTheme.display);
    } else {
      this.displayProps = defaultDisplayProperties(this.isDark);
    }

    let directives: ChordProDirectiveStyles;
    if (currentTheme) {
      directives = cloneDirectiveStyles(currentTheme.directives);
      // Keep custom styles visually aligned with UI font-size changes at runtime.
      this.applyRootFontScale(this.displayProps, directives);
    } else {
      directives = defaultStyles(this.displayProps.lyricsFont, this.isDark, (key) => this.localeHandler?.(key) ?? key);
    }

    this.applyContentFontSize(this.displayProps, directives);
    this.directiveStyles = directives;
  }

  /** Set an editor-local lyrics size in CSS pixels, or null to use the theme. */
  setContentFontSize(fontSizePx: number | null, draw = true) {
    const normalized = fontSizePx == null ? null : Math.max(6, Math.min(2048, Math.round(fontSizePx)));
    if (normalized === this.contentFontSizePx) return;
    this.contentFontSizePx = normalized;
    this.applyStylesForCurrentTheme();
    this.chordsSizeCache = new VersionedMap<string, number, number>(-1);
    for (const lo of this.chordPro?.lines || []) lo.invalidateCache();
    this.invalidateStyleSemantics();
    if (draw) this.draw();
  }

  getContentFont() {
    return this.displayProps.lyricsFont;
  }

  getContentFontSize() {
    return this.contentFontSizePx ?? this.fontSizeFromCssFont(this.displayProps.lyricsFont) ?? 14;
  }

  /**
   * Read-only flow options. `inlineTags` puts the section labels in a band
   * above their rows instead of a lane beside them, leaving the lyrics the full
   * width. `mergeSectionLines` joins each section's lines into paragraphs that
   * re-wrap to the layout width; it needs line wrapping on to take effect.
   * `musicMeta` places the key, time, tempo and capo (`MusicMetaPlacement`;
   * omitted = among the other metadata), `metaLayout` the metadata under the
   * title (`MetaLayoutOptions`; omitted = one row each). Editing, Compare and
   * the instruction panes keep the plain layout.
   */
  setFlowOptions(options: ChordProFlowOptions, draw = true) {
    const useTextColours = !!options.useTextColours;
    const inlineTags = !!options.inlineTags;
    const mergeSectionLines = !!options.mergeSectionLines;
    const musicMeta = options.musicMeta ?? "stacked";
    const metaLayout = options.metaLayout;
    if (
      this.inlineTags === inlineTags &&
      this.useTextColours === useTextColours &&
      this.mergeSectionLines === mergeSectionLines &&
      this.musicMeta === musicMeta &&
      sameMetaLayout(this.metaLayout, metaLayout)
    )
      return;
    this.inlineTags = inlineTags;
    this.useTextColours = useTextColours;
    this.mergeSectionLines = mergeSectionLines;
    this.musicMeta = musicMeta;
    this.metaLayout = metaLayout;
    this.invalidateDisplaySemantics();
    if (draw) this.draw();
  }

  /**
   * Read-only flow option: lay the body out in up to `count` side-by-side
   * columns, breaking at section boundaries or (preferring those) at any line.
   * 1 or less is the single column. Like the other flow options it applies only
   * to plain read-only views, and a song showing a score stays in one column.
   *
   * `paging` lays the song out for a printout instead: the columns (one
   * included) fill page after page of `pageHeight` layout pixels, the title
   * on the first page only; the layout snapshot then reports its `pages`.
   */
  setColumns(count: number, breakAt: ColumnBreak = "section", draw = true, paging?: { readonly pageHeight: number } | null) {
    const pageHeight = paging && paging.pageHeight > 0 ? paging.pageHeight : 0;
    const columnCount = Math.max(1, Math.floor(count));
    const columns = pageHeight ? { count: columnCount, breakAt, paging: { pageHeight } } : columnCount > 1 ? { count: columnCount, breakAt } : null;
    if (
      this.columns?.count === columns?.count &&
      this.columns?.breakAt === columns?.breakAt &&
      (this.columns?.paging?.pageHeight ?? 0) === (columns?.paging?.pageHeight ?? 0)
    )
      return;
    this.columns = columns;
    this.invalidateDisplaySemantics();
    if (draw) this.draw();
  }

  /** Change only the line-wrapping policy while preserving every display flag. */
  setLineWrapping(autoSplitLines: boolean, shrinkWrappedContent = false, draw = true) {
    if (this.autoSplitLines === autoSplitLines && this.shrinkWrappedContent === shrinkWrappedContent) return;
    this.autoSplitLines = autoSplitLines;
    this.shrinkWrappedContent = shrinkWrappedContent;
    for (const line of this.chordPro?.lines || []) line.invalidateCache();
    this.invalidateDisplaySemantics();
    if (draw) this.draw();
  }

  refreshDisplayProps() {
    this.applyStylesForCurrentTheme();
    this.chordsSizeCache = new VersionedMap<string, number, number>(-1);
    for (const lo of this.chordPro?.lines || []) lo.invalidateCache();
    this.invalidateStyleSemantics();
    this.draw();
  }

  isDiff() {
    return this.differentialDisplay;
  }

  hasDoc() {
    return this.chordPro?.hasDocument;
  }

  genDoc() {
    return this.chordPro?.generateDocument() ?? "";
  }

  get parentDiv() {
    return this.parent_div;
  }

  getLayoutSnapshot(): LayoutSnapshot {
    if (this.domRenderer) return this.domRenderer.getLayoutSnapshot();
    return this.canvasLayout.getSnapshot();
  }

  setViewportAlignedTitleGeometry(width: number, rootOffset: number) {
    this.domRenderer?.setViewportAlignedTitleGeometry(width, rootOffset);
  }

  /** The host's width or pinned layout width has just changed; see `DomSongRenderer.viewportResized`. */
  viewportResized() {
    this.domRenderer?.viewportResized();
  }

  subscribeLayout(listener: LayoutListener) {
    if (this.domRenderer) return this.domRenderer.subscribeLayout(listener);
    return this.canvasLayout.subscribe(listener);
  }

  whenLayoutSettled(afterRevision?: number): Promise<LayoutSnapshot> {
    if (this.domRenderer) return this.domRenderer.whenLayoutSettled(afterRevision);
    return this.canvasLayout.whenSettled(afterRevision);
  }

  private completeDocumentMutation() {
    this.keyAnalysisCache = undefined;
    this.documentRevision += 1;
    this.semanticDocumentText = this.chordProCode;
    this.invalidateDisplaySequence();
  }

  /**
   * Records that this host fits the song to a pane (see `fitsToPane`). It is a
   * display-semantics change, so it must advance the display revision — the
   * renderer's commit key is built from those revisions, and without the bump a
   * layout committed before the first `fitToPane` would never be recomputed.
   */
  markFitsToPane() {
    if (this.fitsToPane) return;
    this.fitsToPane = true;
    this.invalidateDisplaySemantics();
  }

  private invalidateDisplaySemantics() {
    this.displayRevision += 1;
    // The projection is a pure function of the document, read-only mode, the
    // instruction list and the projection mode. Every change to those bumps one
    // of these revisions, so dropping the cache here keeps the previously
    // recomputed-every-draw raw synthesis correct now that it is cached.
    this.invalidateDisplaySequence();
  }

  /**
   * Drops the cached raw/instructed projection. Every site that replaces the
   * document, the instruction list, or the projection mode must call this so
   * the display plan re-projects.
   */
  private invalidateDisplaySequence() {
    this.displaySequence = undefined;
    this.displayLines = undefined;
    this.instructedSectionGroups = undefined;
    this.instructedSectionLabels = undefined;
  }

  private invalidateStyleSemantics() {
    this.styleRevision += 1;
  }

  private acceptDisplayOnlyDocumentProjection() {
    this.keyAnalysisCache = undefined;
    this.semanticDocumentText = this.chordProCode;
  }

  /**
   * Chord-diagram integration for the DOM backend. The renderer owns the
   * region, the placement policy and the diagram elements' lifecycle, while
   * chord identification/drawing stay here because they depend on the chord
   * selector and drawer.
   */
  private createDiagramInput(): DomDiagramInput | null {
    // Gated on `chordBoxType` alone: diagrams are NOT readonly-only.
    if (!this.chordPro || !this.chordBoxType) return null;
    const chordBoxType = this.chordBoxType;
    const sequence = this.getDisplaySequence();
    const document = sequence?.document ?? this.chordPro;
    const chords = collectChordDiagramLabels(document, this.system, this.chordFormat, this.readOnly, this.displayNormalizedChord, sequence);
    return {
      chords,
      size: chordBoxType === "PIANO" ? this.displayProps.pianoChordSize : this.displayProps.guitarChordSize,
      revision: this.chordVariantRevision,
      targetRatio: this.targetRatio,
      canRender: (chord) =>
        chordBoxType === "PIANO" ? !!this.system.identifyChord(chord) : !!(this.getActualChordLayout(chord) && this.chordSelector),
      draw: (chord, svg) => this.drawDomChordDiagram(chordBoxType, chord, svg),
    };
  }

  private drawDomChordDiagram(chordBoxType: ChordBoxType, chord: string, svg: SVGSVGElement) {
    const size = chordBoxType === "PIANO" ? this.displayProps.pianoChordSize : this.displayProps.guitarChordSize;
    // Paper takes no taps: a print surface draws the diagrams only.
    if (!svg.dataset.ppDiagramBound && !this.printSurface) {
      svg.dataset.ppDiagramBound = "1";
      svg.style.cursor = "pointer";
      // Variant cycling (drag) / play (tap). These listeners live on
      // renderer-owned svg nodes and are removed with them. Mouse and touch
      // share one gesture resolution so both pointer types behave identically:
      // a >10px move cycles the fingering variant, a tap plays the chord.
      const applyGesture = (dx: number, dy: number) => {
        if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
          const offset = dx < 0 || dy < 0 ? -1 : 1;
          this.cycleChordVariant(chord, offset);
        } else {
          const BoxType = chordBoxType === "PIANO" ? PianoChordHitBox : GuitarChordHitBox;
          this.playChord(new BoxType(0, 0, size.width, size.height, chord));
        }
      };
      let mouseDownPos: { x: number; y: number } | null = null;
      svg.addEventListener("mousedown", (e: MouseEvent) => {
        e.stopPropagation();
        mouseDownPos = { x: e.offsetX, y: e.offsetY };
      });
      svg.addEventListener("mouseup", (e: MouseEvent) => {
        e.stopPropagation();
        if (!mouseDownPos) return;
        const dx = e.offsetX - mouseDownPos.x;
        const dy = e.offsetY - mouseDownPos.y;
        mouseDownPos = null;
        applyGesture(dx, dy);
      });
      // Touch: synthetic mouse events don't carry usable offsetX/offsetY, so the
      // parent touch pipeline can't tell a drag from a tap on the diagram. Own
      // the gesture directly from touch coordinates and suppress both the parent
      // pipeline (stopPropagation) and the browser's compatibility mouse events
      // (preventDefault) so the diagram is never handled twice.
      let touchStartPos: { x: number; y: number } | null = null;
      svg.addEventListener(
        "touchstart",
        (e: TouchEvent) => {
          if (e.changedTouches.length !== 1) return;
          e.stopPropagation();
          e.preventDefault();
          const t = e.changedTouches[0];
          touchStartPos = { x: t.clientX, y: t.clientY };
        },
        { passive: false }
      );
      svg.addEventListener("touchend", (e: TouchEvent) => {
        if (!touchStartPos || e.changedTouches.length !== 1) return;
        e.stopPropagation();
        const t = e.changedTouches[0];
        const dx = t.clientX - touchStartPos.x;
        const dy = t.clientY - touchStartPos.y;
        touchStartPos = null;
        applyGesture(dx, dy);
      });
    }
    // Resolution-independent: the svg carries a viewBox at the diagram's nominal
    // size and scales with the fit-to-screen transform WITHOUT rasterizing, so a
    // large scale factor no longer blurs the diagram (the old fixed-size canvas
    // backing store did).
    this.chordBoxDrawSvg(chordBoxType, chord, svg, size);
  }

  private cycleChordVariant(chord: string, offset: number) {
    this.chordVariantCache.set(chord, (this.chordVariantCache.get(chord) || 0) + offset);
    this.chordVariantRevision += 1;
    this.draw();
  }

  private createDomRendererInput(): DomSongRendererInput | null {
    if (!this.chordPro) return null;
    return {
      document: this.chordPro,
      system: this.system,
      display: this.displayProps,
      directives: this.directiveStyles,
      chordFormat: this.chordFormat,
      showTitle: this.showTitle,
      showMeta: this.showMeta,
      showTags: this.showTag,
      abbreviateTags: this.abbrevTag,
      inlineTags: this.inlineTags,
      mergeSectionLines: this.mergeSectionLines,
      musicMeta: this.musicMeta,
      metaLayout: this.metaLayout,
      columns: this.columns,
      readOnly: this.readOnly,
      differential: this.differentialDisplay,
      instructionsMode: this.instructionsRenderMode,
      widthPolicy: this.autoSplitLines ? (this.shrinkWrappedContent ? "WRAP_CONTENT" : "FIT_WIDTH") : "FIT_PAGE",
      clipMetaToSongWidth: this.fitsToPane,
      viewportAlignedTitle: this.viewportAlignedTitle,
      sequence: this.getDisplaySequence(),
      isDark: this.isDark,
      highlight: this.highlighted,
      highlightOpacity: this.highlightOpacity,
      diagrams: this.createDiagramInput(),
      editing: this.createDomEditingInput(),
      metaInputs: this.readOnly ? null : this.getDomMetaInputHost(),
      chordStrip: this.createDomChordStripInput(),
      keyAnalysis: this.displayKeyAnalysis(),
      musicMetaKeyAnalysis: this.musicMetaKeyAnalysis(),
      localize: (key) => this.localize(key),
      language: this.songLanguage,
      overlayRevMoveCost: Settings.current.chordRevMoveCost,
      overlayFwdMoveCost: Settings.current.chordFwdMoveCost,
      moveChordsOnly: Settings.current.moveChordsOnly,
      documentRevision: this.documentRevision,
      displayRevision: this.displayRevision,
      styleRevision: this.styleRevision,
    };
  }

  /**
   * Editing decorations for the DOM backend. Lines and chords are passed by
   * OBJECT identity — never index — and columns stay the editor's UTF-16
   * offsets; the renderer clamps display to valid visual boundaries via its
   * caret stops. Covers the lyric caret/selection, chord and tag raw-text
   * caret/selection, the drag ghost and drop marker, and marking state.
   */
  private createDomEditingInput(): DomEditingInput | null {
    if (this.readOnly || !this.chordPro) return null;
    const caret = this.actionTarget instanceof ChordProLine && this.cursorPos != null ? { line: this.actionTarget, column: this.cursorPos } : null;
    let selection: DomEditingInput["selection"] = null;
    if (
      this.selectionStart instanceof ChordProSelection &&
      this.selectionEnd instanceof ChordProSelection &&
      this.comparePositions(this.selectionStart, this.selectionEnd) !== 0
    ) {
      const lines = this.chordPro.lines;
      if (lines.length > 0) {
        const clampLine = (index: number) => Math.max(0, Math.min(index, lines.length - 1));
        const startIndex = clampLine(this.selectionStart.line);
        const endIndex = clampLine(this.selectionEnd.line);
        // `selectAll` deliberately points one PAST the last line (a legacy
        // quirk its canvas paint loop tolerates); clamp it to the last line's
        // trailing boundary for the renderer.
        const endColumn = this.selectionEnd.line >= lines.length ? lines[endIndex].lyrics.length : this.selectionEnd.col;
        selection = { startLine: lines[startIndex], startColumn: this.selectionStart.col, endLine: lines[endIndex], endColumn };
      }
    }

    // Chord and tag editing share the editor's NUMBER-valued selection state
    // (lyric selection uses `ChordProSelection`), so the action target decides
    // which raw text those offsets belong to.
    const textRange = {
      caret: typeof this.cursorPos === "number" ? this.cursorPos : null,
      selectionStart: typeof this.selectionStart === "number" ? this.selectionStart : null,
      selectionEnd: typeof this.selectionEnd === "number" ? this.selectionEnd : null,
    };
    const chordText = this.actionTarget instanceof ChordProChord ? { chord: this.actionTarget, ...textRange } : null;
    const tagText =
      this.actionTarget instanceof ChordProTagHitBox && !this.sectionReferenceDrag ? { line: this.actionTarget.target, ...textRange } : null;

    let drag: DomEditingInput["drag"] = null;
    if (
      this.actionTarget instanceof ChordTemplateHitBox ||
      (this.actionTarget instanceof ChordProChordHitBox && this.dragData instanceof ChordProDragStart)
    ) {
      const box = this.actionTarget;
      const target = this.chordDropTarget;
      drag = {
        kind: "chord",
        chord: box instanceof ChordProChordHitBox ? box.chord : null,
        text: box instanceof ChordProChordHitBox ? box.chord.text : box.chord,
        left: box.left,
        top: box.top,
        marker: target
          ? {
              x: target.markerX,
              y: target.lyricsTop + this.displayProps.lyricsLineHeight / 2 - 2 * this.displayProps.chordBorder - this.displayProps.chordLyricSep,
            }
          : null,
        outcome: this.chordDragOutcome(box),
      };
    } else if (this.actionTarget instanceof ChordProTagHitBox && this.sectionReferenceDrag) {
      const { point, target } = this.sectionReferenceDrag;
      drag = {
        kind: "section",
        text: this.actionTarget.label,
        left: point.x,
        top: point.y,
        marker: target ? { y: target.y } : null,
      };
    }

    return { caret, selection, chordText, tagText, drag };
  }

  /**
   * Chord-template strip input. The controller resolves the safe
   * token model and owns the gestures; the renderer owns the nodes and the
   * gutter geometry.
   */
  private createDomChordStripInput(): DomChordStripInput | null {
    if (this.readOnly || !this.chordPro) return null;
    const chordSet = new Map<string, string>();
    let displayNormalizedChord = this.displayNormalizedChord;
    this.chordPro.forAllChords((chord) => {
      const details = this.getChordDetails(chord);
      if (!details) return;
      const suffix = details.bassNote ? "/" + details.bassNote : "";
      const key = details.baseNote + details.normalized + suffix;
      const value = details.baseNote + details.modifier + suffix;
      if (!displayNormalizedChord) {
        const prev = chordSet.get(key);
        if (prev) displayNormalizedChord = prev !== value;
      }
      chordSet.set(key, value);
    });
    const chords: string[] = [];
    chordSet.forEach((value) => chords.push(value));
    if (chords.length === 0) return null;
    return {
      chords: chords.sort(),
      gap: Math.max(0, 0.5 * getRootFontSizePx()),
      visual: (chord) =>
        buildChordVisualModel({
          chord,
          chordDetails: this.getChordDetails(chord),
          system: this.system,
          chordFormat: this.chordFormat,
          readOnly: this.readOnly,
        }),
      onPointerDown: (chord, event) => this.beginTemplateDrag(chord, event),
      onDoubleClick: (chord, event) => {
        event.stopPropagation();
        if (!this.chordSelector || !this.multiChordChangeEnabled) return;
        const box = new ChordTemplateHitBox(0, 0, 0, this.displayProps.chordLineHeight, chord);
        if (!this.readOnly) this.changeActionTarget(box);
        this.chordSelector.showDialog(chord, this.readOnly, this.isDark, undefined, this);
      },
    };
  }

  /**
   * Starts a chord-template drag from the strip. Shared by both backends: the
   * canvas strip items call it from their own listeners, the DOM strip through
   * the renderer's `DomChordStripInput` port.
   */
  private beginTemplateDrag(chord: string, e: MouseEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const startPos = this.normalizeClientPos(e.clientX, e.clientY);
    const width = this.measureChordWidth(chord);
    this.changeActionTarget(new ChordTemplateHitBox(startPos.x, startPos.y, width, this.displayProps.chordLineHeight, chord));
    this.dragData = null;
    this.chordDropTarget = null;
    this.chordDragOverStrip = false;
    this.cursorPos = null;
    this.selectionStart = null;
    this.selectionEnd = null;
    this.lastMouseDown = { x: startPos.x, y: startPos.y };
    this.draw();
  }

  /**
   * Drag cursor for the ACTIVE song surface. The canvas is detached while the
   * DOM backend is mounted, so styling it would silently do nothing.
   */
  private setSurfaceCursor(cursor: string) {
    const surface = this.domRenderer?.element;
    if (!surface) return;
    surface.style.cursor = cursor;
    // The song's own cursors (the strip's grab) give way to the drag's.
    surface.classList.toggle("chp-dom-drag-active", !!cursor);
  }

  /**
   * Chord-text width in the chord font, for drag-ghost box sizing. Measured
   * through the DOM renderer's batched `DomTextMeasurer`. A raw-text width is
   * an adequate ghost dimension; the visible chord is laid out by the renderer.
   */
  private measureChordWidth(chord: string) {
    return this.domRenderer?.measureTextWidth(chord, this.displayProps.chordFont) ?? this.displayProps.chordLineHeight;
  }

  /**
   * Metadata-input host for the DOM backend. The SAME `metaInputs` map
   * entries are mounted into the renderer's normal-flow
   * meta rows, so `createState`/`applyState` (undo action target), Tab/arrow
   * navigation via `selectMetaData`, and the input listeners all keep working.
   * The renderer re-mounts these elements by identity across commits, which is
   * what preserves focus and IME composition through a full keyed reconcile.
   */
  private getDomMetaInputHost(): DomMetaInputHost {
    if (this.domMetaInputHost) return this.domMetaInputHost;
    this.domMetaInputHost = {
      mount: (meta, container) => {
        let el = this.metaInputs.get(meta.name);
        if (!el) {
          el = this.createMetaRow(meta.name);
          this.metaInputs.set(meta.name, el);
        }
        // Normal-flow hosting: the renderer's wrapper row carries the
        // geometry (height/font/color/indent), so the controller row fills it.
        el.row.style.position = "relative";
        el.row.style.left = "";
        el.row.style.top = "";
        el.row.style.width = "100%";
        el.row.style.height = "100%";
        el.row.style.font = "inherit";
        el.row.style.color = "inherit";
        el.row.style.backgroundColor = "transparent";
        el.row.style.pointerEvents = this.readOnly ? "none" : "auto";
        const align = container.style.textAlign || meta.align;
        el.row.dataset.requestedAlign = meta.align;
        el.row.dataset.safeCenter = this.viewportAlignedTitle && meta.name === "title" ? "true" : "";
        el.row.style.textAlign = align;
        el.row.style.justifyContent = align === "right" ? "flex-end" : align === "center" ? "center" : "";
        el.prefix.style.font = "inherit";
        el.prefix.style.color = "inherit";
        const prefix = this.directiveStyles[meta.name]?.prefix ?? "";
        el.prefix.textContent = prefix ? prefix + ":\u00a0" : "";
        el.value.readOnly = this.readOnly;
        // The input edits the RAW metadata value; readonly key adornments
        // (signature/robot symbols) exist only in the readonly text path.
        const raw = this.chordPro?.getMeta(meta.name) ?? "";
        if (meta.name === "key") el.value.placeholder = raw ? "" : this.displayKeyAnalysis()?.key || "";
        if (document.activeElement !== el.value && el.value.value !== raw) el.value.value = raw;
        this.updateMetaInputWidth(meta.name, raw);
        if (el.row.parentElement !== container) container.replaceChildren(el.row);
      },
      relayout: (name) => this.updateMetaInputWidth(name),
      prune: (live) => {
        for (const [name, el] of [...this.metaInputs]) {
          if (live.has(name)) continue;
          el.row.remove();
          this.metaInputs.delete(name);
        }
      },
    };
    return this.domMetaInputHost;
  }

  /**
   * The instructions source pane temporarily replaces the DOM song surface this
   * editor instance would normally expose. Reconciliation must not make that
   * surface visible again while the instructions binding owns the host.
   */
  private syncPrimarySurfaceVisibility() {
    const available = !this.instructionEditorActive;
    if (this.domRenderer) this.domRenderer.element.style.display = available ? "" : "none";
  }

  /**
   * Mounts or updates the DOM song renderer — the only backend. It commits the
   * frame on a `requestAnimationFrame`, so this is the single render entry point
   * every controller mutation funnels through `draw()`.
   */
  private reconcileRenderBackend(category: InvalidationCategory = "structure") {
    const input = this.createDomRendererInput();
    if (!input) {
      // No document to project yet; nothing to mount. A bound instructions pane
      // still needs its hide state kept in sync.
      this.syncPrimarySurfaceVisibility();
      return;
    }

    if (this.domRenderer) this.domRenderer.update(input, category);
    else {
      this.domRenderer = new DomSongRenderer(this.parent_div, input);
      // The DOM backend commits on a frame. The hook is deliberately gated by
      // keyboard/text editing so an ordinary render cannot undo a user's
      // intentional scroll away from the caret.
      this.domCaretScrollUnsubscribe = this.domRenderer.subscribeLayout(() => {
        if (!this.domCaretScrollPending) return;
        this.domCaretScrollPending = false;
        this.scrollDomCaretIntoView();
      });
    }
    this.syncPrimarySurfaceVisibility();
    if (this.highlightScrollPending) this.requestHighlightScroll();
  }

  private requestDomCaretScroll() {
    if (this.disposed || this.readOnly || this.drawingSuppressed || !this.domRenderer) return;
    if (!this.actionTarget || this.cursorPos == null) return;
    this.domCaretScrollPending = true;
  }

  /**
   * Keeps the DOM caret visible: only a caret outside the viewport scrolls,
   * and it lands with a small editing margin inside the edge.
   */
  private scrollDomCaretIntoView() {
    if (this.disposed || this.readOnly) return;
    if (!this.actionTarget || this.cursorPos == null) return;
    const caret = this.domRenderer?.getCaretClientRect();
    const scrollTarget = this.findCaretScrollContainer(this.parent_div);
    if (!caret || !scrollTarget) return;

    const targetRect = scrollTarget.getBoundingClientRect();
    const targetLeft = targetRect.left + scrollTarget.clientLeft;
    const targetTop = targetRect.top + scrollTarget.clientTop;
    const targetRight = targetLeft + scrollTarget.clientWidth;
    const targetBottom = targetTop + scrollTarget.clientHeight;
    const visualViewport = window.visualViewport;
    const visualLeft = visualViewport?.offsetLeft ?? 0;
    const visualTop = visualViewport?.offsetTop ?? 0;
    const visualRight = visualLeft + (visualViewport?.width ?? window.innerWidth);
    const visualBottom = visualTop + (visualViewport?.height ?? window.innerHeight);
    const viewportLeft = Math.max(targetLeft, visualLeft);
    const viewportTop = Math.max(targetTop, visualTop);
    const viewportRight = Math.min(targetRight, visualRight);
    const viewportBottom = Math.min(targetBottom, visualBottom);
    const style = window.getComputedStyle(scrollTarget);
    const allowsScroll = (overflow: string) => overflow === "auto" || overflow === "scroll" || overflow === "overlay";
    const marginX = Math.max(8, caret.height / 2);
    const marginY = Math.max(8, caret.height);

    // Android WebView and some mobile browsers overlay the keyboard without
    // shrinking the layout viewport. Add temporary content after the song so
    // the internal page can scroll a bottom caret above that covered region.
    const coveredHeight = Math.max(0, targetBottom - visualBottom);
    this.updateDomCaretScrollSpacer(scrollTarget, coveredHeight > 1 ? coveredHeight + marginY : 0);

    let left = scrollTarget.scrollLeft;
    let top = scrollTarget.scrollTop;

    if (allowsScroll(style.overflowX)) {
      if (caret.left < viewportLeft) left += caret.left - viewportLeft - marginX;
      else if (caret.right > viewportRight) left += caret.right - viewportRight + marginX;
    }
    if (allowsScroll(style.overflowY)) {
      if (caret.top < viewportTop) top += caret.top - viewportTop - marginY;
      else if (caret.bottom > viewportBottom) top += caret.bottom - viewportBottom + marginY;
    }

    left = Math.max(0, Math.min(left, scrollTarget.scrollWidth - scrollTarget.clientWidth));
    top = Math.max(0, Math.min(top, scrollTarget.scrollHeight - scrollTarget.clientHeight));
    if (left !== scrollTarget.scrollLeft || top !== scrollTarget.scrollTop) scrollTarget.scrollTo({ left, top });
  }

  private updateDomCaretScrollSpacer(target: HTMLElement, height: number) {
    if (height <= 1) {
      this.clearDomCaretScrollSpacer();
      return;
    }
    if (!this.domCaretScrollSpacer || this.domCaretScrollSpacerTarget !== target) {
      this.clearDomCaretScrollSpacer();
      const spacer = document.createElement("div");
      spacer.className = "chp-dom-keyboard-scroll-spacer";
      spacer.setAttribute("aria-hidden", "true");
      spacer.style.pointerEvents = "none";
      spacer.style.width = "1px";
      target.appendChild(spacer);
      this.domCaretScrollSpacer = spacer;
      this.domCaretScrollSpacerTarget = target;
    }
    this.domCaretScrollSpacer.style.height = `${Math.ceil(height)}px`;
  }

  private clearDomCaretScrollSpacer() {
    this.domCaretScrollSpacer?.remove();
    this.domCaretScrollSpacer = null;
    this.domCaretScrollSpacerTarget = null;
  }

  getCapo() {
    return this.chordPro?.capo ?? 0;
  }

  getKey() {
    return this.chordPro?.key || this.displayKeyAnalysis()?.key || undefined;
  }

  getDisplayKey(viewportTop?: number): { name: string; inferred: boolean } | null {
    const declared = this.system.getKey(this.chordPro?.key ?? "");
    const analysis = this.displayKeyAnalysis();
    let key = declared ?? this.system.getKey(analysis?.key ?? "");
    if (viewportTop !== undefined) {
      const surface = this.displayScrollSurface();
      const geometry = this.domRenderer?.getGeometryIndex();
      if (surface && geometry) {
        const top = (viewportTop - surface.rect.top) / surface.logicalToDisplay;
        // Use the uppermost musical row, including lyrics whose repeated chords
        // are hidden. Keep the last key when scrolling past the music. A score
        // numbers its chords from its own K: field.
        for (const { occurrence, bottom } of geometry.occurrences) {
          if (occurrence.kind === "comment") continue;
          if (occurrence.kind === "lyrics" && !occurrence.chords.length && !occurrence.text.trim()) continue;
          const name = (occurrence.kind === "abc" ? this.domRenderer?.getAbcScoreKey(occurrence.id) : undefined) ?? occurrence.key;
          const localKey = name ? this.system.getKey(name) : undefined;
          if (!localKey) continue;
          key = localKey;
          if (bottom > top) break;
        }
      }
    }
    return key ? { name: key.name, inferred: !declared } : null;
  }

  setDisplayMode(
    title: boolean,
    meta: boolean,
    tag: boolean,
    abbrevTag: boolean,
    autoSplitLines: boolean,
    chordFlags: number,
    chordBoxType?: ChordBoxType,
    keepDrawingSuppressed?: boolean,
    shrinkWrappedContent = false
  ) {
    let updateRequired = false;
    let chordVisualFormatChanged = false;
    if (this.showTitle !== title) {
      this.showTitle = title;
      updateRequired = true;
    }
    if (this.showMeta !== meta) {
      this.showMeta = meta;
      updateRequired = true;
    }
    if (this.showTag !== tag) {
      this.showTag = tag;
      updateRequired = true;
    }
    if (this.abbrevTag !== abbrevTag) {
      this.abbrevTag = abbrevTag;
      updateRequired = true;
    }
    if (this.autoSplitLines !== autoSplitLines) {
      this.autoSplitLines = autoSplitLines;
      updateRequired = true;
    }
    if (this.shrinkWrappedContent !== shrinkWrappedContent) {
      this.shrinkWrappedContent = shrinkWrappedContent;
      updateRequired = true;
    }
    if (this.chordFormat !== chordFlags) {
      this.chordFormat = chordFlags;
      this.refreshAbcEditorDefaults();
      updateRequired = true;
      chordVisualFormatChanged = true;
    }
    if (chordBoxType !== undefined && this.chordBoxType !== chordBoxType) {
      this.chordBoxType = chordBoxType;
      updateRequired = true;
    }
    if (updateRequired) {
      if (this.chordPro) for (const line_obj of this.chordPro.lines) line_obj.invalidateCache();
      this.invalidateDisplaySemantics();
      if (chordVisualFormatChanged) this.invalidateStyleSemantics();
      this.draw(keepDrawingSuppressed);
    }
  }

  enableInstructionRendering(mode: InstructionsRenderMode, draw = true) {
    if (this.instructionsRenderMode !== mode) {
      this.instructionsRenderMode = mode;
      this.invalidateDisplaySequence();
      this.invalidateDisplaySemantics();
    }
    if (draw) this.draw();
  }

  /** Whether the current instructions rendering collapses a repeated section, which "FULL" would show in full. */
  hasCollapsedRepeats(): boolean {
    const sequence = this.getDisplaySequence();
    return !!sequence && hasCollapsedRepeats(sequence);
  }

  /** How readonly raw order shows the song's comments (see `CommentDisplayMode`). */
  setCommentDisplay(mode: CommentDisplayMode, draw = true) {
    if (this.commentDisplay !== mode) {
      this.commentDisplay = mode;
      this.invalidateDisplaySequence();
      this.invalidateDisplaySemantics();
    }
    if (draw) this.draw();
  }

  /** How readonly projections show ABC blocks: notation, chord grid or not at all. */
  setAbcDisplayMode(mode: AbcDisplayMode, draw = true) {
    if (this.abcDisplayMode !== mode) {
      this.abcDisplayMode = mode;
      this.invalidateDisplaySemantics();
    }
    if (draw) this.draw();
  }

  setReadOnly(readOnly: boolean, multiChordChangeEnabled?: boolean) {
    if (multiChordChangeEnabled !== undefined) this.multiChordChangeEnabled = multiChordChangeEnabled;

    if (this.chordPro && this.readOnly !== readOnly) {
      for (const line of this.chordPro.lines) line.invalidateCache();
      this.readOnly = readOnly;
      this.invalidateDisplaySequence();
      this.invalidateDisplaySemantics();

      // Toggle existing meta inputs between editable and inert
      for (const [, el] of this.metaInputs) {
        el.value.readOnly = readOnly;
        el.row.style.pointerEvents = readOnly ? "none" : "auto";
      }

      this.clearActionState();
      this.draw();
    }
  }

  clearActionState() {
    if (this.actionTarget instanceof ChordProChord) {
      this.actionTarget.text = this.actionTarget.text.trim();
      this.actionTarget.line.invalidateCache();
    }

    this.changeActionTarget(null);
    this.cursorPos = null;
    this.selectionStart = null;
    this.selectionEnd = null;
    this.dragData = null;
    this.chordDropTarget = null;
    this.chordDragOverStrip = false;
    this.sectionReferenceDrag = null;
  }

  private cancelDrag() {
    const draggingChord = this.actionTarget instanceof ChordProChordHitBox && this.dragData instanceof ChordProDragStart;
    if (!(this.actionTarget instanceof ChordTemplateHitBox) && !draggingChord && !this.sectionReferenceDrag) return;
    this.clearActionState();
    this.lastMouseDown = null;
    this.setSurfaceCursor("");
    this.draw();
  }

  createState() {
    let target: number | string | ChordPosition | TagPosition | null = null;

    if (this.actionTarget) {
      if (this.actionTarget instanceof ChordProLine) target = this.actionTarget.getLineIndex();
      else if (this.actionTarget instanceof ChordProChord || this.actionTarget instanceof ChordProChordHitBox) {
        const chord = this.actionTarget instanceof ChordProChord ? this.actionTarget : this.actionTarget.chord;
        target = { line: chord.line.getLineIndex(), chord: chord.line.chords.indexOf(chord) };
      } else if (this.actionTarget instanceof ChordProTagHitBox) {
        target = { line: this.actionTarget.target.getLineIndex(), tag: this.actionTarget.parameter };
      }
    }

    // Check if a metadata HTML input is focused
    if (!target) {
      for (const [styleName, el] of this.metaInputs) {
        if (el.value === document.activeElement) {
          target = styleName;
          break;
        }
      }
    }

    const data = this.chordPro?.generateDocument(true).replace(/\n$/, "") ?? "";
    const marks = this.marks;
    const caret = this.currentCaretChords(this.actionTarget, this.cursorPos);
    const untrimmedComments: [number, string][] = [];
    this.chordPro?.lines.forEach((line, index) => {
      if (line.isComment && line.lyrics !== line.lyrics.trim()) untrimmedComments.push([index, line.lyrics]);
    });
    return {
      data: marks ? data + "\n# notes: " + marks : data,
      cursorTarget: target || 0,
      cursorPos: this.cursorPos || 0,
      untrimmedComments,
      caretChords: caret ? { before: caret.before.map((chord) => caret.line.chords.indexOf(chord)), keptBreak: caret.keptBreak } : undefined,
      shift: this.currentShift,
    };
  }

  saveState() {
    if (this.inApplyState) return;
    const fresh = this.freshInsertion;
    // The first edit of a just inserted placeholder completes the insertion.
    if (fresh && (fresh === this.actionTarget || fresh === this.activeAbcBlock)) {
      this.typingRun = null;
      this.freshInsertion = null;
      return;
    }
    this.pushUndoState(this.createState());
  }

  /** Records a state taken before an edit as a new undo step. */
  private pushUndoState(state: ChordProEditorState) {
    if (this.inApplyState) return;
    this.typingRun = null;
    this.freshInsertion = null;
    this.redoBuffer = [];
    this.undoBuffer.push(state);
    if (this.undoBuffer.length > this.maxUndoSize) this.undoBuffer.splice(0, this.undoBuffer.length - this.maxUndoSize);
  }

  applyState(state: ChordProEditorState) {
    this.inApplyState = true;
    this.typingRun = null;
    this.freshInsertion = null;
    this.caretChords = null;

    try {
      const target = state.cursorTarget;

      this.clearActionState();
      this.chordPro = new ChordProDocument(this.system, state.data);
      for (const [index, text] of state.untrimmedComments ?? []) {
        const line = this.chordPro.lines[index];
        if (line?.isComment) {
          line.setLyrics(text);
          line.genText();
        }
      }
      this.applyMarks(state.data);
      if (state.shift !== undefined) this.currentShift = state.shift;
      this.completeDocumentMutation();
      this.cursorPos = state.cursorPos;

      if (typeof target === "string") {
        // Metadata target: focus the HTML input if available.
        const metaEl = this.metaInputs.get(target);
        if (metaEl && metaEl.value instanceof HTMLInputElement) metaEl.value.focus();
      } else if (typeof target !== "number" && "tag" in target) {
        // A section label, resolved like a click on it would.
        const line = this.chordPro.lines[target.line];
        if (line?.styles.has(target.tag))
          this.changeActionTarget(new ChordProTagHitBox(0, 0, 0, 0, line, target.tag, line.getTagInfo().tag.toString()));
        else if (line) this.changeActionTarget(line);
      } else if (typeof target !== "number") {
        // Chord target, resolved straight from the restored document by line
        // and chord ordinal — no paint has to happen first.
        const chord = this.chordPro.lines[target.line]?.chords[target.chord];
        if (chord) this.changeActionTarget(chord);
      } else {
        const line = this.chordPro.lines[target];
        this.changeActionTarget(line);
        const caret = state.caretChords;
        if (line && caret)
          this.caretChords = {
            line,
            column: state.cursorPos,
            before: line.chords.filter((_, index) => caret.before.includes(index)),
            keptBreak: caret.keptBreak,
            code: this.chordProCode,
          };
      }

      this.draw();
    } finally {
      this.inApplyState = false;
    }
  }

  undo() {
    if (this.undoBuffer.length > 0) {
      const state = this.undoBuffer.pop();
      this.redoBuffer.push(this.createState());
      if (state) this.applyState(state);
    }
  }

  redo() {
    if (this.redoBuffer.length > 0) {
      const state = this.redoBuffer.pop();
      this.undoBuffer.push(this.createState());
      if (state) this.applyState(state);
    }
  }

  changeActionTarget(target: ActionTarget) {
    if (this.actionTarget !== target) {
      this.typingRun = null;
      if (this.freshInsertion instanceof ChordProChord) this.freshInsertion = null;
      if (this.actionTarget instanceof ChordProChord) {
        const chord = this.actionTarget;
        chord.text = chord.text.trim();
        if (!chord.text) chord.line.removeChord(chord);
        chord.line.genText();
        this.draw();
      }
      this.actionTarget = target;
    }
  }

  moveChord(chord: ChordProChord, offset: number) {
    const line_obj = chord.line;
    if (offset > 0) {
      let limit = line_obj.text.length,
        next = false;
      for (const ch of line_obj.chords) {
        if (next) {
          limit = ch.pos;
          break;
        }
        next = ch === chord;
      }
      chord.pos = Math.min(chord.pos + offset, limit);
    } else if (offset < 0) {
      let limit = 0;
      for (let i = 1, length = line_obj.chords.length; i < length; ++i)
        if (line_obj.chords[i] === chord) {
          limit = line_obj.chords[i - 1].pos + 1;
          break;
        }
      chord.pos = Math.max(chord.pos + offset, limit);
    } else return;
    chord.line.genText();
  }

  convertChordPrefixToPos(chord: ChordProChord) {
    let offset = 0;
    chord.text = chord.text.replace(/^\s+/g, (s) => {
      if (this.cursorPos) this.cursorPos -= Math.min(s.length, this.cursorPos);
      for (const c of s) offset += c === " " ? 1 : 4;
      return "";
    });
    this.moveChord(chord, offset);
  }

  /** A cut cannot take just a break between incompatible lines. */
  private isProtectedBreak() {
    const start = this.selectionStart;
    const end = this.selectionEnd;
    if (!this.chordPro || !(start instanceof ChordProSelection) || !(end instanceof ChordProSelection)) return false;
    if (!start.col || end.line !== start.line + 1 || end.col !== 0) return false;
    const first = this.chordPro.lines[start.line];
    const last = this.chordPro.lines[end.line];
    return !!last && start.col === first.lyrics.length && !first.canJoinWith(last);
  }

  /**
   * Removes the selection; true when it changed the document. The selection
   * ends either way. A cut or a paste over the selection (`likeCopy`) takes the
   * chords a copy of the selection takes (see `getSelectedChordProTextWithDirectives`);
   * typing over a selection keeps the chord at its start, as a lyric correction
   * expects. Chords that followed the selection stay with the text after the
   * caret (`caretChords`). Without `record` the caller records the undo step.
   */
  eraseSelection(likeCopy = false, record = true) {
    if (!this.chordPro) return false;

    if (
      this.selectionStart instanceof ChordProSelection &&
      this.selectionEnd instanceof ChordProSelection &&
      this.comparePositions(this.selectionStart, this.selectionEnd)
    ) {
      const { lines } = this.chordPro;
      const start = this.selectionStart;
      const remember = (line: ChordProLine, column: number, before: ChordProChord[], keptBreak = false) => {
        this.changeActionTarget(line);
        this.cursorPos = column;
        this.caretChords = { line, column, before: before.filter((chord) => line.chords.includes(chord)), keptBreak, code: this.chordProCode };
      };
      // A selection made by Select All ends past the last line, not after a line
      // break: the song keeps its metadata and starts over with one plain line.
      if (start.line === 0 && start.col === 0 && this.selectionEnd.line >= lines.length) {
        this.selectionStart = this.selectionEnd = null;
        const only = lines.length === 1 ? lines[0] : null;
        if (only && isBlankLine(only) && !only.isComment && !only.startsSection && !Array.from(only.styles.keys()).length) {
          remember(only, 0, []);
          return false;
        }
        if (record) this.saveState();
        const line = new ChordProLine(this.chordPro);
        lines.splice(0, lines.length, line);
        this.completeDocumentMutation();
        remember(line, 0, []);
        return true;
      }
      // A song's last score has no end of text to stop at: the selection then takes it.
      const pastSong = this.selectionEnd.line >= lines.length;
      const end =
        !pastSong || lines[lines.length - 1] instanceof ChordProAbc
          ? this.selectionEnd
          : new ChordProSelection(lines.length - 1, lines[lines.length - 1].lyrics.length);
      const first = lines[start.line];
      const last: ChordProLine | undefined = lines[end.line];
      // Check the original endpoint. Past the song, even a final chord-only
      // line is part of the selection, not just the break before it.
      const protectedBreak = this.isProtectedBreak();
      this.selectionStart = this.selectionEnd = null;
      // Past the end of the song from its end: only the end chords a cut takes are left to remove.
      if (
        start.line === end.line &&
        start.col === end.col &&
        !(likeCopy && end.col === first.lyrics.length && first.chords.some((chord) => chord.pos >= end.col))
      ) {
        remember(
          first,
          start.col,
          first.chords.filter((chord) => chord.pos === start.col)
        );
        return false;
      }

      const breakOnly = !!last && end.line === start.line + 1 && start.col === first.lyrics.length && end.col === 0;
      if (breakOnly && !likeCopy && !(first instanceof ChordProAbc)) {
        // Like Delete at the end of the line. deleteLineBreak saves the undo state only when it really joins the lines.
        const before = first.chords.filter((chord) => chord.pos === first.lyrics.length);
        if (!this.deleteLineBreak(first, last)) return false;
        if (this.actionTarget instanceof ChordProLine) remember(this.actionTarget, this.cursorPos ?? 0, before);
        return true;
      }
      // Text before the selection stays on its line; a line break between lines
      // that cannot share a line stays where it is, and a paste can use it again.
      const prefixKept = start.col > 0;
      if (protectedBreak) {
        remember(
          first,
          start.col,
          first.chords.filter((chord) => chord.pos === start.col),
          true
        );
        return false;
      }

      if (record) this.saveState();
      let target: ChordProLine;
      let column = start.col;
      let before: ChordProChord[] = [];
      let keptBreak = false;
      if (start.line === end.line) {
        // A cut takes the chords its copy took; typing over a selection keeps the chord at its start.
        if (likeCopy) {
          const length = first.lyrics.length;
          first.chords = first.chords.filter((chord) => chord.pos < start.col || (chord.pos >= end.col && end.col < length));
        }
        before = first.chords.filter((chord) => chord.pos === start.col);
        first.deleteString(start.col, end.col - start.col);
        target = first;
      } else {
        if (prefixKept && start.col < first.lyrics.length) {
          first.chords = first.chords.filter((chord) => chord.pos < start.col);
          first.deleteString(start.col, first.lyrics.length - start.col);
        }
        let suffixEmptied = false;
        // A selection past the end of the song took the last line's end chords even when it has no text.
        if (last && (end.col > 0 || pastSong)) {
          // A copy, and so a cut, takes a line's end chords with its end, and the source comments before it.
          last.chords = last.chords.filter((chord) => chord.pos >= end.col && !(likeCopy && end.col === last.lyrics.length));
          last.deleteString(0, end.col);
          last.comments = new DifferentialText();
          suffixEmptied = !last.lyrics && !last.chords.length;
        }
        const lastIndex = last ? end.line : lines.length;
        if (!prefixKept) {
          // Only selected line breaks go: the rest of the last line stays, even when empty.
          this.chordPro.removeLines(start.line, lastIndex - start.line);
          if (last) target = last;
          else {
            // Up to the end of the song: an empty line stays where the selection started.
            target = first instanceof ChordProAbc ? this.lyricLineFor(first) : this.lineShapedLike(first);
            lines.splice(start.line, 0, target);
          }
          column = 0;
        } else {
          this.chordPro.removeLines(start.line + 1, lastIndex - start.line - 1);
          before = first.chords.filter((chord) => chord.pos === start.col);
          target = first;
          if (last) {
            if (first.canJoinWith(last)) first.combineWithNext();
            else if (suffixEmptied) this.chordPro.removeLines(last.getLineIndex(), 1);
            else keptBreak = true;
          }
        }
      }
      this.completeDocumentMutation();
      remember(target, column, before, keptBreak);
      return true;
    }

    if (typeof this.selectionStart === "number" && typeof this.selectionEnd === "number" && this.selectionStart !== this.selectionEnd) {
      let text = "";

      if (this.actionTarget instanceof ChordProChord) text = this.actionTarget.text;
      else if (this.actionTarget instanceof ChordProTagHitBox) text = this.actionTarget.target.styles.get(this.actionTarget.parameter);
      else return false;

      this.saveState();
      text = text.substr(0, this.selectionStart) + text.substr(this.selectionEnd);

      if (this.actionTarget instanceof ChordProChord) {
        this.actionTarget.text = text;
        this.actionTarget.line.genText();
      } else if (this.actionTarget instanceof ChordProTagHitBox) this.setTagName(this.actionTarget.target, this.actionTarget.parameter, text);

      this.cursorPos = this.selectionStart;
      this.selectionStart = null;
      this.selectionEnd = null;
      return true;
    }

    return false;
  }

  private updateMouseDownPos(e: MouseEvent, skipTs?: boolean) {
    const suppressTs = !!skipTs || this.suppressNextClickTs;
    this.suppressNextClickTs = false;
    if (!suppressTs) {
      const now = Date.now();
      if (now < this.prevClickTime + 500) {
        this.prevClickTime = 0;
        setTimeout(() => this.onDoubleClick(e), 10);
      }
      this.prevClickTime = now;
    }
    return (this.lastMouseDown = this.normalizeMousePos(e));
  }

  private getActiveMetaInput() {
    if (!(document.activeElement instanceof HTMLInputElement)) return null;
    for (const [, el] of this.metaInputs) if (el.value === document.activeElement) return document.activeElement;
    return null;
  }

  /**
   * True when an event target belongs to a metadata input row in the renderer's
   * normal-flow meta root.
   */
  private isMetaInputTarget(target: EventTarget | null) {
    if (!(target instanceof Node)) return false;
    for (const [, el] of this.metaInputs) if (el.row.contains(target)) return true;
    return false;
  }

  onMouseDown(e: MouseEvent) {
    // The chord dialog closes through its own close button or OK only: a click
    // beside it closed it inside the song but not outside, so it closes nowhere.
    if (this.chordSelector && this.chordSelector.inModal) return;
    this.typingRun = null;

    // Block canvas interaction while ABC editor modal is open
    if (this.abcEditor?.isOpen) return;

    const targetInMeta = this.isMetaInputTarget(e.target);
    if (!targetInMeta) {
      const activeMetaInput = this.getActiveMetaInput();
      if (activeMetaInput) {
        // Leaving metadata editing: blur active meta input so canvas edit can proceed.
        activeMetaInput.blur();
        this.pendingCanvasFocusAfterMetaBlur = true;
      }
    } else {
      this.pendingCanvasFocusAfterMetaBlur = false;
    }

    // Let HTML metadata inputs handle their own events
    if (targetInMeta) {
      return;
    }

    // The DOM chord strip and diagram canvases carry their own listeners that
    // stop propagation, so their taps never reach this handler.

    const box = this.HitTest(e);
    this.lastMouseDownHadHit = !!box;
    if (this.currentlyMarked !== undefined) {
      this.currentlyMarked = new Set();
      if (box instanceof ChordProChordHitBox && box.chord.marked >= 0 && !this.currentlyMarked.has(box.chord)) {
        box.chord.marked = box.chord.marked ? 0 : 1;
        this.currentlyMarked.add(box.chord);
      } else if (box instanceof ChordProLineHitBox && box.target.marked >= 0 && !this.currentlyMarked.has(box.target)) {
        box.target.marked = box.target.marked ? 0 : 1;
        this.currentlyMarked.add(box.target);
      } else return;
      this.updateMouseDownPos(e);
      this.draw();
      return;
    }

    const skipTs = this.suppressNextClickTs;
    this.suppressNextClickTs = false;
    this.updateMouseDownPos(e, skipTs);
    if (this.readOnly) return true;

    // Don't call focus() here — it's called in onMouseUp.
    // Calling textarea.focus() during touchstart interrupts touch gesture
    // tracking on mobile, breaking text selection and chord drag-and-drop.
    if (box) {
      if (box instanceof ChordTemplateHitBox) {
        this.changeActionTarget(box);
        this.dragData = null;
        this.cursorPos = null;
      } else if (box instanceof ChordProChordHitBox) {
        this.changeActionTarget(box);
        this.dragData = null;
        this.chordDropTarget = null;
        this.chordDragOverStrip = false;
        this.cursorPos = null;
      } else if (box instanceof ChordProTagHitBox) {
        this.changeActionTarget(box);
        this.dragData = this.calcCursorPos(box, e);
        this.sectionReferenceDrag = null;
        this.cursorPos = null;
      } else if (box instanceof ChordProLineHitBox) {
        this.dragData = new ChordProSelection(box.target.getLineIndex(), box.column);
        this.changeActionTarget(null);
        this.cursorPos = null;
      }
      // Preserve selection on right-click so the context menu sees it
      if (e.button !== 2) {
        this.selectionStart = null;
        this.selectionEnd = null;
      }
      this.draw();
    }
  }

  private checkChordBoxTouch(lp: Point) {
    if (!this.lastMouseDown) return false;
    const box = this.HitTestCoords(this.lastMouseDown);
    if (box instanceof ChordBoxHitBox) {
      let offset = 0;
      if (lp.x < box.left || lp.y < box.top) offset = -1;
      else if (lp.x > box.left + box.width || lp.y > box.top + box.height) offset = 1;
      if (offset) {
        this.cycleChordVariant(box.chord, offset);
        return true;
      }
      this.playChord(box);
      return true;
    }
    return false;
  }

  handleExternalChordBoxTouch(event: MouseEvent, down: boolean, showChordDialog?: boolean) {
    // The song under the open chord dialog takes no taps.
    if (this.chordSelector?.inModal) return false;
    const pos = this.normalizeMousePos(event);
    if (down) {
      const box = this.HitTestCoords(pos);
      if (box instanceof ChordBoxHitBox || (this.readOnly && (box instanceof ChordProChordHitBox || box instanceof GridChordHitBox))) {
        // The editor's own mousedown stamps this press for double-click
        // detection. Stamping it here too made one click a double click, whose
        // delayed handler closed the dialog a quick click had just opened.
        this.updateMouseDownPos(event, true);
        return box instanceof ChordBoxHitBox;
      }
    } else if (this.checkChordBoxTouch(pos) || (showChordDialog && this.readOnly && this.checkChordBoxOrTemplateHit(event))) {
      this.lastMouseDown = null;
      return true;
    }
    return false;
  }

  onMouseUp(e: MouseEvent, leave = false) {
    if (this.chordSelector && this.chordSelector.inModal) return;

    if (this.currentlyMarked !== undefined) this.currentlyMarked = new Set();

    if (this.readOnly) {
      let rv = true;
      if (this.lastMouseDown) {
        const pos = this.normalizeMousePos(e);
        if (this.checkChordBoxTouch(pos)) {
          e.preventDefault();
          rv = false;
        } else if (!leave && Math.abs(this.lastMouseDown.x - pos.x) <= 10 && Math.abs(this.lastMouseDown.y - pos.y) <= 10) {
          const line_obj = this.onLineSel || this.onLyricsHit ? this.HitTestLine(e) : null;
          if (this.onLineSel && line_obj && line_obj.sourceLineNumber >= 0) {
            this.onLineSel(line_obj.sourceLineNumber);
            e.preventDefault();
            rv = false;
          }

          if (this.onLyricsHit && line_obj && !line_obj.isInstrumental) {
            const mp = this.normalizeMousePos(e);
            const paragraph = this.hitParagraph(mp);
            if (this.isTagColumnHit(mp)) {
              let lineIndex = this.displayedLines.indexOf(line_obj);
              const tag = line_obj.getTagInfo().tag;
              const sameSection = (line: ChordProLine) =>
                line.getTagInfo().tag === tag &&
                line.abcSource === line_obj.abcSource &&
                line.instructedSectionIndex === line_obj.instructedSectionIndex;
              let from = lineIndex;
              let to = lineIndex;
              while (from > 0 && sameSection(this.displayedLines[from - 1])) --from;
              while (to < this.displayedLines.length - 1 && sameSection(this.displayedLines[to + 1])) ++to;
              const lines: string[] = [];
              for (lineIndex = from; lineIndex <= to; ++lineIndex) lines.push(this.displayedLines[lineIndex].lyrics.trim());
              this.onLyricsHit({
                lyrics: lines.join("\n"),
                from: this.displayedLines[from].abcSource?.sourceLineNumber ?? this.displayedLines[from].sourceLineNumber,
                to: (this.displayedLines[to].abcSource?.sourceLineNumber ?? this.displayedLines[to].sourceLineNumber) + 1,
                section: line_obj.instructedSectionIndex,
                abcRange: line_obj.abcSource
                  ? {
                      source: line_obj.abcSource.sourceLineNumber,
                      from: this.displayedLines[from].abcRow ?? line_obj.abcRow ?? 0,
                      to: (this.displayedLines[to].abcRow ?? line_obj.abcRow ?? 0) + 1,
                    }
                  : undefined,
              });
            } else if (paragraph) {
              // A re-wrapped paragraph shows its lines as one unit, so a tap selects them all.
              this.onLyricsHit({
                lyrics: paragraph.map((entry) => entry.line.lyrics.trim()).join("\n"),
                from: paragraph[0].line.sourceLineNumber,
                to: paragraph[paragraph.length - 1].line.sourceLineNumber + 1,
                section: line_obj.instructedSectionIndex,
              });
            } else
              this.onLyricsHit({
                lyrics: line_obj.lyrics.trim(),
                from: line_obj.abcSource?.sourceLineNumber ?? line_obj.sourceLineNumber,
                to: (line_obj.abcSource?.sourceLineNumber ?? line_obj.sourceLineNumber) + 1,
                section: line_obj.instructedSectionIndex,
                abcRange: lineAbcRange(line_obj),
              });
            e.preventDefault();
            rv = false;
          }
        }
        this.lastMouseDown = null;
      }
      return rv;
    }

    const fromMetaHandoff = this.pendingCanvasFocusAfterMetaBlur;

    // Let meta inputs keep native focus/interaction; the DOM chord strip and
    // diagram canvases stop propagation on their own listeners.
    if (!fromMetaHandoff && this.isMetaInputTarget(e.target)) {
      this.cancelDrag();
      return;
    }

    this.pendingCanvasFocusAfterMetaBlur = false;

    this.focus();

    if (this.actionTarget instanceof ChordTemplateHitBox || this.actionTarget instanceof ChordProChordHitBox) {
      this.finishChordDrag(this.actionTarget, e);
      this.dragData = null;
      this.chordDropTarget = null;
      this.chordDragOverStrip = false;
      this.setSurfaceCursor("");
      this.draw();
    } else if (this.actionTarget instanceof ChordProTagHitBox && this.sectionReferenceDrag) {
      const target = this.sectionReferenceDropAt(this.normalizeMousePos(e));
      if (target && this.chordPro) {
        this.saveState();
        const comment = new ChordProLine(this.chordPro);
        comment.setCommentDirectiveType("normal");
        comment.setLyrics(this.actionTarget.label);
        comment.genText();
        this.chordPro.lines.splice(target.lineIndex, 0, comment);
      }
      this.clearActionState();
      this.setSurfaceCursor("");
      this.draw();
    } else if (this.dragData instanceof ChordProSelection) {
      let box = this.HitTest(e);
      if (!(box instanceof ChordProLineHitBox) && fromMetaHandoff && this.lastMouseDown) {
        const downBox = this.HitTestCoords(this.lastMouseDown);
        if (downBox instanceof ChordProLineHitBox) box = downBox;
      }
      if (box instanceof ChordProLineHitBox) {
        this.changeActionTarget(box.target);
        this.cursorPos = box.column;
      }
      this.dragData = null;
      this.draw();
    } else if (typeof this.dragData === "number") {
      const box = this.HitTest(e);
      if (box instanceof ChordProTagHitBox) {
        this.changeActionTarget(box);
        this.cursorPos = this.calcCursorPos(box, e);
      }
      this.dragData = null;
      this.draw();
    } else if (this.actionTarget instanceof ChordProTagHitBox) {
      this.clearActionState();
      this.draw();
    }
    this.lastMouseDown = null;
  }

  /**
   * Toggle ABC MIDI playback for a read-only ABC block (start if stopped or
   * finished, stop otherwise). Shared by the mouse double-click and the mobile
   * double-tap paths so both gestures behave identically. Playback starts at
   * the note nearest to the gesture's client point.
   */
  private toggleAbcMidiPlayback(line_obj: ChordProAbc, clientX: number, clientY: number) {
    if (!this.midiPlayer?.playing || this.midiPlayer?.currentTime >= this.midiPlayer.endTime - 1) {
      // A previous playback may still be loading (not yet playing): it must not
      // start alongside this one.
      this.midiPlayer?.stop();
      const source = resolveAbcOptions(line_obj.getAbc(true, false), line_obj.doc.getMeta("tempo"));
      const renderer = this.domRenderer;
      const anchor = renderer?.getAbcPlaybackAnchor(line_obj);
      // Read now: the timings come from the tune rendered into this same SVG.
      const svg = anchor ? renderer?.getAbcScoreSvgForAnchor(anchor) : undefined;
      const point = svg ? abcScorePoint(svg, clientX, clientY) : null;
      this.midiPlayer = playAbcWithSynth(source.abc, source.synth, {
        onError: (error) => {
          console.error("Midifile playing error: " + error);
          this.midiPlayer = undefined;
        },
        // The playback animation marks the SVG elements of whichever tune object
        // rendered them, so it must come from the backend that owns the VISIBLE
        // staff — otherwise playback re-renders the tune into a detached
        // container and highlights nothing on screen. Resolved on demand: a
        // re-render (resize, zoom view showing lyrics then notation) replaces it.
        visual: () => (anchor ? this.domRenderer?.getAbcVisualObjectForAnchor(anchor) : this.domRenderer?.getAbcVisualObject(line_obj)),
        startAt: point ? (timings) => abcStartMilliseconds(timings, point) : undefined,
        watchScore: (listener) => this.domRenderer?.subscribeLayout(listener) ?? (() => {}),
      });
    } else {
      this.midiPlayer.stop();
      this.midiPlayer = undefined;
    }
  }

  onDoubleClick(e: MouseEvent) {
    if (this.chordSelector && this.chordSelector.inModal) return;

    if (this.readOnly) {
      const line_obj = this.HitTestLine(e);
      if (line_obj) {
        if (line_obj instanceof ChordProAbc) this.toggleAbcMidiPlayback(line_obj, e.clientX, e.clientY);
        else if (this.onLineDblclk && line_obj.sourceLineNumber >= 0) this.onLineDblclk(line_obj.sourceLineNumber);
      }
      return;
    }

    this.focus();
    // Check if double-click is on an ABC block
    if (this.checkAbcHit(e)) return;
    this.checkChordBoxOrTemplateHit(e);
    this.lastMouseDown = null;
  }

  private checkAbcHit(e: MouseEvent): boolean {
    return this.checkAbcHitAtPos(this.normalizeMousePos(e));
  }

  private checkAbcHitAtPos(mp: Point): boolean {
    const box = this.HitTestCoords(mp);
    if (box instanceof AbcHitBox) {
      void this.openAbcEditor(box.abc);
      return true;
    }
    return false;
  }

  private async openAbcEditor(abc: ChordProAbc) {
    // Lazily create the single reusable modal editor. The abc-gui package (which
    // statically imports abcjs, ~495 KB) is dynamically imported here so it stays
    // out of the initial bundle and only loads when the user edits an ABC block
    // (Phase C bundle diet).
    if (!this.abcEditor) {
      const { AbcWysiwygEditor } = await import("./abc_editor");
      if (this.disposed) return;
      // Guard against a concurrent open having constructed it during the await.
      this.abcEditor ??= new AbcWysiwygEditor(
        this.parent_div,
        {
          onAbcTextChanged: (newText) => {
            if (!this.activeAbcBlock) return;
            this.saveState();
            const newLines = newText.split("\n");
            (this.activeAbcBlock as unknown as { lines: string[] }).lines.splice(0, Infinity, ...newLines);
            if (this.onChange) {
              const currentText = this.chordProCode;
              if (this.prevText !== currentText) this.onChange((this.prevText = currentText));
            }
            this.draw();
          },
          onClose: () => {
            if (this.freshInsertion === this.activeAbcBlock) this.freshInsertion = null;
            this.activeAbcBlock = null;
          },
          onOpenChordSelector: (currentChord, onSelected) => {
            if (!this.chordSelector) {
              onSelected(undefined);
              return;
            }
            // Raise the chord selector above the ABC editor backdrop while the
            // ABC editor is open (its backdrop sits at z-index 1060). Restore the
            // original z-index once the selector is dismissed.
            const selectorHost = document.getElementById("chordsel") as HTMLElement | null;
            const prevZ = selectorHost?.style.zIndex ?? "";
            if (selectorHost) selectorHost.style.zIndex = "1070";
            this.chordSelector.showDialog(
              currentChord || "C",
              this.readOnly,
              this.isDark,
              (chord) => {
                if (selectorHost) selectorHost.style.zIndex = prevZ;
                onSelected(chord);
              },
              this
            );
          },
        },
        this.isDark,
        (s) => this.localize(s, "ChpAbc"),
        (key) => this.tooltipHandler?.(key),
        this.abcLocale
      );
    } else {
      this.abcEditor.setDark(this.isDark);
    }
    if (this.freshInsertion !== abc) this.freshInsertion = null;
    this.activeAbcBlock = abc;
    abc.updateMeta();
    this.abcEditor.open(abc.getAbc(true, false), this.getAbcEditorDefaults());
  }

  private getAbcEditorDefaults() {
    return abcHeaderDefaults(this.chordPro?.getMeta("tempo") ?? "", this.system.systemCode === "G", (this.chordFormat & CHORDFORMAT_SUBSCRIPT) !== 0);
  }

  private refreshAbcEditorDefaults() {
    this.abcEditor?.setHeaderOptionDefaults(this.getAbcEditorDefaults());
  }

  useChordSelectorNotation() {
    this.chordSelector?.setNoteSystem(this.system);
  }

  private checkChordBoxOrTemplateHit(e: MouseEvent) {
    if (this.chordSelector) {
      const geometry = this.domRenderer?.getGeometryIndex();
      const gridChord = geometry ? hitTestGridChord(geometry, this.normalizeMousePos(e)) : null;
      if (gridChord) {
        this.gridChordSelectorTarget = gridChord;
        this.chordSelector.showDialog(gridChord.text, this.readOnly, this.isDark, undefined, this);
        return true;
      }
      const box = this.HitTest(e);
      if (box instanceof ChordProChordHitBox) {
        if (!this.readOnly) this.changeActionTarget(box.chord);
        this.chordSelector.showDialog(box.chord.text, this.readOnly, this.isDark, undefined, this);
        return true;
      }
      if (this.multiChordChangeEnabled && box instanceof ChordTemplateHitBox) {
        if (!this.readOnly) this.changeActionTarget(box);
        this.chordSelector.showDialog(box.chord, this.readOnly, this.isDark, undefined, this);
        return true;
      }
    }
    return false;
  }

  //  private pendingMouseMove: MouseEvent | null = null;

  onMouseMove(e: MouseEvent) {
    if (!this.chordPro) return;
    if (this.chordSelector && this.chordSelector.inModal) return;

    this.setSurfaceCursor(this.dragData ? "grabbing" : "");

    if (this.lastMouseDown && this.currentlyMarked !== undefined) {
      const box = this.HitTest(e);
      if (box instanceof ChordProChordHitBox && box.chord.marked >= 0 && !this.currentlyMarked.has(box.chord)) {
        box.chord.marked = box.chord.marked ? 0 : 1;
        this.currentlyMarked.add(box.chord);
      } else if (box instanceof ChordProLineHitBox && box.target.marked >= 0 && !this.currentlyMarked.has(box.target)) {
        box.target.marked = box.target.marked ? 0 : 1;
        this.currentlyMarked.add(box.target);
      } else return;
      this.draw(true);
      return;
    }

    if (this.readOnly) {
      if (!this.lastMouseDown && e.button) this.updateMouseDownPos(e, true);
      return false;
    }

    if (this.actionTarget instanceof ChordTemplateHitBox || this.actionTarget instanceof ChordProChordHitBox) {
      const point = this.normalizeMousePos(e);
      const box = this.actionTarget;
      if (!(this.dragData instanceof ChordProDragStart)) {
        const start = this.lastMouseDown ?? point;
        this.dragData = new ChordProDragStart(box.left, box.top, start.x, start.y);
      }
      this.setSurfaceCursor(this.previewChordDrop(box, point) === "none" ? "not-allowed" : "grabbing");
      this.draw();
    } else if (this.actionTarget instanceof ChordProTagHitBox && typeof this.dragData === "number" && this.lastMouseDown) {
      const point = this.normalizeMousePos(e);
      if (!this.sectionReferenceDrag && Math.hypot(point.x - this.lastMouseDown.x, point.y - this.lastMouseDown.y) < 4) return;
      const target = this.isMetaInputTarget(e.target) ? null : this.sectionReferenceDropAt(point);
      this.sectionReferenceDrag = { point, target };
      this.setSurfaceCursor(target ? "grabbing" : "not-allowed");
      this.draw();
    } else if (this.dragData instanceof ChordProSelection) {
      const box = this.HitTest(e);
      if (box instanceof ChordProLineHitBox) {
        this.changeActionTarget(box.target);
        this.cursorPos = box.column;
        this.selectionStart = this.dragData;
        this.selectionEnd = new ChordProSelection(box.target.getLineIndex(), box.column);
        this.normalizeSelection();
        this.draw();
      }
    } else if (typeof this.dragData === "number") {
      const box = this.HitTest(e);
      if (box instanceof ChordProTagHitBox) {
        this.changeActionTarget(box);
        this.cursorPos = this.calcCursorPos(box, e);
        this.selectionStart = this.dragData;
        this.selectionEnd = this.cursorPos;
        this.normalizeSelection();
        this.draw();
      }
    }
  }

  onMouseEnter(_e: MouseEvent) {
    if (this.readOnly) return false;
  }

  onMouseLeave(e: MouseEvent) {
    // Don't steal focus from active meta inputs when the mouse leaves the editor area.
    const activeMetaInput = this.getActiveMetaInput();
    if (activeMetaInput) return;
    // If no active drag/click sequence exists, ignore leave to avoid clearing cursor state.
    this.cancelDrag();
    if (!this.lastMouseDown) return;
    return this.onMouseUp(e, true);
  }

  normalizeMousePos(e: MouseEvent) {
    return this.normalizeClientPos(e.clientX, e.clientY);
  }

  normalizeClientPos(clientX: number, clientY: number): Point {
    // Normalize through the renderer root's own transform. The host may be
    // CSS-scaled (the client view scales the whole host to fit its pane), so the
    // displayed box is divided out against the committed logical size.
    const domRenderer = this.domRenderer;
    if (domRenderer) {
      const snapshot = domRenderer.getLayoutSnapshot();
      return normalizeClientPoint(domRenderer.element, clientX, clientY, snapshot);
    }

    // No renderer yet (pre-first-commit): fall back to host-relative coordinates.
    const rect = this.parent_div.getBoundingClientRect();
    return { x: (clientX - rect.left) / this.scale, y: (clientY - rect.top) / this.scale };
  }

  initialChordValue(line_obj: ChordProLine, cursorPos: number) {
    if (!this.chordPro) return "";
    const key = line_obj.getTagInfo().key,
      parsed = line_obj.getSectionInfo();
    let ch = "";
    if (parsed.familyKey) {
      let enabled = true,
        j: number,
        i = line_obj.getLineIndex();
      const signatures = this.chordPro.sectionInfo,
        sign = signatures.get(key)?.signature ?? "";

      for (const chord of line_obj.chords)
        if (chord.pos >= cursorPos) {
          enabled = false;
          break;
        }

      if (enabled)
        for (j = i + 1; j < this.chordPro.lines.length; ++j) {
          const lo = this.chordPro.lines[j];
          if (lo.getTagInfo().key !== key) break;
          if (lo.chords.length > 0) {
            enabled = false;
            break;
          }
        }

      if (enabled)
        while (--i >= 0) {
          const k = this.chordPro.lines[i].getTagInfo().key;
          if (k !== key && this.chordPro.lines[i].getSectionInfo().familyKey === parsed.familyKey) {
            let s = signatures.get(k)?.signature ?? "";
            const slen = sign.length;
            if (s.startsWith(sign)) {
              s = s.substring(slen);
              if (s.startsWith("~")) s = s.substring(1);
              const l = s.indexOf("~");
              ch = l >= 0 ? s.substring(0, l) : s;
            }
            break;
          }
        }
    }
    if (!ch) ch = "chord";
    return ch;
  }

  private deleteAtLyricCaret(line: ChordProLine, column: number, backward: boolean) {
    if (line instanceof ChordProAbc) return false;
    if (backward ? column > 0 : column < line.lyrics.length) {
      const kind = backward ? "backspace" : "delete";
      // Chords on the character following the deleted one stay with that
      // character when the user types a replacement, in either direction.
      const caret = backward ? column - 1 : column;
      const trailing = backward ? [] : this.trailingChordsAt(line, column);
      trailing.push(...line.chords.filter((chord) => chord.pos === caret + 1));
      this.beginTypingEdit(kind);
      this.cursorPos = caret;
      line.deleteString(caret, 1);
      this.endTypingEdit(
        kind,
        undefined,
        trailing.filter((chord) => chord.pos === caret && line.chords.includes(chord))
      );
      return true;
    }

    const left = backward ? line.getPrevLine() : line;
    const right = backward ? line : line.getNextLine();
    if (left && right && this.deleteLineBreak(left, right)) return true;

    // An empty lyric line inserted before a score may have no preceding
    // lyric line to return to. Backspace then returns to the score itself.
    if (backward && (!left || left instanceof ChordProAbc)) {
      const next = line.getNextLine();
      if (next instanceof ChordProAbc && this.deleteLineBreak(line, next)) return true;
    }

    // At a document edge an empty comment or grid still needs to be removable.
    if (!line.isBlank || (!line.isComment && !line.isGrid)) return false;
    const other = backward ? line.getNextLine() : line.getPrevLine();
    if (other && (backward ? this.deleteLineBreak(line, other) : this.deleteLineBreak(other, line))) return true;

    this.saveState();
    const index = line.getLineIndex();
    line.doc.removeLines(index, 1);
    const replacement = new ChordProLine(line.doc);
    line.doc.lines.splice(index, 0, replacement);
    this.changeActionTarget(replacement);
    this.cursorPos = 0;
    this.completeDocumentMutation();
    return true;
  }

  private deleteLineBreak(left: ChordProLine, right: ChordProLine) {
    const blankLeft = right instanceof ChordProAbc ? isBlankLine(left) && !left.isComment && !left.isGrid : left.isBlank;
    const blankRight = right.isBlank && !(left instanceof ChordProAbc);
    if (!blankLeft && !blankRight && !left.canJoinWith(right, true)) return false;

    this.saveState();
    if (blankLeft && (!blankRight || left.isComment || left.isGrid || (!right.isComment && !right.isGrid))) {
      left.doc.removeLines(left.getLineIndex(), 1);
      this.changeActionTarget(right);
      this.cursorPos = 0;
    } else if (blankRight) {
      right.doc.removeLines(right.getLineIndex(), 1);
      this.changeActionTarget(left);
      this.cursorPos = left.lyrics.length;
    } else {
      this.cursorPos = left.combineWithNext(true) ?? left.lyrics.length;
      this.changeActionTarget(left);
    }
    this.completeDocumentMutation();
    return true;
  }

  handleLyricsKeyDown(e: KeyboardEvent) {
    if (!this.chordPro || !(this.actionTarget instanceof ChordProLine) || this.cursorPos === null) return false;

    const code_string = getKeyCodeString(e);
    let caretRenderRequested = false;
    const drawForCaret = () => {
      caretRenderRequested = true;
      this.draw();
    };
    let line_obj = this.actionTarget;
    let modify_selection = true,
      prevLine: ChordProLine | null,
      nextLine: ChordProLine | null;

    if (!line_obj.isComment && e.altKey && !e.ctrlKey && !e.metaKey) {
      let index = this.system.baseNoteList.indexOf(code_string);
      if (index >= 0) {
        this.saveState();
        if (e.shiftKey) ++index;
        const chord = new ChordProChord(line_obj, this.system.baseNoteList[index], this.cursorPos);
        line_obj.insertChord(chord);
        line_obj.genText();
        this.changeActionTarget(chord);
        this.cursorPos = chord.text.length;
        this.selectionStart = this.selectionEnd = null;
        this.draw();
      } else if (this.cursorPos !== null && code_string === "DELETE")
        for (const chord of line_obj.chords)
          if (chord.pos === this.cursorPos) {
            this.saveState();
            line_obj.removeChord(chord);
            line_obj.genText();
            this.draw();
            break;
          }
      return true;
    }

    if ((e.ctrlKey || e.metaKey) && ["LEFT", "RIGHT", "UP", "DOWN"].indexOf(code_string) < 0) return false;

    const startPos = new ChordProSelection(line_obj.getLineIndex(), this.cursorPos);

    if (isPlainHorizontalArrow(e, code_string) && this.collapseLineSelection(code_string === "LEFT")) {
      drawForCaret();
      this.requestDomCaretScroll();
      e.preventDefault();
      return true;
    }

    switch (code_string) {
      case "[":
      case "INSERT":
        this.insertChordAtCaret();
        e.preventDefault();
        return false;
      case "ENTER": {
        const erased = this.eraseSelection();
        if (this.actionTarget instanceof ChordProAbc) {
          // Enter before a score opens an empty line above it, and the caret goes there.
          if (!erased) this.saveState();
          this.changeActionTarget(this.lineBeforeScore(this.actionTarget));
          this.cursorPos = 0;
          this.completeDocumentMutation();
          drawForCaret();
        } else if (this.actionTarget instanceof ChordProLine) {
          if (!erased) this.saveState();
          const head = this.actionTarget;
          const line = head.splitAt(this.cursorPos);
          // The source comments before the line stay before its text.
          if (line && this.cursorPos === 0) {
            line.comments = head.comments;
            head.comments = new DifferentialText();
          }
          this.changeActionTarget(line);
          this.cursorPos = 0;
          this.completeDocumentMutation();
          drawForCaret();
        } else if (erased) drawForCaret();
        modify_selection = false;
        break;
      }
      case "BACKSPACE":
      case "DELETE":
        // A selection that cannot be removed ends; no other character goes instead.
        if (this.hasLineSelection()) {
          this.eraseSelection();
          drawForCaret();
        } else if (this.deleteAtLyricCaret(line_obj, this.cursorPos, code_string === "BACKSPACE")) drawForCaret();
        modify_selection = false;
        break;
      case "UP":
        if (!e.shiftKey)
          for (const ch of line_obj.chords)
            if (this.cursorPos === ch.pos) {
              this.changeActionTarget(ch);
              this.cursorPos = 0;
              // A lyric selection does not carry over into the chord name.
              this.selectionStart = this.selectionEnd = null;
              drawForCaret();
              modify_selection = false;
              this.dragData = null;
              break;
            }
        if (this.actionTarget instanceof ChordProChord) break;
        prevLine = line_obj.getPrevLine();
        if (prevLine) {
          this.changeActionTarget(prevLine);
          this.cursorPos = Math.min(prevLine.lyrics.length, this.cursorPos);
          line_obj = prevLine;
        } else if (e.shiftKey) {
          this.cursorPos = 0;
        } else {
          this.clearActionState();
          if (!this.selectMetaData("", -1)) {
            this.changeActionTarget(this.chordPro.lines[0]);
            this.cursorPos = 0;
          }
          drawForCaret();
          modify_selection = false;
        }
        break;
      case "DOWN":
        nextLine = line_obj.getNextLine();
        if (nextLine) {
          this.changeActionTarget(nextLine);
          this.cursorPos = Math.min(nextLine.lyrics.length, this.cursorPos);
          line_obj = nextLine;
        } else this.cursorPos = line_obj.lyrics.length;
        break;
      case "LEFT":
        if (this.cursorPos <= 0) {
          prevLine = line_obj.getPrevLine();
          if (prevLine) {
            this.changeActionTarget(prevLine);
            this.cursorPos = prevLine.lyrics.length;
            line_obj = prevLine;
          } else modify_selection = false;
        } else
          do --this.cursorPos;
          while ((e.ctrlKey || e.metaKey) && this.cursorPos > 0 && !is_word_boundary_char(line_obj.lyrics[this.cursorPos]));
        break;
      case "RIGHT":
        if (this.cursorPos < line_obj.lyrics.length)
          do ++this.cursorPos;
          while ((e.ctrlKey || e.metaKey) && this.cursorPos < line_obj.lyrics.length && !is_word_boundary_char(line_obj.lyrics[this.cursorPos]));
        else {
          nextLine = line_obj.getNextLine();
          if (nextLine) {
            this.changeActionTarget(nextLine);
            this.cursorPos = 0;
            line_obj = nextLine;
          } else modify_selection = false;
        }
        break;
      case "HOME":
        this.cursorPos = 0;
        break;
      case "END":
        this.cursorPos = line_obj.lyrics.length;
        break;
      default:
        return false;
    }
    if (modify_selection) {
      if (e.shiftKey) {
        const endPos = new ChordProSelection(line_obj.getLineIndex(), this.cursorPos);
        if (this.selectionStart === null || this.selectionEnd === null || !this.comparePositions(this.selectionStart, this.selectionEnd)) {
          this.selectionStart = startPos;
          this.selectionEnd = endPos;
        } else if (!this.comparePositions(startPos, this.selectionStart)) this.selectionStart = endPos;
        else this.selectionEnd = endPos;
        this.normalizeSelection();
      } else {
        this.selectionStart = null;
        this.selectionEnd = null;
      }
      drawForCaret();
    }

    if (caretRenderRequested) this.requestDomCaretScroll();
    e.preventDefault();
    return true;
  }

  handleChordKeyDown(e: KeyboardEvent) {
    if (!(this.actionTarget instanceof ChordProChord)) return false;
    const code_string = getKeyCodeString(e);
    const chord = this.actionTarget;
    let modify_selection = true;
    const startPos = this.cursorPos;

    if ((e.ctrlKey || e.metaKey) && code_string === "DELETE") {
      this.saveState();
      const { line, pos } = chord;
      line.removeChord(chord);
      this.changeActionTarget(line);
      this.cursorPos = Math.min(pos, line.lyrics.length);
      this.selectionStart = this.selectionEnd = null;
      this.draw();
      return true;
    }

    if ((e.ctrlKey || e.metaKey) && ["LEFT", "RIGHT", "UP", "DOWN"].indexOf(code_string) < 0) return false;

    if (isPlainHorizontalArrow(e, code_string) && this.collapseTextSelection(code_string === "LEFT")) {
      this.draw();
      return true;
    }

    switch (code_string) {
      case "]":
      case "ENTER":
        this.cursorPos = chord.pos;
        this.changeActionTarget(chord.line);
        break;
      case "BACKSPACE":
        if (!this.eraseSelection()) {
          if (this.cursorPos === 0) {
            const previousChord = chord.line.chords[chord.line.chords.indexOf(chord) - 1];
            if (chord.pos > (previousChord ? previousChord.pos + 1 : 0)) {
              this.saveState();
              this.moveChord(chord, -1);
            }
          } else if (this.cursorPos !== null) {
            this.beginTypingEdit("backspace");
            chord.deleteString(--this.cursorPos, 1);
            this.endTypingEdit("backspace");
          }
        }
        modify_selection = false;
        this.draw();
        break;
      case "DELETE":
        if (!this.eraseSelection() && this.cursorPos !== null && this.cursorPos < chord.text.length) {
          this.beginTypingEdit("delete");
          chord.deleteString(this.cursorPos, 1);
          this.endTypingEdit("delete");
        }
        modify_selection = false;
        this.draw();
        break;
      case "UP": {
        const l = chord.line.getPrevLine();
        this.clearActionState();
        if (l) {
          this.changeActionTarget(l);
          this.cursorPos = Math.min(chord.pos, l.lyrics.length);
        } else this.selectMetaData("", -1);
        this.draw();
        modify_selection = false;
        break;
      }
      case "DOWN":
        this.clearActionState();
        this.changeActionTarget(chord.line);
        this.cursorPos = chord.pos;
        this.draw();
        modify_selection = false;
        break;
      case "LEFT":
        if (this.cursorPos !== null && this.cursorPos > 0)
          do --this.cursorPos;
          while ((e.ctrlKey || e.metaKey) && this.cursorPos > 0 && !is_word_boundary_char(chord.text[this.cursorPos]));
        break;
      case "RIGHT":
        if (this.cursorPos !== null && this.cursorPos < chord.text.length)
          do ++this.cursorPos;
          while ((e.ctrlKey || e.metaKey) && this.cursorPos < chord.text.length && !is_word_boundary_char(chord.text[this.cursorPos]));
        break;
      case "HOME":
        this.cursorPos = 0;
        break;
      case "END":
        this.cursorPos = chord.text.length;
        break;
      default:
        modify_selection = false;
        return false;
    }

    if (modify_selection) {
      if (e.shiftKey) {
        const endPos = this.cursorPos;
        if (this.selectionStart === null || this.selectionEnd === null || !this.comparePositions(this.selectionStart, this.selectionEnd)) {
          this.selectionStart = startPos;
          this.selectionEnd = endPos;
        } else if (startPos === null || typeof this.selectionStart !== "number" || !this.comparePositions(startPos, this.selectionStart))
          this.selectionStart = endPos;
        else this.selectionEnd = endPos;
        this.normalizeSelection();
      } else {
        this.selectionStart = null;
        this.selectionEnd = null;
      }
      this.draw();
    }

    return true;
  }

  handleTagKeyDown(e: KeyboardEvent) {
    if (!(this.actionTarget instanceof ChordProTagHitBox)) return false;
    const code_string = getKeyCodeString(e);
    const name = this.actionTarget.parameter;
    const value = this.actionTarget.target.styles.get(name);
    let modify_selection = true;
    const startPos = this.cursorPos;

    if ((e.ctrlKey || e.metaKey) && ["LEFT", "RIGHT", "UP", "DOWN"].indexOf(code_string) < 0) return false;

    if (isPlainHorizontalArrow(e, code_string) && this.collapseTextSelection(code_string === "LEFT")) {
      this.draw();
      return true;
    }

    switch (code_string) {
      case "UP": {
        const prevLine = this.actionTarget.target.getPrevLine();
        this.clearActionState();
        if (prevLine) {
          this.changeActionTarget(prevLine);
          this.cursorPos = 0;
        } else this.selectMetaData("", -1);
        this.draw();
        modify_selection = false;
        break;
      }
      case "DOWN": {
        const nextLine = this.actionTarget.target.getNextLine();
        this.clearActionState();
        if (nextLine) {
          this.changeActionTarget(nextLine);
          this.cursorPos = 0;
          this.draw();
        }
        modify_selection = false;
        break;
      }
      case "ENTER": {
        const line_obj = this.actionTarget.target;
        this.clearActionState();
        this.changeActionTarget(line_obj);
        this.cursorPos = 0;
        this.draw();
        modify_selection = false;
        break;
      }
      case "BACKSPACE":
        if (!this.eraseSelection() && this.cursorPos !== null && this.cursorPos > 0) {
          this.beginTypingEdit("backspace");
          --this.cursorPos;
          this.setTagName(this.actionTarget.target, name, value.substr(0, this.cursorPos) + value.substr(this.cursorPos + 1));
          this.endTypingEdit("backspace");
        }
        modify_selection = false;
        this.draw();
        break;
      case "DELETE":
        if (!this.eraseSelection() && this.cursorPos !== null && this.cursorPos < value.length) {
          this.beginTypingEdit("delete");
          this.setTagName(this.actionTarget.target, name, value.substr(0, this.cursorPos) + value.substr(this.cursorPos + 1));
          this.endTypingEdit("delete");
        }
        modify_selection = false;
        this.draw();
        break;
      case "LEFT":
        if (this.cursorPos !== null && this.cursorPos > 0)
          do --this.cursorPos;
          while ((e.ctrlKey || e.metaKey) && this.cursorPos > 0 && !is_word_boundary_char(value[this.cursorPos]));
        break;
      case "RIGHT":
        if (this.cursorPos !== null && this.cursorPos < value.length)
          do ++this.cursorPos;
          while ((e.ctrlKey || e.metaKey) && this.cursorPos < value.length && !is_word_boundary_char(value[this.cursorPos]));
        else if (!e.shiftKey) {
          const lo = this.actionTarget.target;
          this.clearActionState();
          this.changeActionTarget(lo);
          this.cursorPos = 0;
          this.draw();
          modify_selection = false;
        }
        break;
      case "HOME":
        this.cursorPos = 0;
        break;
      case "END":
        this.cursorPos = value.length;
        break;
      default:
        return false;
    }

    if (modify_selection) {
      if (e.shiftKey) {
        const endPos = this.cursorPos;
        if (this.selectionStart === null || this.selectionEnd === null || !this.comparePositions(this.selectionStart, this.selectionEnd)) {
          this.selectionStart = startPos;
          this.selectionEnd = endPos;
        } else if (startPos === null || this.selectionStart === null || !this.comparePositions(startPos, this.selectionStart))
          this.selectionStart = endPos;
        else this.selectionEnd = endPos;
        this.normalizeSelection();
      } else {
        this.selectionStart = null;
        this.selectionEnd = null;
      }
      this.draw();
    }

    return true;
  }

  /** Ends a lyric selection with the caret at its start or end. */
  private collapseLineSelection(toStart: boolean) {
    const { selectionStart: start, selectionEnd: end } = this;
    if (!this.chordPro || !(start instanceof ChordProSelection) || !(end instanceof ChordProSelection)) return false;
    const order = this.comparePositions(start, end);
    if (!order) return false;
    const edge = toStart === order < 0 ? start : end;
    const lines = this.chordPro.lines;
    const line = lines[Math.min(edge.line, lines.length - 1)];
    if (!line) return false;
    this.changeActionTarget(line);
    // A selection made by Select All ends past the last line.
    this.cursorPos = edge.line < lines.length ? Math.min(edge.col, line.lyrics.length) : line.lyrics.length;
    this.selectionStart = this.selectionEnd = null;
    return true;
  }

  /** Ends a selection in a chord name or section label with the caret at its start or end. */
  private collapseTextSelection(toStart: boolean) {
    const { selectionStart: start, selectionEnd: end } = this;
    if (typeof start !== "number" || typeof end !== "number" || start === end) return false;
    this.cursorPos = toStart ? Math.min(start, end) : Math.max(start, end);
    this.selectionStart = this.selectionEnd = null;
    return true;
  }

  /** Whether a placeholder chord can be inserted at the caret (Insert, `[`, context menu). */
  private canInsertChordAtCaret() {
    const line = this.actionTarget;
    return !this.readOnly && line instanceof ChordProLine && this.cursorPos !== null && !line.isComment && !line.isInstrumental;
  }

  /**
   * Inserts a selected placeholder chord at the caret; typing over it belongs to
   * the same undo step. A lyric selection ends: the chord name is edited now.
   */
  insertChordAtCaret() {
    const line = this.actionTarget;
    if (!this.canInsertChordAtCaret() || !(line instanceof ChordProLine) || this.cursorPos === null) return false;
    this.saveState();
    const chord = new ChordProChord(line, this.initialChordValue(line, this.cursorPos), this.cursorPos);
    line.insertChord(chord);
    line.genText();
    this.changeActionTarget(chord);
    this.freshInsertion = chord;
    this.cursorPos = 0;
    this.selectionStart = 0;
    this.selectionEnd = chord.text.length;
    this.draw();
    return true;
  }

  /**
   * Transposes the song by a user command (keyboard or context menu). While
   * editing it is one undo step; a song with nothing to transpose stays as it
   * is and keeps its history.
   */
  transposeSong(step: number) {
    if (!this.chordPro || !step) return false;
    if (this.readOnly) {
      this.transpose(step);
      return true;
    }
    const before = this.createState();
    this.transpose(step, false);
    if (this.createState().data === before.data) {
      this.currentShift -= step;
      return false;
    }
    this.pushUndoState(before);
    this.draw();
    return true;
  }

  transpose(shift: number, draw = true) {
    if (this.chordPro && shift) {
      this.currentShift += shift;
      this.chordPro.transpose(shift);
      this.acceptDisplayOnlyDocumentProjection();
      this.invalidateDisplaySemantics();
      if (draw) this.draw();
    }
  }

  saveTranspose() {
    this.currentShift = 0;
  }

  restoreTranspose(draw = true) {
    if (!this.currentShift) return false;
    this.transpose(-this.currentShift, draw);
    return true;
  }

  onKeyDown(e: KeyboardEvent) {
    const code_string = getKeyCodeString(e);

    if (code_string === "SHIFT" || code_string === "CONTROL" || code_string === "ALT") return;
    // Any key but a typed character or a deletion ends the current typing run.
    if (code_string.length !== 1 && code_string !== "BACKSPACE" && code_string !== "DELETE") this.typingRun = null;

    const transposeStep = this.multiChordChangeEnabled ? transposeShortcutStep(e, code_string) : 0;
    if (transposeStep && !(this.readOnly && e.altKey)) {
      this.transposeSong(transposeStep);
      e.preventDefault();
      return true;
    }

    let cont = true;

    if (e.altKey && !e.shiftKey) {
      cont = false;
      switch (code_string) {
        case "T":
          this.makeSelectionTitle();
          break;
        case "B":
          this.tagSelection("start_of_bridge", this.getAutoTagValue("start_of_bridge"));
          break;
        case "C":
          this.tagSelection("start_of_chorus", this.getAutoTagValue("start_of_chorus"));
          break;
        case "V":
          this.tagSelection("start_of_verse", this.getAutoTagValue("start_of_verse"));
          break;
        case "G":
          this.tagSelection("start_of_grid", this.getAutoTagValue("start_of_grid"));
          break;
        case "X":
          this.tagSelection("", "");
          break;
        case "K":
          this.toggleCommentType();
          break;
        default:
          cont = true;
          break;
      }
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      cont = false;
      switch (code_string) {
        case "A":
          if (!e.shiftKey) {
            this.selectAll();
            this.draw();
          }
          break;
        case "Z":
          if (e.shiftKey) this.redo();
          else this.undo();
          break;
        case "Y":
          if (!e.shiftKey) this.redo();
          break;
        case "INSERT":
          if (!e.shiftKey) this.copySelected();
          break;
        case "C":
          this.copySelected();
          break;
        case "V":
          this.paste(e.shiftKey);
          this.draw();
          break;
        case "X":
          void this.cutSelected();
          break;
        case "M":
          if (e.shiftKey) this.clearAllMarks();
          else if (this.actionTarget && !(this.actionTarget instanceof ChordProHitBox)) this.actionTarget.marked = this.actionTarget.marked ? 0 : 1;
          this.draw();
          break;
        default:
          cont = true;
          break;
      }
    }

    if (!cont) {
      e.preventDefault();
      return true;
    }

    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && code_string === "INSERT") {
      this.paste();
      this.draw();
      e.preventDefault();
      return true;
    }

    if (this.actionTarget && this.cursorPos !== null && (this.handleLyricsKeyDown(e) || this.handleChordKeyDown(e) || this.handleTagKeyDown(e))) {
      e.preventDefault();
      return true;
    }
    return;
  }

  onKeyPressed(e: KeyboardEvent) {
    if (!this.chordPro || this.readOnly) return false;

    if (this.typeCharacter(e.key || String.fromCharCode(e.charCode))) {
      this.draw();
      this.requestDomCaretScroll();
      e.preventDefault();
      return true;
    }
  }

  setTagName(line_obj: ChordProLine, name: string, value: string) {
    if (!this.chordPro) return;

    const prev_value = line_obj.styles.get(name);
    while (line_obj.styles.get(name) === prev_value) {
      line_obj.styles.set(name, value);
      line_obj.genText();
      const lo = line_obj.getNextLine();
      if (!lo || lo.startsSection === name || !lo.styles.has(name)) break;
      line_obj = lo;
    }
    for (const lo of this.chordPro.lines) lo.invalidateCache();
  }

  selectAll() {
    if (!this.chordPro) return;
    if (this.actionTarget instanceof ChordProLine && this.chordPro.lines.length) {
      this.selectionStart = new ChordProSelection(0, 0);
      this.selectionEnd = new ChordProSelection(this.chordPro.lines.length, 0);
    } else if (this.actionTarget instanceof ChordProChord) {
      this.selectionStart = 0;
      this.selectionEnd = this.actionTarget.text.length;
    } else if (this.actionTarget instanceof ChordProTagHitBox) {
      this.selectionStart = 0;
      this.selectionEnd = this.actionTarget.target.styles.get(this.actionTarget.parameter).length;
    }
  }

  async paste(textOnly = false) {
    if (!this.actionTarget || this.cursorPos == null) return;

    if (this.onPaste) {
      this.onPaste();
      return;
    }
    const snapshot = this.editSnapshot();
    let content: { text: string; isChordPro: boolean; system?: ChordSystem["systemCode"] } | undefined;
    try {
      // Plain text is asked for by name: an HTML or ChordPro payload must not decide it.
      content = textOnly ? { text: await clipboard.readPlainText(), isChordPro: false } : await clipboard.readBestText();
    } catch (err) {
      this.log("clipBoard.readBestText: " + err);
      const text = this.readLegacyClipboard();
      if (text !== undefined) content = { text, isChordPro: false };
    }
    // An empty clipboard pastes nothing, and a caret or text that changed while
    // the clipboard was read is not where the user asked to paste.
    if (!content?.text || !this.sameEditSnapshot(snapshot)) return;
    let { text } = content;
    if (content.isChordPro && content.system && content.system !== this.system.systemCode) {
      const converted = convertChordProNotation(text, content.system, this.system.systemCode);
      if (converted.issues.length) {
        this.onChordNotationPasteError?.(converted.issues[0]);
        return;
      }
      text = converted.text;
    }
    this._paste(text, content.isChordPro, textOnly);
  }

  private readLegacyClipboard() {
    try {
      const legacyClipboard = (window as unknown as { clipboardData?: { getData: (type: string) => string } }).clipboardData;
      let str = legacyClipboard ? legacyClipboard.getData("Text") : undefined;
      if (str === undefined && this.clipboardTextArea) {
        // Nothing of an earlier paste may stand in for this one.
        this.systemPasteContent = "";
        this.clipboardTextArea.value = "";
        this.clipboardTextArea.select();
        document.execCommand("paste");
        str = this.systemPasteContent || this.clipboardTextArea.value;
      }
      return str;
    } catch (e2) {
      this.log(String(e2));
      return undefined;
    }
  }

  /** The caret, selection and text a deferred clipboard action expects to find. */
  private editSnapshot(): EditSnapshot {
    const position = (p: number | ChordProSelection | null) => (p instanceof ChordProSelection ? `${p.line}:${p.col}` : String(p));
    return {
      document: this.chordPro,
      target: this.actionTarget,
      cursorPos: this.cursorPos,
      selection: position(this.selectionStart) + "-" + position(this.selectionEnd),
      text: this.chordPro ? this.chordProCode : "",
    };
  }

  private sameEditSnapshot(snapshot: EditSnapshot) {
    const now = this.editSnapshot();
    return (
      now.document === snapshot.document &&
      now.target === snapshot.target &&
      now.cursorPos === snapshot.cursorPos &&
      now.selection === snapshot.selection &&
      now.text === snapshot.text
    );
  }

  /**
   * Pastes clipboard text at the caret in place of the selection. ChordPro text
   * keeps its structure: scores, grid rows, comments and whole sections keep
   * lines of their own, other lines flow into the text around the caret and
   * join its section. Plain text is lyrics, with `[chord]` markers unless only
   * the text is wanted.
   */
  private _paste(str: string, isChordPro = false, textOnly = false) {
    str = str.replace(/\r\n?/g, "\n");
    if (!this.chordPro || !str) return false;

    const target = this.actionTarget;
    if (target instanceof ChordProChord || target instanceof ChordProTagHitBox) {
      // A chord name takes a chord with or without its brackets, a label the text.
      const intoChord = target instanceof ChordProChord;
      let lines = str.split("\n");
      try {
        if (isChordPro) lines = new ChordProDocument(this.chordPro.system, str).lines.map((line) => (intoChord ? line.text : line.lyrics));
      } catch (e) {
        console.debug("Failed to parse pasted content as ChordPro document, pasting its text", e);
      }
      if (intoChord) return this.pasteIntoName(target, lines.find((line) => line.trim()) ?? "");
      return this.pasteIntoName(target, (isChordPro ? lines : lines.map(stripChordMarkers)).join("\n"));
    }
    if (!(target instanceof ChordProLine)) return false;

    let pasted: ChordProLine[] | null = null;
    let source: ChordProDocument | null = null;
    let kinds: CopiedLineKind[] | undefined;
    if (isChordPro && !textOnly) {
      try {
        source = new ChordProDocument(this.chordPro.system, str);
        pasted = source.lines;
        // Text this app copied: its whole lines may keep the kind they had.
        const copied = copiedLineKinds?.text === str ? copiedLineKinds.kinds : undefined;
        const lines = pasted;
        if (copied && (lines.length === copied.length || (lines.length === copied.length + 1 && isBlankLine(lines[lines.length - 1]))))
          kinds = copied;
      } catch (e) {
        console.debug("Failed to parse pasted content as ChordPro document, using fallback mode", e);
      }
    }
    if (!pasted) {
      const doc = this.chordPro;
      pasted = str.split("\n").map((text) => {
        const line = new ChordProLine(doc);
        if (textOnly) line.setLyrics(stripChordMarkers(text));
        else line.setTextWithChords(text);
        line.genText();
        return line;
      });
    }

    // The erase and the paste are one undo step, recorded only when the song changed.
    const before = this.createState();
    this.eraseSelection(true, false);
    const line = this.actionTarget;
    if (!(line instanceof ChordProLine)) return false;
    this.pasteLines(line, Math.min(this.cursorPos ?? 0, line.lyrics.length), pasted, kinds);

    // A whole copied song brings its metadata too.
    if (source)
      for (const key of ChordProDocument.metaDataDirectives) {
        const value = source.getMeta(key);
        if (value) this.chordPro.setMeta(key, value);
      }
    this.completeDocumentMutation();
    if (this.createState().data !== before.data) this.pushUndoState(before);
    this.draw();
    this.requestDomCaretScroll();
    return true;
  }

  /** Pastes into a chord name or a section label: one line of text, without chord markers. */
  private pasteIntoName(target: ChordProChord | ChordProTagHitBox, text: string) {
    text = target instanceof ChordProTagHitBox ? text.replace(/\s+/g, " ").trim() : text.split("\n")[0].replace(/\[|\]/g, "").trim();
    if (!text) return false;
    if (!this.eraseSelection()) this.saveState();
    const cursorPos = this.cursorPos || 0;
    if (target instanceof ChordProTagHitBox) {
      const value = target.target.styles.get(target.parameter);
      this.setTagName(target.target, target.parameter, value.substr(0, cursorPos) + text + value.substr(cursorPos));
      this.cursorPos = cursorPos + text.length;
    } else {
      target.insertString(cursorPos, text);
      this.cursorPos = cursorPos + text.length;
      this.convertChordPrefixToPos(target);
    }
    this.draw();
    this.requestDomCaretScroll();
    return true;
  }

  /**
   * Inserts pasted lines at a caret like text: the first one continues the text
   * before the caret, the last one is followed by the text after it. A pasted
   * unit (see `isPastedUnit`) keeps a line of its own; the other lines take the
   * shape of the target line (its section, comment or grid row), except whole
   * copied lines with a line of their own, which keep their kind where it fits
   * (`kinds`, see `copiedLineKinds`). Chords at the caret go after the pasted
   * text, unless an erase left them before it (`caretChords`).
   */
  private pasteLines(
    target: ChordProLine,
    column: number,
    pasted: ChordProLine[],
    kinds?: CopiedLineKind[],
    caretChords = this.takeCaretChords(target, column)
  ) {
    const doc = target.doc;
    if (!pasted.length) return;
    const lastPiece = pasted[pasted.length - 1];
    const endsWithBreak = pasted.length > 1 && !isPastedUnit(lastPiece) && isBlankLine(lastPiece);

    // A score takes no text: what is pasted at it goes before it, and a final
    // line break is the one before the score.
    if (target instanceof ChordProAbc) {
      const pieces = endsWithBreak ? pasted.slice(0, -1) : pasted;
      this.pasteLines(this.lineBeforeScore(target), 0, pieces, kinds?.slice(0, pieces.length), null);
      if (endsWithBreak) {
        this.changeActionTarget(target);
        this.cursorPos = 0;
      }
      return;
    }

    // A line break the erase could not remove is at the caret: the text after
    // the last pasted line break continues the next line.
    const next = target.getNextLine();
    if (caretChords?.keptBreak && pasted.length > 1 && next) {
      const count = pasted.length - 1;
      this.pasteLines(target, column, pasted.slice(0, count), kinds?.slice(0, count), { ...caretChords, keptBreak: false });
      if (endsWithBreak) {
        this.changeActionTarget(next);
        this.cursorPos = 0;
      } else this.pasteLines(next, 0, [lastPiece], kinds?.slice(count), null);
      return;
    }

    // One fragment is inserted in place, unless it is a whole copied line that fills an empty line.
    if (pasted.length === 1 && !isPastedUnit(pasted[0]) && !(kinds?.[0]?.whole && isBlankLine(target))) {
      addComments(target, pasted[0].comments.toString(), column === 0);
      this.cursorPos = this.insertFragment(target, column, pasted[0], caretChords?.before ?? []);
      return;
    }

    const template = this.lineShapedLike(target);
    const targetStarts = target.startsSection;
    const index = target.getLineIndex();
    const tail = target.splitAt(column);
    if (!tail) return;
    // The source comments before the line stay before its text.
    if (column === 0) {
      // Replacing an emptied row without taking its line break leaves its
      // source comments behind. Keep them on the replacement, not a new row.
      if (pasted.length === 1 && isPastedUnit(pasted[0]) && !tail.lyrics && !tail.chords.length)
        addComments(pasted[0], target.comments.toString(), true);
      else tail.comments = target.comments;
      target.comments = new DifferentialText();
    }
    // Chords at the caret that belong to the text before it stay there.
    for (const chord of caretChords?.before ?? []) {
      const i = tail.chords.indexOf(chord);
      if (i < 0) continue;
      tail.chords.splice(i, 1);
      chord.line = target;
      chord.pos = target.lyrics.length;
      target.chords.push(chord);
    }
    target.genText();
    tail.genText();
    doc.lines.splice(index, 2);

    const block: ChordProLine[] = [];
    const units = new Set<ChordProLine>();
    const joined = new Set<ChordProLine>();
    // Copied grid rows that continued the grid before them, and those that opened their grid.
    const continuations = new Set<ChordProLine>();
    const openers = new Set<ChordProLine>();
    // Whole copied lines that got a line of their own, with the kind they had.
    const ownLines = new Map<ChordProLine, CopiedLineKind>();
    let open: ChordProLine | null = target;
    // The text before the caret, when a unit follows it directly.
    let headBeforeUnit = false;
    pasted.forEach((piece, i) => {
      const kind = kinds?.[i];
      if (isPastedUnit(piece)) {
        if (open) block.push(open);
        if (open === target) headBeforeUnit = true;
        open = null;
        const unit = this.adoptPastedUnit(piece, template, kind, kinds?.[i - 1]);
        units.add(unit.line);
        if (unit.joinsSection) joined.add(unit.line);
        if (unit.joinsSection && piece.isGrid) (kind?.startsSection ? openers : continuations).add(unit.line);
        if (kind?.whole && piece.isComment) ownLines.set(unit.line, kind);
        block.push(unit.line);
        return;
      }
      if (!open) open = this.lineShapedLike(template);
      const endsLine = i < pasted.length - 1 || (!tail.lyrics && !tail.chords.length);
      if (kind?.whole && endsLine && isBlankLine(open)) {
        // Shaped before its text goes in: a grid row would turn its chords into text.
        this.shapeLine(open, kind.sections, kind.startsSection, true);
        ownLines.set(open, kind);
      }
      addComments(open, piece.comments.toString(), false);
      // Chords already on the line stay before the piece.
      this.insertFragment(open, open.lyrics.length, piece, open.chords);
      if (i < pasted.length - 1) {
        block.push(open);
        open = null;
      }
    });
    let caret: { line: ChordProLine; column: number } | null = null;
    let tailHolder: ChordProLine;
    if (open) {
      const last: ChordProLine = open;
      caret = { line: last, column: last.lyrics.length };
      addComments(last, tail.comments.toString(), false);
      last.append(tail);
      last.genText();
      block.push(last);
      tailHolder = last;
    } else {
      block.push(tail);
      caret = { line: tail, column: 0 };
      tailHolder = tail;
    }
    doc.lines.splice(index, 0, ...block);

    // Around a unit, the empty remainder of a line split at its edge goes away.
    const blank = (line: ChordProLine) => !line.lyrics && !line.chords.length && !line.comments.toString();
    if (units.has(block[block.length - 2]) && blank(tail) && block[block.length - 1] === tail) {
      doc.removeLines(tail.getLineIndex(), 1);
      caret = null;
    }
    if (headBeforeUnit && blank(target) && !ownLines.has(target)) {
      // The section the empty line opened is opened by the first line that took
      // its place, after the copied grid rows that continue the grid before it.
      const at = target.getLineIndex();
      target.startsSection = undefined;
      doc.removeLines(at, 1);
      if (targetStarts) {
        let i = at;
        while (i < doc.lines.length && continuations.has(doc.lines[i]) && sectionKeyOf(doc.lines[i]) === sectionKeyOf(doc.lines[at - 1])) ++i;
        const opener = doc.lines[i];
        if (
          opener &&
          !opener.startsSection &&
          opener.styles.has(targetStarts) &&
          opener.styles.get(targetStarts) === template.styles.get(targetStarts)
        )
          opener.startsSection = targetStarts;
      }
    }

    // A whole copied line keeps its sections between two different sections or
    // next to its own (as where it was cut from); inside another section it
    // joins that one. Lyrics stay lyrics.
    const templateSections = Array.from(template.styles.keys())
      .filter((name) => name.startsWith("start_of_") && name !== "start_of_grid")
      .map((name) => [name, template.styles.get(name)] as [string, string]);
    for (const [line, kind] of ownLines) {
      const at = line.getLineIndex();
      if (at < 0) continue;
      let after = at + 1;
      while (after < doc.lines.length && ownLines.has(doc.lines[after])) ++after;
      const own = sectionKey(kind.sections);
      const previousKey = sectionKeyOf(doc.lines[at - 1]);
      const nextKey = sectionKeyOf(doc.lines[after]);
      // Two explicit sections may have identical names. At column zero
      // splitAt left the opener on the head, not on the following text.
      const opensSection = doc.lines[after]?.startsSection || (column === 0 && targetStarts);
      const fits = opensSection || own === previousKey || own === nextKey || previousKey !== nextKey;
      this.shapeLine(line, fits ? kind.sections : templateSections, fits ? kind.startsSection : undefined, !units.has(line));
    }
    // The text after the caret still opens the section the target line opened,
    // or the pasted rows of that section that joined it before the text.
    if (ownLines.has(target) && targetStarts && tailHolder !== target && tailHolder.getLineIndex() >= 0 && tailHolder.styles.has(targetStarts)) {
      let opener = tailHolder;
      for (let at = tailHolder.getLineIndex() - 1; at >= 0; --at) {
        const line = doc.lines[at];
        if (!joined.has(line) || sectionKeyOf(line) !== sectionKeyOf(tailHolder)) break;
        opener = line;
      }
      opener.startsSection = targetStarts;
    }

    // A line of the target's section after a pasted section of the same name
    // opens a section of its own instead of continuing the pasted one.
    const section = sectionDirectiveOf(template);
    if (section) {
      const value = template.styles.get(section);
      for (let i = index + 1; i <= index + block.length && i < doc.lines.length; ++i) {
        const previous = doc.lines[i - 1];
        const line = doc.lines[i];
        if (units.has(previous) && !joined.has(previous) && !units.has(line) && line.styles.has(section) && line.styles.get(section) === value)
          line.startsSection = section;
      }
    }
    // A copied grid row that opened its grid opens it again where the grid
    // continues after it (an erase left the opening to the next row).
    for (const opener of openers) {
      let at = opener.getLineIndex();
      if (at < 0) continue;
      const key = sectionKeyOf(opener);
      while (continuations.has(doc.lines[at + 1]) && sectionKeyOf(doc.lines[at + 1]) === key) ++at;
      const next = doc.lines[at + 1];
      if (next?.startsSection && sectionKeyOf(next) === key) {
        opener.startsSection = next.startsSection;
        next.startsSection = undefined;
      }
    }
    // A section opened by a pasted whole line or grid row is not opened again right after it.
    for (let i = index + 1; i <= index + block.length && i < doc.lines.length; ++i) {
      const line = doc.lines[i];
      if (!line.startsSection) continue;
      const key = sectionKeyOf(line);
      const pastedInto = (pasted: ChordProLine) => ownLines.has(pasted) || joined.has(pasted);
      for (let j = i - 1; j >= index && pastedInto(doc.lines[j]) && sectionKeyOf(doc.lines[j]) === key; --j)
        if (doc.lines[j].startsSection) {
          line.startsSection = undefined;
          break;
        }
    }

    if (!caret) {
      const last = block.filter((line) => line.getLineIndex() >= 0).pop() ?? doc.lines[Math.min(index, doc.lines.length - 1)];
      caret = { line: last, column: last.lyrics.length };
    }
    doc.invalidateCache();
    for (const line of block) line.invalidateCache();
    this.changeActionTarget(caret.line);
    this.cursorPos = caret.column;
  }

  /** Puts a line in the given sections; as lyrics it also stops being a comment or a grid row. */
  private shapeLine(line: ChordProLine, sections: [string, string][], startsSection: string | undefined, asLyrics: boolean) {
    if (asLyrics && line.isComment) {
      line.styles.delete(line.getCommentDirective());
      line.setCommentDirectiveType(undefined);
    }
    for (const name of Array.from(line.styles.keys())) if (name.startsWith("start_of_")) line.styles.delete(name);
    for (const [name, value] of sections) line.styles.set(name, value);
    line.startsSection = startsSection;
    line.genText();
    line.invalidateCache();
  }

  /** A new empty line in the section, comment style or grid of `template`, as Enter makes it. */
  private lineShapedLike(template: ChordProLine) {
    const line = new ChordProLine(template.doc);
    template.styles.forEach((value, name) => line.styles.set(name, value));
    line.setCommentDirectiveType(template.getCommentType());
    return line;
  }

  /**
   * A pasted unit adopted into the document. A comment without a section of its
   * own joins the section it is pasted into, so it does not split that section;
   * a whole copied comment is placed by its kind afterwards (see `pasteLines`).
   * Rows copied without their whole grid join a neighbouring grid of the same
   * name, unless they opened a grid after a copied line of the grid before it.
   */
  private adoptPastedUnit(piece: ChordProLine, template: ChordProLine, kind?: CopiedLineKind, previous?: CopiedLineKind) {
    piece.doc = template.doc;
    let joinsSection = false;
    if (piece.isComment && kind?.whole) joinsSection = true;
    else if (piece.isGrid && kind && !kind.wholeSection) {
      // Rows copied from a grid join the grid they are pasted next to.
      const boundary = !!kind.startsSection && !!previous && sectionKey(previous.sections) === sectionKey(kind.sections);
      piece.startsSection = boundary ? kind.startsSection : undefined;
      joinsSection = true;
    } else if (piece.isComment && !sectionDirectiveOf(piece)) {
      template.styles.forEach((value, name) => {
        if (name.startsWith("start_of_") && name !== "start_of_grid") {
          piece.styles.set(name, value);
          joinsSection = true;
        }
      });
      piece.startsSection = undefined;
    }
    piece.genText();
    return { line: piece, joinsSection };
  }

  /**
   * Inserts the text and chords of a pasted line into `line` at `column`;
   * returns the column after it. Chords at the column go after the inserted
   * text, except those in `before`.
   */
  private insertFragment(line: ChordProLine, column: number, piece: ChordProLine, before: ChordProChord[]) {
    // Comments and grid rows hold their chords as text.
    if (line.isComment || line.isGrid) {
      const text = line.isComment ? piece.text : gridTextOf(piece);
      line.insertString(column, text);
      return column + text.length;
    }
    const length = piece.lyrics.length;
    line.insertString(column, piece.lyrics);
    const head = line.chords.filter((chord) => chord.pos < column || (chord.pos === column && before.includes(chord)));
    const rest = line.chords.filter((chord) => !head.includes(chord));
    for (const chord of rest) if (chord.pos === column) chord.pos += length;
    const added = piece.chords.map((chord) => new ChordProChord(line, chord.text, chord.pos + column));
    line.chords = [...head, ...added, ...rest];
    line.genText();
    return column + length;
  }

  getSelectedText(mode: "lyrics" | "chords" | "directives" = "directives"): string {
    let str = "";
    if (this.chordPro && this.selectionStart != null && this.selectionEnd != null && this.comparePositions(this.selectionStart, this.selectionEnd)) {
      if (this.selectionStart instanceof ChordProSelection && this.selectionEnd instanceof ChordProSelection) {
        if (mode === "directives") {
          const docText = this.getSelectedChordProTextWithDirectives();
          if (docText) return docText;
        }
        const lastLine = Math.min(this.selectionEnd.line, this.chordPro.lines.length - 1);
        for (let l = this.selectionStart.line; l <= lastLine; ++l) {
          const line_obj = this.chordPro.lines[l];
          const start = this.selectionStart.line === l ? this.selectionStart.col : 0,
            end = this.selectionEnd.line === l ? this.selectionEnd.col : line_obj.lyrics.length;
          str += mode === "lyrics" ? line_obj.lyrics.substring(start, end) : this.getLineChordProText(line_obj, start, end);
          // A selection made by Select All ends past the last line, not after a line break.
          if (l < lastLine) str += "\n";
        }
      } else if (typeof this.selectionStart === "number" && typeof this.selectionEnd === "number") {
        if (this.actionTarget instanceof ChordProChord) str = this.actionTarget.text.substring(this.selectionStart, this.selectionEnd);
        else if (this.actionTarget instanceof ChordProTagHitBox)
          str = this.actionTarget.target.styles.get(this.actionTarget.parameter).substring(this.selectionStart, this.selectionEnd);
      }
    }
    return str;
  }

  /**
   * Returns the selected range as ChordPro text. Only what is selected travels:
   * the chords inside the range (a line's end chords only with its end), a
   * comment or grid row only when the whole line is selected, a section's
   * directives only when the whole section is. The text ends with a line break
   * only when the selection takes the line break with it.
   */
  private getSelectedChordProTextWithDirectives(): string {
    return this.selectedChordPro()?.text ?? "";
  }

  /** The selected ChordPro text (see `getSelectedChordProTextWithDirectives`) and the kind of each copied line. */
  private selectedChordPro(): { text: string; kinds: CopiedLineKind[] } | null {
    if (!this.chordPro || !(this.selectionStart instanceof ChordProSelection) || !(this.selectionEnd instanceof ChordProSelection)) return null;

    const { lines } = this.chordPro;
    const lineCount = lines.length;
    if (!lineCount) return null;

    const start = this.selectionStart;
    const end = this.selectionEnd;
    const startLine = Math.max(0, Math.min(start.line, lineCount - 1));
    const endsWithBreak = end.col === 0 && end.line > start.line && end.line < lineCount;
    const endLine = endsWithBreak ? end.line - 1 : Math.max(startLine, Math.min(end.line, lineCount - 1));
    // Past the end of the song a selection ends at the end of the last line, or after a last score.
    const pastSong = end.line >= lineCount;
    const wholeSong = pastSong && start.line === 0 && start.col === 0;
    const erasedEndLine = pastSong && !(lines[lineCount - 1] instanceof ChordProAbc) ? lineCount - 1 : end.line;
    const range = (l: number) => {
      const length = lines[l].lyrics.length;
      const from = l === start.line ? Math.max(0, Math.min(start.col, length)) : 0;
      const to = l === end.line ? Math.max(from, Math.min(end.col, length)) : length;
      return { from, to, length, whole: from === 0 && to === length };
    };
    const sectionSelected = (l: number, name: string) => {
      const value = lines[l].styles.get(name);
      const inRun = (i: number) => lines[i].styles.has(name) && lines[i].styles.get(name) === value;
      let first = l;
      while (first > 0 && lines[first].startsSection !== name && inRun(first - 1)) --first;
      let last = l;
      while (last + 1 < lineCount && lines[last + 1].startsSection !== name && inRun(last + 1)) ++last;
      return first >= startLine && last <= endLine && range(first).whole && range(last).whole;
    };

    const selectedDoc = new ChordProDocument(this.chordPro.system, "");
    selectedDoc.lines = [];
    const kinds: CopiedLineKind[] = [];

    for (let l = startLine; l <= endLine; ++l) {
      const src = lines[l];
      const clone = src.clone(true);
      clone.doc = selectedDoc;
      // The source comments before a line go with the start of its text after a
      // selected line break, or with the whole line, as the erase takes them.
      if (!(wholeSong || (l > start.line ? l < erasedEndLine || end.col > 0 || pastSong : start.col === 0 && erasedEndLine > l)))
        clone.comments = new DifferentialText();
      const section = sectionDirectiveOf(src);
      const keepSection = !!section && range(l).whole && sectionSelected(l, section);
      kinds.push({
        whole: src instanceof ChordProAbc || range(l).whole,
        sections: Array.from(src.styles.keys())
          .filter((name) => name.startsWith("start_of_"))
          .map((name) => [name, src.styles.get(name)] as [string, string]),
        startsSection: src.startsSection,
        wholeSection: keepSection,
      });

      if (!(clone instanceof ChordProAbc)) {
        const { from, to, length, whole } = range(l);
        if (!keepSection) {
          // A whole grid row stays a grid row; anything less is lyrics.
          for (const name of Array.from(clone.styles.keys()))
            if (name.startsWith("start_of_") && (!whole || name !== "start_of_grid")) clone.styles.delete(name);
          // A grid row still opens its grid after a copied row of the grid before it.
          if (!(l > startLine && clone.startsSection && clone.styles.has(clone.startsSection))) clone.startsSection = undefined;
        }
        // End chords go with the line's end, unless the selection only starts there.
        clone.chords = clone.chords.filter((chord) => chord.pos >= from && (chord.pos < to || (to === length && (from < length || length === 0))));
        if (to < length) clone.deleteString(to, length - to);
        if (from > 0) clone.deleteString(0, from);
        if (clone.isComment && !whole) {
          // Part of a comment is text, like a comment joined to lyrics.
          clone.styles.delete(clone.getCommentDirective());
          clone.setCommentDirectiveType(undefined);
          clone.setTextWithChords(clone.lyrics);
        }
        clone.genText();
      }

      selectedDoc.lines.push(clone);
    }

    return { text: selectedDoc.generateDocument(true).replace(/\n$/, "") + (endsWithBreak ? "\n" : ""), kinds };
  }

  /** Returns ChordPro formatted text for a portion of a line, embedding [chords] at correct positions. */
  private getLineChordProText(line_obj: ChordProLine, start: number, end: number): string {
    let result = "";
    let ci = 0;
    // Skip chords before selection start
    while (ci < line_obj.chords.length && line_obj.chords[ci].pos < start) ++ci;
    for (let i = start; i < end; ++i) {
      // Insert any chords positioned at this character index
      while (ci < line_obj.chords.length && line_obj.chords[ci].pos <= i) {
        result += "[" + line_obj.chords[ci].text + "]";
        ++ci;
      }
      result += line_obj.lyrics.charAt(i);
    }
    // End chords belong to a selection that reaches the line's end.
    while (end === line_obj.lyrics.length && ci < line_obj.chords.length) {
      result += "[" + line_obj.chords[ci].text + "]";
      ++ci;
    }
    return result;
  }

  /** Copies the selection; true once the clipboard holds it. */
  async copySelected() {
    const chordpro = this.getSelectedText("directives");
    if (!chordpro) return false;
    this.rememberCopiedKinds(chordpro);
    return this.writeClipboard(this.getSelectedText("lyrics"), chordpro);
  }

  /** Cuts the selection: it is removed only after the clipboard took it, and only if it is still the same. */
  async cutSelected() {
    if (this.isProtectedBreak()) return false;
    const snapshot = this.editSnapshot();
    const chordpro = this.getSelectedText("directives");
    if (!chordpro) return false;
    this.rememberCopiedKinds(chordpro);
    // Where only plain text reaches the clipboard, it holds the ChordPro text: nothing cut is lost.
    if (!(await this.writeClipboard(this.getSelectedText("lyrics"), chordpro, true)) || !this.sameEditSnapshot(snapshot)) return false;
    if (!this.eraseSelection(true)) return false;
    this.draw();
    this.requestDomCaretScroll();
    return true;
  }

  /** Remembers the line kinds of copied ChordPro text, for a paste of the same text. */
  private rememberCopiedKinds(chordpro: string) {
    const selected = this.selectedChordPro();
    copiedLineKinds = selected?.text === chordpro ? { text: chordpro, kinds: selected.kinds } : null;
  }

  async copyAll() {
    // Like Select All, the whole song ends without a line break after its last line.
    const chordpro = this.genDoc().replace(/\n$/, "");
    if (!chordpro) return false;
    const plain = this.chordPro?.lines.map((l) => l.lyrics).join("\n") || "";
    return this.writeClipboard(plain, chordpro);
  }

  private async writeClipboard(plain: string, chordpro: string, keepChordProAsText = false) {
    try {
      if (this.onCopy) await this.onCopy(plain, chordpro);
      else await clipboard.writeItems(plain, chordpro, this.system.systemCode, { keepChordProAsText });
    } catch (error) {
      this.log(String(error));
      return false;
    }
    this.copyNotification?.(chordpro);
    return true;
  }

  // ---- Context Menu ----

  private hideContextMenu() {
    if (this.contextMenuElement) {
      this.contextMenuElement.remove();
      this.contextMenuElement = null;
      document.removeEventListener("mousedown", this.dismissContextMenu);
      document.removeEventListener("keydown", this.dismissContextMenu);
      window.removeEventListener("blur", this.dismissContextMenu);
    }
  }

  private onContextMenu(e: MouseEvent) {
    e.preventDefault();

    this.hideContextMenu();
    if (!this.chordPro || this.instructionEditorActive) return;

    const hasText = !!this.getSelectedText();
    const isEditable = !this.readOnly;
    const hasLineSelection =
      this.selectionStart instanceof ChordProSelection &&
      this.selectionEnd instanceof ChordProSelection &&
      this.comparePositions(this.selectionStart, this.selectionEnd) !== 0;

    const dark = this.isDark;
    const bgColor = dark ? "#212529" : "#ffffff";
    const hoverBg = dark ? "#3e3e3e" : "#e8e8e8";
    const textColor = dark ? "#cccccc" : "#1e1e1e";
    const disabledColor = dark ? "#666666" : "#a0a0a0";
    const separatorColor = dark ? "#444444" : "#d4d4d4";
    const shortcutColor = dark ? "#888888" : "#888888";
    const ctrlCmd = "Ctrl/Cmd";
    const altOption = "Alt/Option";

    const menu = document.createElement("div");
    menu.style.cssText = `
      position: fixed;
      z-index: 100000;
      background: ${bgColor};
      border: 1px solid ${separatorColor};
      border-radius: 6px;
      padding: 4px 0;
      min-width: 220px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      color: ${textColor};
      user-select: none;
    `;

    const addItem = (label: string, shortcut: string, action: () => void, enabled = true, icon = "") => {
      const item = document.createElement("div");
      item.style.cssText = `
        display: flex;
        align-items: center;
        padding: 6px 24px 6px 12px;
        cursor: ${enabled ? "pointer" : "default"};
        color: ${enabled ? textColor : disabledColor};
        white-space: nowrap;
      `;
      const iconSpan = document.createElement("span");
      iconSpan.textContent = icon;
      iconSpan.style.cssText = `width: 20px; text-align: center; margin-right: 6px; font-size: 14px;`;
      const labelSpan = document.createElement("span");
      labelSpan.style.cssText = `flex: 1;`;
      labelSpan.textContent = label;
      const shortcutSpan = document.createElement("span");
      shortcutSpan.textContent = shortcut;
      shortcutSpan.style.cssText = `margin-left: 32px; color: ${enabled ? shortcutColor : disabledColor}; font-size: 12px;`;
      item.appendChild(iconSpan);
      item.appendChild(labelSpan);
      item.appendChild(shortcutSpan);
      if (enabled) {
        item.addEventListener("mouseenter", () => {
          item.style.background = hoverBg;
        });
        item.addEventListener("mouseleave", () => {
          item.style.background = "transparent";
        });
        item.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this.hideContextMenu();
          action();
        });
      }
      menu.appendChild(item);
    };

    const addSeparator = () => {
      const sep = document.createElement("div");
      sep.style.cssText = `height: 1px; background: ${separatorColor}; margin: 4px 0;`;
      menu.appendChild(sep);
    };

    // Undo / Redo
    if (isEditable) {
      const canUndo = this.undoBuffer.length > 0;
      const canRedo = this.redoBuffer.length > 0;

      addItem(
        this.localize("Undo"),
        `${ctrlCmd}+Z`,
        () => {
          this.undo();
        },
        canUndo,
        "\u21B6"
      );

      addItem(
        this.localize("Redo"),
        "Ctrl+Y / Cmd+Shift+Z",
        () => {
          this.redo();
        },
        canRedo,
        "\u21B7"
      );

      addSeparator();
    }

    // Clipboard operations
    if (isEditable) {
      addItem(
        this.localize("Cut"),
        `${ctrlCmd}+X`,
        () => {
          void this.cutSelected();
        },
        hasText && !this.isProtectedBreak(),
        "\u2702"
      );

      addItem(
        this.localize("Copy"),
        `${ctrlCmd}+C`,
        () => {
          this.copySelected();
        },
        hasText,
        "\u2398"
      );

      addItem(
        this.localize("Paste"),
        `${ctrlCmd}+V`,
        () => {
          this.paste();
          this.draw();
        },
        true,
        "\u2399"
      );

      addItem(
        this.localize("Paste As Plain Text"),
        `${ctrlCmd}+Shift+V`,
        () => {
          this.paste(true);
          this.draw();
        },
        true,
        "\u238C"
      );

      addItem(
        this.localize("Select All"),
        `${ctrlCmd}+A`,
        () => {
          this.selectAll();
          this.draw();
        },
        true,
        "\u2B1A"
      );

      addSeparator();

      // The same action as Insert or [ on the keyboard.
      addItem(this.localize("Insert Chord"), "[", () => this.insertChordAtCaret(), this.canInsertChordAtCaret(), "\u266B");

      addSeparator();

      // Section tags
      addItem(
        this.localize("Title"),
        `${altOption}+T`,
        () => {
          this.makeSelectionTitle();
        },
        hasText,
        "\uD835\uDC13"
      );

      addItem(
        this.localize("Verse"),
        `${altOption}+V`,
        () => {
          this.tagSelection("start_of_verse", this.getAutoTagValue("start_of_verse"));
        },
        hasLineSelection,
        "\uD835\uDC15"
      );

      addItem(
        this.localize("Chorus"),
        `${altOption}+C`,
        () => {
          this.tagSelection("start_of_chorus", this.getAutoTagValue("start_of_chorus"));
        },
        hasLineSelection,
        "\uD835\uDC02"
      );

      addItem(
        this.localize("Bridge"),
        `${altOption}+B`,
        () => {
          this.tagSelection("start_of_bridge", this.getAutoTagValue("start_of_bridge"));
        },
        hasLineSelection,
        "\uD835\uDC01"
      );

      addItem(
        this.localize("Grid"),
        `${altOption}+G`,
        () => {
          this.tagSelection("start_of_grid", this.getAutoTagValue("start_of_grid"));
        },
        hasLineSelection,
        "\u25A6"
      );

      addItem(
        this.localize("Comment"),
        `${altOption}+K`,
        () => {
          this.toggleCommentType();
        },
        hasLineSelection && !this.selectionBlocksComment(),
        "\u2638"
      );

      addItem(
        this.localize("Clear Tag"),
        `${altOption}+X`,
        () => {
          this.tagSelection("", "");
        },
        hasLineSelection,
        "\u2715"
      );

      addSeparator();

      // Whole-document transpose. These actions used to live in the full-view
      // toolbar; keep the same relative transpose behaviour and keyboard hints.
      addItem(this.localize("Transpose Up"), `${altOption}+\u2191`, () => this.transposeSong(1), true, "\u2191");
      addItem(this.localize("Transpose Down"), `${altOption}+\u2193`, () => this.transposeSong(-1), true, "\u2193");
    } else addItem(this.localize("Copy All"), `${ctrlCmd}+C`, () => this.copyAll(), true, "\u2398");

    // Position menu at mouse coordinates, clamping to viewport
    let left = e.clientX;
    let top = e.clientY;

    document.body.appendChild(menu);

    const menuRect = menu.getBoundingClientRect();
    if (left + menuRect.width > window.innerWidth) left = window.innerWidth - menuRect.width - 4;
    if (top + menuRect.height > window.innerHeight) top = window.innerHeight - menuRect.height - 4;
    if (left < 0) left = 0;
    if (top < 0) top = 0;

    menu.style.left = left + "px";
    menu.style.top = top + "px";

    this.contextMenuElement = menu;

    // Dismiss listeners (async to avoid immediate dismissal)
    requestAnimationFrame(() => {
      document.addEventListener("mousedown", this.dismissContextMenu);
      document.addEventListener("keydown", this.dismissContextMenu);
      window.addEventListener("blur", this.dismissContextMenu);
    });
  }

  private selectedLineRange(): { first: number; last: number } | null {
    if (!this.chordPro || !(this.selectionStart instanceof ChordProSelection) || !(this.selectionEnd instanceof ChordProSelection)) return null;
    if (this.comparePositions(this.selectionStart, this.selectionEnd) === 0) return null;

    const first = Math.max(0, Math.min(this.selectionStart.line, this.chordPro.lines.length - 1));
    let last = this.selectionEnd.line;
    if (this.selectionEnd.col === 0 && last > this.selectionStart.line) --last;
    last = Math.max(first, Math.min(last, this.chordPro.lines.length - 1));
    return { first, last };
  }

  /** Selected lines a comment could not hold: chords, a score or a grid row. */
  private selectionBlocksComment() {
    const range = this.selectedLineRange();
    if (!range || !this.chordPro) return false;
    for (let i = range.first; i <= range.last; ++i) {
      const line = this.chordPro.lines[i];
      if (line.chords.length > 0 || line.isInstrumental) return true;
    }
    return false;
  }

  private reportSelectionState() {
    if (!this.onSelectionChange) return;
    const commentBlocked = this.selectionBlocksComment();
    if (this.lastCommentBlocked === commentBlocked) return;
    this.lastCommentBlocked = commentBlocked;
    this.onSelectionChange({ commentBlocked });
  }

  toggleCommentType() {
    const range = this.selectedLineRange();
    if (this.chordPro && range) {
      if (this.selectionBlocksComment()) return;

      this.saveState();
      for (let i = range.first; i <= range.last; ++i) {
        const line_obj = this.chordPro.lines[i];
        if (line_obj.isComment) {
          // Remove comment — restore as normal lyrics line
          line_obj.setCommentDirectiveType(undefined);
        } else {
          // Set as comment (italic style)
          line_obj.styles = new ChordProProperties();
          line_obj.setCommentDirectiveType("italic");
        }
        line_obj.genText();
      }
      this.draw();
    }
  }

  insertAbcAtCursor() {
    if (
      !this.chordPro ||
      this.readOnly ||
      !(this.actionTarget instanceof ChordProLine) ||
      this.cursorPos === null ||
      (this.selectionStart !== null && this.selectionEnd !== null && this.comparePositions(this.selectionStart, this.selectionEnd) !== 0)
    )
      return false;

    const line = this.actionTarget;
    const lineIndex = line.getLineIndex();
    if (lineIndex < 0) return false;

    const analysis = this.analyzeKeys(this.chordPro);
    const writtenKey = analysis.writtenKeyByLine.get(line) || this.chordPro.key || analysis.key || "";
    const key = this.chordPro.getAbcKey(writtenKey) || "C";
    this.saveState();
    const suffix = line.splitAt(this.cursorPos);
    if (!suffix) return false;

    const tonic = key.charAt(0);
    const abc = new ChordProAbc(this.chordPro, ["X:1", `K:${key}`, tonic]);
    this.chordPro.lines.splice(lineIndex + 1, 0, abc);

    this.changeActionTarget(null);
    this.cursorPos = null;
    this.selectionStart = null;
    this.selectionEnd = null;
    this.draw();
    // Accepting the first version of the new score completes this undo step.
    this.freshInsertion = abc;
    void this.openAbcEditor(abc);
    return true;
  }

  focus() {
    const focusTarget: HTMLElement | null = this.textarea ?? this.parentDiv;
    if (focusTarget) {
      focusTarget.focus({ preventScroll: true });
      if (!this.readOnly) virtualKeyboard()?.show();
      this.handleDomCaretViewportChange();
    }
  }

  selectMetaData(name: string, offset?: number) {
    if (!offset) offset = 0;

    const keys = Array.from(this.metaInputs.keys());
    let currentIndex = keys.indexOf(name);

    // If name not found but we have inputs, try to find any match
    if (currentIndex < 0 && !name && keys.length > 0) {
      currentIndex = offset < 0 ? keys.length : -1;
    }

    const targetIndex = currentIndex + (offset || 0);
    if (targetIndex >= 0 && targetIndex < keys.length) {
      const targetName = keys[targetIndex];
      const el = this.metaInputs.get(targetName);
      if (el && el.value instanceof HTMLInputElement) {
        el.value.focus();
        return true;
      }
      return false;
    }

    return false;
  }

  externalUpdate(text: string) {
    if (this.chordPro) this.saveState();
    this.invalidateDisplaySequence();
    this.chordPro = new ChordProDocument(this.system, text);
    this.completeDocumentMutation();
    this.prevText = this.chordProCode;
    this.draw();
  }

  makeSelectionTitle() {
    const title = this.getSelectedText("lyrics").replace(/\s+/g, " ").trim();
    if (this.chordPro && title && title !== this.chordPro.getMeta("title")) {
      this.saveState();
      this.chordPro.setMeta("title", title);
      this.draw();
    }
  }

  tagSelection(tagName: string, tagValue?: string) {
    // An empty selection tags nothing; one selected character is enough for its line.
    const range = this.selectedLineRange();
    if (!this.chordPro || !range) return;
    // A score keeps its own block: a section around it would turn it into lyrics.
    const lines = this.chordPro.lines.slice(range.first, range.last + 1).filter((line) => !(line instanceof ChordProAbc));
    if (!lines.length) return;
    tagValue = tagValue ?? this.getAutoTagValue(tagName);
    // Setting the section a selection already has changes nothing and keeps the history.
    const before = this.createState();
    for (const line_obj of lines) {
      if (!tagName || (tagValue !== undefined && tagValue != null)) {
        if (!tagName || tagName.startsWith("start_of_"))
          for (const name of Array.from(line_obj.styles.keys())) if (name.startsWith("start_of_")) line_obj.styles.delete(name);
        if (tagName) line_obj.styles.set(tagName, tagValue);
      } else line_obj.styles.delete(tagName);
      line_obj.genText();
    }
    for (const line_obj of this.chordPro.lines) line_obj.invalidateCache();
    if (this.createState().data !== before.data) this.pushUndoState(before);
    this.draw();
  }

  HitTestLine(e: MouseEvent) {
    const mp = this.normalizeMousePos(e);

    // Geometry is renderer-owned; resolve against its index. The gesture
    // pipeline, payloads and thresholds above this call are unchanged.
    const geometry = this.domRenderer?.getGeometryIndex();
    if (geometry) return hitTestOccurrence(geometry, mp)?.occurrence.source ?? null;

    return null;
  }

  /** The merged lines of the paragraph under a point, if a paragraph is there. */
  private hitParagraph(mp: Point) {
    const geometry = this.domRenderer?.getGeometryIndex();
    return (geometry && hitTestOccurrence(geometry, mp)?.occurrence.mergedLines) || null;
  }

  /**
   * Whole-section tag-column test, resolved from the renderer's geometry index.
   */
  private isTagColumnHit(mp: Point) {
    const geometry = this.domRenderer?.getGeometryIndex();
    return geometry ? isTagColumnPoint(geometry, mp) : false;
  }

  HitTestCoords(mp: Point) {
    // Resolve against the renderer's owned geometry index and hand back the same
    // hitbox shapes the gesture pipeline understands. Diagrams first: they
    // overlay the song.
    const geometry = this.domRenderer?.getGeometryIndex();
    if (geometry) {
      const diagram = hitTestDiagram(geometry, mp);
      if (diagram) {
        const BoxType = this.chordBoxType === "PIANO" ? PianoChordHitBox : GuitarChordHitBox;
        return new BoxType(diagram.left, diagram.top, diagram.width, diagram.height, diagram.chord);
      }
      const chord = hitTestChord(geometry, mp);
      if (chord) return new ChordProChordHitBox(chord.left, chord.top, chord.width, chord.height, chord.chord);
      const gridChord = hitTestGridChord(geometry, mp);
      if (this.readOnly && gridChord) return new GridChordHitBox(gridChord.left, gridChord.top, gridChord.width, gridChord.height, gridChord);

      // Section labels. The box extends past the label into the separation
      // gap, so a click just after the last character still targets the label
      // and reaches its trailing boundary.
      const tag = hitTestTag(geometry, mp);
      if (tag) {
        const line = tag.occurrence.occurrence.origin ?? tag.occurrence.occurrence.source;
        const label = line.getTagInfo().tag.toString() || tag.text;
        return new ChordProTagHitBox(tag.left, tag.top, tag.hitWidth, tag.height, line, tag.name, label);
      }

      // Lyric caret placement resolves from the renderer's row geometry/caret
      // stops and hands back the per-character hitbox shape the gesture
      // pipeline above this call (drag selection, mouse-up caret commit)
      // expects. Columns are valid UTF-16 visual boundaries by construction.
      if (!this.readOnly) {
        const hit = resolveLineCaretHit(geometry, mp);
        if (
          hit &&
          (hit.occurrence.occurrence.kind === "lyrics" ||
            hit.occurrence.occurrence.kind === "comment" ||
            hit.occurrence.occurrence.kind === "grid") &&
          !isTagColumnPoint(geometry, mp)
        )
          return new ChordProLineHitBox(
            hit.cellLeft,
            hit.row.lyricsTop,
            hit.cellWidth,
            hit.row.lyricsHeight,
            hit.occurrence.occurrence.source,
            hit.column
          );
        // ABC blocks accept a double-click to open their editor; the hit box
        // spans the block's full width in edit mode.
        const occurrence = hitTestOccurrence(geometry, mp);
        const abc = occurrence?.occurrence.origin ?? occurrence?.occurrence.source;
        if (abc instanceof ChordProAbc)
          return new AbcHitBox(
            occurrence!.contentLeft,
            occurrence!.top,
            geometry.width - occurrence!.contentLeft,
            occurrence!.bottom - occurrence!.top,
            abc
          );
      }
      return null;
    }

    return null;
  }

  HitTest(e: MouseEvent) {
    return this.HitTestCoords(this.normalizeMousePos(e));
  }

  private sectionReferenceDropAt(point: Point) {
    const geometry = this.domRenderer?.getGeometryIndex();
    return geometry && this.chordPro
      ? resolveSectionReferenceDrop(geometry, this.chordPro.lines, point, this.displayProps.lyricsLineHeight / 2)
      : null;
  }

  private previewChordDrop(box: ChordProChordHitBox | ChordTemplateHitBox, point: Point) {
    if (!(this.dragData instanceof ChordProDragStart)) return false;
    const drag = this.dragData;
    box.left = drag.startX + point.x - drag.dragStartX;
    box.top = drag.startY + point.y - drag.dragStartY;

    const geometry = this.domRenderer?.getGeometryIndex();
    this.chordDragOverStrip = !!geometry && isInStripZone(geometry, point);
    const hovered =
      geometry && !this.chordDragOverStrip && point.x > geometry.stripWidth ? hitTestOccurrence(geometry, point)?.occurrence.source : null;
    const canDrop = !!hovered && !hovered.isInstrumental && !hovered.isComment;
    const currentLine = this.chordDropTarget?.line ?? (box instanceof ChordProChordHitBox ? box.chord.line : hovered);
    // Keep the model and its layout stable so the drop marker tracks the same caret stops throughout the drag.
    this.chordDropTarget = geometry && canDrop && currentLine ? resolveChordDropTarget(geometry, currentLine, { x: box.left, y: box.top }) : null;
    return this.chordDragOutcome(box);
  }

  /**
   * What releasing the dragged chord does now. The drag preview shows exactly
   * this, and `finishChordDrag` does exactly this.
   */
  private chordDragOutcome(box: ChordProChordHitBox | ChordTemplateHitBox): ChordDragOutcome {
    const existing = box instanceof ChordProChordHitBox;
    if (this.chordDropTarget) return existing ? "move" : "insert";
    return existing && this.chordDragOverStrip ? "delete" : "none";
  }

  private finishChordDrag(box: ChordProChordHitBox | ChordTemplateHitBox, e: MouseEvent) {
    const chord = box instanceof ChordProChordHitBox ? box.chord : null;
    if (this.dragData instanceof ChordProDragStart) {
      const outcome = this.previewChordDrop(box, this.normalizeMousePos(e));
      const target = this.chordDropTarget;
      if (target && (target.line !== chord?.line || target.column !== chord.pos)) {
        this.saveState();
        if (chord) {
          const origin = chord.line;
          origin.removeChord(chord);
          if (origin !== target.line) origin.genText();
          chord.line = target.line;
          chord.pos = target.column;
          target.line.insertChord(chord);
        } else if (box instanceof ChordTemplateHitBox) {
          target.line.insertChord(new ChordProChord(target.line, box.chord, target.column));
        }
        target.line.genText();
        this.changeActionTarget(target.line);
        this.cursorPos = target.column;
        return;
      }
      if (outcome === "delete" && chord) {
        this.saveState();
        chord.line.removeChord(chord);
        chord.line.genText();
        this.clearActionState();
        return;
      }
      if (outcome === "none") {
        // Released where no chord can go: a song chord stays where it was.
        this.clearActionState();
        return;
      }
    }
    if (chord) {
      this.changeActionTarget(chord);
      this.cursorPos = this.calcCursorPos(box, e);
    } else this.clearActionState();
  }

  normalizeSelection() {
    if (this.selectionStart !== null && this.selectionEnd !== null && this.comparePositions(this.selectionStart, this.selectionEnd) > 0) {
      const tmp = this.selectionStart;
      this.selectionStart = this.selectionEnd;
      this.selectionEnd = tmp;
    }
  }

  comparePositions(p1: ChordProSelection | number, p2: ChordProSelection | number) {
    if (p1 instanceof ChordProSelection && p2 instanceof ChordProSelection) {
      const diff = p1.line - p2.line;
      return diff ? diff : p1.col - p2.col;
    }
    return (p1 as number) - (p2 as number);
  }

  calcCursorPos(box: ChordProHitBox, e: MouseEvent) {
    if (!this.chordPro) return 0;

    let font: string,
      text: string,
      x = this.normalizeMousePos(e).x - box.left;
    if (box instanceof ChordProChordHitBox) {
      font = this.displayProps.chordFont;
      text = box.chord.text;
      x -= this.displayProps.chordBorder;
    } else if (box instanceof ChordProTagHitBox) {
      font = this.displayProps.tagFont;
      text = box.target.styles.get(box.parameter);
    } else return 0;

    // Prefix widths measured through the DOM renderer's batched measurer.
    const renderer = this.domRenderer;
    if (renderer) {
      return caretColumnForClick(text, (end) => (end > 0 ? renderer.measureTextWidth(text.substr(0, end), font) : 0), x);
    }
    return 0;
  }

  getAutoTagValue(tagName: string) {
    if (!this.chordPro || !tagName) return "";

    const tagValueList: string[] = [],
      selectedValueList: string[] = [];
    for (let i = 0; i < this.chordPro.lines.length; ++i) {
      const line_obj = this.chordPro.lines[i];
      if (line_obj.styles.has(tagName)) {
        const value = line_obj.styles.get(tagName);
        if (
          this.selectionStart instanceof ChordProSelection &&
          this.selectionEnd instanceof ChordProSelection &&
          this.selectionStart.line <= i &&
          i <= this.selectionEnd.line &&
          (this.selectionEnd.line !== i || this.selectionEnd.col > 0)
        ) {
          if (selectedValueList.indexOf(value) < 0) selectedValueList.push(value);
        } else {
          const unified = value.toLowerCase();
          if (tagValueList.indexOf(unified) < 0) tagValueList.push(unified);
        }
      }
    }

    if (selectedValueList.length === 1) return selectedValueList[0];

    let cnt = tagValueList.length + 1,
      tagValue = tagName;
    if (tagValue.startsWith("start_of_")) tagValue = tagValue.substr(9);
    tagValue = tagValue.substr(0, 1).toUpperCase() + tagValue.substr(1);

    if (cnt === 1) return tagValue;

    while (tagValueList.indexOf(tagValue.toLowerCase() + " " + cnt) >= 0) ++cnt;

    return tagValue + " " + cnt;
  }

  setSectionRepeatCounts(sectionRepeatCounts: SectionRepeatCount[] | undefined, draw = true) {
    this.sectionRepeatCounts = sectionRepeatCounts;
    if (draw) this.draw();
  }

  private resolveRepeatCount(from: number, to: number, section: number | undefined, abcRange?: AbcRange) {
    if (!this.sectionRepeatCounts?.length || section == null) return undefined;
    let byRange: SectionRepeatCount | undefined;
    let bySection: SectionRepeatCount | undefined;
    for (const item of this.sectionRepeatCounts) {
      if (item.section !== section) continue;
      if (!sameAbcRange(item.abcRange, abcRange)) continue;
      if (!bySection) bySection = item;
      if (item.from === from && item.to === to) {
        byRange = item;
        break;
      }
    }
    const match = byRange ?? bySection;
    if (!match || !Number.isFinite(match.multiplier) || match.multiplier <= 1) return undefined;
    return Math.max(2, Math.floor(match.multiplier));
  }

  highlight(from: number, to: number, draw?: boolean): void;
  highlight(from: number, to: number, section: number | undefined, draw?: boolean): void;
  highlight(from: number, to: number, section: number | undefined, repeatNonce: number | undefined, draw?: boolean, abcRange?: AbcRange): void;
  highlight(from: number, to: number, sectionOrDraw?: number | boolean, repeatNonceOrDraw?: number | boolean, draw = true, abcRange?: AbcRange) {
    let section: number | undefined;
    let repeatNonce: number | undefined;
    if (typeof sectionOrDraw === "boolean") {
      draw = sectionOrDraw;
    } else {
      section = sectionOrDraw;
      if (typeof repeatNonceOrDraw === "boolean") {
        draw = repeatNonceOrDraw;
      } else {
        repeatNonce = repeatNonceOrDraw;
      }
    }
    if (!this.readOnly) {
      from = to = 0;
      section = undefined;
      repeatNonce = undefined;
      abcRange = undefined;
    }
    const repeatTotal = this.resolveRepeatCount(from, to, section, abcRange);
    const sameSelection =
      (this.highlighted?.from || 0) === from &&
      (this.highlighted?.to || 0) === to &&
      this.highlighted?.section === section &&
      sameAbcRange(this.highlighted?.abcRange, abcRange);
    if (sameSelection && repeatTotal && repeatTotal > 1) {
      let repeatIndex: number;
      if (repeatNonce != null) {
        repeatIndex = (((repeatNonce % repeatTotal) + repeatTotal) % repeatTotal || 0) + 1;
      } else if ((this.highlighted?.repeatTotal || 0) > 1) {
        const prevRepeat = this.highlighted?.repeatIndex && this.highlighted.repeatIndex > 0 ? this.highlighted.repeatIndex : 1;
        repeatIndex = (prevRepeat % repeatTotal) + 1;
      } else {
        repeatIndex = 1;
      }
      this.highlighted = {
        from,
        to,
        section,
        repeatIndex,
        repeatTotal,
        repeatNonce,
        abcRange,
      };
      if (draw && !this.disposed && !this.drawingSuppressed) this.reconcileRenderBackend("decoration");
      this.requestHighlightScroll(draw);
      return;
    }

    const repeatIndex =
      repeatTotal && repeatTotal > 1 ? (repeatNonce != null ? (((repeatNonce % repeatTotal) + repeatTotal) % repeatTotal || 0) + 1 : 1) : undefined;
    const prevSection = this.highlighted?.section;
    if (
      (this.highlighted?.from || 0) !== from ||
      (this.highlighted?.to || 0) !== to ||
      prevSection !== section ||
      !sameAbcRange(this.highlighted?.abcRange, abcRange) ||
      (this.highlighted?.repeatTotal || 0) !== (repeatTotal || 0) ||
      (this.highlighted?.repeatNonce ?? -1) !== (repeatNonce ?? -1)
    ) {
      this.highlighted = { from, to, section, repeatIndex, repeatTotal, repeatNonce, abcRange };
      if (draw && !this.disposed && !this.drawingSuppressed) this.reconcileRenderBackend("decoration");
      this.requestHighlightScroll(draw);
    }
  }

  /**
   * Keep deferred highlights pending until their render commits. Following on
   * the next frame also lets the host finish applying its fit/zoom transform
   * after layout settlement, before scroll coordinates are measured.
   */
  private requestHighlightScroll(draw = true) {
    this.highlightScrollPending = true;
    const domRenderer = this.domRenderer;
    if (!draw || this.drawingSuppressed || !domRenderer || this.highlightScrollRenderer === domRenderer) return;
    this.highlightScrollRenderer = domRenderer;
    void domRenderer.whenLayoutSettled().then(
      () => {
        requestAnimationFrame(() => {
          if (this.highlightScrollRenderer !== domRenderer) return;
          this.highlightScrollRenderer = null;
          if (this.disposed || this.domRenderer !== domRenderer || !this.highlightScrollPending) return;
          if (!domRenderer.getLayoutSnapshot().settled) {
            this.requestHighlightScroll();
            return;
          }
          this.highlightScrollPending = false;
          this.scrollHighlightedIntoView();
        });
      },
      () => {
        if (this.highlightScrollRenderer === domRenderer) this.highlightScrollRenderer = null;
      }
    );
  }

  /**
   * Returns true if the given displayed line is currently highlighted by the
   * stored projection range.
   *
   * - Lines that carry no `instructedSectionIndex` (raw rendering, instruction
   *   mode off) ignore the section filter and fall back to plain source-line
   *   range matching.
   * - Ellipsis-preview lines (`sourceLineNumber === -1`, emitted in FIRST_LINE
   *   mode for repeated sections) light up ONLY when the projection targets
   *   that exact preview's instruction item. They are not lit when the
   *   projection targets the original expanded block or a different repeat.
   * - Normal instructed lines light up when their repeat group matches the
   *   projected section's repeat group AND the source line falls in the
   *   projected `from`/`to` range. This means projecting any occurrence of a
   *   repeated section also lights up the original expanded block (and, via
   *   the exact-match rule above, the specific ellipsis preview being
   *   projected — but not other previews of the same section).
   */
  private isHighlightedLine(line: ChordProLine): boolean {
    if (!this.highlighted) return false;
    const hlSection = this.highlighted.section;
    if (line.sourceLineNumber === -1) {
      // Ellipsis-preview lines: exact instruction-item match only.
      return hlSection != null && line.instructedSectionIndex === hlSection;
    }
    if (hlSection != null && line.instructedSectionIndex != null) {
      const groups = this.instructedSectionGroups;
      const lineGroup = groups?.[line.instructedSectionIndex] ?? line.instructedSectionIndex;
      const hlGroup = groups?.[hlSection] ?? hlSection;
      if (lineGroup !== hlGroup) return false;
    }
    return (
      line.sourceLineNumber >= this.highlighted.from &&
      line.sourceLineNumber < this.highlighted.to &&
      matchesAbcRange(line, this.highlighted.abcRange)
    );
  }

  /** State of the in-flight smooth-scroll animation, if any. */
  private highlightScrollAnim: {
    target: HTMLElement;
    fromTop: number;
    toTop: number;
    startTime: number;
    duration: number;
    rafId: number;
  } | null = null;

  /**
   * Last section identity for which highlight auto-scroll was evaluated.
   * `undefined` means "no prior section" (first call after reset).
   */
  private lastHighlightScrollSectionToken: string | null | undefined;

  /**
   * Resolve a stable section token for the currently highlighted range so
   * scroll behavior can react to section changes (verse/chorus/bridge), not
   * every line movement inside the same section.
   */
  private getHighlightSectionToken(firstHighlightedLine: ChordProLine): string | null {
    const highlightedSection = this.highlighted?.section;
    if (highlightedSection != null) {
      const group = this.instructedSectionGroups?.[highlightedSection] ?? highlightedSection;
      return `instruction-group:${group}`;
    }

    const instructedIndex = firstHighlightedLine.instructedSectionIndex;
    if (instructedIndex != null) {
      const group = this.instructedSectionGroups?.[instructedIndex] ?? instructedIndex;
      return `displayed-group:${group}`;
    }

    const lineIndex = this.displayedLines.indexOf(firstHighlightedLine);
    if (lineIndex < 0) return null;

    const lineToken = (line: ChordProLine) => {
      const info = line.getSectionInfo();
      const canonical = info.instructionName().trim();
      if (canonical) return `section:${canonical.toLocaleLowerCase()}`;
      const tagInfo = line.getTagInfo();
      const key = tagInfo.key?.toString()?.trim();
      if (key) return `tag-key:${key.toLocaleLowerCase()}`;
      const tag = tagInfo.tag?.toString()?.trim();
      if (tag) return `tag:${tag.toLocaleLowerCase()}`;
      return null;
    };

    // Prefer current line, then walk backward to nearest tagged section line,
    // then forward as a final fallback.
    let token = lineToken(firstHighlightedLine);
    if (token) return token;
    for (let i = lineIndex - 1; i >= 0; --i) {
      token = lineToken(this.displayedLines[i]);
      if (token) return token;
    }
    for (let i = lineIndex + 1; i < this.displayedLines.length; ++i) {
      token = lineToken(this.displayedLines[i]);
      if (token) return token;
    }
    return null;
  }

  /**
   * Vertical extent of a displayed line in the renderer's logical coordinates,
   * read from its geometry index. The renderer never writes back onto the song
   * model.
   */
  private displayedLineRange(line: ChordProLine): { top: number; bottom: number } | null {
    if (line instanceof ChordProAbc && this.highlighted?.abcRange) {
      const range = this.domRenderer?.getAbcHighlightRange(line, this.highlighted.abcRange);
      if (range) return range;
    }
    const geometry = this.domRenderer?.getGeometryIndex();
    if (!geometry) return null;
    const entry = geometry.occurrences.find(
      (candidate) => candidate.occurrence.source === line || !!candidate.occurrence.mergedLines?.some((merged) => merged.line === line)
    );
    return entry ? { top: entry.top, bottom: entry.bottom } : null;
  }

  /**
   * The scrolled song surface and the factor converting its logical Y units into
   * displayed pixels. The DOM root commits its logical size, so the ratio of the
   * displayed box to that logical height covers any host `transform: scale()`.
   */
  private displayScrollSurface(): { rect: DOMRect; logicalToDisplay: number } | null {
    const domRenderer = this.domRenderer;
    if (!domRenderer) return null;
    const rect = domRenderer.element.getBoundingClientRect();
    const logicalHeight = domRenderer.getLayoutSnapshot().height || 0;
    if (!logicalHeight) return null;
    const ratio = rect.height / logicalHeight;
    return { rect, logicalToDisplay: Number.isFinite(ratio) && ratio > 0 ? ratio : 1 };
  }

  private scrollHighlightedIntoView() {
    if (!this.highlighted || !this.displayedLines.length) {
      this.lastHighlightScrollSectionToken = undefined;
      return;
    }

    // Find the first and last highlighted lines
    let firstHighlightedLine: ChordProLine | null = null;
    let lastHighlightedLine: ChordProLine | null = null;
    let firstHighlightedIndex = -1;
    let lastHighlightedIndex = -1;

    for (let i = 0; i < this.displayedLines.length; ++i) {
      const line = this.displayedLines[i];
      if (this.isHighlightedLine(line)) {
        if (!firstHighlightedLine) {
          firstHighlightedLine = line;
          firstHighlightedIndex = i;
        }
        lastHighlightedLine = line;
        lastHighlightedIndex = i;
      }
    }

    if (!firstHighlightedLine || !lastHighlightedLine) {
      this.lastHighlightScrollSectionToken = undefined;
      return;
    }

    const currentSectionToken = this.getHighlightSectionToken(firstHighlightedLine);
    const lastSectionToken = this.lastHighlightScrollSectionToken;
    const sameSectionAsLast = lastSectionToken !== undefined && lastSectionToken === currentSectionToken;
    this.lastHighlightScrollSectionToken = currentSectionToken;

    // Highlight range, in the active backend's logical Y coordinates.
    const highlightAnchorTop = this.displayedLineRange(firstHighlightedLine)?.top || 0;
    let highlightTop = highlightAnchorTop;
    let highlightBottom = this.displayedLineRange(lastHighlightedLine)?.bottom || 0;

    // Always extend visible highlight-follow range with adjacent special
    // blocks (grid/comment/abc) so surrounding context stays on screen.
    const isRangeExtensionLine = (line: ChordProLine) => line.isGrid || line.isComment || line instanceof ChordProAbc;
    const includeAdjacentSpecialBlock = (startIndex: number, step: -1 | 1) => {
      const line = this.displayedLines[startIndex];
      if (!line || !isRangeExtensionLine(line)) return;

      for (let i = startIndex; i >= 0 && i < this.displayedLines.length; i += step) {
        const candidate = this.displayedLines[i];
        if (!isRangeExtensionLine(candidate)) break;
        const yRange = this.displayedLineRange(candidate);
        if (!yRange) continue;
        highlightTop = Math.min(highlightTop, yRange.top);
        highlightBottom = Math.max(highlightBottom, yRange.bottom);
      }
    };

    if (firstHighlightedIndex > 0) includeAdjacentSpecialBlock(firstHighlightedIndex - 1, -1);
    if (lastHighlightedIndex >= 0 && lastHighlightedIndex + 1 < this.displayedLines.length) {
      includeAdjacentSpecialBlock(lastHighlightedIndex + 1, 1);
    }

    if (!Number.isFinite(highlightTop) || !Number.isFinite(highlightBottom) || highlightBottom <= highlightTop) return;

    // The canvas is rendered inside `parent_div` (the `.editor` element) which
    // is itself `overflow: hidden`. The element that actually scrolls is the
    // closest ancestor whose computed style allows vertical overflow (for
    // PraiseProjector this is `.editorContainer.editMode` or the new
    // `.editorContainer.scrollMode`). Walk up the tree to find it so the
    // scroll happens on the right element in every display mode.
    const parentDiv = this.parent_div;
    const scrollTarget = this.findScrollableAncestor(parentDiv);
    if (!scrollTarget) return;

    // Translate the surface-local highlight Y range into the scroll target's own
    // coordinate system: add the offset between the surface top and the scroll
    // target's content top, plus the scroll target's current scrollTop.
    const targetRect = scrollTarget.getBoundingClientRect();
    const surface = this.displayScrollSurface();
    if (!surface) return;
    // Pixel offset on the page from the scroll target's content origin to the
    // top of the surface (already includes any current scroll offset).
    const surfaceOffsetWithinTarget = surface.rect.top - targetRect.top + scrollTarget.scrollTop;
    const highlightTopInTarget = surfaceOffsetWithinTarget + highlightTop * surface.logicalToDisplay;
    const highlightBottomInTarget = surfaceOffsetWithinTarget + highlightBottom * surface.logicalToDisplay;

    const viewportHeight = scrollTarget.clientHeight;

    if (!sameSectionAsLast) {
      this.runSectionAwareCentering(
        firstHighlightedLine,
        highlightAnchorTop,
        highlightTopInTarget,
        highlightBottomInTarget,
        surfaceOffsetWithinTarget,
        surface.logicalToDisplay,
        viewportHeight,
        scrollTarget
      );
    }

    // Visibility safety net: regardless of whatever the section-aware
    // centering above decided (including the no-op "same section as last"
    // case), make sure the highlighted range is actually inside the viewport.
    // If it isn't, scroll the minimum amount required to bring it in. This
    // covers the case where a section is taller than the viewport and the
    // highlight moved within it but is now off-screen.
    {
      const effectiveScrollTop =
        this.highlightScrollAnim?.target === scrollTarget && this.highlightScrollAnim ? this.highlightScrollAnim.toTop : scrollTarget.scrollTop;
      const viewTop = effectiveScrollTop;
      const viewBottom = effectiveScrollTop + viewportHeight;
      const hlAboveView = highlightTopInTarget < viewTop;
      const hlBelowView = highlightBottomInTarget > viewBottom;
      if (hlAboveView || hlBelowView) {
        let safetyTarget: number;
        if (highlightBottomInTarget - highlightTopInTarget > viewportHeight) {
          // Highlight is taller than the viewport — anchor its top.
          safetyTarget = highlightTopInTarget;
        } else if (hlAboveView) {
          // Highlight above current view — align its top to viewport top.
          safetyTarget = highlightTopInTarget;
        } else {
          // Highlight below current view — align its bottom to viewport bottom.
          safetyTarget = highlightBottomInTarget - viewportHeight;
        }
        const maxScrollSafety = Math.max(0, scrollTarget.scrollHeight - viewportHeight);
        safetyTarget = Math.max(0, Math.min(safetyTarget, maxScrollSafety));
        if (Math.abs(safetyTarget - effectiveScrollTop) >= 2) {
          this.animateScrollTo(scrollTarget, safetyTarget, viewportHeight);
        }
      }
    }
  }

  private runSectionAwareCentering(
    firstHighlightedLine: ChordProLine,
    highlightTop: number,
    highlightTopInTarget: number,
    highlightBottomInTarget: number,
    canvasOffsetWithinTarget: number,
    logicalToDisplay: number,
    viewportHeight: number,
    scrollTarget: HTMLElement
  ) {
    // Prefer scrolling with section context when instruction indices are
    // available: try to fit previous+current+next section, then
    // current+next, then current.
    const chooseSectionContextRange = (): { top: number; bottom: number } | null => {
      type SectionRange = {
        index: number;
        group: number;
        top: number;
        bottom: number;
        hasSourceLine: boolean;
        hasNonCommentLine: boolean;
      };
      type SectionBlock = {
        token: string;
        top: number;
        bottom: number;
        startLine: number;
        endLine: number;
      };

      if (!this.displayedLines.length) return null;

      // Section ranges are in logical canvas units while viewportHeight is in
      // displayed CSS pixels. Convert before checking whether a range can fit.
      const fits = (r: { top: number; bottom: number }) => (r.bottom - r.top) * logicalToDisplay <= viewportHeight + 1;

      const chooseFromTagBlocks = (): { top: number; bottom: number } | null => {
        const lineToken = (line: ChordProLine): string | null => {
          const info = line.getSectionInfo();
          const canonical = info.instructionName().trim();
          if (canonical) return `section:${canonical.toLocaleLowerCase()}`;
          const tagInfo = line.getTagInfo();
          const key = tagInfo.key?.toString()?.trim();
          if (key) return `tag-key:${key.toLocaleLowerCase()}`;
          const tag = tagInfo.tag?.toString()?.trim();
          if (tag) return `tag:${tag.toLocaleLowerCase()}`;
          return null;
        };

        const blocks: SectionBlock[] = [];
        let currentToken: string | null = null;
        for (let i = 0; i < this.displayedLines.length; ++i) {
          const line = this.displayedLines[i];
          const yRange = this.displayedLineRange(line);
          if (!yRange) continue;
          const rawToken = lineToken(line);
          if (rawToken) currentToken = rawToken;
          const effectiveToken = currentToken ?? rawToken ?? `untagged:${i}`;
          const prevBlock = blocks.length ? blocks[blocks.length - 1] : null;
          if (prevBlock && prevBlock.token === effectiveToken) {
            prevBlock.bottom = Math.max(prevBlock.bottom, yRange.bottom);
            prevBlock.endLine = i;
          } else {
            blocks.push({
              token: effectiveToken,
              top: yRange.top,
              bottom: yRange.bottom,
              startLine: i,
              endLine: i,
            });
          }
        }

        if (!blocks.length) return null;

        const firstLineIndex = this.displayedLines.indexOf(firstHighlightedLine);
        if (firstLineIndex < 0) return null;
        let currentBlockIndex = blocks.findIndex((b) => b.startLine <= firstLineIndex && firstLineIndex <= b.endLine);
        if (currentBlockIndex < 0) {
          // Fallback to nearest block by top position.
          currentBlockIndex = blocks.findIndex((b) => b.top <= highlightTop && highlightTop <= b.bottom);
        }
        if (currentBlockIndex < 0) return null;

        const current = blocks[currentBlockIndex];
        let prev: SectionBlock | undefined;
        for (let i = currentBlockIndex - 1; i >= 0; --i)
          if (blocks[i].token !== current.token) {
            prev = blocks[i];
            break;
          }

        let next: SectionBlock | undefined;
        for (let i = currentBlockIndex + 1; i < blocks.length; ++i)
          if (blocks[i].token !== current.token) {
            next = blocks[i];
            break;
          }

        if (prev && next) {
          const tri = {
            top: Math.min(prev.top, current.top, next.top),
            bottom: Math.max(prev.bottom, current.bottom, next.bottom),
          };
          if (fits(tri)) return tri;
        }

        if (next) {
          const duo = {
            top: Math.min(current.top, next.top),
            bottom: Math.max(current.bottom, next.bottom),
          };
          if (fits(duo)) return duo;
        }

        if (prev) {
          const duo = {
            top: Math.min(prev.top, current.top),
            bottom: Math.max(prev.bottom, current.bottom),
          };
          if (fits(duo)) return duo;
        }

        return { top: current.top, bottom: current.bottom };
      };

      const byIndex = new Map<number, SectionRange>();
      for (const line of this.displayedLines) {
        const idx = line.instructedSectionIndex;
        const yRange = this.displayedLineRange(line);
        if (idx == null || !yRange) continue;
        let section = byIndex.get(idx);
        if (!section) {
          section = {
            index: idx,
            group: this.instructedSectionGroups?.[idx] ?? idx,
            top: yRange.top,
            bottom: yRange.bottom,
            hasSourceLine: false,
            hasNonCommentLine: false,
          };
          byIndex.set(idx, section);
        } else {
          section.top = Math.min(section.top, yRange.top);
          section.bottom = Math.max(section.bottom, yRange.bottom);
        }
        if (line.sourceLineNumber >= 0) section.hasSourceLine = true;
        if (!line.isComment) section.hasNonCommentLine = true;
      }

      if (!byIndex.size) return chooseFromTagBlocks();

      const isRealSection = (s: SectionRange) => {
        const item = this.instructions?.items[s.index];
        if (item) return item.multiplier != null;
        // Fallback heuristic when rendered from implicit/default instructions.
        return s.hasSourceLine || s.hasNonCommentLine;
      };

      const sections = Array.from(byIndex.values())
        .filter(isRealSection)
        .sort((a, b) => a.index - b.index);
      if (!sections.length) return chooseFromTagBlocks();

      let current = this.highlighted?.section != null ? sections.find((s) => s.index === this.highlighted?.section) : undefined;

      // Fallback: derive from whichever highlighted displayed line carries an
      // instruction index.
      if (!current) {
        for (const line of this.displayedLines) {
          if (!this.isHighlightedLine(line)) continue;
          const idx = line.instructedSectionIndex;
          if (idx == null) continue;
          const candidate = sections.find((s) => s.index === idx);
          if (candidate) {
            current = candidate;
            break;
          }
        }
      }

      if (!current) return chooseFromTagBlocks();

      let prev: SectionRange | undefined;
      for (let i = sections.length - 1; i >= 0; --i) {
        const s = sections[i];
        if (s.index >= current.index) continue;
        if (s.group !== current.group) {
          prev = s;
          break;
        }
      }

      let next: SectionRange | undefined;
      for (const s of sections) {
        if (s.index <= current.index) continue;
        if (s.group !== current.group) {
          next = s;
          break;
        }
      }

      if (prev && next) {
        const tri = {
          top: Math.min(prev.top, current.top, next.top),
          bottom: Math.max(prev.bottom, current.bottom, next.bottom),
        };
        if (fits(tri)) return tri;
      }

      if (next) {
        const duo = {
          top: Math.min(current.top, next.top),
          bottom: Math.max(current.bottom, next.bottom),
        };
        if (fits(duo)) return duo;
      }

      if (prev) {
        const duo = {
          top: Math.min(prev.top, current.top),
          bottom: Math.max(prev.bottom, current.bottom),
        };
        if (fits(duo)) return duo;
      }

      return { top: current.top, bottom: current.bottom };
    };

    const contextRange = chooseSectionContextRange();
    const focusTopInTarget = contextRange ? canvasOffsetWithinTarget + contextRange.top * logicalToDisplay : highlightTopInTarget;
    const focusBottomInTarget = contextRange ? canvasOffsetWithinTarget + contextRange.bottom * logicalToDisplay : highlightBottomInTarget;

    // True vertical centering: aim to put the highlight's center at the
    // viewport's center. After clamping to [0, maxScroll] this naturally
    // produces the desired behavior:
    //   • Highlight near the top of the document  -> desired scrollTop is
    //     negative, clamped to 0, no scrolling happens. The highlight is
    //     allowed to travel from the document's top down to (and past) the
    //     viewport center before any scrolling begins.
    //   • Once the highlight's center passes the viewport center, scrollTop
    //     starts following so the highlight stays at the middle.
    //   • Near the document's bottom the clamp keeps the last lines visible.
    const highlightCenter = (focusTopInTarget + focusBottomInTarget) / 2;
    const desiredScrollTop = highlightCenter - viewportHeight / 2;
    const maxScroll = Math.max(0, scrollTarget.scrollHeight - viewportHeight);
    const targetScrollTop = Math.max(0, Math.min(desiredScrollTop, maxScroll));

    // Track the highlight as close to the viewport center as the document
    // allows. We always recompute the centered scrollTop and animate to it
    // unless the move would be sub-pixel jitter. The Math.max/min clamp
    // naturally produces the desired edge behavior:
    //   • Near the document top  → desiredScrollTop is negative, clamp to 0.
    //   • Near the document bottom → clamp to maxScroll.
    // Inside the document we follow every selection change so the highlight
    // stays centered (or as centered as possible at the edges).
    const currentTop =
      this.highlightScrollAnim?.target === scrollTarget && this.highlightScrollAnim
        ? this.highlightScrollAnim.toTop // already animating toward this value
        : scrollTarget.scrollTop;

    // 2 px tolerance absorbs sub-pixel layout rounding without affecting the
    // perceived behavior.
    const delta = Math.abs(targetScrollTop - currentTop);
    if (delta < 2) return;

    this.animateScrollTo(scrollTarget, targetScrollTop, viewportHeight);
  }

  /**
   * Smoothly scroll `target` to `toTop`. Animation duration is designed so
   * that NEAR moves feel slow & gentle (low velocity, easy on the eye) while
   * FAR jumps stay snappy (the user can't tolerate a multi-second crawl when
   * jumping across the whole song):
   *   • distance 0           → 600 ms
   *   • distance = 1 viewport → 1000 ms  (gentle, still readable)
   *   • distance ≥ 3 viewports → 400 ms  (fast jump)
   * If an animation is already in flight, it is cancelled and replaced so
   * rapid selection changes are honored immediately.
   */
  private animateScrollTo(target: HTMLElement, toTop: number, viewportHeight: number) {
    if (this.highlightScrollAnim) {
      cancelAnimationFrame(this.highlightScrollAnim.rafId);
      this.highlightScrollAnim = null;
    }

    const fromTop = target.scrollTop;
    const distance = Math.abs(toTop - fromTop);
    if (distance < 1) {
      target.scrollTop = toTop;
      return;
    }

    const vp = Math.max(1, viewportHeight);
    let duration: number;
    if (distance <= vp) {
      // Near range: 600 ms → 1000 ms. Velocity rises slowly so motion looks
      // gentle even when there are several lines to traverse.
      duration = 600 + (distance / vp) * 400;
    } else {
      // Far range: ramp from 1000 ms down to 400 ms as distance grows from 1
      // viewport up to 3 viewports, then stay at 400 ms. Big jumps feel
      // quick (high velocity) without being instant.
      const factor = Math.min(1, (distance - vp) / (2 * vp));
      duration = 1000 - factor * 600;
    }

    const startTime = performance.now();
    const tick = (now: number) => {
      const anim = this.highlightScrollAnim;
      if (!anim) return;
      const t = Math.min(1, (now - anim.startTime) / anim.duration);
      // easeInOutCubic — smooth start and end, no abrupt motion.
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      anim.target.scrollTop = anim.fromTop + (anim.toTop - anim.fromTop) * eased;
      if (t < 1) anim.rafId = requestAnimationFrame(tick);
      else this.highlightScrollAnim = null;
    };

    this.highlightScrollAnim = {
      target,
      fromTop,
      toTop,
      startTime,
      duration,
      rafId: requestAnimationFrame(tick),
    };
  }

  /**
   * Walk up the DOM from `start` and return the first ancestor whose computed
   * style allows vertical scrolling AND that actually has scrollable content.
   * Returns null if none is found (e.g. when the song is displayed in a fixed
   * aspect-ratio container that has no overflow).
   */
  private findScrollableAncestor(start: HTMLElement): HTMLElement | null {
    let el: HTMLElement | null = start;
    while (el && el !== document.body) {
      const style = window.getComputedStyle(el);
      const overflowY = style.overflowY;
      const scrollable = overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
      if (scrollable && el.scrollHeight > el.clientHeight + 1) return el;
      el = el.parentElement;
    }
    return null;
  }

  /** Scroll host used by the editable full-view, including horizontal-only overflow. */
  private findCaretScrollContainer(start: HTMLElement): HTMLElement | null {
    let el: HTMLElement | null = start;
    let firstScrollContainer: HTMLElement | null = null;
    while (el && el !== document.body) {
      const style = window.getComputedStyle(el);
      const allowsScroll = (overflow: string) => overflow === "auto" || overflow === "scroll" || overflow === "overlay";
      if (!firstScrollContainer && (allowsScroll(style.overflowX) || allowsScroll(style.overflowY))) firstScrollContainer = el;
      const scrollsX = allowsScroll(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const scrollsY = allowsScroll(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
      if (scrollsX || scrollsY) return el;
      el = el.parentElement;
    }
    return firstScrollContainer;
  }

  suppressDraw(suppress = true) {
    if (!suppress && this.drawingSuppressed) this.update();
    else this.drawingSuppressed = suppress;
  }

  update(keepDrawingSuppressed?: boolean) {
    try {
      this.drawingSuppressed = false;
      this.draw();
    } finally {
      this.drawingSuppressed = !!keepDrawingSuppressed;
    }
  }

  /**
   * `update()`, and the size its commit will settle at, reported now (see
   * `DomSongRenderer.probeLayout`). The commit itself still comes on the next
   * frame, for the state the editor has by then: a caller that tries several
   * states within one task probes each of them, and only the last is drawn.
   */
  probeLayout(): LayoutProbe {
    this.update();
    // Not `??`: a null probe (no geometry) is an answer, not a pending one.
    return this.domRenderer ? this.domRenderer.probeLayout() : "pending";
  }

  /**
   * Phase C bundle diet: abcjs is dynamically imported (see abcjs-lazy.ts). Returns
   * true when the chunk is ready; otherwise kicks the load off once and re-draws on
   * arrival, so ABC blocks render as a zero-height placeholder for the brief window
   * before the module lands. No-op cost once loaded.
   */
  private ensureAbcjsLoaded(): boolean {
    if (isAbcjsLoaded()) return true;
    if (!this.abcjsLoadPending) {
      this.abcjsLoadPending = true;
      void loadAbcjs().finally(() => {
        this.abcjsLoadPending = false;
        if (this.disposed) return;
        // The cached projection may hold ABC clones made without abcjs (an empty
        // chord grid, an untransposed block): re-project now that it is here.
        this.invalidateDisplaySemantics();
        this.instructionsAbcUpdater?.();
        this.update();
      });
    }
    return false;
  }

  /**
   * The single render entry point. It does the backend-neutral bookkeeping
   * (document-change detection, `onChange`) and then hands the frame to the DOM
   * renderer through `reconcileRenderBackend`, which coalesces the actual commit
   * on a `requestAnimationFrame`. The `_delayable` parameter is retained for
   * its ~90 call sites; nothing consumes it anymore.
   */
  draw(_delayable?: boolean) {
    if (this.disposed || this.drawingSuppressed) return;

    this.reportSelectionState();

    if (this.chordPro) {
      const currentText = this.chordProCode;
      if (this.semanticDocumentText !== currentText) this.completeDocumentMutation();
      if (this.onChange && this.prevText !== currentText) this.onChange((this.prevText = currentText));
    }

    // Ensure abcjs is loaded before laying out a song that contains ABC notation.
    // Covers the readonly-transpose path that converts ABC lines to grids.
    if (!isAbcjsLoaded() && this.chordPro && this.chordPro.lines.some((l) => l instanceof ChordProAbc)) {
      this.ensureAbcjsLoaded();
    }

    this.reconcileRenderBackend("structure");
  }

  private createMetaRow(styleName: string) {
    const row = document.createElement("div");
    // Clipped horizontally only (chordpro-dom.css), so the glyphs may reach
    // above and below the row's fixed height.
    row.className = "chp-dom-meta-input-row";
    row.style.position = "absolute";
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.whiteSpace = "nowrap";
    row.style.boxSizing = "border-box";
    row.style.background = "transparent";
    row.style.pointerEvents = this.readOnly ? "none" : "auto";

    const prefix = document.createElement("span");
    prefix.style.flexShrink = "0";
    prefix.style.font = "inherit";
    prefix.style.color = "inherit";
    prefix.style.height = "100%";
    prefix.style.display = "flex";
    prefix.style.alignItems = "center";
    row.appendChild(prefix);

    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = this.readOnly;
    input.style.border = "none";
    input.style.outline = "none";
    input.style.background = "transparent";
    input.style.padding = "0";
    input.style.margin = "0";
    input.style.font = "inherit";
    // An input clips its text to its own line box. With the row's fixed line
    // height that cut the descenders off (e.g. Noto Serif on Android). The
    // font's normal line height holds the whole glyph; the input grows past
    // the row as needed, and being centered, its baseline stays where the
    // row's line height put it.
    input.style.lineHeight = "normal";
    input.style.color = "inherit";
    input.style.textAlign = "inherit";
    input.style.flex = "1";
    input.style.minWidth = "0";
    input.style.minHeight = "100%";
    input.style.boxSizing = "border-box";
    input.style.pointerEvents = "auto";
    if (this.readOnly) {
      input.style.overflow = "hidden";
      input.style.textOverflow = "ellipsis";
    }
    input.addEventListener("input", () => this.onMetaInput(styleName, input.value));
    input.addEventListener("keydown", (e: KeyboardEvent) => this.onMetaKeyDown(styleName, e));
    input.addEventListener("focus", () => this.onMetaFocus(styleName));
    input.addEventListener("blur", () => this.onMetaBlur(styleName));
    let tapClientX: number | null = null;
    const placeTapCaret = () => {
      const clientX = tapClientX;
      tapClientX = null;
      if (clientX == null || document.activeElement !== input) return;

      const rect = input.getBoundingClientRect();
      const textWidth = this.measureMetaValueWidth(input, input.value);
      const freeWidth = Math.max(0, input.clientWidth - textWidth);
      const textAlign = getComputedStyle(input).textAlign;
      const textLeft = textAlign === "right" || textAlign === "end" ? freeWidth : textAlign === "center" ? freeWidth / 2 : 0;
      const x = clientX - rect.left + input.scrollLeft - textLeft;
      const caret = caretColumnForClick(input.value, (end) => this.measureMetaValueWidth(input, input.value.substring(0, end)), x);
      input.setSelectionRange(caret, caret);
    };
    input.addEventListener("touchstart", (event: TouchEvent) => {
      if (event.changedTouches.length === 1) tapClientX = event.changedTouches[0].clientX;
    });
    input.addEventListener("touchmove", () => {
      tapClientX = null;
    });
    input.addEventListener("touchcancel", () => {
      tapClientX = null;
    });
    // Most engines focus a text input after a tap on their own. Do it
    // explicitly too: the editor's touch router intentionally lets native
    // form touches through, but some embedded WebViews do not promote that tap
    // to a focusing click after the surrounding canvas has handled touches.
    input.addEventListener("touchend", () => {
      if (!this.readOnly) input.focus();
      // The native compatibility click has selected a position by the next
      // frame. Reapply the position from the actual tap for WebViews which
      // instead collapse programmatic focus to the end of the input.
      requestAnimationFrame(placeTapCaret);
    });
    row.appendChild(input);

    return { row, prefix, value: input };
  }

  private ensureMetaMeasureSpan() {
    if (!this.metaMeasureSpan) {
      const span = document.createElement("span");
      span.style.position = "absolute";
      span.style.left = "-100000px";
      span.style.top = "0";
      span.style.visibility = "hidden";
      span.style.whiteSpace = "pre";
      span.style.pointerEvents = "none";
      document.body.appendChild(span);
      this.metaMeasureSpan = span;
    }
    return this.metaMeasureSpan;
  }

  private measureMetaValueWidth(input: HTMLInputElement, text: string) {
    const style = getComputedStyle(input);
    const span = this.ensureMetaMeasureSpan();
    span.style.font = style.font;
    span.style.letterSpacing = style.letterSpacing;
    span.style.textTransform = style.textTransform;
    span.textContent = text && text.length > 0 ? text : " ";
    return span.offsetWidth;
  }

  /**
   * Metadata text width for a directive's own font, without a mounted input: the
   * shared row width has to be known before any row is styled.
   */
  private measureMetaText(font: string, text: string) {
    const span = this.ensureMetaMeasureSpan();
    span.style.font = font;
    span.style.letterSpacing = "normal";
    span.style.textTransform = "none";
    span.textContent = text && text.length > 0 ? text : " ";
    return span.offsetWidth;
  }

  private updateMetaInputWidth(styleName: string, valueOverride?: string) {
    const el = this.metaInputs.get(styleName);
    if (!el) return;

    const requestedAlign = el.row.dataset.requestedAlign || el.row.style.textAlign || "";
    const text = (valueOverride ?? el.value.value) || el.value.placeholder;
    const measured = Math.ceil(this.measureMetaValueWidth(el.value, text) + 3);
    const prefixWidth = el.prefix.offsetWidth;
    const paddingLeft = Number.parseFloat(getComputedStyle(el.row).paddingLeft) || 0;
    const available = Math.max(1, el.row.clientWidth - prefixWidth - paddingLeft);
    const align = el.row.dataset.safeCenter === "true" ? safeMetaAlignment(requestedAlign, measured, available) : requestedAlign;
    el.row.style.textAlign = align || "left";
    el.row.style.justifyContent = align === "right" ? "flex-end" : align === "center" ? "center" : "";
    const tightAlign = align === "right" || align === "center";
    el.value.style.flex = tightAlign ? "0 0 auto" : "1";
    el.value.style.textAlign = align || "left";

    if (tightAlign) {
      el.value.style.width = Math.min(measured, available) + "px";
    } else {
      el.value.style.width = "";
    }

    if (el.row.dataset.safeCenter === "true" && align === "left" && document.activeElement !== el.value) el.value.scrollLeft = 0;

    // Remove intrinsic character-based sizing so width is driven by measured pixels.
    el.value.removeAttribute("size");
  }

  private onMetaInput(name: string, newValue: string) {
    this.updateMetaInputWidth(name, newValue);
    if (!this.chordPro) return;
    this.saveState();
    this.chordPro.setMeta(name, newValue);
    if (this.onChange) {
      const currentText = this.chordProCode;
      if (this.prevText !== currentText) this.onChange((this.prevText = currentText));
    }
    // Route this mutation through the centralized document-revision
    // invalidation like every other edit; the focused input survives the keyed
    // reconcile because the renderer reuses it by identity.
    this.draw();
  }

  private onMetaKeyDown(name: string, e: KeyboardEvent) {
    const code = getKeyCodeString(e);
    if (code === "UP") {
      e.preventDefault();
      if (!this.selectMetaData(name, -1)) this.selectMetaData(name);
    } else if (code === "DOWN" || code === "ENTER") {
      e.preventDefault();
      if (!this.selectMetaData(name, 1)) {
        // Navigate to first song line
        if (this.chordPro && this.chordPro.lines.length > 0) {
          this.changeActionTarget(this.chordPro.lines[0]);
          this.cursorPos = 0;
          this.draw();
          this.focus();
        }
      }
    } else if ((e.ctrlKey || e.metaKey) && code === "Z" && !e.shiftKey) {
      e.preventDefault();
      this.undo();
      this.syncMetaInputValues();
    } else if ((e.ctrlKey || e.metaKey) && (code === "Y" || (e.shiftKey && code === "Z"))) {
      e.preventDefault();
      this.redo();
      this.syncMetaInputValues();
    }
  }

  private onMetaFocus(_name: string) {
    // Clear song action state when a metadata input gets focus, then re-render.
    this.clearActionState();
    this.draw();
  }

  private onMetaBlur(name: string) {
    // Restore the beginning of an over-long viewport-aligned title after the
    // native input has scrolled to keep its editing caret visible.
    this.updateMetaInputWidth(name);
  }

  private syncMetaInputValues() {
    if (!this.chordPro) return;
    for (const [styleName, el] of this.metaInputs) {
      const currentValue = this.chordPro.getMeta(styleName);
      if (el.value.value !== currentValue) el.value.value = currentValue;
      this.updateMetaInputWidth(styleName, currentValue);
    }
  }

  // ---- Abc notation HTML methods ----

  private analyzeKeys(doc: ChordProDocument) {
    if (this.keyAnalysisCache?.document !== doc) this.keyAnalysisCache = { document: doc, analysis: analyzeDocumentKeys(doc) };
    return this.keyAnalysisCache.analysis;
  }

  /** The corner's key estimate: always computed, sharing the display analysis when there is one. */
  private musicMetaKeyAnalysis() {
    if (this.musicMeta !== "corner" || !this.readOnly || !this.chordPro || this.chordPro.key) return undefined;
    return this.displayKeyAnalysis() ?? this.analyzeKeys(this.chordPro);
  }

  private displayKeyAnalysis() {
    if (!this.chordPro || !(this.chordFormat & (CHORDFORMAT_INKEY | CHORDFORMAT_ROMAN_MASK))) return undefined;
    const document = this.chordFormat & CHORDFORMAT_ROMAN_MASK ? (this.getDisplaySequence()?.document ?? this.chordPro) : this.chordPro;
    return this.analyzeKeys(document);
  }

  playChord(box: ChordBoxHitBox) {
    const info = this.system.identifyChord(box.chord);
    if (info) {
      let notes = box.notes;
      let type: Instrument = "";
      if (box instanceof PianoChordHitBox) {
        if (notes === null) {
          const noteSet = new Set<number>();
          const rv = this.getActualChordLayout(box.chord);
          this.genPianoChordNotes(info, noteSet, rv?.variantIndex);
          notes = [];
          const tmpNotes = notes;
          noteSet.forEach((key) => tmpNotes.push(key));
        }
        type = "PIANO";
      } else if (box instanceof GuitarChordHitBox) {
        if (notes === null) {
          const noteSet = new Set<number>();
          const rv = this.getActualChordLayout(box.chord);
          if (rv && this.chordSelector) {
            const layout = rv.layouts[rv.variantIndex];
            const tuning = this.chordSelector.tuning;
            const capo = this.getCapo();
            for (let string = 0; string < tuning.length; ++string) {
              const pos = layout[string];
              if (pos !== null) noteSet.add(tuning[string] + capo + pos);
            }
          }
          notes = [];
          const tmpNotes = notes;
          noteSet.forEach((key) => tmpNotes.push(key));
        }
        type = "GUITAR";
      }
      if (notes !== null && notes.length > 0) {
        box.notes = notes;
        playChord(type, notes);
      }
    }
  }

  chordBoxDrawHelper(
    type: ChordBoxType,
    chord: string | ChordDetails,
    canvas: HTMLCanvasElement,
    forcedVariantIndex?: number,
    rect?: Rectangle,
    noteHitBoxes?: NoteHitBox[]
  ) {
    return this.chordBoxDraw(type, chord, canvas, forcedVariantIndex, rect, noteHitBoxes);
  }

  chordSelectorClosed(chord?: string) {
    const gridTarget = this.gridChordSelectorTarget;
    this.gridChordSelectorTarget = null;
    if (gridTarget) {
      if (!this.readOnly && chord && chord !== gridTarget.text) {
        this.saveState();
        const line = gridTarget.line;
        line.setLyrics(line.lyrics.slice(0, gridTarget.sourceStart) + chord + line.lyrics.slice(gridTarget.sourceEnd));
        line.genText();
        this.changeActionTarget(line);
        this.cursorPos = gridTarget.sourceStart + chord.length;
        this.selectionStart = null;
        this.selectionEnd = null;
        this.dragData = null;
      }
      this.draw();
      return;
    }
    if (chord) {
      if (this.multiChordChangeEnabled && this.actionTarget instanceof ChordTemplateHitBox) {
        const box = this.actionTarget;
        if (!this.system.compareChords(box.chord, chord)) {
          this.saveState();
          if (this.chordPro) this.chordPro.forAllChords((ch) => (this.system.compareChords(box.chord, ch) ? chord : ch));
        }
      } else if (this.actionTarget instanceof ChordProChord && !this.system.compareChords(this.actionTarget.text, chord)) {
        this.saveState();
        this.actionTarget.text = chord;
        this.actionTarget.line.genText();
      }
    }
    this.clearActionState();
    this.draw();
  }

  get hasMarks() {
    if (this.chordPro)
      for (const line of this.chordPro.lines) {
        if (line.marked) return true;
        for (const chord of line.chords) if (chord.marked) return true;
      }
    return false;
  }

  clearAllMarks() {
    if (this.chordPro)
      for (const line of this.chordPro.lines) {
        line.marked = 0;
        for (const chord of line.chords) chord.marked = 0;
      }
  }

  get chordProCode() {
    if (!this.chordPro) return "";
    let text = this.chordPro.generateDocument().trim();
    const marks = this.marks;
    if (marks) text += "\n# notes: " + marks;
    return text;
  }

  marking(enabled: boolean = true) {
    // No repaint: marking mode only decides whether a click TOGGLES a mark. The
    // wavy underlines themselves render from each line's/chord's `marked` flag
    // on both backends, so entering or leaving the mode changes nothing visible.
    this.currentlyMarked = enabled ? new Set() : undefined;
  }

  get marks() {
    const marks: string[] = [];
    if (this.chordPro)
      for (let i = 0; i < this.chordPro.lines.length; ++i) {
        const line = this.chordPro.lines[i];
        if (line.marked) marks.push(`M${i}`);
        for (let c = 0; c < line.chords.length; ++c) {
          if (line.chords[c].marked) marks.push(`M${i}/${c}`);
        }
      }
    return marks.length > 0 ? marks.join(" ") : "";
  }

  get inMarkingState() {
    return this.currentlyMarked !== undefined;
  }

  public hasChordSelectorOpen(): boolean {
    return !!this.chordSelector?.inModal;
  }

  getUnknownChords() {
    const list = new Set<string>();
    if (this.chordPro)
      this.chordPro.forAllChords((ch) => {
        ch = ch instanceof ChordProChordBase ? ch : new ChordProChordBase(this.system, ch);
        if (!ch.chordInfo) list.add(ch.chord);
      });
    const rv: string[] = [];
    list.forEach((key) => rv.push(key));
    return rv;
  }

  private findSection(_sectionName: string) {
    return null;
  }

  private getInstructionsDocument() {
    return this.instructionEditorActive ? this.chordPro?.expandAbc() : this.chordPro;
  }

  private createInstructionsRendererInput(
    pane: "source" | "preview",
    instructions: Instructions | null,
    revision: number
  ): DomSongRendererInput | null {
    if (!this.chordPro) return null;
    const document = this.chordPro.expandAbc();
    const instructionsMode: InstructionsRenderMode = pane === "preview" ? "FULL" : "";
    const sequence = projectDisplaySequence({
      document,
      readOnly: true,
      instructionsMode,
      instructions: pane === "preview" ? instructions : null,
      useTextColours: true,
      colourEditing: pane === "preview",
      abcMode: "NOTATION",
    });
    return {
      document,
      system: this.system,
      display: this.displayProps,
      directives: this.directiveStyles,
      chordFormat: this.chordFormat,
      showTitle: this.showTitle,
      showMeta: this.showMeta,
      showTags: this.showTag,
      abbreviateTags: this.abbrevTag,
      readOnly: true,
      differential: false,
      instructionsMode,
      instructionsPane: pane,
      widthPolicy: "FIT_WIDTH",
      sequence,
      isDark: this.isDark,
      highlight: null,
      highlightOpacity: this.highlightOpacity,
      diagrams: null,
      keyAnalysis: this.displayKeyAnalysis(),
      localize: (key) => this.localize(key),
      language: this.songLanguage,
      overlayRevMoveCost: Settings.current.chordRevMoveCost,
      overlayFwdMoveCost: Settings.current.chordFwdMoveCost,
      moveChordsOnly: Settings.current.moveChordsOnly,
      documentRevision: this.documentRevision,
      displayRevision: this.displayRevision + revision,
      styleRevision: this.styleRevision,
    };
  }

  private instructionPictureHost: InstructionPictureHost | null = null;
  /** Redraw the pictures in the instruction list, leaving its rows and a note being typed alone. */
  private instructionPictureUpdaters: (() => void)[] = [];

  /** Lets pictures be planned in the instructions editor; without a host they are only kept. */
  setInstructionPictureHost(host: InstructionPictureHost | null) {
    this.instructionPictureHost = host;
  }

  refreshInstructionPictures() {
    for (const update of this.instructionPictureUpdaters) update();
  }

  setInstructionPicture(section: string, pass: number, picture: PlannedPicture | null) {
    if (!this.instructions) return;
    this.instructions.pictures = withPicture(this.instructions.pictures, section, pass, picture);
    this.instructionPictureHost?.changed(this.instructions.pictures);
    this.refreshInstructionPictures();
  }

  /** A small button with the pictures shown at a place of the song. */
  private addInstructionPictureButton(
    parent: HTMLElement,
    host: InstructionPictureHost,
    target: InstructionPictureTarget,
    pictures: () => { picture: PlannedPicture; own: boolean }[]
  ) {
    const button = createDivElement({ className: "picture", classList: ["button"], parent });
    button.tabIndex = 0;
    button.setAttribute("role", "button");
    button.dataset.instructionsPicture = target.section;
    button.onclick = (event) => {
      event.stopPropagation();
      event.preventDefault();
      host.edit(target);
    };
    button.onkeydown = (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      host.edit(target);
    };
    const update = () => {
      button.replaceChildren();
      const notes: string[] = [];
      const shown = pictures();
      for (const { picture, own } of shown) {
        const { src, state } = host.view(picture);
        const lost = state === "missing" || state === "unsure";
        const part = button.ownerDocument.createElement(src ? "img" : "i");
        if (part instanceof HTMLImageElement) {
          part.src = src!;
          part.alt = "";
          part.draggable = false;
        } else part.className = lost ? "fa fa-exclamation-triangle" : "fa fa-image";
        part.classList.toggle("inherited", !own);
        button.appendChild(part);
        const note = lost ? this.localize(state === "missing" ? "Missing" : "Unsure", "InstructionsPicture") : "";
        notes.push([picture.name, note].filter(Boolean).join(" – "));
      }
      if (!shown.length) button.appendChild(button.ownerDocument.createElement("i")).className = "fa fa-image none";
      const title = [this.localize("Choose", "InstructionsPicture"), ...notes].join("\n");
      button.title = title;
      button.setAttribute("aria-label", title);
    };
    update();
    this.instructionPictureUpdaters.push(update);
  }

  /** The row of the whole song's picture, above the list. */
  private addSongPictureRow(instructionsEditor: HTMLElement, host: InstructionPictureHost, instructions: Instructions) {
    const row = createDivElement({ className: "instructions-line", classList: ["instructions-song-picture"], parent: instructionsEditor });
    createDivElement({ className: "instructions-content", innerText: this.localize("Song", "InstructionsPicture"), parent: row });
    this.addInstructionPictureButton(row, host, { section: "", passes: 0 }, () => {
      const picture = ownPicture(instructions.pictures, "");
      return picture ? [{ picture, own: true }] : [];
    });
  }

  /** Below the list: the pictures whose section, or time of it, the list does not have. */
  private addUnplacedPictures(
    instructionsEditor: HTMLElement,
    host: InstructionPictureHost,
    instructions: Instructions,
    passes: Map<string, number>
  ) {
    const rows = createDivElement({ parent: instructionsEditor });
    const update = () => {
      rows.replaceChildren();
      for (const { section, pass, picture } of instructions.pictures) {
        const count = passes.get(section.toLocaleLowerCase()) ?? 0;
        if (!section || (count > 0 && pass <= count)) continue;
        const { src, state } = host.view(picture);
        const row = createDivElement({ className: "instructions-line", classList: ["instructions-unplaced-picture"], parent: rows });
        const name = section + (pass ? ` (${pass}.)` : "");
        createDivElement({ className: "instructions-content", innerText: name, parent: row });
        row.title = [picture.name, this.localize("Unplaced", "InstructionsPicture")].filter(Boolean).join("\n");
        const thumbnail = createDivElement({ className: "picture", classList: ["button"], parent: row });
        const part = thumbnail.appendChild(row.ownerDocument.createElement(src ? "img" : "i"));
        if (part instanceof HTMLImageElement) {
          part.src = src!;
          part.alt = "";
        } else part.className = state === "loading" ? "fa fa-image" : "fa fa-exclamation-triangle";
        const remove = createDivElement({ className: "minus", classList: ["button"], innerText: "🗑", parent: row });
        remove.style.background = "transparent";
        remove.title = this.localize("Remove", "InstructionsPicture");
        remove.setAttribute("role", "button");
        remove.setAttribute("aria-label", remove.title);
        remove.onclick = (event) => {
          event.stopPropagation();
          event.preventDefault();
          this.setInstructionPicture(section, pass, null);
        };
      }
    };
    update();
    this.instructionPictureUpdaters.push(update);
  }

  private buildInstructions(instructionsEditor: HTMLElement, onChange?: (current: Instructions) => void) {
    instructionsEditor.replaceChildren();
    this.instructionPictureUpdaters = [];

    if (!this.chordPro) return;
    const document = this.getInstructionsDocument()!;

    if (!this.instructions) {
      const default_instructions = this.getInstructions("DEFAULT");
      if (default_instructions) this.applyInstructions(default_instructions, false);
    }
    const instructions = (this.instructions ??= new Instructions());
    let transitionKey: string | undefined;
    const pictureHost = this.instructionPictureHost;
    /** How many times each section sounded up to the row being built. */
    const passes = new Map<string, number>();

    const normalizeExistingItemsKeeping = (protectedItem?: InstructionItem) => {
      if (!protectedItem) {
        instructions.normalize();
        return;
      }
      for (let i = 0; i < instructions.items.length; ++i) {
        const current = instructions.items[i];
        if (current.multiplier == null || current === protectedItem) continue;
        while (i + 1 < instructions.items.length) {
          const next = instructions.items[i + 1];
          if (next === protectedItem || !Instructions.canMerge(current, next)) break;
          current.multiplier += next.multiplier;
          instructions.items.splice(i + 1, 1);
        }
      }
    };

    const getDivIndex = (div: HTMLElement) => {
      return parseInt(
        div.id.replace(/^.*-([0-9]+)$/g, (_, s) => s),
        10
      );
    };

    const addInsertDiv = (add: () => void) => {
      const insert = createDivElement({ className: "instructions-insert", parent: instructionsEditor });
      const insert_button = createDivElement({ parent: insert });
      insert_button.innerText = "+";
      insert_button.tabIndex = 0;
      insert_button.setAttribute("role", "button");
      insert_button.setAttribute("aria-label", this.localize("Comment"));
      insert_button.onclick = (event) => {
        event.stopPropagation();
        event.preventDefault();
        add();
      };
      insert_button.onkeydown = (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        insert_button.click();
      };
    };

    const createDiv = (item: InstructionItem) => {
      const itemIndex = instructions.items.indexOf(item);

      addInsertDiv(() => addItem({ value: "" }));

      const div = createDivElement({ className: "instructions-line", parent: instructionsEditor });
      div.id = instructionsEditor.id + ".ppi-" + itemIndex;

      const content = createDivElement({ className: "instructions-content", parent: div });
      content.id = instructionsEditor.id + ".ppc-" + itemIndex;
      const transition = parseTransitionInstruction(item.value);
      const editable = item.multiplier == null && !transition && !item.textColour;
      content.innerText = transition
        ? shownTransitionLabel(transition, this.system, (transitionKey ??= transitionAnchorKey(document)), this.currentShift)
        : item.value +
          ((item.multiplier ?? 0) > 1 ? " " + item.multiplier + "x" : "") +
          (item.transpose ? " " + (item.transpose > 0 ? "#" : "b") + Math.abs(item.transpose) : "");
      content.contentEditable = String(editable);
      content.tabIndex = itemIndex;

      const addItem = (newItem: InstructionItem) => {
        const index = instructions.insertBefore(newItem, item);
        this.buildInstructions(instructionsEditor, onChange);
        const nc = instructionsEditor.querySelector(`[id='${instructionsEditor.id}.ppc-${index}']`) as HTMLElement;
        if (nc) nc.focus();
      };

      const deleteItem = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        instructions.deleteItem(item);
        this.buildInstructions(instructionsEditor, onChange);
      };

      if (item.multiplier != null) {
        div.classList.add("instructions-section");

        if (pictureHost) {
          const section = item.info?.instructionName() ?? item.value;
          const key = section.toLocaleLowerCase();
          const first = (passes.get(key) ?? 0) + 1;
          const last = first + item.multiplier - 1;
          passes.set(key, last);
          const target: InstructionPictureTarget = {
            section,
            get passes() {
              return passes.get(key) ?? 0;
            },
          };
          this.addInstructionPictureButton(div, pictureHost, target, () => {
            const shown: { picture: PlannedPicture; own: boolean }[] = [];
            const uses = instructions.pictures;
            for (let pass = first; pass <= last && shown.length < 3; ++pass) {
              const picture = pictureFor(uses, section, pass);
              if (!picture || shown.some((entry) => entry.picture.reference === picture.reference)) continue;
              shown.push({ picture, own: !!(ownPicture(uses, section, pass) ?? ownPicture(uses, section)) });
            }
            return shown;
          });
        }

        const plus = createDivElement({ className: "plus", classList: ["button"], innerText: "+", parent: div });
        plus.onclick = (e) => {
          ++item.multiplier!;
          e.stopPropagation();
          e.preventDefault();
          this.buildInstructions(instructionsEditor, onChange);
        };

        const raise = createDivElement({ className: "raise", classList: ["button"], innerText: "♯", parent: div });
        raise.onclick = (e) => {
          e.stopPropagation();
          e.preventDefault();
          item.transpose = clampTranspose((item.transpose ?? 0) + 1);
          this.buildInstructions(instructionsEditor, onChange);
        };

        const lower = createDivElement({ className: "lower", classList: ["button"], innerText: "♭", parent: div });
        lower.onclick = (e) => {
          e.stopPropagation();
          e.preventDefault();
          item.transpose = clampTranspose((item.transpose ?? 0) - 1);
          this.buildInstructions(instructionsEditor, onChange);
        };

        if (item.multiplier > 1) {
          const expand = createDivElement({ className: "expand", classList: ["button"], innerText: "▶", parent: div });
          expand.onclick = (e) => {
            let count = item.multiplier ?? 0;
            while (count-- > 1) instructions.insertAfter({ ...item, multiplier: 1 }, item, false);
            item.multiplier = 1;
            e.stopPropagation();
            e.preventDefault();
            this.buildInstructions(instructionsEditor, onChange);
          };
        }
      }

      const minus = createDivElement({ className: "minus", classList: ["button"], innerText: item.multiplier != null ? "-" : "🗑", parent: div });
      if (item.multiplier == null) minus.style.background = "transparent";
      minus.onclick = (e) => {
        if ((item.multiplier ?? 0) <= 1) deleteItem(e);
        else {
          --item.multiplier!;
          e.stopPropagation();
          e.preventDefault();
          this.buildInstructions(instructionsEditor, onChange);
        }
      };

      content.onclick = (e) => {
        e.stopPropagation();
        if (editable) content.focus();
      };
      content.addEventListener("keydown", (e) => {
        e.stopPropagation();
        switch (getKeyCodeString(e)) {
          case "ENTER":
            e.preventDefault();
            if (editable) {
              item.value = content.innerText;
              this.buildInstructions(instructionsEditor, onChange);
            }
            break;
          case "ESCAPE":
            if (!content.innerText.trim()) {
              instructions.deleteItem(item);
              this.buildInstructions(instructionsEditor, onChange);
            }
            break;
        }
      });
      div.draggable = true;
      div.ondragstart = (e) => {
        if (e.dataTransfer) {
          e.dataTransfer.setData("text", JSON.stringify({ elementId: div.id }));
          e.dataTransfer.effectAllowed = "move";
        }
      };
      div.ondrop = (e) => {
        e.stopPropagation();
        e.preventDefault();
        let dndItem: { elementId?: string; tagName?: string };
        try {
          dndItem = JSON.parse(e.dataTransfer?.getData("text") ?? "");
        } catch {
          return;
        }
        if (dndItem.elementId) {
          const divToMove = instructionsEditor.querySelector(`[id='${dndItem.elementId}']`) as HTMLElement;
          if (divToMove && divToMove !== div) {
            const mi = getDivIndex(divToMove);
            const ti = getDivIndex(div);
            const i = instructions.items[mi];
            if (mi > ti) {
              instructions.items.splice(mi, 1);
              instructions.items.splice(ti, 0, i);
            } else if (div.nextSibling) {
              instructions.items.splice(ti + 1, 0, i);
              instructions.items.splice(mi, 1);
            } else {
              instructions.items.splice(mi, 1);
              instructions.items.push(i);
            }
            instructions.normalize();
            this.buildInstructions(instructionsEditor, onChange);
          }
        } else if (dndItem.tagName) {
          const inserted = this.chordPro
            ? Instructions.createSectionItem(document, dndItem.tagName)
            : ({ value: dndItem.tagName, multiplier: 1 } as InstructionItem);
          instructions.insertBefore(inserted, item, false);
          normalizeExistingItemsKeeping(inserted);
          this.buildInstructions(instructionsEditor, onChange);
        }
      };

      div.ondragover = (event) => {
        event.stopPropagation();
        event.preventDefault();
      };
    };

    instructionsEditor.ondrop = (e) => {
      e.preventDefault();
      let dndItem: { elementId?: string; tagName?: string };
      try {
        dndItem = JSON.parse(e.dataTransfer?.getData("text") ?? "");
      } catch {
        return;
      }
      if (dndItem.elementId) {
        const divToMove = instructionsEditor.querySelector(`[id='${dndItem.elementId}']`) as HTMLElement;
        if (divToMove) {
          const mi = getDivIndex(divToMove);
          const i = instructions.items.splice(mi, 1);
          instructions.items.push(...i);
          instructions.normalize();
          this.buildInstructions(instructionsEditor, onChange);
        }
      } else if (dndItem.tagName) {
        const inserted = Instructions.createSectionItem(document, dndItem.tagName);
        instructions.add(inserted, false);
        normalizeExistingItemsKeeping(inserted);
        this.buildInstructions(instructionsEditor, onChange);
      }
    };
    instructionsEditor.ondragover = (event) => {
      event.stopPropagation();
      event.preventDefault();
    };

    if (pictureHost) this.addSongPictureRow(instructionsEditor, pictureHost, instructions);
    for (const item of instructions.items) createDiv(item);
    addInsertDiv(() => {
      instructions.add({ value: "" });
      this.buildInstructions(instructionsEditor, onChange);
      const nc = instructionsEditor.querySelector(`[id='${instructionsEditor.id}.ppc-${instructions.items.length - 1}']`) as HTMLElement;
      if (nc) nc.focus();
    });
    if (pictureHost) {
      this.addUnplacedPictures(instructionsEditor, pictureHost, instructions, passes);
      pictureHost.changed(instructions.pictures);
    }

    if (onChange) onChange(instructions);
  }

  private lockInstructionsInteractions(root: HTMLElement, delayMs = 350) {
    if (this.instructionsInteractionUnlockTimer != null) {
      window.clearTimeout(this.instructionsInteractionUnlockTimer);
      this.instructionsInteractionUnlockTimer = null;
    }
    const unlockAt = Date.now() + delayMs;
    this.instructionsInteractionUnlockAt = unlockAt;
    root.style.pointerEvents = "none";
    this.instructionsInteractionUnlockTimer = window.setTimeout(() => {
      if (this.instructionsInteractionUnlockAt === unlockAt) root.style.pointerEvents = "";
      this.instructionsInteractionUnlockTimer = null;
    }, delayMs);
  }

  /**
   * Replaces the browser's default drag image (the single grabbed line) with the
   * WHOLE section being dragged.
   *
   * A drag only ever carries `{ tagName }` — dropping it inserts the entire
   * section, never the one line under the cursor — so a one-line ghost tells the
   * user the wrong thing about what they are about to drop.
   *
   * A section is the run of CONSECUTIVE occurrences sharing its name, matching
   * how collapse groups them; a repeated section drags the instance grabbed, not
   * every occurrence of that name.
   */
  private setSectionDragImage(event: DragEvent, node: HTMLElement) {
    const occurrence = node.closest<HTMLElement>("[data-instructions-section]");
    const body = occurrence?.parentElement;
    const section = occurrence?.dataset.instructionsSection;
    if (!occurrence || !body || !section || typeof event.dataTransfer?.setDragImage !== "function") return;

    const siblings = Array.from(body.children).filter((child): child is HTMLElement => child instanceof HTMLElement);
    const index = siblings.indexOf(occurrence);
    if (index < 0) return;
    let first = index;
    let last = index;
    while (first > 0 && siblings[first - 1].dataset.instructionsSection === section) first -= 1;
    while (last < siblings.length - 1 && siblings[last + 1].dataset.instructionsSection === section) last += 1;
    const members = siblings.slice(first, last + 1);

    // Cloned shallowly from the body so the ghost keeps the tag-lane/gap custom
    // properties its grid columns resolve against; a bare wrapper would collapse
    // the tag column to zero.
    const ghost = body.cloneNode(false) as HTMLElement;
    ghost.style.margin = "0";
    ghost.style.width = `${body.clientWidth}px`;
    ghost.style.position = "fixed";
    ghost.style.top = "0";
    ghost.style.left = "-100000px";
    ghost.style.pointerEvents = "none";
    for (const member of members) ghost.appendChild(member.cloneNode(true));
    (this.parent_div.ownerDocument.body ?? this.parent_div).appendChild(ghost);

    const origin = members[0].getBoundingClientRect();
    event.dataTransfer.setDragImage(ghost, event.clientX - origin.left, event.clientY - origin.top);
    // The image is snapshotted from the live element, so it can only be removed
    // once this event has been dispatched.
    setTimeout(() => ghost.remove(), 0);
  }

  editInstructions(instructions: string, instructionsEditor: HTMLElement, onUpdate?: () => void, songDiv?: HTMLElement, previewDiv?: HTMLElement) {
    this.instructionsCoordinatorCleanup?.();
    this.instructionsPaneCleanup?.();
    this.instructionEditorActive = true;
    this.syncPrimarySurfaceVisibility();
    this.applyInstructions(instructions, false);

    let cleaned = false;
    let previewRevision = 0;
    let currentPreviewInstructions: Instructions | null = null;
    let sourceRenderer: DomSongRenderer | null = null;
    let previewRenderer: DomSongRenderer | null = null;
    const paneListenerCleanups: Array<() => void> = [];

    const adapterNode = (target: EventTarget | null, host: HTMLElement, dataKey: string) => {
      let node = target as HTMLElement | null;
      while (node) {
        if (node.dataset?.[dataKey]) return node;
        if (node === host) break;
        node = node.parentElement;
      }
      return null;
    };
    const bindPaneInteractions = (host: HTMLElement, renderer: DomSongRenderer) => {
      const click = (event: MouseEvent) => {
        const node = adapterNode(event.target, host, "instructionsCollapseId");
        const occurrenceId = node?.dataset.instructionsCollapseId;
        if (occurrenceId) renderer.toggleInstructionSection(occurrenceId);
      };
      const dragstart = (event: DragEvent) => {
        const node = adapterNode(event.target, host, "instructionsDragTag");
        const tagName = node?.dataset.instructionsDragTag;
        if (!tagName || !event.dataTransfer) return;
        event.dataTransfer.setData("text", JSON.stringify({ tagName }));
        event.dataTransfer.effectAllowed = "copy";
        this.setSectionDragImage(event, node);
      };
      host.addEventListener("click", click);
      host.addEventListener("dragstart", dragstart);
      paneListenerCleanups.push(() => {
        host.removeEventListener("click", click);
        host.removeEventListener("dragstart", dragstart);
      });
    };

    if (songDiv) {
      const input = this.createInstructionsRendererInput("source", null, 0);
      if (input) {
        sourceRenderer = new DomSongRenderer(songDiv as HTMLDivElement, input);
        bindPaneInteractions(songDiv, sourceRenderer);
      }
    }
    // Renders the preview pane; `updatePreview` also reports the change, a colour
    // drag's preview does not (the list itself changes only when the drag ends).
    const renderPreview = (updated: Instructions) => {
      currentPreviewInstructions = updated;
      const input = this.createInstructionsRendererInput("preview", updated, ++previewRevision);
      if (previewDiv && input) {
        if (previewRenderer) previewRenderer.update(input, "structure");
        else {
          previewRenderer = new DomSongRenderer(previewDiv as HTMLDivElement, input);
          bindPaneInteractions(previewDiv, previewRenderer);
          paneListenerCleanups.push(
            bindInstructionsColourRail({
              host: previewDiv,
              song: previewRenderer.element,
              ranges: () => this.instructions?.colourRanges(this.getInstructionsDocument() ?? undefined) ?? [],
              onChange: (ranges) => {
                const document = this.getInstructionsDocument();
                if (!document || !this.instructions) return;
                this.instructions.setColourRanges(document, ranges);
                this.invalidateDisplaySemantics();
                this.buildInstructions(instructionsEditor, updatePreview);
              },
              // The text follows the ranges while they are dragged; undefined: back to the list's own.
              onPreview: (ranges) => {
                const document = this.getInstructionsDocument();
                if (!document || !this.instructions) return;
                renderPreview(ranges ? this.instructions.withColourRanges(document, ranges) : this.instructions);
              },
              label: (name) => this.localize(name, "InstructionsColour"),
            })
          );
        }
      }
    };
    const updatePreview = (updated: Instructions) => {
      renderPreview(updated);
      onUpdate?.();
    };
    this.buildInstructions(instructionsEditor, updatePreview);
    const pendingDefault = !instructions.trim() ? this.instructions?.format() : undefined;
    this.instructionsAbcUpdater = () => {
      if (cleaned || !this.chordPro) return;
      const current = this.instructions?.format() ?? "";
      this.applyInstructions(current === pendingDefault ? Instructions.defaultsFor(this.chordPro.expandAbc()) : current, false);
      const sourceInput = this.createInstructionsRendererInput("source", null, 0);
      if (sourceRenderer && sourceInput) sourceRenderer.update(sourceInput, "structure");
      this.buildInstructions(instructionsEditor, updatePreview);
    };
    // The instructions binding also owns the lazy-load refresh when the
    // primary song surface has not drawn (e.g. a suppressed/hidden editor).
    if (this.chordPro?.lines.some((line) => line instanceof ChordProAbc)) this.ensureAbcjsLoaded();

    this.instructionsThemeUpdater = () => {
      const sourceInput = this.createInstructionsRendererInput("source", null, 0);
      if (sourceRenderer && sourceInput) sourceRenderer.updateTheme(sourceInput);
      const previewInput = this.createInstructionsRendererInput("preview", currentPreviewInstructions, previewRevision);
      if (previewRenderer && previewInput) previewRenderer.updateTheme(previewInput);
    };

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.instructionEditorActive = false;
      for (const remove of paneListenerCleanups.splice(0)) remove();
      sourceRenderer?.dispose();
      previewRenderer?.dispose();
      sourceRenderer = null;
      previewRenderer = null;
      instructionsEditor.ondrop = null;
      instructionsEditor.ondragover = null;
      instructionsEditor.replaceChildren();
      if (this.instructionsThemeUpdater) this.instructionsThemeUpdater = null;
      this.instructionsAbcUpdater = null;
      if (this.instructionsPaneCleanup === cleanup) this.instructionsPaneCleanup = null;
      this.syncPrimarySurfaceVisibility();
    };
    this.instructionsPaneCleanup = cleanup;
    return cleanup;
  }

  applyInstructions(instructions: string, draw = true, transitionVisible?: Instructions["transitionVisible"]) {
    if (this.chordPro) {
      if (instructions) {
        if (!this.instructions) this.instructions = new Instructions();
        this.instructions.parse(instructions, this.getInstructionsDocument()!);
        this.instructions.transitionVisible = transitionVisible;
        if (this.instructionEditorActive) {
          this.instructions.expandAbcSections(this.getInstructionsDocument()!);
          this.instructions.prepareColourEditing(this.getInstructionsDocument()!);
        }
      } else this.instructions = undefined;
      // The DOM renderer keys commits by semantic revisions. Dropping only
      // the projected sequence leaves the old notation/order painted when the
      // instructions mode itself stays enabled (including draw=false + fit).
      this.invalidateDisplaySemantics();
      if (draw) this.draw();
    }
  }

  getInstructions(mode: "PRESET" | "DEFAULT" | "CURRENT" | "SETTING") {
    if (!this.chordPro) return "";
    const doc = this.getInstructionsDocument()!;

    const genDefault = () => Instructions.defaultsFor(doc);

    switch (mode) {
      case "PRESET":
        return this.instructions?.format() ?? "";
      case "DEFAULT":
        return genDefault();
      case "SETTING":
        if (this.instructions) {
          const current = this.instructions.format();
          // Compare semantically by round-tripping the defaults through the
          // same parse+normalize+format pipeline. This collapses adjacent
          // same-section blocks (e.g. "Chorus\nChorus") into the canonical
          // "Chorus 2x" form, so an unchanged editor still saves as "".
          const dflt = new Instructions();
          dflt.parse(genDefault(), doc);
          return dflt.format() === current ? "" : current;
        }
        return "";
      default:
        return this.instructions?.format() || genDefault();
    }
  }

  setupInstructionsEditor(panes: HTMLElement, instructions: string, displayUpdateCallback?: () => void) {
    this.instructionsCoordinatorCleanup?.();
    this.instructionsPaneCleanup?.();
    const leftSeparator = panes.querySelector("#ies-left") as HTMLElement;
    const rightSeparator = panes.querySelector("#ies-right") as HTMLElement;
    const colSong = panes.querySelector("#ies-song") as HTMLElement;
    const colList = panes.querySelector("#ies-list") as HTMLElement;
    const colPreview = panes.querySelector("#ies-preview") as HTMLElement;

    if (leftSeparator == null || rightSeparator == null || colSong == null || colList == null || colPreview == null) return;

    const third = 100 / 3;
    colSong.style.width = third + "%";
    colList.style.width = third + "%";
    colPreview.style.width = third + "%";

    let draggedSeparator = leftSeparator;
    let startX = 0;
    let startWidth = 0;
    const doc = panes.ownerDocument;

    const mousemove = (e: MouseEvent) => {
      const diff = e.clientX - startX;
      const total = panes.offsetWidth;
      if (total <= 0) return;
      if (draggedSeparator === leftSeparator) {
        const two = colSong.offsetWidth + colList.offsetWidth;
        if (two <= 0) return;
        const div = (100 * two) / total;
        const req = startWidth + diff;
        const left = div * (req / two);
        colSong.style.width = left + "%";
        colList.style.width = div - left + "%";
      } else {
        const two = colPreview.offsetWidth + colList.offsetWidth;
        if (two <= 0) return;
        const div = (100 * two) / total;
        const req = startWidth + diff;
        const left = div * (req / two);
        colList.style.width = left + "%";
        colPreview.style.width = div - left + "%";
      }
    };

    const mouseup = () => {
      doc.removeEventListener("mousemove", mousemove);
      doc.removeEventListener("mouseup", mouseup);
    };

    const leftMousedown = (e: MouseEvent) => {
      e.preventDefault();
      draggedSeparator = leftSeparator;
      startX = e.clientX;
      startWidth = colSong.offsetWidth;
      doc.addEventListener("mousemove", mousemove);
      doc.addEventListener("mouseup", mouseup);
    };

    const rightMousedown = (e: MouseEvent) => {
      e.preventDefault();
      draggedSeparator = rightSeparator;
      startX = e.clientX;
      startWidth = colList.offsetWidth;
      doc.addEventListener("mousemove", mousemove);
      doc.addEventListener("mouseup", mouseup);
    };

    leftSeparator.addEventListener("mousedown", leftMousedown);
    rightSeparator.addEventListener("mousedown", rightMousedown);

    const paneCleanup = this.editInstructions(instructions, colList, displayUpdateCallback, colSong, colPreview);
    this.lockInstructionsInteractions(panes);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      mouseup();
      leftSeparator.removeEventListener("mousedown", leftMousedown);
      rightSeparator.removeEventListener("mousedown", rightMousedown);
      paneCleanup();
      if (this.instructionsInteractionUnlockTimer != null) {
        window.clearTimeout(this.instructionsInteractionUnlockTimer);
        this.instructionsInteractionUnlockTimer = null;
      }
      panes.style.pointerEvents = "";
      if (this.instructionsCoordinatorCleanup === cleanup) this.instructionsCoordinatorCleanup = null;
    };
    this.instructionsCoordinatorCleanup = cleanup;
    return cleanup;
  }

  /**
   * Resolved display sequence for the current mode. `projectDisplaySequence` is
   * the single owner of the raw-versus-instructed decision, shared with the DOM
   * display plan so the two backends cannot drift. Cached because the projection
   * clones lines; every site that invalidates `displaySequence` must also clear
   * `displayLines`.
   */
  private getDisplaySequence(): DisplaySequence | null {
    if (!this.chordPro) return null;
    if (!this.displaySequence)
      this.displaySequence = projectDisplaySequence({
        document: this.chordPro,
        readOnly: this.readOnly,
        instructionsMode: this.instructionsRenderMode,
        instructions: this.instructions ?? null,
        useTextColours: this.useTextColours,
        abcMode: this.abcDisplayMode,
        commentDisplay: this.differentialDisplay ? "SHOW" : this.commentDisplay,
        // Transition comments move with the song's chords (transpose, capo).
        transitionShift: this.currentShift,
      });
    return this.displaySequence;
  }

  private getDisplayLines(): ChordProLine[] | null {
    const sequence = this.getDisplaySequence();
    if (!sequence) return null;
    if (!this.displayLines) {
      this.displayLines = sequence.lines.map((entry) => entry.line);
      this.instructedSectionGroups = sequence.groups;
      this.instructedSectionLabels = sequence.labels;
    }
    return this.displayLines;
  }
}
