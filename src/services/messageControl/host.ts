import { hasPassage, passageMessage, searchBible, type BibleSearchHit, type BibleText } from "../../../common/bible";
import { messageText, parseMessageDocument, type MessageDocument } from "../../../common/message-document";
import {
  messageBeginning,
  messagePage,
  parseMessageControlRequest,
  type MessageControlAnswer,
  type MessageControlRequest,
} from "../../../common/message-control";
import { sha256Hex, utf8Bytes } from "../../../common/sha256";
import { messageCategories, type MessageCategory } from "../../shared/message/messageCategories";
import { historyDocument, readMessageHistory, type MessageHistoryEntry } from "../../shared/message/messageHistory";
import { loadInstalledBibles, openBible } from "../bible/bibleStore";
import { messageProjector, messageState, shownMessageTexts } from "./messageProjector";

/**
 * Answers the message control requests (common/message-control.ts) of the clients that may lead.
 * The transports have checked the right before. The host's Bibles and earlier messages are read
 * here; a Bible goes out only as the chapter opened or the verses found.
 */

const MISSING: MessageControlAnswer = { status: "missing" };

/** Which earlier message is meant: the list may change between two requests. */
const messageKeyOf = ({ message }: MessageHistoryEntry) => sha256Hex(utf8Bytes(message)).slice(0, 16);

const categoryOf = (id: string): MessageCategory | undefined => messageCategories().find((category) => category.id === id);

let lastSearch: { bible: BibleText; query: string; found: ReturnType<typeof searchBible> } | null = null;

function search(bible: BibleText, query: string): { hits: BibleSearchHit[]; total: number } {
  if (lastSearch?.bible !== bible || lastSearch.query !== query) lastSearch = { bible, query, found: searchBible(bible, query) };
  return lastSearch.found;
}

/** The message a `show` request means; undefined when the host has no such one. */
async function requestedMessage(request: Extract<MessageControlRequest, { op: "show" }>): Promise<MessageDocument | undefined> {
  if ("document" in request) return parseMessageDocument(request.document);
  if ("earlier" in request) {
    const { earlier, category } = request;
    const entry =
      category === undefined
        ? readMessageHistory().find((item) => messageKeyOf(item) === earlier)
        : categoryOf(category)?.entries.find(({ id }) => id === earlier);
    return entry && historyDocument(entry);
  }
  const { bible: id, book, ranges, verseNumbers, verseLines } = request.passage;
  const bible = await openBible(id);
  return bible && hasPassage(bible, { book, ranges }) ? passageMessage(bible, { book, ranges }, { verseNumbers, verseLines }) : undefined;
}

/** The outline, one chapter or the verses found, a page at a time. */
export function answerFromBible(
  bible: BibleText,
  request: Extract<MessageControlRequest, { op: "outline" | "chapter" | "search" }>
): MessageControlAnswer {
  if (request.op === "outline") {
    const books = bible.books.map(({ number, short, long, chapters }) => ({ number, short, long, verses: chapters.map(({ length }) => length) }));
    return { status: "ok", books };
  }
  if (request.op === "chapter") {
    const verses = bible.books.find(({ number }) => number === request.book)?.chapters[request.chapter - 1];
    if (!verses) return MISSING;
    const { items, next } = messagePage(verses, request.from);
    return { status: "ok", verses: items, ...(next !== undefined && { next }) };
  }
  const { hits, total } = search(bible, request.query);
  const { items, next } = messagePage(
    hits.map(({ book, chapter, verse, text }) => ({ book: book.number, chapter, verse, text })),
    request.from
  );
  return { status: "ok", hits: items, total, ...(next !== undefined && { next }) };
}

type Queue = (job: () => Promise<void>) => Promise<void>;

/** Null when the request is not valid. `enqueue` keeps the order with the other changes of the projection. */
export async function answerMessageControl(value: unknown, enqueue: Queue): Promise<MessageControlAnswer | null> {
  const request = parseMessageControlRequest(value);
  if (!request) return null;

  const change = async (apply: () => MessageControlAnswer | void | Promise<MessageControlAnswer | void>): Promise<MessageControlAnswer> => {
    let answer: MessageControlAnswer = { status: "unavailable" };
    await enqueue(async () => {
      if (messageProjector()) answer = (await apply()) ?? { status: "ok" };
    });
    return answer;
  };

  switch (request.op) {
    case "state":
      return { status: "ok", state: messageState() };
    case "text": {
      const texts = shownMessageTexts().map((text) => ({ ...text }));
      const { items, next } = messagePage(texts, request.from);
      return { status: "ok", texts: items, rev: messageState().rev, ...(next !== undefined && { next }) };
    }
    case "show":
      // Opening its Bible takes time: in the queue too, or a later request would overtake this one
      return change(async () => {
        const document = await requestedMessage(request);
        if (!document) return MISSING;
        if (!messageText(document).trim()) return { status: "empty" };
        const projector = messageProjector();
        if (!projector) return { status: "unavailable" };
        projector.project(document);
      });
    case "off":
      return change(() => messageProjector()!.off());
    case "step":
      return change(() => messageProjector()!.step(request.by));
    case "select":
      return change(() => {
        const { rev, parts } = messageState();
        if (rev !== request.rev || request.part < 0 || request.part >= parts.length) return { status: "stale" };
        messageProjector()!.select(request.part);
      });
    case "options":
      return change(() => messageProjector()!.setOptions({ division: request.division, reference: request.reference }));
    case "bibles": {
      const bibles = (await loadInstalledBibles()).map(({ id, abbreviation, title, language, rightToLeft, referenceRequired }) => ({
        id,
        abbreviation,
        title,
        language,
        rightToLeft,
        ...(referenceRequired && { referenceRequired }),
      }));
      return { status: "ok", bibles };
    }
    case "outline":
    case "chapter":
    case "search": {
      const bible = await openBible(request.bible);
      return bible ? answerFromBible(bible, request) : MISSING;
    }
    case "categories": {
      const { items, next } = messagePage(
        messageCategories().map(({ id, name, entries }) => ({ id, name, count: entries.length })),
        request.from
      );
      return { status: "ok", categories: items, ...(next !== undefined && { next }) };
    }
    case "history": {
      if (request.category !== undefined) {
        const category = categoryOf(request.category);
        if (!category) return MISSING;
        const { items, next } = messagePage(
          category.entries.map((entry) => ({ key: entry.id, at: entry.at, document: { ...messageBeginning(historyDocument(entry)) } })),
          request.from
        );
        return { status: "ok", messages: items, ...(next !== undefined && { next }) };
      }
      // The pinned ones first, as the host lists them
      const entries = readMessageHistory();
      const { items, next } = messagePage(
        [...entries.filter(({ pinned }) => pinned), ...entries.filter(({ pinned }) => !pinned)].map((entry) => ({
          key: messageKeyOf(entry),
          at: entry.at,
          document: { ...messageBeginning(historyDocument(entry)) },
          ...(entry.pinned && { pinned: true as const }),
        })),
        request.from
      );
      return { status: "ok", messages: items, ...(next !== undefined && { next }) };
    }
    default: {
      const unhandled: never = request;
      return unhandled;
    }
  }
}
