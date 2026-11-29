import { ChordProChordBase, type ChordSystem } from "./chordpro_base";

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
/** Each letter's natural pitch in the note systems' numbering, where A is 0. */
const NATURAL_PITCHES = [3, 5, 7, 8, 10, 0, 2];

/** The letter of a note name in `system` (German H is the letter B), or -1. */
function noteLetter(system: ChordSystem, note: string): number {
  const letter = note.charAt(0).toUpperCase();
  return LETTERS.indexOf(system.systemCode === "G" && letter === "H" ? "B" : letter);
}

/** `pitch` written with `letter` and at most two accidentals, in the system's note names. */
function spellNote(system: ChordSystem, letter: number, pitch: number): string | null {
  let offset = (((pitch - NATURAL_PITCHES[letter]) % 12) + 12) % 12;
  if (offset > 6) offset -= 12;
  if (Math.abs(offset) > 2) return null;
  const name = LETTERS[letter] + (offset > 0 ? "#".repeat(offset) : "b".repeat(-offset));
  if (system.systemCode !== "G" || letter !== 6) return name;
  // German names: B natural is H, B flat is B.
  return name.startsWith("Bb") ? "B" + name.slice(2) : "H" + name.slice(1);
}

/**
 * The notes of a chord from the bottom up, each spelled from its own degree
 * above the root (B♭ gives B♭–D–F, not A♯–D–F; C7 gives C–E–G–B♭) in the
 * system's note names. A slash bass comes first and is not repeated among the
 * chord tones. Null for an unknown chord.
 */
export function chordNoteNames(system: ChordSystem, chord: string): string[] | null {
  const parsed = new ChordProChordBase(system, chord);
  const details = system.identifyChord(parsed);
  if (!details) return null;
  const bass = details.bassNote;
  const notes = system.chordNotes(details, true);
  // A step's own degree is the one in parentheses when it names one: 6(bb7) is the
  // diminished seventh, a seventh above the root (G♯dim7 has F, not E♯).
  const degrees = details.chordInfo.desc.split("-").map((step) => Number((/\([b#]*(\d+)\)/.exec(step) ?? /^[b#]*(\d+)/.exec(step))?.[1]));
  const rootLetter = noteLetter(system, parsed.baseNote);
  const bassLetter = bass == null ? -1 : noteLetter(system, parsed.bassNote);

  // Fallback for anything the degrees cannot spell: the key of the root.
  const minorThird = /-b3(?:-|$)/.test(details.chordInfo.desc);
  const key = system.getKey(parsed.baseNote + (minorThird ? "m" : ""));
  const keyName = (note: number) => (key ? key.noteName(note % 12) : system.noteToString(note));
  const toneName = (note: number, index: number) => {
    const degree = degrees.length === notes.length ? degrees[index] : NaN;
    return (rootLetter >= 0 && degree > 0 && spellNote(system, (rootLetter + degree - 1) % 7, note % 12)) || keyName(note);
  };

  const tones = notes.flatMap((note, index) => (bass != null && note % 12 === bass ? [] : [toneName(note, index)]));
  if (bass == null) return tones;
  return [(bassLetter >= 0 && spellNote(system, bassLetter, bass)) || keyName(bass), ...tones];
}
