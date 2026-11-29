import type { ChordTransitionPlacement, ChordTransitionStyle } from "../common/chord-transition-settings";
import { ChordProChordBase, getChordSystem, type ChordSystem } from "./chordpro_base";
import { Key, type NoteSystemCode } from "./note_system";

export const TRANSITION_INSTRUCTION_PREFIX = "♪⌒♪";

const english = getChordSystem("S");

/**
 * An English key name moved by `shift` semitones; unknown names stay as they are.
 * Of two enharmonic keys the one with at most six accidentals is used: D♭, not
 * C♯ with its E♯ and B♯ (Key.transposedKey names the moved tonic with sharps).
 */
export function shiftTransitionKey(name: string, shift: number): string {
  if (!shift) return name;
  const key = english.getKey(english.getKey(name)?.transposedKey(shift) ?? "");
  if (!key) return name;
  if (Math.abs(key.signature) <= 6) return key.name;
  return new Key(english, key.signature - 12 * Math.sign(key.signature), key.scaleType).name;
}

/** Key spellings no chord sheet uses for a chord root or bass, by their natural names. */
const NATURAL_SPELLINGS: Readonly<Record<string, string>> = { "E#": "F", "B#": "C", Cb: "B", Fb: "E" };

/**
 * An English-named transition chord moved by `shift` semitones (a capo of N
 * frets shows the chords N lower), its notes spelled in `key` moved the same way.
 * The chords of the other key keep natural names: E♭ moved into F♯ is F, not E♯.
 */
export function shiftTransitionChord(chord: string, shift: number, key: string): string {
  if (!shift) return chord;
  const parsed = new ChordProChordBase(english, chord);
  const root = english.stringToNote(parsed.baseNote);
  if (root === null) return chord;
  const shiftedKey = english.getKey(shiftTransitionKey(key, shift));
  const name = (note: number) => {
    const spelled = shiftedKey ? shiftedKey.noteName(note + shift) : english.noteToString(note + shift);
    return NATURAL_SPELLINGS[spelled] ?? spelled;
  };
  const bass = parsed.bassNote ? english.stringToNote(parsed.bassNote) : null;
  return parsed.prefix + name(root) + parsed.symbol + (bass === null ? "" : "/" + name(bass)) + parsed.suffix;
}

/** Transition chords are saved with standard (English) note names; this spells one in the given note system. */
export function localizeTransitionChord(chord: string, noteSystem: NoteSystemCode): string {
  if (noteSystem === "S") return chord;
  const note = (value: string) => value.replace(/^Bb|^B/, (prefix) => (prefix === "Bb" ? "B" : "H"));
  return note(chord.replace(/\/([A-G][b#]?)$/, (_, bass: string) => "/" + note(bass)));
}

export interface TransitionSongPair {
  from: string;
  to: string;
}

export interface TransitionRecommendation {
  chords: string[];
  style: ChordTransitionStyle;
  rating: number;
}

export interface TransitionInstruction extends TransitionSongPair, TransitionRecommendation {
  placement: ChordTransitionPlacement;
  sourceKey: string;
  targetKey: string;
}

/**
 * A transition moved by `shift` semitones, chords and keys together. It is saved
 * in the written key of the song holding it (sounding pitch minus that song's
 * transpose and metadata capo) and recommended at sounding pitch.
 */
export function shiftTransitionInstruction<T extends Pick<TransitionInstruction, "chords" | "sourceKey" | "targetKey">>(
  transition: T,
  shift: number
): T {
  if (!shift) return transition;
  return {
    ...transition,
    chords: transition.chords.map((chord) => shiftTransitionChord(chord, shift, transition.targetKey)),
    sourceKey: shiftTransitionKey(transition.sourceKey, shift),
    targetKey: shiftTransitionKey(transition.targetKey, shift),
  };
}

/** A key's major tonic as a pitch class, from its signature: modes and enharmonic names agree. */
const signatureTonic = (signature: number) => (((signature * 7) % 12) + 12) % 12;

/**
 * Semitones that carry a saved transition onto the song holding it while that
 * song shows in `key` (named in `system`): the distance from the key the line
 * saved for that song (the one it leads into, or the one it leaves). Null when
 * either key is unknown.
 *
 * Anchoring on the saved key places a line saved in the song's written key and
 * one older versions saved at the then sounding pitch alike, and follows a song
 * whose text was itself transposed since.
 */
export function transitionShiftTo(
  transition: Pick<TransitionInstruction, "placement" | "sourceKey" | "targetKey">,
  system: ChordSystem,
  key: string
): number | null {
  const saved = english.getKey(transition.placement === "next" ? transition.targetKey : transition.sourceKey);
  const shown = key ? system.getKey(key) : undefined;
  if (!saved || !shown) return null;
  return ((((signatureTonic(shown.signature) - signatureTonic(saved.signature)) % 12) + 18) % 12) - 6;
}

export function transitionInstructionLabel(chords: readonly string[]): string {
  return TRANSITION_INSTRUCTION_PREFIX + " " + chords.join(" → ");
}

/** Older playlists can carry instruction text with escaped line endings. */
export function splitInstructionLines(text: string): string[] {
  try {
    text = JSON.parse('"' + text + '"');
  } catch {
    // Already plain text.
  }
  return text.split(/\r?\n/);
}

export function parseTransitionInstruction(line: string): TransitionInstruction | null {
  if (!line.startsWith(TRANSITION_INSTRUCTION_PREFIX + " ")) return null;
  const tab = line.indexOf("\t");
  if (tab < 0) return null;
  const chords = line.slice(TRANSITION_INSTRUCTION_PREFIX.length + 1, tab).split(" → ");
  if (chords.length < 2 || chords.length > 34 || chords.some((chord) => !chord.trim())) return null;
  try {
    const data: unknown = JSON.parse(line.slice(tab + 1));
    if (!Array.isArray(data) || data.length !== 7) return null;
    const [from, to, placement, sourceKey, targetKey, style, rating] = data;
    if (
      typeof from !== "string" ||
      !from ||
      typeof to !== "string" ||
      !to ||
      (placement !== "previous" && placement !== "next") ||
      typeof sourceKey !== "string" ||
      typeof targetKey !== "string" ||
      (style !== "pop" && style !== "cadential") ||
      typeof rating !== "number" ||
      !Number.isInteger(rating) ||
      rating < 1 ||
      rating > 5
    )
      return null;
    return { from, to, placement, sourceKey, targetKey, chords, style, rating };
  } catch {
    return null;
  }
}

export function matchesTransitionPair(instruction: TransitionSongPair, pair: TransitionSongPair | null | undefined): boolean {
  return instruction.from === pair?.from && instruction.to === pair?.to;
}

export function insertTransitionInstruction(instructions: string, transition: TransitionInstruction): string {
  const { from, to, placement, sourceKey, targetKey, style, rating, chords } = transition;
  const line = transitionInstructionLabel(chords) + "\t" + JSON.stringify([from, to, placement, sourceKey, targetKey, style, rating]);
  const otherLines = instructions.trim()
    ? splitInstructionLines(instructions).filter((item) => {
        const saved = parseTransitionInstruction(item.trim());
        return !saved || saved.placement !== placement || !matchesTransitionPair(saved, transition);
      })
    : [];
  return (placement === "previous" ? [...otherLines, line] : [line, ...otherLines]).join("\n");
}
