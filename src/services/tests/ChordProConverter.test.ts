import assert from "node:assert/strict";
import { test } from "node:test";
import { ChordMap, ChordNormalizer } from "../../../db-common/ChordMap";
import { ImportLine, ImportLines } from "../../../db-common/ImportLine";
import { ChordProConverter } from "../ChordProConverter";

const lines = (...texts: string[]) => new ImportLines(texts.map((text) => new ImportLine(text)));

test("a chord with spaces in its parentheses is one chord in a text import", () => {
  const source = lines("C7(b9 #11)   F", "Áldjad lelkem az Urat");
  assert.deepEqual([...ChordProConverter.collectChords(source)], ["C7(b9 #11)", "F"]);
  assert.equal(ChordProConverter.convertToChordPro(source), "[C7(b9 #11)]Áldjad lelkem[F] az Urat\r\n");
  assert.equal(ChordProConverter.convertToChordPro(lines("Hm7(5#, 9#)  G")), "[Hm7(5#, 9#)][G]\r\n");
  // An unclosed parenthesis still splits at its spaces.
  assert.deepEqual(
    ChordNormalizer.chordLineTokens("  C7(b9 #11 G").map((token) => [token.text, token.pos]),
    [
      ["C7(b9", 2],
      ["#11", 8],
      ["G", 12],
    ]
  );
});

test("every chord past the end of the lyric line is kept", () => {
  assert.equal(ChordProConverter.convertToChordPro(lines("C        G    D", "Amen")), "[C]Amen[G][D]\r\n");
  assert.equal(ChordProConverter.convertToChordPro(lines("C   G", "Amen")), "[C]Amen[G]\r\n");
});

test("lines of extended chords are chord lines, long words are classified quickly", () => {
  const source = lines("C7(b9,#11)  Fmaj7(#11)", "dalszöveg sor");
  ChordProConverter.autoDetectLineTypes(source);
  assert.deepEqual(
    source.getAll().map((line) => line.line_type),
    ["chord", "lyrics"]
  );
  const started = performance.now();
  ChordProConverter.autoDetectLineTypes(lines("Ab".repeat(40) + "x", "C" + "7#5b9".repeat(40) + "x"));
  assert.ok(performance.now() - started < 200);
});

test("an emptied chord field deletes the chord, a chord the normalizer cannot read stays", () => {
  const source = lines("Bm7   x2   G", "Szöveg alatta van");
  const map = ChordNormalizer.createChordMap(ChordProConverter.collectChords(source), 0, 0).map!;
  assert.equal(ChordNormalizer.normalize("x2", false, false), "");
  assert.equal(map.get("x2"), "x2");
  assert.equal(map.get("Bm7"), "Hm7");
  map.set("Bm7", "");
  assert.equal(ChordProConverter.convertToChordPro(source, map), "Szöveg[x2] alat[G]ta van\r\n");
  map.set("G", "  ");
  assert.equal(ChordProConverter.convertToChordPro(lines("Bm7 G"), map), "\r\n");
  assert.equal(ChordProConverter.convertToChordPro(lines("Bm7 C"), new ChordMap()), "[Bm7][C]\r\n");
});
