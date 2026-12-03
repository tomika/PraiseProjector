import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { layoutRow, wordStretchWeight, type RowGlyphRequest } from "../layout/row-layout";
import { HYPHEN_MIN_GAP, layoutSong } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence } from "../render/display-plan";
import { coalesceLyricRuns } from "../render/dom-song-renderer";
import type { TextMeasurer } from "../render/text-measurer";
import { parseLiangPatterns } from "../../common/hyphenation/liang";
import { setHyphenationPatterns } from "../../common/hyphenation/syllables";

const lyric = (text: string, width: number, naturalPos: number, source: number): RowGlyphRequest<string> => ({
  id: `l${source}`,
  kind: "lyric",
  text,
  width,
  naturalPos,
  sourceStart: source,
  sourceEnd: source + 1,
  expandCost: /[aeiou]/.test(text) ? 1 : -1,
});
const chord = (text: string, width: number, naturalPos: number, source: number): RowGlyphRequest<string> => ({
  id: `c${source}`,
  kind: "chord",
  text,
  width,
  naturalPos,
  sourceStart: source,
  sourceEnd: source,
});

// [E]m[F#m]i[Em/G]nd[E/G#]en: the chords are much wider than the letters below them.
const minden = [
  chord("E", 14, 0, 0),
  lyric("m", 15, 0, 0),
  chord("F#m", 34, 15, 1),
  lyric("i", 5, 15, 1),
  chord("Em/G", 46, 20, 2),
  lyric("n", 10, 20, 2),
  lyric("d", 10, 30, 3),
  chord("E/G#", 46, 40, 4),
  lyric("e", 10, 40, 4),
  lyric("n", 10, 50, 5),
];

// A strong stretch preference: the chords should end up (near) their letters.
const layout = () => layoutRow(minden, { left: 0, overlayRevMoveCost: 5, overlayFwdMoveCost: 10, stretchWeight: wordStretchWeight(80) });
const pos = (id: string) => layout().items.find((item) => item.id === id)!.pos;

test("wide chords stretch a word after its vowels instead of leaving the row", () => {
  const items = layout().items;
  for (const item of items) assert.ok(item.pos >= 0, `${item.text} left the row at ${item.pos}`);
  assert.equal(pos("c0"), pos("l0"));
  // Every chord keeps its letter under it, or stays close when it cannot.
  for (const [chordId, letterId] of [
    ["c1", "l1"],
    ["c2", "l2"],
    ["c4", "l4"],
  ]) {
    const chordItem = items.find((item) => item.id === chordId)!;
    const covered = pos(letterId) >= chordItem.pos - 1e-6 && pos(letterId) <= chordItem.pos + chordItem.width;
    assert.ok(covered || Math.abs(chordItem.pos - pos(letterId)) < 5, `${chordItem.text} at ${chordItem.pos}, its letter at ${pos(letterId)}`);
  }
  // The word opens after "i", never after a consonant, and not after "e"
  // either: no chord follows there, so a gap would spare nothing.
  assert.ok(pos("l2") > pos("l1") + 5);
  assert.equal(pos("l3"), pos("l2") + 10);
  assert.equal(pos("l4"), pos("l3") + 10);
  assert.equal(pos("l5"), pos("l4") + 10);
});

test("stretched chords never overlap each other", () => {
  const chords = layout()
    .items.filter((item) => item.kind === "chord")
    .sort((a, b) => a.pos - b.pos);
  for (let i = 1; i < chords.length; ++i)
    assert.ok(chords[i].pos >= chords[i - 1].pos + chords[i - 1].width - 1e-6, `${chords[i - 1].text} overlaps ${chords[i].text}`);
});

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

function songRows(text: string, wordStretch?: number, chordAlign?: number, textMeasurer = measurer, avoidWordOverhang?: boolean, language?: string) {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, text);
  const display = {
    ...defaultDisplayProperties(),
    ...(wordStretch != null ? { wordStretch } : {}),
    ...(chordAlign != null ? { chordAlign } : {}),
    ...(avoidWordOverhang != null ? { avoidWordOverhang } : {}),
  };
  const plan = buildDisplayPlan({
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
    instructionsMode: "FULL",
    instructions: null,
    sequence: projectDisplaySequence({ document, readOnly: true, instructionsMode: "FULL", instructions: null }),
    language,
  });
  const layout = layoutSong(plan, textMeasurer, { tagWidths: new Map(), overlayRevMoveCost: 5, overlayFwdMoveCost: 10 });
  return layout.occurrences.flatMap((occurrence) => occurrence.rows ?? []);
}

/** Lyric text with its displayed gaps: a hyphen (and its inserted letters) where one is drawn, "_" for a bare gap. */
function displayedWord(row: ReturnType<typeof songRows>[number]) {
  let out = row.lyricRuns[0]?.text ?? "";
  for (let i = 1; i < row.lyricRuns.length; ++i) {
    const prev = row.lyricRuns[i - 1];
    const run = row.lyricRuns[i];
    const gapStart = prev.x + prev.width;
    if (run.x - gapStart > 1e-6) {
      const hyphen = row.hyphens.find((candidate) => Math.abs(candidate.x - gapStart) < 1e-6);
      out += hyphen ? `${hyphen.insert?.text ?? ""}-` : "_";
    }
    out += run.text;
  }
  return out;
}

test("with a syllabifier for the song's language, a word opens only at its syllable breaks", () => {
  // Without one (no language), "minden" opens after its vowel: "mi-nden".
  assert.equal(displayedWord(songRows("[E]m[F#m]i[Em/G]nd[E/G#]en", 80)[0]), "mi-nden");
  assert.equal(displayedWord(songRows("[E]m[F#m]i[Em/G]nd[E/G#]en", 80, undefined, measurer, undefined, "hu")[0]), "min-den");
  // A language that has no syllabifier keeps the vowel rule.
  assert.equal(displayedWord(songRows("[E]m[F#m]i[Em/G]nd[E/G#]en", 80, undefined, measurer, undefined, "xx")[0]), "mi-nden");
});

test("a split long digraph shows its doubled letter before the hyphen", () => {
  const [row] = songRows("[Cmaj7]as[Dsus4]szony", 100, undefined, measurer, undefined, "hu");
  assert.equal(displayedWord(row), "asz-szony");
  const hyphen = row.hyphens[0];
  assert.ok(hyphen.insert && hyphen.width >= hyphen.insert.width + HYPHEN_MIN_GAP * 10);
  // Display only: the lyric text and its caret stops are the source's.
  assert.equal(row.lyricRuns.map((run) => run.text).join(""), "asszony");
  assert.equal(row.caretStops.length, 8);
});

test("a split long digraph never shows a hyphen without its doubled letter", () => {
  for (let stretch = 0; stretch <= 100; stretch += 5) {
    const shown = displayedWord(songRows("[Cmaj7]as[Dsus4]szony", stretch, undefined, measurer, undefined, "hu")[0]);
    assert.doesNotMatch(shown, /as-/, `stretch ${stretch}: ${shown}`);
  }
});

test("letters outside ASCII belong to their word: the syllabifier sees it whole", () => {
  // "ł" does not decompose to a Latin letter; "małe" must reach the patterns in one piece.
  setHyphenationPatterns("pl", parseLiangPatterns("a1ł"));
  try {
    assert.equal(displayedWord(songRows("[Cmaj7]ma[Dsus4]łe", 100, undefined, measurer, undefined, "pl")[0]), "ma-łe");
  } finally {
    setHyphenationPatterns("pl", null);
  }
});

test("a gap opened inside a word carries a display-only hyphen", () => {
  const [row] = songRows("[E]m[F#m]i[Em/G]nd[E/G#]en");
  assert.ok(row.hyphens.length > 0, "the stretched word has no hyphen");
  for (const hyphen of row.hyphens) {
    assert.ok(hyphen.width >= HYPHEN_MIN_GAP * 10);
    // The hyphen sits exactly in a gap between two letters of the word.
    const before = row.lyricRuns.find((run) => Math.abs(run.x + run.width - hyphen.x) < 1e-6);
    const after = row.lyricRuns.find((run) => Math.abs(run.x - (hyphen.x + hyphen.width)) < 1e-6);
    assert.ok(before && /[aeiou]/.test(before.text), "a hyphen follows a vowel");
    assert.ok(after && /\p{L}/u.test(after.text));
  }
  // Lyric text and caret stops are unchanged: the hyphen is no source text.
  assert.equal(row.lyricRuns.map((run) => run.text).join(""), "minden");
  assert.equal(row.caretStops.length, 7);
});

test("gaps between words and rows without chords get no hyphen", () => {
  assert.deepEqual(songRows("[Em/G]a [E/G#]b")[0].hyphens, []);
  assert.deepEqual(songRows("minden")[0].hyphens, []);
});

const lyricGaps = (row: ReturnType<typeof songRows>[number]) =>
  row.lyricRuns.slice(1).map((run, index) => run.x - (row.lyricRuns[index].x + row.lyricRuns[index].width));

test("a narrow syllable gap is distributed evenly and follows the rendered letters and caret", () => {
  const withHyphenWidth = (hyphenWidth: number): TextMeasurer => ({
    styleRevision: 0,
    measure: (requests) =>
      requests.map((request) => ({
        id: request.id,
        size: {
          width: request.text === "-" ? hyphenWidth : request.role === "lyric" ? 10 : 27,
          height: 10,
        },
      })),
  });
  const text = "[C]min[D]den utána";
  const [row] = songRows(text, 100, undefined, withHyphenWidth(10), undefined, "hu");
  const [withHyphen] = songRows(text, 100, undefined, withHyphenWidth(0.1), undefined, "hu");
  assert.equal(withHyphen.hyphens.length, 1);
  assert.deepEqual(row.hyphens, []);
  const gaps = lyricGaps(row).slice(0, 5);
  assert.ok(gaps[0] > 0 && gaps[0] < 0.5, `expected a subpixel letter gap, got ${gaps[0]}`);
  for (const gap of gaps) assert.ok(Math.abs(gap - withHyphen.hyphens[0].width / 5) < 1e-6);
  assert.deepEqual(row.chords, withHyphen.chords);
  assert.equal(row.width, withHyphen.width);
  assert.deepEqual(row.lyricRuns.slice(6), withHyphen.lyricRuns.slice(6));
  assert.deepEqual(
    coalesceLyricRuns(row.lyricRuns.slice(0, 6), null).map((run) => run.x),
    row.lyricRuns.slice(0, 6).map((run) => run.x)
  );
  assert.deepEqual(
    row.caretStops.slice(0, -1),
    row.lyricRuns.map((run) => ({ pos: run.x, sourceOffset: run.sourceStart }))
  );
});

test("successive narrow gaps spread across three syllables up to the next visible hyphen", () => {
  const chordWidths = new Map([
    ["C", 27],
    ["D", 17],
    ["E", 49],
  ]);
  const mixedGaps: TextMeasurer = {
    styleRevision: 0,
    measure: (requests) =>
      requests.map((request) => ({
        id: request.id,
        size: { width: request.role === "lyric" ? 10 : (chordWidths.get(request.text) ?? 10), height: 10 },
      })),
  };
  const [row] = songRows("[C]ter[D]mé[E]sze[F]tes", 100, undefined, mixedGaps, undefined, "hu");
  assert.equal(row.hyphens.length, 1);
  const gaps = lyricGaps(row);
  for (const gap of gaps.slice(0, 7)) assert.ok(Math.abs(gap - gaps[0]) < 1e-6 && gap > 0);
  const beforeHyphen = row.lyricRuns[7];
  assert.equal(row.hyphens[0].x, beforeHyphen.x + beforeHyphen.width);
  assert.equal(row.hyphens[0].width, gaps[7]);
  assert.deepEqual(gaps.slice(8), [0, 0]);
});

test("the word stretch preference: never keeps words whole and moves the chords", () => {
  const [row] = songRows("[E]m[F#m]i[Em/G]nd[E/G#]en", 0);
  assert.deepEqual(lyricGaps(row), [0, 0, 0, 0, 0]);
  assert.deepEqual(row.hyphens, []);
  const chords = [...row.chords].sort((a, b) => a.x - b.x);
  for (let i = 1; i < chords.length; ++i) assert.ok(chords[i].x >= chords[i - 1].x + chords[i - 1].occupiedWidth - 1e-6);
});

test("the word stretch preference: more preference never opens less gap", () => {
  const total = (stretch: number) => lyricGaps(songRows("[E]m[F#m]i[Em/G]nd[E/G#]en", stretch)[0]).reduce((sum, gap) => sum + gap, 0);
  const totals = [0, 10, 25, 50, 75, 100].map(total);
  for (let i = 1; i < totals.length; ++i) assert.ok(totals[i] >= totals[i - 1] - 1e-6, `stretch totals ${totals.join(", ")}`);
  assert.equal(totals[0], 0);
  assert.ok(totals[totals.length - 1] > 0);
});

const wordStarts = (row: ReturnType<typeof songRows>[number]) =>
  row.lyricRuns.filter((run, index) => run.text !== " " && (index === 0 || row.lyricRuns[index - 1].text === " ")).map((run) => run.x);

test("space opens between words rather than a chord reaching over the next word", () => {
  const row = songRows("[Gmaj7]a [Dsus4]b [Em7]c", undefined, undefined, measurer, true)[0];
  const starts = wordStarts(row);
  const chords = [...row.chords].sort((a, b) => a.x - b.x);
  chords.forEach((chord, index) => {
    assert.equal(chord.x, starts[index], `${index}. chord left its letter`);
    if (index + 1 < starts.length) assert.ok(chord.x + chord.occupiedWidth <= starts[index + 1] + 1e-6);
  });
});

test("switched off, a chord may reach over the next word and the words keep their spacing", () => {
  // Gmaj7 (55 px) is wider than "ab " (25 px).
  const on = songRows("[Gmaj7]ab cd", undefined, undefined, measurer, true)[0];
  const off = songRows("[Gmaj7]ab cd", undefined, undefined, measurer, false)[0];
  assert.ok(wordStarts(on)[1] >= on.chords[0].x + on.chords[0].occupiedWidth - 1e-6);
  assert.equal(wordStarts(off)[1], 30);
  assert.equal(off.chords[0].x, 0);
});

test("a colliding chord moves left while its letter stays under it, rather than leaving its letter", () => {
  // No vowel to stretch at: only the chords can move. Gmaj7 has 10 px room on its left.
  const row = songRows("x[Gmaj7]x[Dsus4]y", 0)[0];
  const [first, second] = [...row.chords].sort((a, b) => a.x - b.x);
  assert.equal(first.x, 0);
  assert.equal(second.x, first.occupiedWidth);
});

test("the word stretch preference changes the stretch gradually, not all at once", () => {
  const widths = [10, 20, 30, 40, 50, 60, 70, 80, 90].map((stretch) => {
    const row = songRows("[Bm]chords are [G]vi[A7sus4]si[D/F#]ble", stretch)[0];
    const last = row.lyricRuns[row.lyricRuns.length - 1];
    return Math.round(last.x + last.width);
  });
  assert.ok(new Set(widths).size >= 6, `stretched widths ${widths.join(", ")}`);
  for (let i = 1; i < widths.length; ++i) assert.ok(widths[i] >= widths[i - 1]);
});

test("without stretching, a chord may move before the start of its word", () => {
  const row = songRows("Ál[Gmaj7]dott [C#m7b5]le[F#7sus4]gyen", 0)[0];
  const legyen = wordStarts(row)[1];
  const chord = [...row.chords].sort((a, b) => a.x - b.x)[1];
  assert.ok(chord.x < legyen, `C#m7b5 at ${chord.x}, legyen at ${legyen}`);
});

test("the chord alignment moves a chord from the letter's left edge to its first character centred above the letter", () => {
  // Chord characters are narrower (6 px) than lyric letters (10 px).
  const narrowChords: TextMeasurer = {
    styleRevision: 0,
    measure: (requests) =>
      requests.map((request) => ({ id: request.id, size: { width: request.text.length * (request.role === "lyric" ? 10 : 6), height: 10 } })),
  };
  const border = defaultDisplayProperties().chordBorder;
  const chordX = (align: number) => songRows("x[G]amen", 100, align, narrowChords)[0].chords[0].x;
  const letterX = songRows("x[G]amen", 100, 0, narrowChords)[0].lyricRuns[1].x;
  assert.equal(chordX(0), letterX);
  assert.ok(Math.abs(chordX(100) + border + 3 - (letterX + 5)) < 1e-6, `chord at ${chordX(100)}, letter at ${letterX}`);
  assert.ok(Math.abs(chordX(50) - (chordX(0) + chordX(100)) / 2) < 1e-6);
});
