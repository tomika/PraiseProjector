import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { Instructions } from "../chordpro_instructions";
import { collectChordDiagramLabels } from "../render/diagram-chords";
import { CHORDFORMAT_SIMPLIFIED } from "../render/chord-visual";
import { projectDisplaySequence } from "../render/display-plan";
import { insertTransitionInstruction, type TransitionInstruction } from "../transition-instruction";

/** A transition saved for "song" in `songKey`, the key its rows anchor on (see transitionAnchorKey). */
const transition = (placement: TransitionInstruction["placement"], chords: string[], songKey = "D"): TransitionInstruction => ({
  from: placement === "next" ? "before" : "song",
  to: placement === "next" ? "song" : "after",
  placement,
  sourceKey: placement === "previous" ? songKey : "C",
  targetKey: placement === "next" ? songKey : "E",
  chords,
  style: "cadential",
  rating: 5,
});

function transitionSequence(document: ChordProDocument, text: string, visible = true) {
  const instructions = new Instructions();
  instructions.parse(text, document);
  instructions.transitionVisible = () => visible;
  return projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL" });
}

test("simplified chord diagrams use only the chords visible in the song", () => {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, "[Cmaj7]One [C/E]two [Cm7/G]three [C]four");

  assert.deepEqual(collectChordDiagramLabels(document, system, CHORDFORMAT_SIMPLIFIED, true), ["C", "Cm"]);
});

test("editable chord diagrams retain authored extensions and slash bass notes", () => {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, "[Cmaj7]One [C/E]two");

  assert.deepEqual(collectChordDiagramLabels(document, system, CHORDFORMAT_SIMPLIFIED, false), ["Cmaj7", "C/E"]);
});

test("displayed transition comments add their chords around the song's", () => {
  const system = getChordSystem("S");
  const document = new ChordProDocument(system, "{start_of_verse: Verse}\n[D]One [G]two [A7]three [D]four\n{end_of_verse}");
  let text = insertTransitionInstruction("Verse", transition("next", ["F", "A7", "D"]));
  text = insertTransitionInstruction(text, transition("previous", ["D", "Bb/D", "Eb"]));
  const sequence = transitionSequence(document, text);

  assert.deepEqual(collectChordDiagramLabels(document, system, 0, true, false, sequence), ["F", "A7", "D", "G", "Bb/D", "Eb"]);
  assert.deepEqual(collectChordDiagramLabels(document, system, 0, true, false, transitionSequence(document, text, false)), ["D", "G", "A7"]);
});

test("transition chords are spelled in the song's note system", () => {
  const system = getChordSystem("G");
  // A song without sections keeps its raw rows next to the transition comment.
  const document = new ChordProDocument(system, "[F]Plain song");
  const sequence = transitionSequence(document, insertTransitionInstruction("", transition("next", ["B", "Bbm/F", "F"], "F")));

  assert.deepEqual(collectChordDiagramLabels(document, system, 0, true, false, sequence), ["H", "Bm/F", "F"]);
});
