import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { layoutSong, type SongLayoutOptions } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, isHighlightedOccurrence, projectDisplaySequence } from "../render/display-plan";
import { buildGeometryIndex, mergedHighlightRange } from "../render/dom-interaction";
import { mergeSectionLines, occurrenceLines } from "../render/merge-section-lines";
import type { TextMeasurer } from "../render/text-measurer";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

const SONG = `{start_of_verse: Verse 1}
[C]Amazing grace how [G]sweet
the [F]sound that saved[C]
a wretch like me

I once was lost
[G] [D]
but now am found
{c: softly}
was blind but now I see
{end_of_verse}
{start_of_chorus: Chorus}
My chains are gone
I've been set free
{end_of_chorus}`;

function plan(text = SONG) {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, text);
  const display = defaultDisplayProperties();
  return buildDisplayPlan({
    document,
    identities: new DisplayIdentityRegistry(),
    system,
    display,
    directives: defaultStyles(display.lyricsFont),
    chordFormat: 0,
    showTitle: false,
    showMeta: false,
    showTags: true,
    abbreviateTags: false,
    readOnly: true,
    sequence: projectDisplaySequence({ document, readOnly: true, instructionsMode: "" }),
  });
}

const options: SongLayoutOptions = { tagWidths: new Map(), overlayRevMoveCost: 1, overlayFwdMoveCost: 1 };

test("lyric lines join into one paragraph per run of a section; other lines break it", () => {
  const merged = mergeSectionLines(plan());
  assert.deepEqual(
    merged.occurrences.map((occurrence) => occurrence.text),
    [
      "Amazing grace how sweet the sound that saved a wretch like me",
      "",
      "I once was lost",
      " ",
      "but now am found",
      "softly",
      "was blind but now I see",
      "My chains are gone I've been set free",
    ]
  );
  const first = merged.occurrences[0];
  assert.deepEqual(
    occurrenceLines(first).map((line) => line.lyrics),
    ["Amazing grace how sweet", "the sound that saved", "a wretch like me"]
  );
  assert.deepEqual(first.seamOffsets, [24, 45]);
  assert.deepEqual(
    first.mergedLines!.map((entry) => first.text.slice(entry.start, entry.end)),
    ["Amazing grace how sweet", "the sound that saved", "a wretch like me"]
  );
  // The new section starts its own paragraph and keeps its label.
  const chorus = merged.occurrences[7];
  assert.equal(chorus.tag?.visible, true);
  assert.equal(chorus.tag?.text, "Chorus");
});

test("chords keep their identity and move into the paragraph's text", () => {
  const original = plan();
  const merged = mergeSectionLines(original).occurrences[0];
  const ids = original.occurrences.slice(0, 3).flatMap((occurrence) => occurrence.chords.map((chord) => chord.id));
  assert.deepEqual(
    merged.chords.map((chord) => chord.id),
    ids
  );
  assert.deepEqual(
    merged.chords.map((chord) => [chord.source.text, merged.text.slice(chord.anchor, chord.anchor + 5)]),
    [
      ["C", "Amazi"],
      ["G", "sweet"],
      ["F", "sound"],
      // A chord at a line's end sits on the seam before the next line.
      ["C", " a wr"],
    ]
  );
});

test("sections never join, even without labels", () => {
  const unlabelled = plan(`{start_of_verse}
One
Two
{end_of_verse}
{start_of_chorus}
Three
Four
{end_of_chorus}
{start_of_verse}
Five
{end_of_verse}`);
  const hidden = { ...unlabelled, occurrences: unlabelled.occurrences.map((occurrence) => ({ ...occurrence, tag: null })) };
  assert.deepEqual(
    mergeSectionLines(hidden).occurrences.map((occurrence) => occurrence.text),
    ["One Two", "Three Four", "Five"]
  );
});

test("a song with nothing to join keeps its plan", () => {
  const single = plan("{start_of_verse}\nOne line\n{end_of_verse}");
  assert.equal(mergeSectionLines(single), single);
});

const rowTexts = (layout: ReturnType<typeof layoutSong>) =>
  layout.occurrences[0].rows!.map((row) =>
    row.lyricRuns
      .map((run) => run.text)
      .join("")
      .trim()
  );

test("a paragraph re-wraps to the width and prefers the song's own line ends", () => {
  const merged = mergeSectionLines(plan());
  // Every song line fits: the cheap seams keep them as they were.
  assert.deepEqual(rowTexts(layoutSong(merged, measurer, { ...options, widthPolicy: "FIT_WIDTH", contentWidth: 290 })), [
    "Amazing grace how sweet",
    "the sound that saved",
    "a wretch like me",
  ]);
  // Wider: lines join, and the break goes back to the seam before "a" rather than before "me".
  assert.deepEqual(rowTexts(layoutSong(merged, measurer, { ...options, widthPolicy: "FIT_WIDTH", contentWidth: 590 })), [
    "Amazing grace how sweet the sound that saved",
    "a wretch like me",
  ]);
  // Under the natural-width policy a paragraph is one row.
  assert.equal(layoutSong(merged, measurer, options).occurrences[0].rows!.length, 1);
});

test("a paragraph is highlighted by any of its lines, its rows by the lit lines only", () => {
  const merged = mergeSectionLines(plan());
  const paragraph = merged.occurrences[0];
  const [first, second, third] = paragraph.mergedLines!.map((entry) => entry.line.sourceLineNumber);
  assert.ok(isHighlightedOccurrence(paragraph, { from: third, to: third + 1 }, undefined));
  assert.equal(isHighlightedOccurrence(paragraph, { from: third + 1, to: third + 5 }, undefined), false);

  const layout = layoutSong(merged, measurer, { ...options, widthPolicy: "FIT_WIDTH", contentWidth: 590 });
  const geometry = buildGeometryIndex(merged, layout);
  const entry = geometry.occurrences[0];
  const rows = entry.rows!;
  assert.equal(rows.length, 2);
  // All lines lit: the whole occurrence.
  assert.equal(mergedHighlightRange(entry, layout, { from: first, to: third + 1 }), null);
  // The first line lit: from the occurrence top (its label) to the end of its row.
  assert.deepEqual(mergedHighlightRange(entry, layout, { from: first, to: first + 1 }), { top: entry.top, bottom: rows[0].bottom });
  // The second line shares the first row.
  assert.deepEqual(mergedHighlightRange(entry, layout, { from: second, to: second + 1 }), { top: rows[0].top, bottom: rows[0].bottom });
  // The last two lines: both rows, without the label.
  assert.deepEqual(mergedHighlightRange(entry, layout, { from: second, to: third + 1 }), { top: rows[0].top, bottom: rows[1].bottom });
  assert.deepEqual(mergedHighlightRange(entry, layout, { from: third, to: third + 1 }), { top: rows[1].top, bottom: rows[1].bottom });
});
