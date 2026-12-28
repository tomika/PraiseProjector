import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clickVerse,
  formatBibleReference,
  parseBibleReference,
  passageMessage,
  hasPassage,
  passageVerses,
  searchBible,
  searchMatches,
  type BibleText,
} from "../bible";
import { messageText, parseMessageDocument } from "../message-document";
import { withoutReferences } from "../message-reference";

const verses = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => `${prefix}${index + 1}.`);
const bible: BibleText = {
  id: "t",
  abbreviation: "TESZT",
  title: "Teszt",
  language: "hu",
  rightToLeft: false,
  books: [
    { number: 220, short: "Jób", long: "Jób könyve", chapters: [verses(3, "j")] },
    {
      number: 500,
      short: "Ján",
      long: "János evangéliuma",
      chapters: [verses(5, "a"), verses(4, "b"), ["Mert úgy szerette Isten", "e világot", "", "Örök élete legyen"]],
    },
    { number: 530, short: "1Kor", long: "I. Korinthus", chapters: [verses(9, "k"), verses(9, "l")] },
    { number: 690, short: "1Ján", long: "János I. levele", chapters: [verses(6, "Isten szeret ")] },
    { number: 720, short: "Júd", long: "Júdás levele", chapters: [verses(25, "d")] },
  ],
};
const english: BibleText = { ...bible, language: "en" };
const read = (text: string, source = bible) => {
  const passage = parseBibleReference(source.books, text);
  return passage && formatBibleReference(source, passage);
};

test("typed references are understood in the usual ways", () => {
  const cases: [string, string | null][] = [
    ["Jn 3,1", "Ján 3,1"],
    ["jános 2,2-3", "Ján 2,2–3"],
    ["Ján. 2, 2 – 3 . 4", "Ján 2,2–3.4"],
    ["John 2:2-3,4", "Ján 2,2–3.4"],
    ["Jn 2,3-3,2", "Ján 2,3–3,2"],
    ["Jn 1,5.2,1", "Ján 1,5.2,1"],
    ["Jn 2", "Ján 2"],
    ["Jn 1-2", "Ján 1–2"],
    ["1 kor 2,3", "1Kor 2,3"],
    ["1.Kor. 2,3", "1Kor 2,3"],
    ["I. Korinthus 2,3", "1Kor 2,3"],
    ["I János 1,2", "1Ján 1,2"],
    ["Júdás 3", "Júd 1,3"],
    ["Júd 3-5", "Júd 1,3–5"],
    ["Jn 2,3-99", "Ján 2,3–4"],
    ["Jn 2,", "Ján 2"],
    ["Jn 9,1", null],
    ["Jn 2,9", null],
    ["Jn 0", null],
    ["Mt 5,3", null],
    ["szeretet", null],
    ["3,16", null],
    ["", null],
  ];
  for (const [typed, expected] of cases) assert.equal(read(typed), expected, typed);
  assert.equal(read("John 2:2-3,4", english), "Ján 2:2–3,4");
  assert.deepEqual(parseBibleReference(bible.books, "Jób"), { book: 220, ranges: [] });
});

test("a passage lists its verses across chapters, without the empty ones", () => {
  const passage = parseBibleReference(bible.books, "Jn 2,4-3,4")!;
  assert.deepEqual(
    passageVerses(bible, passage).map(({ chapter, verse }) => `${chapter},${verse}`),
    ["2,4", "3,1", "3,2", "3,4"]
  );
});

test("a passage of another device has to exist in the book, and only once", () => {
  const has = (from: [number, number], to: [number, number], times = 1) =>
    hasPassage(bible, {
      book: 500,
      ranges: Array.from({ length: times }, () => ({ from: { chapter: from[0], verse: from[1] }, to: { chapter: to[0], verse: to[1] } })),
    });
  assert.equal(has([2, 4], [3, 4]), true);
  assert.equal(has([3, 1], [1e15, 1]), false);
  assert.equal(has([3, 1], [3, 1e15]), false);
  assert.equal(has([3, 2], [3, 1]), false);
  assert.equal(has([0, 1], [3, 1]), false);
  assert.equal(has([1, 1], [3, 4], 200), false);
  assert.equal(hasPassage(bible, { book: 999, ranges: [] }), false);
  for (const typed of ["Jn 2,4-3,2", "Jn 3", "Jn 3,1.3"]) assert.equal(hasPassage(bible, parseBibleReference(bible.books, typed)!), true, typed);
});

test("a passage becomes a message with verse numbers and its reference", () => {
  const options = { verseNumbers: true, verseLines: false };
  const long = passageMessage(bible, parseBibleReference(bible.books, "Jn 2,4-3,2")!, options);
  assert.equal(messageText(long), "4b4. 3,1Mert úgy szerette Isten 2e világot\nJán 2,4–3,2 (TESZT)");
  assert.equal(long.paragraphs[1].repeat, true);
  assert.deepEqual(parseMessageDocument(JSON.parse(JSON.stringify(long))), long);
  const single = passageMessage(bible, parseBibleReference(bible.books, "Jn 3,1")!, options);
  assert.equal(messageText(withoutReferences(single)), "Mert úgy szerette Isten");
  const lines = passageMessage(bible, parseBibleReference(bible.books, "Jn 3,1-2")!, { verseNumbers: false, verseLines: true });
  assert.equal(messageText(withoutReferences(lines)), "Mert úgy szerette Isten\ne világot");
});

test("the search ignores accents, matches beginnings of words, and puts the exact phrase first", () => {
  const found = (query: string, limit?: number) =>
    searchBible(bible, query, limit).hits.map(({ book, chapter, verse }) => `${book.short} ${chapter},${verse}`);
  assert.deepEqual(found("OROK elet"), ["Ján 3,4"]);
  assert.deepEqual(found("ilágot"), []);
  assert.deepEqual(found("isten szer", 2), ["1Ján 1,1", "1Ján 1,2"]);
  assert.equal(searchBible(bible, "isten szer", 2).total, 7);
  assert.deepEqual(found("is"), []);
});

test("clicked verses make a range, or are added one by one", () => {
  const book = bible.books[1];
  const at = (chapter: number, verse: number) => ({ chapter, verse });
  const shown = (ranges: ReturnType<typeof clickVerse>) => formatBibleReference(bible, { book: 500, ranges });
  const one = clickVerse(book, [], at(1, 3), false);
  assert.equal(shown(one), "Ján 1,3");
  assert.deepEqual(clickVerse(book, one, at(1, 3), false), []);
  assert.equal(shown(clickVerse(book, one, at(1, 1), false)), "Ján 1,1–3");
  const range = clickVerse(book, one, at(2, 2), false);
  assert.equal(shown(range), "Ján 1,3–2,2");
  assert.equal(shown(clickVerse(book, range, at(1, 1), false)), "Ján 1,1");
  assert.equal(shown(clickVerse(book, range, at(1, 5), true)), "Ján 1,3–4.2,1–2");
  assert.equal(shown(clickVerse(book, range, at(1, 1), true)), "Ján 1,1.3–2,2");
  assert.deepEqual(clickVerse(book, one, at(1, 3), true), []);
});

test("the words found are located in the original text", () => {
  const text = "Örök élete legyen, örökké";
  assert.deepEqual(
    searchMatches(text, "orok él").map(([from, to]) => text.slice(from, to)),
    ["Örök", "él", "örök"]
  );
  assert.deepEqual(searchMatches(text, " - "), []);
});
