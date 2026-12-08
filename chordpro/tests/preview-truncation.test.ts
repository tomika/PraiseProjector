import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { Instructions } from "../chordpro_instructions";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { layoutSong, type SongWidthPolicy } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence, type DisplayInstructionsMode } from "../render/display-plan";
import type { TextMeasurer } from "../render/text-measurer";

// Every character, chord letters included, is 10px wide.
const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

const SONG = `{start_of_verse: Verse}
[F]Él az Úr, mindörökké él az [C]Úr
[G]Rövid
{end_of_verse}
{start_of_bridge: Bridge}
[D]Híd
{end_of_bridge}`;

function plan(options: { text?: string; instructions?: string; instructionsMode?: DisplayInstructionsMode }) {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, options.text ?? SONG);
  const display = defaultDisplayProperties();
  let instructions: Instructions | null = null;
  if (options.instructions != null) {
    instructions = new Instructions();
    instructions.parse(options.instructions, document);
  }
  const instructionsMode = options.instructionsMode ?? "";
  const sequence = projectDisplaySequence({ document, readOnly: true, instructionsMode, instructions, commentDisplay: "PREVIEW" });
  return buildDisplayPlan({
    document,
    identities: new DisplayIdentityRegistry(),
    system,
    display,
    directives: defaultStyles(display.lyricsFont),
    chordFormat: 0,
    showTitle: false,
    showMeta: false,
    showTags: false,
    abbreviateTags: false,
    readOnly: true,
    instructionsMode,
    instructions,
    sequence,
  });
}

/** Lays a plan out with `measure` pixels for a row's text, beside its margins and indent. */
function layout(displayPlan: ReturnType<typeof plan>, measure: number, widthPolicy: SongWidthPolicy = "FIT_WIDTH") {
  const indent = displayPlan.occurrences.find((occurrence) => occurrence.role === "ellipsis")?.style.indent ?? 0;
  const contentWidth = 2 * displayPlan.display.horizontalMargin + indent + measure;
  return layoutSong(displayPlan, measurer, { tagWidths: new Map(), overlayRevMoveCost: 1, overlayFwdMoveCost: 1, widthPolicy, contentWidth });
}

/** The lyric text of each row of the first occurrence with `role`. */
function rowTexts(result: ReturnType<typeof layout>, role: string) {
  return result.occurrences.find((occurrence) => occurrence.source.role === role)?.rows?.map((row) => row.lyricRuns.map((run) => run.text).join(""));
}

const repeated = () => plan({ instructions: "Verse\nBridge\nVerse", instructionsMode: "FIRST_LINE" });
const previewRows = (result: ReturnType<typeof layout>) => rowTexts(result, "ellipsis");

test("a repeat preview too long for the row is shortened at a word, keeping its ellipsis", () => {
  // "Él az Úr, mindörökké " + "..." is 240px; the whole preview is 330px.
  const result = layout(repeated(), 250);
  assert.deepEqual(previewRows(result), ["Él az Úr, mindörökké ..."]);
  // The section's own line still wraps.
  assert.deepEqual(rowTexts(result, "section"), ["Él az Úr, ", "mindörökké él az Úr"]);
});

test("a shortened preview drops the chords of the dropped words", () => {
  const preview = layout(repeated(), 250).occurrences.find((occurrence) => occurrence.source.role === "ellipsis");
  assert.equal(preview?.rows?.length, 1);
  assert.deepEqual(
    preview?.rows?.[0].chords.map((chord) => preview.source.chords.find((candidate) => candidate.id === chord.id)?.source.text),
    ["F"]
  );
  // The row reports the width it occupies, which stays inside the measure.
  assert.ok((preview?.rows?.[0].width ?? Infinity) <= 250);
});

test("a preview that fits, or a natural-width layout, keeps the whole line", () => {
  assert.deepEqual(previewRows(layout(repeated(), 330)), ["Él az Úr, mindörökké él az Úr ..."]);
  assert.deepEqual(previewRows(layout(repeated(), 50, "FIT_PAGE")), ["Él az Úr, mindörökké él az Úr ..."]);
});

test("a preview keeps its first word and ellipsis on one row even when they overflow", () => {
  assert.deepEqual(previewRows(layout(repeated(), 40)), ["Él ..."]);
});

test("a comment naming a section previews a shortened first line too", () => {
  const result = layout(plan({ text: SONG + "\n{c: Verse}" }), 250);
  assert.deepEqual(previewRows(result), ["Él az Úr, mindörökké ..."]);
});
