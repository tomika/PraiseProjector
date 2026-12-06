import assert from "node:assert/strict";
import { test } from "node:test";
import { chordMap, lookupChordInfo, stepsToModifier } from "../allchords";
import { ChordProChordBase, ChordProDocument, getChordSystem } from "../chordpro_base";

const standard = getChordSystem("S");
const german = getChordSystem("G");

/** The chord a whole label denotes, read the way songs are rendered and transposed. */
function chordOf(label: string, system = standard) {
  const parsed = new ChordProChordBase(system, label);
  assert.equal(parsed.prefix + parsed.chord + parsed.suffix, parsed.text, label);
  assert.equal(parsed.prefix, "", `${label}: no text before the chord`);
  assert.equal(parsed.suffix, "", `${label}: no text after the chord`);
  return system.identifyChord(label)?.chordInfo ?? null;
}

const named = (symbol: string) => chordMap.get(symbol)!;

test("one chord, written in every way songs write it", () => {
  const groups: [string, string[]][] = [
    [
      "1-b3-#5-b7-#9",
      [
        "Bm7(#5,#9)",
        "Bm7(5#,9#)",
        "Bm7(♯5,♯9)",
        "Bm7(+5,+9)",
        "Bm7#5#9",
        "Bm7♯5♯9",
        "Bm7(#5#9)",
        "Bm7(5#9#)",
        "Bm7(#5 #9)",
        "Bm7(#5)(#9)",
        "Bm7(#5, #9)",
        "Bm7(#5/#9)",
        "B-7(#5,#9)",
        "Bmin7(#5,#9)",
        "BMin7#5#9",
      ],
    ],
    ["1-3-5-b7-b9-#11", ["C7(b9,#11)", "C7b9#11", "C7(-9,+11)", "C7(9b 11#)", "C7♭9♯11", "C7(b9)(#11)", "C7−9+11"]],
    ["1-3-5-7-#11", ["Cmaj7(#11)", "Cmaj7#11", "CM7#11", "CΔ7#11", "C∆7(+11)", "C△7(♯11)", "CMaj7(11#)"]],
    ["1-3-5-b7-#11", ["C7(#11)", "C7#11", "C7(+11)", "C7(11+)"]],
    ["1-3-5-b7-b13", ["C7(b13)", "C7b13", "C7(-13)"]],
    ["1-3-5-b7-9-#11", ["C9(#11)", "C9#11", "C7(9,#11)"]],
    ["1-5-b7", ["C7(no3)", "C7(omit3)", "C7no3", "C7(no 3rd)", "C7(omit 3)"]],
    ["1-2-5-b7", ["C7sus2", "C7(sus2)"]],
    ["1-4-5-7", ["Cmaj7sus4", "Cmaj7(sus4)", "CM7sus4", "CΔ7sus"]],
    ["1-4-5-b7-9", ["C9sus", "C9(sus4)"]],
    ["1-b3-b5-6(bb7)-9", ["Cdim9", "C°9", "Co9", "Cdim7(9)", "Cdim7(add9)"]],
    ["1-b3-b5-b7-9", ["Cø9", "CØ9", "Cm7b5(9)", "Cm9b5", "Cm9(b5)"]],
    ["1-3-#4-5", ["C4#", "C(#4)", "C(add#4)", "Cadd#4"]],
    ["1-b3-5-11", ["Cmadd11", "Cm(add11)", "C-add11"]],
    ["1-3-5-#11", ["Cadd#11", "C(add#11)", "C(+11)"]],
    ["1-b3-b5-b7-9-11", ["Cm11b5", "Cm11(b5)", "Cø11"]],
    ["1-b3-5-b6", ["Cm(b6)", "Cmb6", "Cm(-6)", "Cm(add b6)"]],
  ];
  for (const [desc, labels] of groups)
    for (const label of labels) {
      const info = chordOf(label);
      assert.ok(info, `${label} is recognized`);
      assert.equal(info.desc, desc, label);
    }
});

test("a spelling of a listed chord is that chord, with its name", () => {
  const cases: [string, string][] = [
    ["Cm7(b5)", "m7b5"],
    ["C-7b5", "m7b5"],
    ["C-7(-5)", "m7b5"],
    ["Cø7", "ø"],
    ["CØ", "ø"],
    ["C7(b9)", "7b9"],
    ["C7(-9)", "7b9"],
    ["C7(9-)", "7b9"],
    ["C7♭9", "7b9"],
    ["C7/b9", "7b9"],
    ["C7/-9", "7b9"],
    ["CMadd9", "add9"],
    ["CM(add9)", "add9"],
    ["CMsus4", "sus4"],
    ["C7alt", "7(#5,#9)"],
    ["C7(alt)", "7(#5,#9)"],
    ["C+7", "7#5"],
    ["Caug7", "7#5"],
    ["C7(#5)", "7#5"],
    ["C+9", "9#5"],
    ["Caug9", "9#5"],
    ["C(add9)", "add9"],
    ["Cadd2", "add9"],
    ["C(9)", "add9"],
    ["C9(no 7th)", "add9"],
    ["C6(9)", "6/9"],
    ["C69", "6/9"],
    ["C6(add9)", "6/9"],
    ["Cm69", "m6/9"],
    ["CΔ", "maj7"],
    ["CΔ7", "maj7"],
    ["CΔ9", "maj9"],
    ["C7(9,13)", "9(13)"],
    ["Cmaj7(9)", "maj9"],
    ["Cmaj7#5", "maj7(#5)"],
    ["Cm(maj7)", "mmaj7"],
    ["Cm(M7)", "mmaj7"],
    ["CmMaj7", "mmaj7"],
    ["Cm(maj9)", "mmaj9"],
    ["Cm+7", "mmaj7"],
    ["C07", "dim7"],
    ["C0", "dim7"],
    ["C°7", "dim7"],
    ["Cº7", "dim7"],
    ["C(no3)", "5"],
    ["C(b3)", "m"],
    ["CM", ""],
    ["C7(b5,b9)", "7(b5,b9)"],
    ["C7-5-9", "7(b5,b9)"],
    ["C7(+5,-9)", "7(#5,b9)"],
    ["C13(#11)", "13#11"],
    ["C7sus4(b9)", "11b9"],
  ];
  for (const [label, symbol] of cases) assert.equal(chordOf(label), named(symbol), `${label} is C${symbol}`);
});

test("text that is not a degree list stays outside the chord or makes no chord", () => {
  for (const [label, chord, suffix] of [
    ["E(2x)", "E", "(2x)"],
    ["E(x2)", "E", "(x2)"],
    ["G(intro)", "G", "(intro)"],
    ["Am (vers)", "Am", " (vers)"],
  ]) {
    const parsed = new ChordProChordBase(standard, label);
    assert.deepEqual([parsed.chord, parsed.suffix], [chord, suffix], label);
  }
  for (const modifier of ["(2x)", "7(1)", "7(8)", "7(#)", "7(add)", "9(no)", "7(bb9)", "Mx", "7(#5,x)", "sus7"]) {
    assert.equal(lookupChordInfo(modifier), null, modifier);
  }
});

test("extended chords transpose by their root and keep the written modifier", () => {
  const doc = new ChordProDocument(standard, "[Bm7(5#,9#)]One [CΔ7#11]two [F#7alt]three [Bb7(b9)/D]four");
  doc.transpose(2);
  assert.equal(doc.lines[0].text, "[C#m7(5#,9#)]One [DΔ7#11]two [G#7alt]three [C7(b9)/E]four");

  const hungarian = new ChordProDocument(german, "[Hm7(5#,9#)]Egy [B7(b9,#11)]kettő");
  hungarian.transpose(1);
  assert.equal(hungarian.lines[0].text, "[Cm7(5#,9#)]Egy [H7(b9,#11)]kettő");
  assert.equal(german.identifyChord("Hm7(5#,9#)")?.chordInfo.desc, "1-b3-#5-b7-#9");
});

test("grid rows find extended chords, alone and glued", () => {
  const found: string[] = [];
  standard.findAllChords("| C7(b9,#11) . | Bm7#5#9 . | F△7(#11)G7alt |", (chord) => void found.push(chord));
  assert.deepEqual(found, ["C7(b9,#11)", "Bm7#5#9", "F△7(#11)", "G7alt"]);
});

test("the chord editor's step names read back as the same chord", () => {
  for (const desc of ["1-b3-#5-b7-#9", "1-3-5-b7-b9-#11", "1-3-5-7-#11", "1-5-b7", "1-b3-b5-6(bb7)-9", "1-3-#4-5", "1-b3-5-b6", "1-2-5-b7"]) {
    const modifier = stepsToModifier(desc);
    assert.ok(modifier !== null, desc);
    assert.equal(lookupChordInfo(modifier)?.desc, desc, `${desc} -> ${modifier}`);
  }
});

test("malformed labels are rejected in linear time", { timeout: 5000 }, () => {
  const n = 40; // exponential backtracking would need about 2^40 steps
  const labels = [
    "C" + "1".repeat(n) + "x",
    "C" + "/13".repeat(n) + "x",
    "C" + "no13".repeat(n) + "x",
    "C(" + "13".repeat(n) + "x)",
    "C(" + "5#".repeat(n) + "9x)",
    "C(" + "sus4".repeat(n) + "x)",
    "Ab".repeat(n) + "x",
    "C#".repeat(n) + "x",
    "C" + "ADD".repeat(n) + "x",
    "C" + "ADD9".repeat(n) + "x",
    "G" + "DIM".repeat(n) + "x",
    "A7".repeat(n) + "x",
    "C" + "7#5b9".repeat(n) + "x",
    "a ".repeat(200) + "C" + "1".repeat(n) + "x",
  ];
  for (const system of [standard, german])
    for (const label of labels) {
      const started = performance.now();
      new ChordProChordBase(system, label);
      system.findAllChords(label, () => {});
      lookupChordInfo(label.slice(1));
      assert.ok(performance.now() - started < 200, `${label.slice(0, 24)}… took ${performance.now() - started} ms`);
    }
});

test("an accidental after the note belongs to the note", () => {
  assert.deepEqual([new ChordProChordBase(standard, "Ab7").baseNote, new ChordProChordBase(standard, "Ab7").symbol], ["Ab", "7"]);
  assert.deepEqual([new ChordProChordBase(standard, "C#m7b5").baseNote, new ChordProChordBase(standard, "C#m7b5").symbol], ["C#", "m7b5"]);
  const found: string[] = [];
  standard.findAllChords("AbBbC#", (chord) => void found.push(chord));
  assert.deepEqual(found, ["Ab", "Bb", "C#"]);
  // A degree list still reads accidentals before or after the degree.
  for (const label of ["C7(5#9#)", "C7(b9b13)", "C7(9b 11#)", "C(sus4)", "C(sus 4)", "C7(alt)", "C13(no 11th)"])
    assert.equal(new ChordProChordBase(standard, label).suffix, "", label);
});

test("a slash before a degree belongs to the modifier, before a note it starts the bass", () => {
  for (const [label, chord, bass] of [
    ["C7/b9", "C7/b9", ""],
    ["C6/9", "C6/9", ""],
    ["C7/#9/E", "C7/#9/E", "E"],
    ["C7/Bb", "C7/Bb", "Bb"],
    ["Am/G", "Am/G", "G"],
  ]) {
    const parsed = new ChordProChordBase(standard, label);
    assert.deepEqual([parsed.chord, parsed.bassNote, parsed.suffix], [chord, bass, ""], label);
  }
  const doc = new ChordProDocument(standard, "[C7/b9]a [C7/#9/E]b");
  doc.transpose(2);
  assert.equal(doc.lines[0].text, "[D7/b9]a [D7/#9/F#]b");
});

test("capital modifier words and glued capital chords in a grid", () => {
  const found = (text: string) => {
    const chords: string[] = [];
    standard.findAllChords(text, (chord) => void chords.push(chord));
    return chords;
  };
  assert.deepEqual(found("CADD9 GDIM"), ["CADD9", "GDIM"]);
  assert.deepEqual(found("CAD GAE"), ["C", "A", "D", "G", "A", "E"]);
  assert.equal(standard.identifyChord("CADD9")?.chordInfo, named("add9"));
});

test("extended chords simplify to at most four notes", () => {
  assert.equal(lookupChordInfo(standard.getMaxFourNoteVariant("Cdim9")), named("dim7"));
  for (const label of ["Cdim9", "Bm7(5#,9#)", "C7(b9,#11)", "Cmaj7(#11)", "C7alt", "Cø11"]) {
    const simplified = lookupChordInfo(standard.getMaxFourNoteVariant(label));
    assert.ok(simplified, label);
    assert.ok(simplified.steps.length <= 4 || simplified === standard.identifyChord(label)?.chordInfo, label);
  }
});

test("an altered added degree is that degree, written with or without add", () => {
  // The doubly flat seventh sounds as the sixth: the table names that chord C6.
  for (const label of ["C7(addbb7)", "Caddbb7", "C(add bb7)"]) assert.equal(chordOf(label), named("6"), label);
  assert.equal(chordOf("Cdim(addbb7)"), named("dim7"));
  assert.equal(chordOf("C(add#7)"), named("maj7"));
  assert.equal(chordOf("C(add#11)")?.desc, "1-3-5-#11");
});

test("chord handling never throws: a modifier it cannot read is an unknown chord", () => {
  const pieces = [
    "add",
    "no",
    "omit",
    "sus",
    "maj",
    "M",
    "alt",
    "m",
    "dim",
    "°",
    "ø",
    "Δ",
    "bb",
    "b",
    "#",
    "+",
    "-",
    "(",
    ")",
    ",",
    "/",
    " ",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "11",
    "13",
    "x",
  ];
  const bases = ["", ...[...chordMap.keys()].slice(0, 40)];
  let seed = 1;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let i = 0; i < 3000; i++) {
    let modifier = bases[next(bases.length)];
    for (let k = 1 + next(6); k > 0; k--) modifier += pieces[next(pieces.length)];
    for (const system of [standard, german]) {
      const label = `C${modifier}`;
      assert.doesNotThrow(() => {
        lookupChordInfo(modifier);
        const details = system.identifyChord(label);
        if (details) {
          system.chordNotes(details);
          system.getMaxFourNoteVariant(label);
          const back = stepsToModifier(details.chordInfo.desc);
          if (back !== null) lookupChordInfo(back);
        }
        const doc = new ChordProDocument(system, `[${label}]a\n{start_of_grid}\n| ${label} . |\n{end_of_grid}`);
        doc.transpose(3);
      }, label);
    }
  }
});
