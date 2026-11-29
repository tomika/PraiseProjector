import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { Instructions } from "../chordpro_instructions";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { commentChipInset, layoutSong } from "../layout/song-layout";
import { CHORDFORMAT_BB, CHORDFORMAT_NOCHORDS, CHORDFORMAT_SIMPLIFIED, type ChordVisualModel } from "../render/chord-visual";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence } from "../render/display-plan";
import { buildGeometryIndex, hitTestGridChord } from "../render/dom-interaction";
import type { TextMeasurer } from "../render/text-measurer";
import { collectChordDiagramLabels } from "../render/diagram-chords";
import {
  insertTransitionInstruction,
  shiftTransitionChord,
  shiftTransitionInstruction,
  shiftTransitionKey,
  transitionShiftTo,
  type TransitionInstruction,
} from "../transition-instruction";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

const TRANSITION: TransitionInstruction = {
  from: "before",
  to: "song",
  placement: "next",
  sourceKey: "D",
  targetKey: "E",
  chords: ["B", "F#m", "E7"],
  style: "cadential",
  rating: 5,
};

function transitionPlan(chordFormat: number, shift = 0) {
  const system = getChordSystem("G");
  // No {key}: its rows anchor on the key estimated from its chords, E.
  const document = new ChordProDocument(system, "{start_of_verse: Verse}\n[E]One [A]two [H7]three [E]four\n{end_of_verse}");
  // The editor transposes the document by the shift it reports (transpose minus capo).
  if (shift) document.transpose(shift);
  const text = insertTransitionInstruction("Verse", { ...TRANSITION, chords: [...TRANSITION.chords] });
  const instructions = new Instructions();
  instructions.parse(text, document);
  const sequence = projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL", transitionShift: shift });
  const display = defaultDisplayProperties();
  return buildDisplayPlan({
    document,
    identities: new DisplayIdentityRegistry(),
    system,
    display,
    directives: defaultStyles(display.lyricsFont),
    chordFormat,
    showTitle: false,
    showMeta: false,
    showTags: false,
    abbreviateTags: false,
    readOnly: true,
    instructionsMode: "FULL",
    instructions,
    sequence,
  });
}

const visualText = (visual: ChordVisualModel) => visual.tokens.map((token) => token.text).join("");

test("a transition comment spells its chords in the song's note system as chord runs", () => {
  const plan = transitionPlan(0);
  const comment = plan.occurrences[0];
  assert.equal(comment.kind, "comment");
  assert.equal(comment.text, "♪⌒♪ H → F#m → E7");
  assert.deepEqual(
    comment.gridRuns.filter((run) => run.kind === "chord").map((run) => run.text),
    ["H", "F#m", "E7"]
  );
  assert.equal(comment.gridRuns.map((run) => run.text).join(""), comment.text);
});

test("a transition comment's chords follow the chord format settings", () => {
  const chords = transitionPlan(CHORDFORMAT_BB | CHORDFORMAT_SIMPLIFIED).occurrences[0].gridRuns.flatMap((run) =>
    run.kind === "chord" ? [visualText(run.visual)] : []
  );
  assert.deepEqual(chords, ["B", "F#m", "E"]);
  assert.deepEqual(transitionPlan(CHORDFORMAT_NOCHORDS).occurrences[0].gridRuns, []);
});

test("a transition comment's chords are laid out in its chip and can be hit", () => {
  const plan = transitionPlan(0);
  const layout = layoutSong(plan, measurer, { tagWidths: new Map(), overlayRevMoveCost: 1, overlayFwdMoveCost: 1 });
  const inset = commentChipInset(plan.display);
  const comment = layout.occurrences[0];
  // Every chord's modifier run is drawn 1px after its base note (F#m, E7).
  assert.equal(comment.blockWidth, "♪⌒♪ H → F#m → E7".length * 10 + 2 + 2 * inset);
  assert.equal(comment.blockRuns?.[0].x, inset);

  const geometry = buildGeometryIndex(plan, layout);
  assert.deepEqual(
    geometry.gridChords.map((chord) => chord.text),
    ["H", "F#m", "E7"]
  );
  const target = geometry.gridChords[1];
  assert.equal(hitTestGridChord(geometry, { x: target.left + 1, y: target.top + 1 })?.text, "F#m");
});

test("the document's transposition (transpose minus capo) moves a transition comment's chords and their diagrams", () => {
  const plan = transitionPlan(0, -2);
  const comment = plan.occurrences[0];
  assert.equal(comment.text, "♪⌒♪ A → Em → D7");
  const document = comment.source.doc;
  const instructions = new Instructions();
  instructions.parse(insertTransitionInstruction("", { ...TRANSITION, chords: ["Bb", "Eb"], targetKey: "Eb" }), document);
  const sequence = projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL", transitionShift: -1 });
  assert.equal(sequence.lines[0].line.lyrics, "♪⌒♪ A → D");
  assert.deepEqual(collectChordDiagramLabels(document, document.system, 0, true, false, sequence).slice(0, 2), ["A", "D"]);
});

test("a song without a key anchors its transitions on the estimated key; with no chords at all on the host's shift", () => {
  const label = (text: string, transform?: (document: ChordProDocument) => void) => {
    const document = new ChordProDocument(getChordSystem("G"), text);
    transform?.(document);
    const instructions = new Instructions();
    instructions.parse(insertTransitionInstruction("Verse", { ...TRANSITION, chords: [...TRANSITION.chords] }), document);
    return projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL", transitionShift: -2 }).lines[0].line.lyrics;
  };
  // Saved for the song in E; its text was moved to F since: the estimate follows it.
  assert.equal(label("{start_of_verse: Verse}\n[F]One [B]two [C7]three [F]four\n{end_of_verse}"), "♪⌒♪ C → Gm → F7");
  assert.equal(label("{start_of_verse: Verse}\nNo chords\n{end_of_verse}"), "♪⌒♪ A → Em → D7");
});

test("transition chords and keys move by semitones, spelled in the moved key", () => {
  assert.equal(shiftTransitionChord("F#m7/C#", -2, "E"), "Em7/B");
  assert.equal(shiftTransitionChord("C", -2, "F"), "Bb");
  assert.equal(shiftTransitionChord("Ab", 0, "Ab"), "Ab");
  assert.equal(shiftTransitionKey("Eb", -1), "D");
  assert.equal(shiftTransitionKey("Am", 3), "Cm");
});

test("a moved key landing on seven accidentals is spelled enharmonically, never with E# or B#", () => {
  assert.equal(shiftTransitionKey("D", -1), "Db");
  assert.equal(shiftTransitionKey("Bm", -1), "Bbm");
  assert.equal(shiftTransitionChord("F#m", -1, "D"), "Fm");
  assert.equal(shiftTransitionChord("F#", -1, "Bm"), "F");
  assert.equal(shiftTransitionChord("Bb/D", -2, "Eb"), "Ab/C");
  assert.equal(shiftTransitionChord("Gm", -2, "Eb"), "Fm");
});

test("a moved chord is never spelled E#, B#, Cb or Fb, even in a key that has them", () => {
  // E moved by 2 is F# major, whose seventh degree is E#.
  assert.equal(shiftTransitionChord("Eb", 2, "E"), "F");
  assert.equal(shiftTransitionChord("G/Eb", 2, "E"), "A/F");
  assert.equal(shiftTransitionChord("Ab", -2, "Ab"), "F#");
});

test("a saved transition is anchored on the key it names for its song: written, older sounding saves and later transposes alike", () => {
  const document = new ChordProDocument(getChordSystem("G"), "{key: E}\n{start_of_verse: Verse}\n[E]One [A]two\n{end_of_verse}");
  const label = (transition: TransitionInstruction) => {
    const instructions = new Instructions();
    instructions.parse(insertTransitionInstruction("Verse", transition), document);
    // A host shift is only the fallback for a song without a key.
    return projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL", transitionShift: 5 }).lines[0].line.lyrics;
  };
  const written = { ...TRANSITION, chords: [...TRANSITION.chords] };
  // Saved by an older version for a song shown 2 semitones up.
  const sounding = shiftTransitionInstruction(written, 2);
  assert.equal(sounding.targetKey, "F#");
  assert.equal(label(written), "♪⌒♪ H → F#m → E7");
  assert.equal(label(sounding), "♪⌒♪ H → F#m → E7");

  document.transpose(1);
  assert.equal(label(written), "♪⌒♪ C → Gm → F7");
  assert.equal(label(sounding), "♪⌒♪ C → Gm → F7");
});

test("the anchoring distance ignores mode and enharmonic spelling", () => {
  const next = { placement: "next", sourceKey: "D", targetKey: "Am" } as const;
  const english = getChordSystem("S");
  assert.equal(transitionShiftTo(next, english, "C"), 0);
  assert.equal(transitionShiftTo(next, english, "Bbm"), 1);
  assert.equal(transitionShiftTo(next, english, "A#m"), 1);
  assert.equal(transitionShiftTo({ ...next, placement: "previous" }, english, "C"), -2);
  assert.equal(transitionShiftTo(next, getChordSystem("G"), "Hm"), 2);
  assert.equal(transitionShiftTo(next, english, ""), null);
});
