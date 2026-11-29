import assert from "node:assert/strict";
import test from "node:test";
import { getChordSystem } from "../chordpro_base";
import { chordNoteNames } from "../chord-note-names";

test("chord notes are spelled in the key of their root", () => {
  const english = getChordSystem("S");
  assert.deepEqual(chordNoteNames(english, "C"), ["C", "E", "G"]);
  assert.deepEqual(chordNoteNames(english, "Bb"), ["Bb", "D", "F"]);
  assert.deepEqual(chordNoteNames(english, "F#m"), ["F#", "A", "C#"]);
  assert.deepEqual(chordNoteNames(english, "A7"), ["A", "C#", "E", "G"]);
  assert.equal(chordNoteNames(english, "xyz"), null);
});

test("altered degrees are spelled from the root, not as the root key's accidentals", () => {
  const english = getChordSystem("S");
  assert.deepEqual(chordNoteNames(english, "C7"), ["C", "E", "G", "Bb"]);
  assert.deepEqual(chordNoteNames(english, "F7"), ["F", "A", "C", "Eb"]);
  assert.deepEqual(chordNoteNames(english, "Bb7"), ["Bb", "D", "F", "Ab"]);
  assert.deepEqual(chordNoteNames(english, "Cm7b5"), ["C", "Eb", "Gb", "Bb"]);
  assert.deepEqual(chordNoteNames(english, "C7#9"), ["C", "E", "G", "Bb", "D#"]);
  // The diminished seventh is a seventh above the root, not a sixth.
  assert.deepEqual(chordNoteNames(english, "G#dim7"), ["G#", "B", "D", "F"]);
  assert.deepEqual(chordNoteNames(english, "Cdim7"), ["C", "Eb", "Gb", "Bbb"]);
  assert.deepEqual(chordNoteNames(getChordSystem("G"), "C7"), ["C", "E", "G", "B"]);
});

test("a slash bass comes first and is not repeated", () => {
  const english = getChordSystem("S");
  assert.deepEqual(chordNoteNames(english, "C/E"), ["E", "C", "G"]);
  assert.deepEqual(chordNoteNames(english, "Am/G"), ["G", "A", "C", "E"]);
});

test("German note names use B for B flat and H for B", () => {
  const german = getChordSystem("G");
  assert.deepEqual(chordNoteNames(german, "B"), ["B", "D", "F"]);
  assert.deepEqual(chordNoteNames(german, "G"), ["G", "H", "D"]);
  assert.deepEqual(chordNoteNames(german, "Em"), ["E", "G", "H"]);
});
