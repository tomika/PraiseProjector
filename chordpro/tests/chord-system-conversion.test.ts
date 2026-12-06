import assert from "node:assert/strict";
import { test } from "node:test";
import abcjs from "abcjs";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import {
  chordSymbolInSystem,
  convertAbcChordNotation,
  convertChordProNotation,
  mapAbcChordOffset,
  type AbcChordEdit,
} from "../chord-system-conversion";
import { Song } from "../../db-common/Song";

const standard = [
  "{title: B / H}",
  "{key: Bb}",
  "# Leave [B] and [H] in this comment.",
  "[Bmaj7/Bb]Sing [Bb]here [A#]today [C/B]now.",
  "{start_of_grid: Intro}",
  "|  B   Bb   C/B | . % :|",
  "{end_of_grid}",
  "{sot}",
  "B|--0--2--|",
  "{eot}",
  "{start_of_abc}",
  "X:1",
  "K:Bb",
  '"B"B "Bb"_B "C/B"C [CEG] [K:G] "^B and Bb"D|',
  "{end_of_abc}",
].join("\n");

const german = standard
  .replace("{key: Bb}", "{key: B}")
  .replace("[Bmaj7/Bb]Sing [Bb]here [A#]today [C/B]now.", "[Hmaj7/B]Sing [B]here [A#]today [C/H]now.")
  .replace("|  B   Bb   C/B |", "|  H   B   C/H |");

for (const stored of ["G", "S"] as const) {
  for (const editor of ["G", "S"] as const) {
    test(`stored ${stored} can be opened, edited and saved with ${editor} chord notation`, () => {
      const source = stored === "G" ? german : standard;
      const song = new Song(source, stored);
      const visual = convertChordProNotation(song.Text, song.System, editor);
      assert.deepEqual(visual, { text: editor === "G" ? german : standard, issues: [] });
      const raw = convertChordProNotation(visual.text, editor, editor, "S", editor);
      assert.deepEqual(raw.issues, []);
      const edited = raw.text.replace("Sing", "Keep singing").replace("now.", editor === "G" ? "[H]now." : "[B]now.");
      const saved = convertChordProNotation(edited, editor, song.System, editor, "S");
      assert.deepEqual(saved.issues, []);
      song.updateChordProText(saved.text);
      const reopened = Song.fromJSON(song.toJSON());
      const expected = source.replace("Sing", "Keep singing").replace("now.", stored === "G" ? "[H]now." : "[B]now.");
      assert.equal(reopened.Text, expected);
      assert.equal(reopened.System, stored);
      assert.equal(new ChordProDocument(getChordSystem(stored), reopened.Text).getAbcKey(), "Bb");
    });
  }
}

test("harmonic spelling changes preserve the root, slash bass and chord quality", () => {
  for (const [source, expected] of [
    ["H7/B", "B7/Bb"],
    ["B♯dim/H♭", "Bdim/B♭"],
    ["Bb", "A"],
    ["H#", "B#"],
    ["A#sus4", "A#sus4"],
  ]) {
    const result = chordSymbolInSystem(source, "G", "S");
    assert.equal(result, expected);
    const from = getChordSystem("G").identifyChord(source)!;
    const to = getChordSystem("S").identifyChord(result!)!;
    assert.deepEqual([from.baseNote, from.bassNote, from.chordInfo], [to.baseNote, to.bassNote, to.chordInfo]);
  }
});

test("reports ambiguous notation with the correct source line, leaving the token available for correction", () => {
  const text = "[H]invalid in S\r\n[C/H]also invalid\r\n{key: H}\r\n[*H section]\r\n";
  const result = convertChordProNotation(text, "S", "G");
  assert.equal(result.text, text);
  assert.deepEqual(result.issues, [
    { line: 1, token: "H" },
    { line: 2, token: "C/H" },
    { line: 3, token: "H" },
  ]);
});

test("words and annotations in chords and grids convert without false notation errors", () => {
  const text = [
    "[G]Bízzál [A]Istenben![(intro: Hm][G] [D][(ism.nél: D))] Izrae[Hm (2x)]lt [/H]",
    "{start_of_grid}",
    "Bridge || DF#A GHD | Dm, B, Gm | F.B. ||",
    "Bass   || BA7 . | Hm . | x2",
    "{end_of_grid}",
  ].join("\n");
  const result = convertChordProNotation(text, "G", "S");
  assert.deepEqual(result.issues, []);
  assert.equal(
    result.text,
    [
      "[G]Bízzál [A]Istenben![(intro: Bm][G] [D][(ism.nél: D))] Izrae[Bm (2x)]lt [/B]",
      "{start_of_grid}",
      "Bridge || DF#A GBD | Dm, Bb, Gm | F.Bb. ||",
      "Bass   || BbA7 . | Bm . | x2",
      "{end_of_grid}",
    ].join("\n")
  );
  assert.deepEqual(convertChordProNotation(result.text, "S", "G"), { text, issues: [] });
});

test("annotated ABC and header syntax survive conversion and produce identical accompaniment after a round trip", () => {
  const source = '{"ariaLabel":"B"}\n---\nX:1\nT:Title "B"\nK:C\n"B"B2 "Bb"_B2 | "C/B"C2 "C/Bb"C2 |\n[V:1 name="B"] "^B"[CEG] [K:Bb]C % "B"\nw: "B"';
  const germanScore = convertAbcChordNotation(source, "S", "G");
  assert.equal(germanScore.text, source.replace('"B"B2 "Bb"_B2 | "C/B"C2 "C/Bb"C2', '"H"B2 "B"_B2 | "C/H"C2 "C/B"C2'));
  assert.deepEqual(germanScore.issues, []);
  const result = convertAbcChordNotation(germanScore.text, "G", "S");
  assert.deepEqual(result, { text: source, issues: [] });
  const midi = (text: string) => abcjs.synth.getMidiFile(text.slice(text.indexOf("X:1")), { midiOutputType: "binary" });
  assert.deepEqual(midi(result.text), midi(source));
  assert.notDeepEqual(midi(result.text.replace('"B"B2', '"Bb"B2')), midi(source));
});

test("the raw ABC caret maps to the right score token when multiple labels change length", () => {
  const source = '{"jazzchords":true}\n---\nX:1\nK:C\n"Bb"B "C/Bb"c d|';
  const edits: AbcChordEdit[] = [];
  const working = convertAbcChordNotation(source, "S", "G", { edits }).text;
  assert.equal(working, source.replace('"Bb"B "C/Bb"c', '"B"B "C/B"c'));
  assert.equal(edits.length, 2);
  for (const token of ['"Bb"', '"C/Bb"', "d|"]) {
    const start = source.indexOf(token);
    const end = start + token.length;
    const editorStart = mapAbcChordOffset(edits, start, true);
    const editorEnd = mapAbcChordOffset(edits, end, true);
    assert.equal(mapAbcChordOffset(edits, editorStart, false), start);
    assert.equal(mapAbcChordOffset(edits, editorEnd, false), end);
  }
});

test("ABC commit flags unsupported German names and doubled accidentals in standard raw input", () => {
  const text = 'X:1\nK:C\n"H"C "C/H"D "Bb#"E "^H"F|';
  const result = convertAbcChordNotation(text, "S", "S", { validateStandard: true });
  assert.equal(result.text, text);
  assert.deepEqual(
    result.issues,
    ["H", "C/H", "Bb#"].map((token) => ({ line: 3, token }))
  );
});

test("opening in the other notation reports spellings that would not survive saving unchanged", () => {
  // German "Bb" reads as A: shown as "A", it would be saved back as "A".
  const text = "{define: Bb base-fret 1 frets x 1 3 3 3 1}\n[Bb]Sing [Eb/Bb]here [Hm]now\n{key: B}";
  assert.equal(convertChordProNotation(text, "G", "S").issues.length, 0);
  const opened = convertChordProNotation(text, "G", "S", "S", "S", { exact: true });
  assert.equal(opened.text, text.replace("[Hm]", "[Bm]").replace("{key: B}", "{key: Bb}"));
  assert.deepEqual(opened.issues, [
    { line: 1, token: "Bb" },
    { line: 2, token: "Bb" },
    { line: 2, token: "Eb/Bb" },
  ]);

  for (const source of [german, standard]) {
    const stored = source === german ? "G" : "S";
    const other = stored === "G" ? "S" : "G";
    assert.deepEqual(convertChordProNotation(source, stored, other, "S", "S", { exact: true }).issues, []);
  }
});

test("a grid word the chord finder reads only in part is reported like its bracketed form", () => {
  // Standard notation finds only "B7" in "B7/H"; converting it alone would save "H7/H".
  // Standard notation finds no chord in "BH", which German notation reads as B and H.
  const text = "{start_of_grid}\n| B7/H | C/H . | H | H7/B | BH ||\n{end_of_grid}\n[B7/H]";
  const result = convertChordProNotation(text, "S", "G");
  assert.equal(result.text, text.replace("| B7/H |", "| H7/H |"));
  assert.deepEqual(result.issues, ["B7/H", "C/H", "H", "H7/B", "BH"].map((token) => ({ line: 2, token })).concat({ line: 4, token: "B7/H" }));
  // Grid labels, repeat marks and "~" cell separators stay quiet in both directions.
  const words = "{start_of_grid}\nBridge Bass Hook Hangszeres x2 (2x) || G~Bb . | (Bb/D C/E) ||\n{end_of_grid}";
  assert.deepEqual(convertChordProNotation(words, "S", "G").issues, []);
  assert.deepEqual(convertChordProNotation(words, "G", "S").issues, []);
});

test("only the directives the parser reads as a grid make a grid", () => {
  // The parser knows no "sog" alias: the lines after it are lyrics, which must stay as written.
  const text = "{sog}\nB is a letter [B]\n{eog}";
  assert.deepEqual(convertChordProNotation(text, "S", "G"), { text: "{sog}\nB is a letter [H]\n{eog}", issues: [] });
  assert.equal(convertChordProNotation("{sot}\nB|--3--|\n{eot}\n[B]", "S", "G").text, "{sot}\nB|--3--|\n{eot}\n[H]");
});

test("key and chord definitions convert with or without the colon the parser accepts", () => {
  const standard = "{key B}\n{key:Bb}\n{define Bb base-fret 1 frets x 1 3 3 3 1}\n{chord B}\n[B]Amen";
  const german = "{key H}\n{key:B}\n{define B base-fret 1 frets x 1 3 3 3 1}\n{chord H}\n[H]Amen";
  assert.deepEqual(convertChordProNotation(standard, "S", "G"), { text: german, issues: [] });
  assert.deepEqual(convertChordProNotation(german, "G", "S", "S", "S", { exact: true }), { text: standard, issues: [] });
});
