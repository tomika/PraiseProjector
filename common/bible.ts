import { bibleBookNames } from "./bible-books";
import type { MessageDocument, MessageParagraph, MessageRun, VersePosition, VerseRange } from "./message-document";
import { formatVerseRanges, verseMark, verseWords } from "./message-reference";

export type { VersePosition, VerseRange };

/** A Bible text, references to it and passages of it (pure, no DOM or Node imports). */

export interface BibleInfo {
  readonly id: string;
  /** Short name shown with a reference, e.g. KAROLI. */
  readonly abbreviation: string;
  readonly title: string;
  /** Two-letter code, or "" when the module does not say. */
  readonly language: string;
  readonly rightToLeft: boolean;
  /** What the module says about its source and rights (plain text). */
  readonly rights?: string;
  /** Its licence asks for naming the source: the reference under a projected passage always shows. */
  readonly referenceRequired?: true;
}

export interface BibleBook {
  /** MyBible book number (`bible-books.ts`). */
  readonly number: number;
  readonly short: string;
  readonly long: string;
  /** chapters[chapter - 1][verse - 1]; "" where the translation has no text of its own. */
  readonly chapters: readonly (readonly string[])[];
}

export interface BibleText extends BibleInfo {
  readonly books: readonly BibleBook[];
}

/** From one verse to another, both included; it may reach into a later chapter. */
export interface BiblePassage {
  readonly book: number;
  readonly ranges: readonly VerseRange[];
}

/** Lower case, without accents: "Ő" and "o" match the same search text. */
export function bibleSearchKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function nameKey(text: string): string {
  return bibleSearchKey(text)
    .replace(/^\s*(i{1,3})(?=[.\s])/, (_, roman: string) => String(roman.length))
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** The book a typed name or abbreviation means: an exact one first, then the first book starting with it. */
export function findBibleBook(books: readonly BibleBook[], name: string): BibleBook | undefined {
  const query = nameKey(name);
  if (!query) return undefined;
  const keysOf = (entry: BibleBook) => {
    const known = bibleBookNames(entry.number);
    return [entry.short, entry.long, ...(known ? [...known.hu, ...known.en, ...known.aliases] : [])].map(nameKey);
  };
  const own = books.find((entry) => nameKey(entry.short) === query);
  if (own) return own;
  return (
    books.find((entry) => keysOf(entry).includes(query)) ??
    (query.replace(/\d/g, "").length >= 2 ? books.find((entry) => keysOf(entry).some((key) => key.startsWith(query))) : undefined)
  );
}

const lastVerse = (book: BibleBook, chapter: number) => book.chapters[chapter - 1]?.length ?? 0;

function wholeChapters(book: BibleBook, from: number, to: number): VerseRange {
  return { from: { chapter: from, verse: 1 }, to: { chapter: to, verse: lastVerse(book, to) } };
}

function before(a: VersePosition, b: VersePosition): boolean {
  return a.chapter < b.chapter || (a.chapter === b.chapter && a.verse < b.verse);
}

/**
 * Reads a typed reference: "Jn 3,16", "1 Kor 13,4-7.13", "Mt 5-7", "Jn 3,16-4,2", and the English
 * way "John 3:16-18,21". A name alone gives the book without ranges. Null when it is no reference,
 * or nothing of it exists in this Bible.
 */
export function parseBibleReference(books: readonly BibleBook[], input: string): BiblePassage | null {
  const match = /^\s*((?:\d\s*\.?\s*|i{1,3}[.\s]\s*)?\p{L}[\p{L}\s.]*?)\s*(\d[\d\s,.:;–—-]*)?$/iu.exec(input);
  if (!match) return null;
  const book = findBibleBook(books, match[1]);
  if (!book) return null;
  const numbers = (match[2] ?? "")
    .replace(/\s/g, "")
    .replace(/[–—]/g, "-")
    .replace(/[-,.:;]+$/, "");
  if (!numbers) return { book: book.number, ranges: [] };

  // A book of one chapter is usually quoted by the verse only
  const text = book.chapters.length === 1 && /^\d[\d.-]*$/.test(numbers) && Number(numbers) !== 1 ? `1,${numbers}` : numbers;
  const chaptersOnly = /^(\d+)(?:-(\d+))?$/.exec(text);
  if (chaptersOnly) {
    const from = Number(chaptersOnly[1]);
    const to = Math.min(Number(chaptersOnly[2] ?? from), book.chapters.length);
    return from >= 1 && from <= to ? { book: book.number, ranges: [wholeChapters(book, from, to)] } : null;
  }

  const colon = text.includes(":");
  const parts = text.split(colon ? /[,.;]/ : /[.;]/).filter(Boolean);
  const position = colon ? /^(?:(\d+):)?(\d+)$/ : /^(?:(\d+),)?(\d+)$/;
  const ranges: VerseRange[] = [];
  let chapter = 0;
  for (const part of parts) {
    const ends = part.split("-");
    if (ends.length > 2) return null;
    const read = ends.map((end): VersePosition | null => {
      const found = position.exec(end);
      if (!found) return null;
      if (found[1]) chapter = Number(found[1]);
      return chapter ? { chapter, verse: Number(found[2]) } : null;
    });
    const from = read[0];
    const to = read[read.length - 1];
    if (!from || !to) return null;
    const last = { chapter: Math.min(to.chapter, book.chapters.length), verse: to.verse };
    last.verse = Math.min(last.verse, lastVerse(book, last.chapter));
    if (from.verse < 1 || from.verse > lastVerse(book, from.chapter) || before(last, from)) continue;
    ranges.push({ from, to: last });
  }
  return ranges.length > 0 ? { book: book.number, ranges } : null;
}

export function inVerseRange({ from, to }: VerseRange, position: VersePosition): boolean {
  return !before(position, from) && !before(to, position);
}

function allVerses(book: BibleBook): VersePosition[] {
  return book.chapters.flatMap((verses, chapter) => verses.map((_, verse) => ({ chapter: chapter + 1, verse: verse + 1 })));
}

/** False for a passage from elsewhere that names verses the book lacks, or more of them than it has. */
export function hasPassage(bible: BibleText, { book: number, ranges }: BiblePassage): boolean {
  const book = bible.books.find((item) => item.number === number);
  if (!book) return false;
  const exists = ({ chapter, verse }: VersePosition) => verse >= 1 && verse <= lastVerse(book, chapter);
  if (!ranges.every(({ from, to }) => exists(from) && exists(to) && !before(to, from))) return false;
  // How many verses of the book stand up to this one
  const upTo = ({ chapter, verse }: VersePosition) => book.chapters.slice(0, chapter - 1).reduce((sum, { length }) => sum + length, verse);
  const count = ranges.reduce((sum, { from, to }) => sum + upTo(to) - upTo(from) + 1, 0);
  return count <= upTo({ chapter: book.chapters.length, verse: lastVerse(book, book.chapters.length) });
}

/** The ranges after a verse has been clicked: a second click makes a range, `single` adds or removes only that verse. */
export function clickVerse(book: BibleBook, ranges: readonly VerseRange[], clicked: VersePosition, single: boolean): VerseRange[] {
  const same = (a: VersePosition, b: VersePosition) => a.chapter === b.chapter && a.verse === b.verse;
  if (!single) {
    const start = ranges.length === 1 && same(ranges[0].from, ranges[0].to) ? ranges[0].from : null;
    if (!start) return [{ from: clicked, to: clicked }];
    if (same(start, clicked)) return [];
    return [before(clicked, start) ? { from: clicked, to: start } : { from: start, to: clicked }];
  }
  const result: VerseRange[] = [];
  let open = false;
  for (const position of allVerses(book)) {
    const chosen = ranges.some((range) => inVerseRange(range, position)) !== same(position, clicked);
    if (chosen && open) result[result.length - 1] = { from: result[result.length - 1].from, to: position };
    else if (chosen) result.push({ from: position, to: position });
    open = chosen;
  }
  return result;
}

/** "Jn 3,16–18.21" (the English way with a colon and commas). */
export function formatBibleReference(bible: BibleText, passage: BiblePassage): string {
  const book = bible.books.find(({ number }) => number === passage.book);
  if (!book) return "";
  const [{ from, to } = { from: undefined, to: undefined }] = passage.ranges;
  const whole = passage.ranges.length === 1 && from?.verse === 1 && to?.verse === lastVerse(book, to?.chapter ?? 0);
  const verses = !whole
    ? formatVerseRanges(passage.ranges, bible.language === "en")
    : from.chapter === to.chapter
      ? `${from.chapter}`
      : `${from.chapter}–${to.chapter}`;
  return `${book.short} ${verses}`.trim();
}

export interface BibleVerse extends VersePosition {
  readonly text: string;
}

export function passageVerses(bible: BibleText, passage: BiblePassage): BibleVerse[] {
  const book = bible.books.find(({ number }) => number === passage.book);
  const verses: BibleVerse[] = [];
  for (const { from, to } of book ? passage.ranges : []) {
    for (let chapter = from.chapter; chapter <= to.chapter; chapter++) {
      const texts = book!.chapters[chapter - 1] ?? [];
      const first = chapter === from.chapter ? from.verse : 1;
      const last = chapter === to.chapter ? to.verse : texts.length;
      // A verse without text of its own is contained in its neighbour
      for (let verse = first; verse <= last; verse++) if (texts[verse - 1]) verses.push({ chapter, verse, text: texts[verse - 1] });
    }
  }
  return verses;
}

export interface PassageOptions {
  verseNumbers: boolean;
  /** Every verse on a line of its own. */
  verseLines: boolean;
}

/** How a passage is referred to once its words have been changed, in the language of the Bible. */
const ADAPTED: Record<string, string> = { hu: "{} alapján", en: "based on {}", de: "nach {}", ro: "după {}", sk: "podľa {}" };

/**
 * The passage as a message, with its reference under it (whether and how that is shown is a setting).
 * A single verse carries no number, its reference says it.
 */
export function passageMessage(bible: BibleText, passage: BiblePassage, options: PassageOptions): MessageDocument {
  const verses = passageVerses(bible, passage);
  const source = `${bible.abbreviation}/${passage.book}`;
  const lines: MessageRun[][] = [[]];
  let chapter = verses[0]?.chapter;
  verses.forEach(({ chapter: at, verse, text }, index) => {
    if (index > 0) {
      if (options.verseLines) lines.push([]);
      else lines[lines.length - 1].push({ text: " " });
    }
    const line = lines[lines.length - 1];
    const mark = verseMark(source, { chapter: at, verse });
    if (options.verseNumbers && verses.length > 1) {
      line.push({ superscript: true, verse: mark, text: at === chapter ? `${verse}` : `${at}${bible.language === "en" ? ":" : ","}${verse}` });
    }
    chapter = at;
    line.push({ verse: mark, text });
  });
  const paragraphs: MessageParagraph[] = lines.map((runs) => ({ runs }));
  const book = bible.books.find(({ number }) => number === passage.book);
  if (book && verses.length > 0) {
    const text = formatBibleReference(bible, passage);
    const english = bible.language === "en" && { english: true as const };
    const required = bible.referenceRequired && { required: true as const };
    const originals = Object.fromEntries(verses.map(({ chapter: at, verse, text: words }) => [`${at}/${verse}`, verseWords(words)]));
    const adapted = ADAPTED[bible.language] ?? "cf. {}";
    paragraphs.push({
      repeat: true,
      reference: { text, book: book.short, source, ...english, ...required, ranges: [...passage.ranges], originals, adapted },
      runs: [{ italic: true, size: 0.6, text: `${text} (${bible.abbreviation})` }],
    });
  }
  return { version: 1, paragraphs };
}

export interface BibleSearchHit extends BibleVerse {
  readonly book: BibleBook;
}

const searchKeys = new WeakMap<BibleBook, string[][]>();

function keysOfBook(book: BibleBook): string[][] {
  let keys = searchKeys.get(book);
  if (!keys) {
    keys = book.chapters.map((verses) => verses.map(bibleSearchKey));
    searchKeys.set(book, keys);
  }
  return keys;
}

/** Verses holding every word of the text (as beginnings of words); those with the exact phrase come first. */
export function searchBible(bible: BibleText, query: string, limit = 200): { hits: BibleSearchHit[]; total: number } {
  const words = bibleSearchKey(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.join("").length < 3) return { hits: [], total: 0 };
  const patterns = words.map((word) => new RegExp(`(?<![\\p{L}\\p{N}])${word}`, "u"));
  const phrase = words.join(" ");
  const exact: BibleSearchHit[] = [];
  const others: BibleSearchHit[] = [];
  let total = 0;
  for (const book of bible.books) {
    keysOfBook(book).forEach((verses, c) =>
      verses.forEach((key, v) => {
        // The plain search is much faster and drops nearly every verse
        if (!words.every((word) => key.includes(word)) || !patterns.every((pattern) => pattern.test(key))) return;
        total++;
        const list = words.length > 1 && key.replace(/[^\p{L}\p{N}]+/gu, " ").includes(phrase) ? exact : others;
        if (list.length < limit) list.push({ book, chapter: c + 1, verse: v + 1, text: book.chapters[c][v] });
      })
    );
  }
  return { hits: [...exact, ...others].slice(0, limit), total };
}

/** Where the words of a search stand in a verse, for highlighting them. */
export function searchMatches(text: string, query: string): [from: number, to: number][] {
  const words = bibleSearchKey(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return [];
  // The key of a character may be longer or shorter than itself
  const origin: number[] = [];
  let key = "";
  for (let i = 0; i < text.length; i++) {
    const part = bibleSearchKey(text[i]);
    for (let j = 0; j < part.length; j++) origin.push(i);
    key += part;
  }
  origin.push(text.length);
  return [...key.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join("|")})`, "gu"))].map((match) => [
    origin[match.index],
    origin[match.index + match[0].length],
  ]);
}
