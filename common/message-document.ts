/**
 * The projected message as formatted text (pure, no DOM or Node imports).
 *
 * `Settings.message` stays the plain text of the message: older versions, the clients and MCP read
 * and write it. `Settings.messageDocument` carries the formatting next to it and counts only while
 * its text is that message (`formattedMessage`), so a message rewritten elsewhere is simply plain.
 *
 * Positions are offsets into the plain text, where a paragraph break is one character.
 */

import { isImageFingerprint, type PlannedPicture } from "./image-fingerprint";

export type MessageAlign = "left" | "center" | "right";

/** Formatting on top of the projection's own font settings. */
export type MessageMarks = {
  bold?: true;
  italic?: true;
  underline?: true;
  superscript?: true;
  /** #rrggbb */
  colour?: string;
  /** Multiple of the projection's font size; one of MESSAGE_SIZES, absent = 1. */
  size?: number;
  /** No look: the Bible verse the text belongs to (see message-reference.ts). */
  verse?: string;
  /** No look: the picture behind the text when it is projected (see message-pictures.ts). */
  picture?: PlannedPicture;
};

export type MessageRun = MessageMarks & { text: string };

/**
 * How a message is divided for the projection: whole = one picture, with a smaller font if need be;
 * auto = as much as fits with the font size set, like song lyrics; verse = every verse (paragraph) alone.
 */
export const MESSAGE_DIVISIONS = ["whole", "auto", "verse"] as const;
export type MessageDivision = (typeof MESSAGE_DIVISIONS)[number];

export type VersePosition = {
  readonly chapter: number;
  readonly verse: number;
};

export type VerseRange = {
  readonly from: VersePosition;
  readonly to: VersePosition;
};

/** The Bible passage a paragraph names; it counts only while the paragraph holds the reference. */
export type MessageReference = {
  /** The reference of the whole passage: "Jn 3,16–18". */
  text: string;
  /** How it is written now, when the passage has been shortened or reworded since. */
  shown?: string;
  /** The book as written there. */
  book: string;
  /** What the verse marks of the passage begin with. */
  source: string;
  english?: true;
  /** The licence of the text asks for it, so it cannot be left out. */
  required?: true;
  ranges: VerseRange[];
  /** The words of every verse as they were taken over, by "chapter/verse" in their order. */
  originals?: Record<string, string>;
  /** How a reworded passage is referred to: "{} alapján". */
  adapted?: string;
};

export type MessageParagraphStyle = {
  /** Absent = the projection's own alignment. */
  align?: MessageAlign;
  /** At the end of the message: shown under every part of a message too long for one picture (a Bible reference). */
  repeat?: true;
  reference?: MessageReference;
};

export type MessageParagraph = MessageParagraphStyle & { runs: MessageRun[] };

export type MessageDocument = { version: 1; paragraphs: MessageParagraph[] };

/** Changes to marks: a value sets one, `null` removes it, absent leaves it as it is. */
export type MessageMarksPatch = { [K in keyof MessageMarks]?: MessageMarks[K] | null };

export const MESSAGE_SIZES: readonly number[] = [0.6, 0.8, 1, 1.25, 1.5, 2, 3];

const FLAGS = ["bold", "italic", "underline", "superscript"] as const;
const ALIGNS: readonly unknown[] = ["left", "center", "right"];
const HEX_COLOUR = /^#[0-9a-f]{6}$/;

/** The offered size nearest to a multiple (by ratio, so 0.5 and 2 are equally far from 1). */
export function nearestMessageSize(size: number): number {
  if (!Number.isFinite(size) || size <= 0) return 1;
  const distance = (candidate: number) => Math.abs(Math.log(candidate / size));
  return MESSAGE_SIZES.reduce((best, candidate) => (distance(candidate) < distance(best) ? candidate : best), 1);
}

export function marksOf(source: MessageMarks): MessageMarks {
  const marks: MessageMarks = {};
  for (const flag of FLAGS) if (source[flag] === true) marks[flag] = true;
  if (source.colour) marks.colour = source.colour;
  if (source.size && source.size !== 1) marks.size = source.size;
  if (source.verse) marks.verse = source.verse;
  if (source.picture) marks.picture = source.picture;
  return marks;
}

function samePicture(a: PlannedPicture | undefined, b: PlannedPicture | undefined): boolean {
  return a?.reference === b?.reference && a?.name === b?.name;
}

function sameMarks(a: MessageMarks, b: MessageMarks): boolean {
  return (
    FLAGS.every((flag) => !!a[flag] === !!b[flag]) &&
    a.colour === b.colour &&
    (a.size ?? 1) === (b.size ?? 1) &&
    a.verse === b.verse &&
    samePicture(a.picture, b.picture)
  );
}

function patchMarks(marks: MessageMarks, patch: MessageMarksPatch): MessageMarks {
  const next: Record<string, unknown> = { ...marksOf(marks) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  return marksOf(next as MessageMarks);
}

/** Empty runs dropped, neighbours with the same marks joined. */
function paragraph(runs: readonly MessageRun[], { align, repeat, reference }: MessageParagraphStyle = {}): MessageParagraph {
  const joined: MessageRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = joined[joined.length - 1];
    if (last && sameMarks(last, run)) last.text += run.text;
    else joined.push({ ...marksOf(run), text: run.text });
  }
  return { ...(align && { align }), ...(repeat && { repeat }), ...(reference && { reference }), runs: joined };
}

/** A document of these paragraphs; a line break inside a run starts a new paragraph. Never empty. */
export function messageDocument(paragraphs: readonly MessageParagraph[]): MessageDocument {
  const result: MessageParagraph[] = [];
  for (const { runs, ...style } of paragraphs) {
    let line: MessageRun[] = [];
    for (const run of runs) {
      run.text.split(/\r\n|\r|\n/).forEach((text, index) => {
        if (index > 0) {
          result.push(paragraph(line, style));
          line = [];
        }
        line.push({ ...run, text });
      });
    }
    result.push(paragraph(line, style));
  }
  return { version: 1, paragraphs: result.length > 0 ? result : [{ runs: [] }] };
}

export function plainMessage(text: string, marks: MessageMarks = {}): MessageDocument {
  return messageDocument([{ runs: [{ ...marks, text }] }]);
}

export function paragraphText(source: MessageParagraph): string {
  return source.runs.map((run) => run.text).join("");
}

export function messageText(document: MessageDocument): string {
  return document.paragraphs.map(paragraphText).join("\n");
}

export function messageLength(document: MessageDocument): number {
  return messageText(document).length;
}

/** Whether the document says more than its plain text. */
export function isFormattedMessage(document: MessageDocument): boolean {
  return document.paragraphs.some(
    ({ align, repeat, reference, runs }) => !!align || !!repeat || !!reference || runs.some((run) => Object.keys(marksOf(run)).length > 0)
  );
}

export function sameMessage(a: MessageDocument, b: MessageDocument): boolean {
  return (
    a.paragraphs.length === b.paragraphs.length &&
    a.paragraphs.every((left, index) => {
      const right = b.paragraphs[index];
      return (
        left.align === right.align &&
        !!left.repeat === !!right.repeat &&
        (left.reference === right.reference || JSON.stringify(left.reference) === JSON.stringify(right.reference)) &&
        left.runs.length === right.runs.length &&
        left.runs.every((run, i) => run.text === right.runs[i].text && sameMarks(run, right.runs[i]))
      );
    })
  );
}

/** Reads marks from stored or foreign data; anything unknown is left out. */
export function parseMessageMarks(value: unknown): MessageMarks {
  if (!value || typeof value !== "object") return {};
  const source = value as Record<string, unknown>;
  const marks: MessageMarks = {};
  for (const flag of FLAGS) if (source[flag] === true) marks[flag] = true;
  const colour = typeof source.colour === "string" ? source.colour.toLowerCase() : "";
  if (HEX_COLOUR.test(colour)) marks.colour = colour;
  if (typeof source.size === "number") marks.size = nearestMessageSize(source.size);
  if (typeof source.verse === "string") marks.verse = source.verse;
  const { reference, name } = (source.picture && typeof source.picture === "object" ? source.picture : {}) as Record<string, unknown>;
  if (typeof reference === "string" && isImageFingerprint(reference)) marks.picture = { reference, name: typeof name === "string" ? name : "" };
  return marksOf(marks);
}

/** Reads a stored reference; undefined when it is none. */
export function parseMessageReference(value: unknown): MessageReference | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { text, shown, book, source, english, required, ranges, originals, adapted } = value as Record<string, unknown>;
  if (typeof text !== "string" || !text || typeof book !== "string" || typeof source !== "string" || !Array.isArray(ranges)) return undefined;
  const position = (item: unknown): VersePosition | null => {
    const { chapter, verse } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return Number.isInteger(chapter) && Number.isInteger(verse) ? { chapter: chapter as number, verse: verse as number } : null;
  };
  const read = ranges.flatMap((item: unknown): VerseRange[] => {
    const { from, to } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const [first, last] = [position(from), position(to)];
    return first && last ? [{ from: first, to: last }] : [];
  });
  const words = Object.entries(originals && typeof originals === "object" ? originals : {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string"
  );
  return {
    text,
    ...(typeof shown === "string" && shown && { shown }),
    book,
    source,
    ...(english === true && { english }),
    ...(required === true && { required }),
    ranges: read,
    ...(words.length > 0 && { originals: Object.fromEntries(words) }),
    ...(typeof adapted === "string" && adapted.includes("{}") && { adapted }),
  };
}

/** Reads a stored document; undefined when it is none. */
export function parseMessageDocument(value: unknown): MessageDocument | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { version, paragraphs } = value as { version?: unknown; paragraphs?: unknown };
  if (version !== 1 || !Array.isArray(paragraphs)) return undefined;
  return messageDocument(
    paragraphs.map((item: unknown): MessageParagraph => {
      const { align, repeat, reference, runs } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const parsed = (Array.isArray(runs) ? runs : []).flatMap((run: unknown): MessageRun[] => {
        const text = run && typeof run === "object" ? (run as { text?: unknown }).text : undefined;
        return typeof text === "string" ? [{ ...parseMessageMarks(run), text }] : [];
      });
      return paragraph(parsed, {
        align: ALIGNS.includes(align) ? (align as MessageAlign) : undefined,
        repeat: repeat === true ? true : undefined,
        reference: parseMessageReference(reference),
      });
    })
  );
}

/** The formatting of this message, or undefined when it is plain (or the stored one belongs to another text). */
export function formattedMessage(message: string | undefined, stored: unknown): MessageDocument | undefined {
  if (!message) return undefined;
  const document = parseMessageDocument(stored);
  if (!document || !isFormattedMessage(document)) return undefined;
  return messageText(document) === message.replace(/\r\n?/g, "\n") ? document : undefined;
}

export function sliceMessage(document: MessageDocument, from: number, to: number): MessageDocument {
  const result: MessageParagraph[] = [];
  let start = 0;
  for (const { runs, ...style } of document.paragraphs) {
    const picked: MessageRun[] = [];
    let at = start;
    for (const run of runs) {
      const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
      if (text) picked.push({ ...run, text });
      at += run.text.length;
    }
    // A paragraph takes part when the range touches it, also an empty one or just its edge
    if (from <= at && to >= start) result.push(paragraph(picked, style));
    start = at + 1;
  }
  return { version: 1, paragraphs: result.length > 0 ? result : [{ runs: [] }] };
}

/**
 * Replaces the range. The paragraph that keeps text of its own keeps its style (alignment, repeat);
 * an inserted paragraph on a line of its own brings the one it had.
 */
export function replaceInMessage(document: MessageDocument, from: number, to: number, insert: MessageDocument): MessageDocument {
  const before = sliceMessage(document, 0, from).paragraphs;
  const after = sliceMessage(document, to, messageLength(document)).paragraphs;
  const head = before[before.length - 1];
  const tail = after[0];
  const first = insert.paragraphs[0];
  const last = insert.paragraphs[insert.paragraphs.length - 1];
  const middle: MessageParagraph[] =
    insert.paragraphs.length === 1
      ? [paragraph([...head.runs, ...first.runs, ...tail.runs], head.runs.length > 0 ? head : tail.runs.length > 0 ? tail : { ...head, ...first })]
      : [
          paragraph([...head.runs, ...first.runs], head.runs.length > 0 ? head : { ...head, ...first }),
          ...insert.paragraphs.slice(1, -1),
          paragraph([...last.runs, ...tail.runs], tail.runs.length > 0 ? tail : { ...tail, ...last }),
        ];
  return { version: 1, paragraphs: [...before.slice(0, -1), ...middle, ...after.slice(1)] };
}

/** Applies the change to every character of the range. */
export function formatMessage(document: MessageDocument, from: number, to: number, patch: MessageMarksPatch): MessageDocument {
  let at = 0;
  return {
    version: 1,
    paragraphs: document.paragraphs.map(({ runs, ...style }) => {
      const next: MessageRun[] = [];
      for (const run of runs) {
        const start = Math.min(run.text.length, Math.max(0, from - at));
        const end = Math.min(run.text.length, Math.max(start, to - at));
        const text = run.text;
        next.push({ ...run, text: text.slice(0, start) });
        next.push({ ...patchMarks(run, patch), text: text.slice(start, end) });
        next.push({ ...run, text: text.slice(end) });
        at += text.length;
      }
      at++;
      return paragraph(next, style);
    }),
  };
}

/** Changes the style of every paragraph the range touches; an `undefined` value removes that part of it. */
export function styleMessage(document: MessageDocument, from: number, to: number, style: MessageParagraphStyle): MessageDocument {
  let start = 0;
  return {
    version: 1,
    paragraphs: document.paragraphs.map((source) => {
      const end = start + paragraphText(source).length;
      const touched = from <= end && to >= start;
      start = end + 1;
      return touched ? paragraph(source.runs, { ...source, ...style }) : source;
    }),
  };
}

/** Marks every character of the range has. At a caret: those of the text before it in its paragraph (as typing continues). */
export function messageMarksAt(document: MessageDocument, from: number, to: number): MessageMarks {
  let common: MessageMarks | undefined;
  let at = 0;
  for (const { runs } of document.paragraphs) {
    const paragraphStart = at;
    for (const run of runs) {
      const end = at + run.text.length;
      const inside = from === to ? (at < from && from <= end) || (from === paragraphStart && at === from) : at < to && end > from;
      if (inside) {
        const marks = marksOf(run);
        if (!common) common = marks;
        else {
          for (const flag of FLAGS) if (!marks[flag]) delete common[flag];
          if (common.colour !== marks.colour) delete common.colour;
          if (common.size !== marks.size) delete common.size;
          if (common.verse !== marks.verse) delete common.verse;
          if (!samePicture(common.picture, marks.picture)) delete common.picture;
        }
      }
      at = end;
    }
    at++;
  }
  return common ?? {};
}

/** What the touched paragraphs share: `align` undefined = the projection's own, null = they differ. */
export function messageStyleAt(document: MessageDocument, from: number, to: number): { align: MessageAlign | undefined | null; repeat: boolean } {
  const touched = sliceMessage(document, from, to).paragraphs;
  const { align } = touched[0];
  return { align: touched.every((item) => item.align === align) ? align : null, repeat: touched.every((item) => !!item.repeat) };
}
