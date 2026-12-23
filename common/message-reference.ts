/**
 * The Bible references of a message (pure). A passage put into a message marks each verse's text with
 * where it comes from (`MessageMarks.verse`), and the paragraph of its reference knows the whole
 * passage (`MessageParagraphStyle.reference`). So the reference can be left out, or name only the
 * verses of the part on show, whether or not the verse numbers are shown. It also knows the words as
 * they were taken over: a passage that has been reworded is no quotation any more, and its reference
 * says so (`followReferences`).
 */

import {
  messageMarksAt,
  paragraphText,
  plainMessage,
  replaceInMessage,
  type MessageDocument,
  type MessageParagraph,
  type MessageReference,
  type VersePosition,
  type VerseRange,
} from "./message-document";

/** whole = the reference of the passage, part = of the verses on show, off = none but the required ones. */
export const MESSAGE_REFERENCES = ["whole", "part", "off"] as const;
export type MessageReferenceMode = (typeof MESSAGE_REFERENCES)[number];

const before = (a: VersePosition, b: VersePosition) => a.chapter < b.chapter || (a.chapter === b.chapter && a.verse < b.verse);
const same = (a: VersePosition, b: VersePosition) => a.chapter === b.chapter && a.verse === b.verse;

/** "3,16–18.21" (the English way with a colon and commas). */
export function formatVerseRanges(ranges: readonly VerseRange[], english: boolean): string {
  const [chapterMark, listMark] = english ? [":", ","] : [",", "."];
  let chapter = 0;
  return ranges
    .map(({ from, to }) => {
      const start = from.chapter === chapter ? `${from.verse}` : `${from.chapter}${chapterMark}${from.verse}`;
      chapter = to.chapter;
      if (from.chapter === to.chapter) return from.verse === to.verse ? start : `${start}–${to.verse}`;
      return `${start}–${to.chapter}${chapterMark}${to.verse}`;
    })
    .join(listMark);
}

/** The mark of a verse's text. */
export function verseMark(source: string, { chapter, verse }: VersePosition): string {
  return `${source}/${chapter}/${verse}`;
}

function readVerseMark(mark: string): { source: string; position: VersePosition } | null {
  const match = /^(.*)\/(\d+)\/(\d+)$/s.exec(mark);
  return match && { source: match[1], position: { chapter: Number(match[2]), verse: Number(match[3]) } };
}

/** The reference of the paragraph; none once its text has been rewritten to something else. */
export function referenceOf(paragraph: MessageParagraph): MessageReference | undefined {
  const { reference } = paragraph;
  return reference && paragraphText(paragraph).includes(reference.shown ?? reference.text) ? reference : undefined;
}

export function hasReference(document: MessageDocument): boolean {
  return document.paragraphs.some((paragraph) => !!referenceOf(paragraph));
}

function canLeaveOut(paragraph: MessageParagraph): boolean {
  const reference = referenceOf(paragraph);
  return !!reference && !reference.required;
}

/** The choices the message leaves; a reference its text's licence asks for cannot be turned off. */
export function referenceModes(document: MessageDocument): readonly MessageReferenceMode[] {
  if (!hasReference(document)) return [];
  return document.paragraphs.some(canLeaveOut) ? MESSAGE_REFERENCES : MESSAGE_REFERENCES.filter((mode) => mode !== "off");
}

/** The document without the references that may be left out. */
export function withoutReferences(document: MessageDocument): MessageDocument {
  if (!document.paragraphs.some(canLeaveOut)) return document;
  const paragraphs = document.paragraphs.filter((paragraph) => !canLeaveOut(paragraph));
  return { version: 1, paragraphs: paragraphs.length > 0 ? paragraphs : [{ runs: [] }] };
}

/** The verses in the document, by the passage's source. */
export function versesOf(document: MessageDocument): Map<string, VersePosition[]> {
  const verses = new Map<string, VersePosition[]>();
  for (const { runs } of document.paragraphs) {
    for (const { verse, text } of runs) {
      const read = verse && text.trim() ? readVerseMark(verse) : null;
      if (!read) continue;
      const list = verses.get(read.source);
      if (list) list.push(read.position);
      else verses.set(read.source, [read.position]);
    }
  }
  return verses;
}

/** What counts of a verse: its words, not their case, punctuation, blanks or formatting. */
export function verseWords(text: string): string {
  return (
    text
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).join(" ");
}

/** The words of a verse's text without its number, which may have lost its look. */
function withoutNumber(mark: string, text: string): string {
  const [, chapter, verse] = /(\d+)\/(\d+)$/.exec(mark) ?? [];
  return verseWords(text.replace(new RegExp(`^\\s*(?:${chapter}[:,])?${verse}(?!\\d)`), ""));
}

/** Shorter words are in any text, they do not tell that it comes from the verse. */
const TELLING_WORD_LENGTH = 4;

/** altered = no longer (a piece of) the verse, gone = nothing of the verse is left. */
export type VerseChange = "altered" | "gone";

/**
 * The verses, by their marks, whose words are not those of the passage any more. Leaving out the
 * beginning or the end of a verse is still a quotation; a word changed, added or left out inside is
 * not. Words of one's own on the line of a verse belong to it, on another line they do not, unless
 * they stand in the middle of the verse.
 */
export function verseChanges(document: MessageDocument): Map<string, VerseChange> {
  const originals = new Map<string, string>();
  for (const { reference } of document.paragraphs) {
    for (const [position, words] of Object.entries(reference?.originals ?? {})) originals.set(`${reference!.source}/${position}`, words);
  }
  const changes = new Map<string, VerseChange>();
  if (originals.size === 0) return changes;

  /** A verse's text without a break by another verse. */
  const pieces: { mark: string; text: string; broken: boolean }[] = [];
  let ownWords = false;
  for (const { runs, reference } of document.paragraphs) {
    if (reference) continue;
    const onLine = new Set<string>();
    let ownOnLine = false;
    const line = (mark: string) => runs.reduce((text, run) => (run.verse === mark ? text + run.text : text), "");
    for (const { verse, text } of runs) {
      const last = pieces[pieces.length - 1] as (typeof pieces)[number] | undefined;
      if (verse && originals.has(verse)) {
        // The verse may stand there again, on the next line
        const words = onLine.has(verse) ? "" : withoutNumber(verse, line(verse));
        const again = !!words && `${originals.get(verse)} `.startsWith(`${words} `);
        onLine.add(verse);
        if (last?.mark === verse && !again) {
          last.text += text;
          last.broken ||= ownWords;
        } else pieces.push({ mark: verse, text, broken: false });
        ownWords = false;
      } else if (verseWords(text)) ownWords = ownOnLine = true;
    }
    if (ownOnLine) for (const mark of onLine) changes.set(mark, "altered");
    // A line break parts words
    if (pieces.length > 0) pieces[pieces.length - 1].text += "\n";
  }

  const left = new Set<string>();
  for (const { mark, text, broken } of pieces) {
    const original = ` ${originals.get(mark)} `;
    const words = withoutNumber(mark, text);
    if (!words) continue;
    const quoted = original.includes(` ${words} `) || original.includes(` ${verseWords(text)} `);
    // Text of one's own typed in the place of the verse is not the verse
    if (!quoted && !words.split(" ").some((word) => word.length >= TELLING_WORD_LENGTH && original.includes(` ${word} `))) continue;
    left.add(mark);
    if (broken || !quoted) changes.set(mark, "altered");
  }
  for (const mark of originals.keys()) if (!left.has(mark)) changes.set(mark, "gone");
  return changes;
}

/** The parts of the range these verses fill; a verse of the passage left out parts it. */
function shownRanges({ ranges, originals }: MessageReference, shown: readonly VersePosition[]): VerseRange[] {
  return ranges.flatMap((range): VerseRange[] => {
    const inRange = (position: VersePosition) => !before(position, range.from) && !before(range.to, position);
    const inside = shown.filter(inRange).sort((a, b) => (before(a, b) ? -1 : 1));
    if (inside.length === 0) return [];
    const all = Object.keys(originals ?? {})
      .map((key): VersePosition => {
        const [chapter, verse] = key.split("/").map(Number);
        return { chapter, verse };
      })
      .filter(inRange);
    if (all.length === 0) return [{ from: inside[0], to: inside[inside.length - 1] }];
    const result: VerseRange[] = [];
    let open = false;
    all.forEach((position, index) => {
      const present = inside.some((item) => same(item, position));
      if (present) {
        // Verses joined to the last one have no words of their own
        const to = index === all.length - 1 ? range.to : position;
        const from = open ? result.pop()!.from : index === 0 ? range.from : position;
        result.push({ from, to });
      }
      open = present;
    });
    return result;
  });
}

/**
 * The paragraph with the reference of only these verses; null when none of them belongs to its
 * passage. Any other paragraph stays as it is.
 */
export function referenceForVerses(
  paragraph: MessageParagraph,
  verses: ReadonlyMap<string, readonly VersePosition[]>,
  changes: ReadonlyMap<string, VerseChange> = new Map()
): MessageParagraph | null {
  const reference = referenceOf(paragraph);
  if (!reference) return paragraph;
  const change = (position: VersePosition) => changes.get(verseMark(reference.source, position));
  const shown = (verses.get(reference.source) ?? []).filter((position) => change(position) !== "gone");
  const ranges = shownRanges(reference, shown);
  if (ranges.length === 0) return null;
  const whole =
    ranges.length === reference.ranges.length &&
    ranges.every(({ from, to }, index) => same(from, reference.ranges[index].from) && same(to, reference.ranges[index].to));
  const quoted = whole ? reference.text : `${reference.book} ${formatVerseRanges(ranges, !!reference.english)}`;
  const altered = shown.some(
    (position) => change(position) === "altered" && ranges.some(({ from, to }) => !before(position, from) && !before(to, position))
  );
  const text = altered ? (reference.adapted ?? "cf. {}").replace("{}", quoted) : quoted;
  const written = reference.shown ?? reference.text;
  if (text === written) return paragraph;
  const document: MessageDocument = { version: 1, paragraphs: [paragraph] };
  const start = paragraphText(paragraph).indexOf(written);
  const end = start + written.length;
  const [renamed] = replaceInMessage(document, start, end, plainMessage(text, messageMarksAt(document, start, end))).paragraphs;
  const { shown: _, ...rest } = reference;
  return { ...renamed, reference: text === rest.text ? rest : { ...rest, shown: text } };
}

/**
 * Brings the references in step with the text after an edit: they name the verses left, say when a
 * passage has been reworded, and go with its last word. `lost` holds the ones that went, which come
 * back when their verses do (cut and pasted elsewhere) without a reference of their own.
 */
export function followReferences(
  document: MessageDocument,
  lost: readonly MessageParagraph[]
): { document: MessageDocument; lost: MessageParagraph[] } {
  const tracked = (paragraph: MessageParagraph) => !!referenceOf(paragraph)?.originals;
  if (lost.length === 0 && !document.paragraphs.some(tracked)) return { document, lost: [] };
  const sameReference = (a: MessageParagraph, b: MessageParagraph) =>
    a.reference?.source === b.reference?.source && a.reference?.text === b.reference?.text;
  const marks = ({ reference }: MessageParagraph) => Object.keys(reference?.originals ?? {}).map((position) => `${reference!.source}/${position}`);
  const named = new Set(document.paragraphs.filter(tracked).flatMap(marks));
  const present = new Set(document.paragraphs.flatMap(({ runs }) => runs.map(({ verse }) => verse)));
  const waiting: MessageParagraph[] = [];
  const gone: MessageParagraph[] = [];
  for (const item of lost) {
    if (document.paragraphs.some((paragraph) => sameReference(paragraph, item))) continue;
    (marks(item).some((mark) => present.has(mark) && !named.has(mark)) ? waiting : gone).push(item);
  }
  const all: MessageDocument = { version: 1, paragraphs: [...document.paragraphs, ...waiting] };
  const verses = versesOf(all);
  const changes = verseChanges(all);
  const paragraphs = all.paragraphs.flatMap((paragraph) => {
    const next = tracked(paragraph) ? referenceForVerses(paragraph, verses, changes) : paragraph;
    if (!next) gone.push(paragraph);
    return next ?? [];
  });
  const unchanged = paragraphs.length === document.paragraphs.length && paragraphs.every((item, index) => item === document.paragraphs[index]);
  return { document: unchanged ? document : { version: 1, paragraphs: paragraphs.length > 0 ? paragraphs : [{ runs: [] }] }, lost: gone };
}
