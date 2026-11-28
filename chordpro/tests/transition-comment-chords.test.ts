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
import { insertTransitionInstruction } from "../transition-instruction";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

function transitionPlan(chordFormat: number) {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, "{start_of_verse: Verse}\n[E]One [A]two\n{end_of_verse}");
  const text = insertTransitionInstruction("Verse", {
    from: "before",
    to: "song",
    placement: "next",
    sourceKey: "D",
    targetKey: "E",
    chords: ["B", "F#m", "E7"],
    style: "cadential",
    rating: 5,
  });
  const instructions = new Instructions();
  instructions.parse(text, document);
  const sequence = projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL" });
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
