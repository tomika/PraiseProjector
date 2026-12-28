/**
 * Controlling the projected message from another device or view (pure, no DOM or Node imports).
 *
 * One request and one answer, the same as `POST /message_control` of the local webservers and as the
 * PPD command `message_control`. What the followers need to know at once travels in
 * `Display.messageState` (`compactMessageState`), with the part on show beside it in
 * `Display.messageView`; a leading client asks for the rest (`state`, `text`) when its `rev` changes.
 * The host's Bibles are read chapter by chapter, never as a whole.
 */

import * as t from "io-ts";
import { uniType } from "./pp-codecs";
import {
  messageLength,
  messageText,
  parseMessageDocument,
  sliceMessage,
  type MessageDivision,
  type MessageDocument,
  type MessageRun,
} from "./message-document";
import { referenceModes, referenceOf, withoutReferences, type MessageReferenceMode } from "./message-reference";
import { sha256Hex, utf8Bytes } from "./sha256";

/** An answer is one datagram on PPD: longer lists come in pages of about this size (`next`). */
export const MESSAGE_PAGE_BYTES = 8000;
/** Nearby carries 32 KB in one payload, a third of which is its encoding; the envelope needs some too. */
export const MESSAGE_DOCUMENT_BYTES_PPD = 20000;
/** The local webservers read bodies up to 100 KB. */
export const MESSAGE_DOCUMENT_BYTES_HTTP = 80000;
const MAX_QUERY = 200;
const MAX_RANGES = 200;
const BEGINNING = 300;
/** The longest text of a part that is shown to the clients: more than any picture can hold. */
const PART_LENGTH = 6000;
/** With its look: a text of very many small runs would not fit in a datagram of the PPD protocol. */
const PART_BYTES = 20000;
/** Up to this many parts can each show a beginning that tells something. */
const NAMED_PARTS = 700;

const integer = new t.Type<number>(
  "integer",
  (value): value is number => Number.isInteger(value),
  (value, context) => (Number.isInteger(value) ? t.success(value as number) : t.failure(value, context)),
  t.identity
);
const position = t.type({ chapter: integer, verse: integer });
const passageCodec = t.type({
  bible: t.string,
  book: integer,
  ranges: t.array(t.type({ from: position, to: position })),
  verseNumbers: t.boolean,
  verseLines: t.boolean,
});
const divisionCodec = t.keyof({ whole: null, auto: null, verse: null } satisfies Record<MessageDivision, null>);
const referenceCodec = t.keyof({ whole: null, part: null, off: null } satisfies Record<MessageReferenceMode, null>);

export const messageControlRequestCodec = t.union([
  t.type({ op: t.literal("state") }),
  /** Projects a message as the host's own Project button does; one of the three says which. */
  t.type({ op: t.literal("show"), document: t.UnknownRecord }),
  t.type({ op: t.literal("show"), passage: passageCodec }),
  uniType({ op: t.literal("show"), earlier: t.string }, { category: t.string }),
  /** Back to the song. */
  t.type({ op: t.literal("off") }),
  t.type({ op: t.literal("step"), by: t.union([t.literal(1), t.literal(-1)]) }),
  /** Counts only while the parts are those of `rev`. */
  t.type({ op: t.literal("select"), part: integer, rev: t.string }),
  uniType({ op: t.literal("options") }, { division: divisionCodec, reference: referenceCodec }),
  /** The parts with their whole text. */
  uniType({ op: t.literal("text") }, { from: integer }),
  t.type({ op: t.literal("bibles") }),
  t.type({ op: t.literal("outline"), bible: t.string }),
  uniType({ op: t.literal("chapter"), bible: t.string, book: integer, chapter: integer }, { from: integer }),
  uniType({ op: t.literal("search"), bible: t.string, query: t.string }, { from: integer }),
  /** The earlier messages, or those of a category in their set order. */
  uniType({ op: t.literal("history") }, { from: integer, category: t.string }),
  uniType({ op: t.literal("categories") }, { from: integer }),
]);

export type MessageControlRequest = t.TypeOf<typeof messageControlRequestCodec>;
export type MessagePassageRequest = t.TypeOf<typeof passageCodec>;

const stateCodec = t.type({
  rev: t.string,
  on: t.boolean,
  part: t.number,
  /** The beginnings of the parts; none: the message is one picture. */
  parts: t.array(t.string),
  /** The Bible reference, or the beginning of the text. */
  title: t.string,
  division: divisionCodec,
  reference: referenceCodec,
  /** What may be chosen for `reference`; none: the message has no Bible reference. */
  references: t.array(referenceCodec),
});

const bibleCodec = uniType(
  { id: t.string, abbreviation: t.string, title: t.string, language: t.string, rightToLeft: t.boolean },
  { referenceRequired: t.literal(true) }
);

export const messageControlAnswerCodec = uniType(
  {
    /** stale: the parts have changed since; missing: the host has no such Bible, chapter or message; empty: nothing to show. */
    status: t.keyof({ ok: null, stale: null, missing: null, empty: null, unavailable: null }),
  },
  {
    state: stateCodec,
    /** The parts (one for a message shown whole), as they are in the state of `rev`. */
    texts: t.array(t.UnknownRecord),
    rev: t.string,
    bibles: t.array(bibleCodec),
    /** `verses`: how many each chapter has. */
    books: t.array(t.type({ number: t.number, short: t.string, long: t.string, verses: t.array(t.number) })),
    verses: t.array(t.string),
    hits: t.array(t.type({ book: t.number, chapter: t.number, verse: t.number, text: t.string })),
    total: t.number,
    /** Earlier messages; `document` holds the beginning of the text only. */
    messages: t.array(uniType({ key: t.string, at: t.number, document: t.UnknownRecord }, { pinned: t.literal(true) })),
    /** The host's message categories, as it lists them. */
    categories: t.array(t.type({ id: t.string, name: t.string, count: t.number })),
    /** Where the next page begins; absent on the last one. */
    next: t.number,
  }
);

export type MessageControlAnswer = t.TypeOf<typeof messageControlAnswerCodec>;
export type MessageControlState = t.TypeOf<typeof stateCodec>;

/** Null when it is no request this version understands. */
export function parseMessageControlRequest(value: unknown): MessageControlRequest | null {
  if (!messageControlRequestCodec.is(value)) return null;
  if (value.op === "search" && value.query.length > MAX_QUERY) return null;
  if (value.op === "show" && "passage" in value && value.passage.ranges.length > MAX_RANGES) return null;
  return value;
}

export function parseMessageControlAnswer(value: unknown): MessageControlAnswer | null {
  return messageControlAnswerCodec.is(value) ? value : null;
}

const jsonBytes = (value: unknown) => utf8Bytes(JSON.stringify(value)).length;

/** The items from `from` on that fit one page (at least one), and where the next page begins. */
export function messagePage<T>(items: readonly T[], from = 0): { items: T[]; next?: number } {
  const start = Math.max(0, from);
  let end = start;
  let size = 0;
  while (end < items.length) {
    size += jsonBytes(items[end]) + 1;
    if (end > start && size > MESSAGE_PAGE_BYTES) break;
    end++;
  }
  return { items: items.slice(start, end), ...(end < items.length && { next: end }) };
}

/** The document as it can be sent: a too long one without the words its references remember; null when it is still too long. */
export function messageForTransport(document: MessageDocument, maxBytes: number): MessageDocument | null {
  if (jsonBytes(document) <= maxBytes) return document;
  const lighter: MessageDocument = {
    version: 1,
    paragraphs: document.paragraphs.map((paragraph) => {
      if (!paragraph.reference) return paragraph;
      const { originals: _, ...reference } = paragraph.reference;
      return { ...paragraph, reference };
    }),
  };
  return jsonBytes(lighter) <= maxBytes ? lighter : null;
}

/** The text with the look of verse numbers and emphasis only, cut to a length. */
function lightMessage(document: MessageDocument, maxLength: number): MessageDocument {
  const { paragraphs } = sliceMessage(document, 0, maxLength);
  const light = paragraphs.map(({ runs, repeat }) => ({
    ...(repeat && { repeat }),
    runs: runs.map(
      ({ text, bold, italic, underline, superscript }): MessageRun => ({
        ...(bold && { bold }),
        ...(italic && { italic }),
        ...(underline && { underline }),
        ...(superscript && { superscript }),
        text,
      })
    ),
  }));
  if (messageLength(document) > maxLength) light[light.length - 1].runs.push({ text: "…" });
  return { version: 1, paragraphs: light };
}

/** What a list shows of a message: the beginning of its text. */
export function messageBeginning(document: MessageDocument): MessageDocument {
  return { version: 1, paragraphs: lightMessage(document, BEGINNING).paragraphs.map(({ runs }) => ({ runs })) };
}

/** The text in one line; a verse number, small and raised in the message, is parted from the words. */
function plainLine({ paragraphs }: Pick<MessageDocument, "paragraphs">): string {
  return paragraphs
    .map(({ runs }) => runs.map(({ text, superscript }) => (superscript && /^\d+$/.test(text) ? `${text} ` : text)).join(""))
    .join(" ");
}

function clip(text: string, length: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length).trimEnd()}…` : line;
}

export interface ShownMessage {
  document: MessageDocument;
  /** Empty when the message is one picture. */
  parts: readonly MessageDocument[];
  part: number;
  division: MessageDivision;
  reference: MessageReferenceMode;
}

/** The texts on the pictures of the message, for the clients: one for a message shown whole. */
export function messagePartTexts({ document, parts, reference }: ShownMessage): MessageDocument[] {
  const shown = parts.length > 0 ? parts : [reference === "off" ? withoutReferences(document) : document];
  return shown.map((part) => {
    const light = lightMessage(part, PART_LENGTH);
    if (jsonBytes(light) <= PART_BYTES) return light;
    const paragraphs = light.paragraphs.map(({ runs, ...rest }) => ({ ...rest, runs: [{ text: runs.map(({ text }) => text).join("") }] }));
    return { ...light, paragraphs };
  });
}

/** `Display.messageView`: the part on show, as every follower may see it. */
export type MessageView = {
  /** The Bible reference, or the beginning of the text. */
  title: string;
  document: MessageDocument;
};

/** Null when it is too long to travel with every display; `Display.message` is shown then. */
export function messageView(shown: ShownMessage): MessageView | null {
  const document = messagePartTexts(shown).at(shown.parts.length > 0 ? shown.part : 0);
  const view = document && { title: messageTitle(shown.document), document };
  return view && jsonBytes(view) <= MESSAGE_PAGE_BYTES ? view : null;
}

export function parseMessageView(value: unknown): MessageView | null {
  if (!value || typeof value !== "object") return null;
  const { title, document } = value as Record<string, unknown>;
  const read = parseMessageDocument(document);
  return read ? { title: typeof title === "string" ? title : "", document: read } : null;
}

function messageTitle(document: MessageDocument): string {
  const named = document.paragraphs.map(referenceOf).find(Boolean);
  return named ? (named.shown ?? named.text) : clip(plainLine(document), 80);
}

/** What the host says of the message it shows; `null`: it shows the song. */
export function describeMessage(shown: ShownMessage | null): MessageControlState {
  if (!shown) return { rev: "0", on: false, part: 0, parts: [], title: "", division: "auto", reference: "whole", references: [] };
  const { document, parts, part, division, reference } = shown;
  // What every part repeats tells nothing about it
  const own = parts.map(({ paragraphs }) => {
    const lines = paragraphs.filter(({ repeat }) => !repeat);
    return plainLine({ paragraphs: lines.length > 0 ? lines : paragraphs });
  });
  // All of them have to fit one answer: of very many parts only the numbers can be told
  const room = Math.floor(MESSAGE_PAGE_BYTES / Math.max(1, own.length) / 2);
  const length = own.length > NAMED_PARTS ? 0 : Math.max(12, Math.min(120, room));
  const title = messageTitle(document);
  const references = [...referenceModes(document)];
  return {
    rev: sha256Hex(utf8Bytes(JSON.stringify([messageText(document), messagePartTexts(shown), title, division, reference, references]))).slice(0, 10),
    on: true,
    part,
    parts: own.map((item) => (length > 0 ? clip(item, length) : "")),
    title,
    division,
    reference,
    references,
  };
}

export interface CompactMessageState {
  rev: string;
  on: boolean;
  part: number;
  /** 0 = one picture. */
  parts: number;
}

/** `Display.messageState`. "" is said by a host where nobody can project a message (yet). */
export function compactMessageState({ rev, on, part, parts }: MessageControlState): string {
  return [rev, on ? 1 : 0, part, parts.length].join(":");
}

/** Null for a host without message control, whether older or not ready. */
export function parseCompactMessageState(value: string | undefined): CompactMessageState | null {
  const match = /^([^:]+):([01]):(\d+):(\d+)$/.exec(value ?? "");
  return match && { rev: match[1], on: match[2] === "1", part: Number(match[3]), parts: Number(match[4]) };
}
