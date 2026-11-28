import { ChordProChordBase, ChordProDocument, ChordSystem } from "../chordpro_base";
import { localizeTransitionChord } from "../transition-instruction";
import { CHORDFORMAT_SIMPLIFIED } from "./chord-visual";
import { projectedTransition, type DisplaySequence } from "./display-plan";

/**
 * The chords of the key-change transition comments the sequence displays,
 * spelled in the document's note system. A bridge into the song (`next`) is
 * played before it, one out of it (`previous`) after it.
 */
function displayedTransitionChords(sequence: DisplaySequence | null | undefined, system: ChordSystem) {
  const before: string[] = [];
  const after: string[] = [];
  for (const projected of sequence?.lines ?? []) {
    const transition = projectedTransition(projected);
    if (!transition) continue;
    const chords = transition.chords.map((chord) => localizeTransitionChord(chord, system.systemCode));
    (transition.placement === "next" ? before : after).push(...chords);
  }
  return { before, after };
}

/**
 * Collects the chord labels that the diagram region must render: the song's
 * chords plus those of the transition comments the display `sequence` shows,
 * which exist only as comment text.
 *
 * In simplified read-only mode these labels deliberately use the same reduced
 * chord identity as the inline display: extensions and slash-bass notes are
 * removed before deduplication. This prevents diagrams for authored chords
 * such as Cmaj7 or C/E from surviving next to an inline song that only shows C.
 */
export function collectChordDiagramLabels(
  document: ChordProDocument,
  system: ChordSystem,
  chordFormat: number,
  readOnly: boolean,
  preferNormalizedChord = false,
  sequence?: DisplaySequence | null
): string[] {
  const simplify = readOnly && (chordFormat & CHORDFORMAT_SIMPLIFIED) === CHORDFORMAT_SIMPLIFIED;
  const chordSet = new Map<string, string>();
  let displayNormalizedChord = preferNormalizedChord;

  const add = (chord: ChordProChordBase | string) => {
    const details = system.getChordDetails(chord, simplify);
    if (!details) return;

    // Simplified inline chords omit slash-bass notes as well as extensions.
    const bassSuffix = simplify || !details.bassNote ? "" : "/" + details.bassNote;
    const key = details.baseNote + (simplify ? details.modifier : details.normalized) + bassSuffix;
    const value = details.baseNote + details.modifier + bassSuffix;

    if (!displayNormalizedChord) {
      const previous = chordSet.get(key);
      if (previous) displayNormalizedChord = previous !== value;
    }
    chordSet.set(key, value);
  };

  const transitions = displayedTransitionChords(sequence, system);
  transitions.before.forEach(add);
  document.forAllChords((chord) => add(chord));
  transitions.after.forEach(add);

  const chords: string[] = [];
  chordSet.forEach((value, key) => chords.push(displayNormalizedChord ? key : value));
  return chords;
}
