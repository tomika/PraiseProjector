/**
 * What the print window tells the renderer for a print settings set: the
 * client view's own translation (SongView's `buildChordFlags`, `commentDisplayMode`),
 * kept in one place for the print route.
 */
import {
  CHORDFORMAT_BB,
  CHORDFORMAT_INKEY,
  CHORDFORMAT_NOCHORDS,
  CHORDFORMAT_NOSECTIONDUP,
  CHORDFORMAT_ROMAN_MASK,
  CHORDFORMAT_SIMPLIFIED,
  CHORDFORMAT_SUBSCRIPT,
} from "../../chordpro/render/chord-visual";
import type { CommentDisplayMode } from "../../chordpro/render/display-plan";
import type { PrintChordSettings, PrintInstructionsMode } from "./printSettings";

// ── what the renderer is told ───────────────────────────────────────────────

/** The renderer's chord format bitmask (the client view's `buildChordFlags`). */
export function buildPrintChordFlags(chords: PrintChordSettings): number {
  if (chords.chordBoxType === "NO_CHORDS") return CHORDFORMAT_NOCHORDS | (chords.chordMode & CHORDFORMAT_ROMAN_MASK);
  let flags = chords.chordMode;
  if (chords.subscript) flags |= CHORDFORMAT_SUBSCRIPT;
  if (chords.bb) flags |= CHORDFORMAT_BB;
  if (chords.simplified) flags |= CHORDFORMAT_SIMPLIFIED;
  if (chords.noSecChordDup) flags |= CHORDFORMAT_NOSECTIONDUP;
  if (chords.autoTone) flags |= CHORDFORMAT_INKEY;
  return flags;
}

/** The renderer's chord box type: NO_CHORDS is the flag above and shows no diagrams. */
export function printChordBoxType(chords: PrintChordSettings): "" | "GUITAR" | "PIANO" {
  return chords.chordBoxType === "NO_CHORDS" ? "" : chords.chordBoxType;
}

/** The song's comments are hidden, or shown as the default instructions (`PREVIEW`). */
export function printCommentDisplay(mode: PrintInstructionsMode): CommentDisplayMode {
  return mode === "off" ? "HIDE" : "PREVIEW";
}

/** Whether the song's own instructions order the sections. */
export function printShowsInstructions(mode: PrintInstructionsMode): boolean {
  return mode === "instructions";
}
