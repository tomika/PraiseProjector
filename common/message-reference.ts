/**
 * The Bible references of a message (pure). A passage put into a message marks each verse's text with
 * where it comes from (`MessageMarks.verse`), and the paragraph of its reference knows the whole
 * passage (`MessageParagraphStyle.reference`). So the reference can be left out, or name only the
 * verses of the part on show, whether or not the verse numbers are shown.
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

/** whole = the reference of the passage, part = of the verses on show, off = none. */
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
  return paragraph.reference && paragraphText(paragraph).includes(paragraph.reference.text) ? paragraph.reference : undefined;
}

export function hasReference(document: MessageDocument): boolean {
  return document.paragraphs.some((paragraph) => !!referenceOf(paragraph));
}

export function withoutReferences(document: MessageDocument): MessageDocument {
  if (!hasReference(document)) return document;
  const paragraphs = document.paragraphs.filter((paragraph) => !referenceOf(paragraph));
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

/**
 * The paragraph with the reference of only these verses; null when none of them belongs to its
 * passage. Any other paragraph stays as it is.
 */
export function referenceForVerses(paragraph: MessageParagraph, verses: ReadonlyMap<string, readonly VersePosition[]>): MessageParagraph | null {
  const reference = referenceOf(paragraph);
  if (!reference) return paragraph;
  const shown = verses.get(reference.source) ?? [];
  let whole = true;
  const ranges = reference.ranges.flatMap(({ from, to }): VerseRange[] => {
    const inside = shown.filter((position) => !before(position, from) && !before(to, position));
    if (inside.length === 0) {
      whole = false;
      return [];
    }
    const first = inside.reduce((a, b) => (before(b, a) ? b : a));
    const last = inside.reduce((a, b) => (before(a, b) ? b : a));
    whole &&= same(first, from) && same(last, to);
    return [{ from: first, to: last }];
  });
  if (ranges.length === 0) return null;
  if (whole) return paragraph;
  const document: MessageDocument = { version: 1, paragraphs: [paragraph] };
  const start = paragraphText(paragraph).indexOf(reference.text);
  const end = start + reference.text.length;
  const text = `${reference.book} ${formatVerseRanges(ranges, !!reference.english)}`;
  return replaceInMessage(document, start, end, plainMessage(text, messageMarksAt(document, start, end))).paragraphs[0];
}
