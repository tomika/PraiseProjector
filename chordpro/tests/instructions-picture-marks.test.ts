import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { Instructions } from "../chordpro_instructions";
import { placePictureMark } from "../instructions-picture-marks";
import { projectDisplaySequence } from "../render/display-plan";

const size = { width: 30, height: 20, minWidth: 20, minHeight: 12, gap: 4 };
const tag = { left: 50, top: 18, bottom: 34 };
const lane = { top: 0, outerTop: 0, laneLeft: 0, laneRight: 100 };

test("a section's picture stands in the middle of the section, but never over its label", () => {
  assert.deepEqual(placePictureMark({ ...lane, bottom: 200, tag }, size), { left: 70, top: 90, width: 30, height: 20, lack: 0 });
  assert.deepEqual(placePictureMark({ ...lane, bottom: 72, tag }, size), { left: 70, top: 36, width: 30, height: 20, lack: 0 });
  assert.deepEqual(placePictureMark({ ...lane, bottom: 200 }, size), { left: 70, top: 90, width: 30, height: 20, lack: 0 });
  assert.deepEqual(placePictureMark({ ...lane, bottom: 15 }, size), { left: 70, top: 0, width: 30, height: 15, lack: 0 });
});

test("a low section's picture stands before its label, or above it where the label fills the lane", () => {
  assert.deepEqual(placePictureMark({ ...lane, bottom: 36, tag }, size), { left: 16, top: 16, width: 30, height: 20, lack: 0 });
  assert.deepEqual(placePictureMark({ ...lane, bottom: 36, tag: { ...tag, left: 28 } }, size), { left: 0, top: 16, width: 24, height: 20, lack: 0 });
  assert.deepEqual(placePictureMark({ ...lane, bottom: 36, tag: { ...tag, left: 2 } }, size), { left: 70, top: 0, width: 30, height: 18, lack: 0 });
});

test("only a lane without any room asks for more", () => {
  const low = { ...lane, bottom: 16, tag: { left: 2, top: 0, bottom: 16 } };
  const { lack } = placePictureMark(low, size);
  assert.equal(lack, 22);
  assert.deepEqual(placePictureMark(low, size, lack), { left: -22, top: 0, width: 20, height: 16, lack: 0 });
  const unlabelled = { ...lane, laneRight: 0, bottom: 72 };
  assert.equal(placePictureMark(unlabelled, size).lack, 20);
  assert.equal(placePictureMark(unlabelled, size, 20).lack, 0);
  // A narrow lane makes the button narrower first
  assert.deepEqual(placePictureMark({ ...lane, laneRight: 24, bottom: 72 }, size), { left: 0, top: 26, width: 24, height: 20, lack: 0 });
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
