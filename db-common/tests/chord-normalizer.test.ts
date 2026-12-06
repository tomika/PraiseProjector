import assert from "node:assert/strict";
import { test } from "node:test";
import { ChordNormalizer } from "../ChordMap";
import { getChordSystem } from "../../chordpro/chordpro_base";

const german = getChordSystem("G");
/** Source in German/Hungarian notation, lowercase notes not minor. */
const normalize = (chord: string) => ChordNormalizer.normalize(chord, true, false);

test("the importer keeps extended chords the app reads, in the source's spelling", () => {
  for (const chord of [
    "Hm7(5#,9#)",
    "Hm7(#5,#9)",
    "Hm7(#5 #9)",
    "Hm7(#5/#9)",
    "C7(b9)",
    "C7(-9)",
    "C7(b9,#11)",
    "C7b9#11",
    "Cmaj7(#11)",
    "C△7#11",
    "C6/9",
    "Cm7(b5)",
    "Cø9",
    "Cdim9",
    "C7alt",
    "C7(no3)",
    "C(add9)",
    "Cmaj7sus4",
  ]) {
    assert.equal(normalize(chord), chord, chord);
    assert.ok(german.identifyChord(chord), `${chord} is recognized`);
  }
});

test("note spellings are normalized in extended chords too, and the bass is split off", () => {
  assert.equal(normalize("fisz7(b9)"), "F#7(b9)");
  assert.equal(ChordNormalizer.normalize("fisz7(b9)", true, true), "F#m7(b9)");
  assert.equal(ChordNormalizer.normalize("Bbm7(#5,#9)", false, false), "Bm7(#5,#9)");
  assert.equal(ChordNormalizer.normalize("Bm7(#5,#9)", false, false), "Hm7(#5,#9)");
  assert.equal(normalize("C7(b9)/E"), "C7(b9)/E");
  assert.equal(normalize("C6/9/E"), "C6/9/E");
  assert.equal(normalize("(Hm7(#5))"), "(Hm7(#5))");
  assert.equal(normalize("(Am)"), "(Am)");
  assert.equal(normalize("Am)"), "Am)");
});

test("a capital M alone means major in the importer as in the app", () => {
  assert.equal(normalize("CM7"), "CM7");
  assert.equal(german.identifyChord("CM7")?.chordInfo.desc, "1-3-5-7");
  assert.equal(normalize("Cm7"), "Cm7");
  assert.equal(normalize("Cmaj7"), "Cmaj7");
  assert.equal(normalize("Cmoll"), "Cm");
});

test("unreadable modifiers and words still give no chord", () => {
  for (const text of ["C7(2x)", "Cxyz", "Hello", "Bridge", "Ha", "E(intro)"]) assert.equal(normalize(text), "", text);
});

test("extended chords count as chords when a line is classified, lyrics with commas do not", () => {
  for (const token of ["Hm7(5#,9#)", "C7(b9,#11)", "Cmaj7(#11)", "Am", "fisz"]) assert.ok(ChordNormalizer.couldBeChord(token), token);
  for (const token of ["a,", "Hm,", "Hello", "Bridge"]) assert.ok(!ChordNormalizer.couldBeChord(token), token);
  assert.equal(ChordNormalizer.possibleChordCount("Hm7(5#,9#)  C7(b9)  F△7"), 3);
});

test("a slash inside the chord's parentheses or before a degree is no bass", () => {
  assert.deepEqual(ChordNormalizer.splitBass("C7(b9/b13)"), ["C7(b9/b13)"]);
  assert.deepEqual(ChordNormalizer.splitBass("C7(b9/b13)/E"), ["C7(b9/b13)", "E"]);
  assert.deepEqual(ChordNormalizer.splitBass("C6/9"), ["C6/9"]);
  assert.deepEqual(ChordNormalizer.splitBass("(Am/C)"), ["(Am", "C)"]);
  assert.deepEqual(ChordNormalizer.splitBass("Hm/Fis"), ["Hm", "Fis"]);
  assert.equal(normalize("C7(b9/b13)"), "C7(b9/b13)");
  assert.equal(normalize("C7(b9/b13)/E"), "C7(b9/b13)/E");
  assert.equal(normalize("(Am/C)"), "(Am/C)");
  assert.equal(german.identifyChord("C7(b9/b13)")?.chordInfo.desc, "1-3-5-b7-b9-b13");
});

test("degree flats do not make a source look like it writes B for H", () => {
  assert.deepEqual(ChordNormalizer.extractMainNotes("C7(b9/b13)"), ["C"]);
  assert.equal(ChordNormalizer.tryDetermineHMode(["C7(b9/b13)", "H7", "E"]), 1);
  assert.equal(ChordNormalizer.tryDetermineHMode(["Cm7(b5)/B", "G"]), -1);
});

test("the importer rejects malformed chords in linear time", { timeout: 5000 }, () => {
  const n = 40;
  for (const text of ["Ab".repeat(n) + "x", "C" + "7#5b9".repeat(n) + "x", "Cadd" + "9".repeat(n) + "x", "C" + "/b9".repeat(n) + "x"]) {
    const started = performance.now();
    ChordNormalizer.couldBeChord(text);
    ChordNormalizer.normalize(text, true, false);
    ChordNormalizer.tryDetermineHMode([text]);
    assert.ok(performance.now() - started < 200, `${text.slice(0, 24)}…`);
  }
});

test("the importer keeps what the editor reads whole, and nothing else", () => {
  assert.equal(normalize("C7/b9"), "C7/b9");
  assert.equal(german.identifyChord("C7/b9")?.chordInfo.desc, "1-3-5-b7-b9");
  assert.equal(normalize("CMadd9"), "CMadd9");
  assert.equal(normalize("C7(b9"), "");
  assert.equal(normalize("C7(b9)x"), "");
});

test("a sus after the note is no Hungarian -s accidental", () => {
  assert.equal(ChordNormalizer.normalize("Bsus4(b9)", false, false), "Hsus4(b9)");
  assert.equal(ChordNormalizer.normalize("Bbsus4(b9)", false, false), "Bsus4(b9)");
  assert.equal(ChordNormalizer.normalize("Esus4(b9)", true, false), "Esus4(b9)");
  assert.equal(ChordNormalizer.normalize("Essus4(b9)", true, false), "Ebsus4(b9)");
  assert.equal(ChordNormalizer.normalize("Asus2(#11)", true, false), "Asus2(#11)");
});

test("the importer never throws on what the editor would call an unknown chord", () => {
  for (const chord of ["C7(addbb7)", "Caddbb7", "C(no1)", "C7((b9)", "C7(b9))", "(", ")", "/", "C//E", "(C/)"]) {
    assert.doesNotThrow(() => {
      normalize(chord);
      ChordNormalizer.couldBeChord(chord);
      ChordNormalizer.createChordMap(new Set([chord, "Am"]), -1, -1);
    }, chord);
  }
});
