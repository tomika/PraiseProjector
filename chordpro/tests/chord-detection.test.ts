import assert from "node:assert/strict";
import { test } from "node:test";
import { chordMap } from "../allchords";
import { ChordProChordBase, ChordProDocument, getChordSystem } from "../chordpro_base";

const german = getChordSystem("G");
const standard = getChordSystem("S");

function split(label: string, system = german) {
  const chord = new ChordProChordBase(system, label);
  return chord.baseNote ? [chord.prefix, chord.chord, chord.suffix] : null;
}

function find(text: string, system = german) {
  const chords: string[] = [];
  let rebuilt = "";
  system.findAllChords(text, (chord, prefix, suffix) => {
    chords.push(chord);
    rebuilt += prefix + chord + suffix;
  });
  if (chords.length) assert.equal(rebuilt, text, "prefixes, chords and suffix rebuild the text");
  return chords;
}

test("every known chord modifier is read whole, alone and with wrappers, a bass or a repeat mark", () => {
  for (const system of [german, standard])
    for (const modifier of chordMap.keys())
      for (const label of [`C${modifier}`, `(C${modifier}/E)`, `C${modifier}*`, `C${modifier} x2`]) {
        const chord = new ChordProChordBase(system, label);
        assert.equal(chord.baseNote, "C", label);
        assert.equal(system.identifyChord(chord.chord)?.chordInfo, chordMap.get(modifier), `${label} is C${modifier}`);
        assert.equal(chord.prefix + chord.chord + chord.suffix, chord.text, label);
        assert.ok(!/^[\p{L}\p{N}]/u.test(chord.suffix), `${label}: nothing glued after the chord`);
      }
});

test("a capital M alone means major, other modifier words may use any case", () => {
  const info = (label: string) => german.identifyChord(label)?.chordInfo;
  assert.equal(info("CM7"), chordMap.get("maj7"));
  assert.equal(info("Cm7"), chordMap.get("m7"));
  assert.equal(info("CmM7"), chordMap.get("mmaj7"));
  assert.equal(info("CM9"), chordMap.get("maj9"));
  for (const [label, modifier] of [
    ["CMaj7", "maj7"],
    ["CMAJ7", "maj7"],
    ["CMin7", "m7"],
    ["CSUS4", "sus4"],
    ["CDim", "dim"],
    ["CAdd9", "add9"],
    ["CmMaj7", "mmaj7"],
  ]) {
    assert.equal(info(label), chordMap.get(modifier), label);
  }
  assert.equal(new ChordProChordBase(german, "CMAJ7").chord, "Cmaj7");
  assert.equal(new ChordProChordBase(german, "CM7").chord, "CM7");

  const doc = new ChordProDocument(german, "[CM7]Major [Cm7]minor");
  doc.transpose(2);
  assert.equal(doc.lines[0].text, "[DM7]Major [Dm7]minor");
});

test("words starting with a note name are text, not chords", () => {
  for (const word of [
    "Bridge",
    "Bass",
    "Break",
    "Hook",
    "Coda",
    "Ending",
    "Chorus",
    "Add",
    "Amen",
    "Hangszeres",
    "Bevezető",
    "be",
    "fis",
    "Halt",
    "Bono",
    "Calt",
  ]) {
    assert.equal(split(word), null, word);
    assert.deepEqual(find(word), [], word);
  }
});

test("annotations around a chord stay outside it", () => {
  assert.deepEqual(split("(intro: Hm"), ["(intro: ", "Hm", ""]);
  assert.deepEqual(split("(ism.nél: D))"), ["(ism.nél: ", "D", "))"]);
  assert.deepEqual(split("Hm (2x)"), ["", "Hm", " (2x)"]);
  assert.deepEqual(split("/D"), ["/", "D", ""]);
  assert.deepEqual(split("Hm7/Fis"), ["", "Hm7", "/Fis"]);
  assert.deepEqual(split("E(2x)"), ["", "E", "(2x)"]);
  assert.deepEqual(split("E (intro)"), ["", "E", " (intro)"]);
  assert.deepEqual(split("A(b3)"), ["", "A(b3)", ""]);
  assert.deepEqual(split("Bridge G"), ["Bridge ", "G", ""]);
  assert.deepEqual(split("fis/E"), null);
  assert.deepEqual(split("Gmaj7(9)"), ["", "Gmaj7(9)", ""]);
  assert.deepEqual(split("CMaj7"), ["", "Cmaj7", ""]);
  assert.deepEqual(split("AB"), null);
});

test("grid rows find glued chords, but no letters inside words", () => {
  assert.deepEqual(find("DF#A GHD AC#E DAAAA"), ["D", "F#", "A", "G", "H", "D", "A", "C#", "E", "D", "A", "A", "A", "A"]);
  assert.deepEqual(find("C |Em |AmF |Asus2C#m7 | BA7"), ["C", "Em", "Am", "F", "Asus2", "C#m7", "B", "A7"]);
  assert.deepEqual(find("C.FE | G... | F.B."), ["C", "F", "E", "G", "F", "B"]);
  assert.deepEqual(find("G/ DD C/ G /DD G"), ["G", "D", "D", "C", "G", "D", "D", "G"]);
  assert.deepEqual(find("Bridge || G . | Hm . | x2"), ["G", "Hm"]);
  assert.deepEqual(find("Ahm fis/E E"), ["E"]);
  assert.deepEqual(find("C ## Eb", standard), ["C", "Eb"]);
});

test("transposing a grid row without chords keeps its text", () => {
  const doc = new ChordProDocument(german, "{start_of_grid}\nBridge\n| G . . . | H . . . |\n{end_of_grid}");
  doc.transpose(2);
  assert.deepEqual(
    doc.lines.map((line) => line.text),
    ["Bridge", "| A . . . | C# . . . |"]
  );
});
