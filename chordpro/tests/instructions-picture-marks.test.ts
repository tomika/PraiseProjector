import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { Instructions } from "../chordpro_instructions";
import { placePictureMark } from "../instructions-picture-marks";
import { projectDisplaySequence } from "../render/display-plan";

const size = { width: 30, height: 20, gap: 4 };
const tag = { left: 50, top: 18, bottom: 34 };
const line = { top: 18, bottom: 34 };

test("a section's picture stands under its label, or before it where there is no room", () => {
  assert.deepEqual(placePictureMark({ top: 0, bottom: 72, laneRight: 100, tag, line }, size), { left: 70, top: 36, height: 20 });
  assert.deepEqual(placePictureMark({ top: 0, bottom: 36, laneRight: 100, tag, line }, size), { left: 16, top: 16, height: 20 });
  // Without a label: before the first line's text, however many lines follow
  assert.deepEqual(placePictureMark({ top: 0, bottom: 72, laneRight: 100, line }, size), { left: 70, top: 16, height: 20 });
  // A row lower than the button makes it lower
  assert.deepEqual(placePictureMark({ top: 20, bottom: 35, laneRight: 100, line: { top: 20, bottom: 35 } }, size), { left: 70, top: 20, height: 15 });
});

test("the passes of the sections are numbered like Preview's rows", () => {
  const text = [
    ..."{start_of_verse: Verse 1}|[C]One|two|{end_of_verse}|{start_of_chorus}|[G]Chorus|{end_of_chorus}".split("|"),
    ..."{start_of_verse}|A|{end_of_verse}|{start_of_verse}|B|{end_of_verse}".split("|"),
  ].join("\n");
  const document = new ChordProDocument(getChordSystem("G"), text);
  const instructions = new Instructions();
  instructions.parse("Verse 1\nslowly\nchorus 2x\nNowhere\nverse 3x\nChorus", document);
  const { list, counts } = instructions.sectionPasses(document);
  assert.deepEqual(
    list.map(({ section, pass }) => `${section} ${pass}`),
    ["Verse 1 1", "chorus 1", "chorus 2", "verse 1", "verse 2", "verse 3", "chorus 3"]
  );
  assert.equal(counts.get("chorus"), 3);
  const { lines } = projectDisplaySequence({ document, readOnly: true, instructionsMode: "FULL", instructions, colourEditing: true });
  const shown = new Map(
    lines.flatMap(({ instructionPass, line }) => (instructionPass === undefined ? [] : [[instructionPass, line.lyrics] as const]))
  );
  assert.deepEqual([...shown.values()], ["two", "Chorus", "Chorus", "A", "B", "A", "Chorus"]);
});
