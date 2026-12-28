import type { BibleInfo, BibleSearchHit, BibleText } from "../../../common/bible";
import type { MessageControlAnswer, MessageControlRequest } from "../../../common/message-control";
import { installedBibles, openBible, subscribeBibles } from "./bibleStore";

/**
 * Bibles to choose a passage from: those of this device, or those of the host whose projection a
 * client leads. A host's Bible opens as its outline: every verse is there to count and to refer to,
 * but its text is "" and is asked for chapter by chapter. Nothing of it is stored.
 */
export interface BibleSource {
  /** null until it is known. */
  list(): readonly BibleInfo[] | null;
  subscribe(listener: () => void): () => void;
  /** The host could not be asked. */
  failed(): boolean;
  /** Asks for the list again after a failure. */
  retry(): void;
  open(id: string): Promise<BibleText | null>;
  /** Absent when an opened Bible holds its text itself. */
  readonly remote?: {
    chapter(bible: BibleText, book: number, chapter: number): Promise<readonly string[]>;
    search(bible: BibleText, query: string, signal: AbortSignal): Promise<BibleSearchResult>;
  };
}

export interface BibleSearchResult {
  hits: BibleSearchHit[];
  total: number;
}

export const localBibles: BibleSource = {
  list: installedBibles,
  subscribe: subscribeBibles,
  failed: () => false,
  retry: () => undefined,
  open: openBible,
};

/** Far more than any list has: a host that never comes to the end is not followed forever. */
const MAX_PAGES = 500;

export type MessageControlSend = (request: MessageControlRequest) => Promise<MessageControlAnswer>;

export class MessageControlError extends Error {
  constructor(readonly status: MessageControlAnswer["status"]) {
    super(`Message control: ${status}`);
  }
}

/** The answer when it is a good one. */
export async function requestMessageControl(send: MessageControlSend, request: MessageControlRequest): Promise<MessageControlAnswer> {
  const answer = await send(request);
  if (answer.status !== "ok") throw new MessageControlError(answer.status);
  return answer;
}

/** Reads a list that comes in pages. `onPage` gets what has come so far; false ends the reading. */
export async function readMessagePages<T>(
  send: MessageControlSend,
  request: Extract<MessageControlRequest, { op: "chapter" | "search" | "history" | "categories" | "text" }>,
  itemsOf: (answer: MessageControlAnswer) => readonly T[] | undefined,
  onPage?: (items: readonly T[], answer: MessageControlAnswer) => boolean
): Promise<T[]> {
  const items: T[] = [];
  let from: number | undefined;
  let pages = 0;
  do {
    const answer: MessageControlAnswer = await requestMessageControl(send, from === undefined ? request : { ...request, from });
    const page = itemsOf(answer) ?? [];
    items.push(...page);
    if (onPage?.([...items], answer) === false) break;
    // A page that brings nothing on would be asked for without end
    from = answer.next !== undefined && answer.next > (from ?? 0) ? answer.next : undefined;
  } while (from !== undefined && ++pages < MAX_PAGES);
  return items;
}

/** The Bibles of the host, for as long as the window that asks for them is open. */
export function hostBibles(send: MessageControlSend): BibleSource {
  let infos: readonly BibleInfo[] | null = null;
  let failed = false;
  let asked = false;
  const listeners = new Set<() => void>();
  const opened = new Map<string, Promise<BibleText | null>>();
  const chapters = new Map<string, Promise<readonly string[]>>();

  const announce = () => {
    for (const listener of [...listeners]) listener();
  };
  const askList = () => {
    if (asked) return;
    asked = true;
    requestMessageControl(send, { op: "bibles" })
      .then(({ bibles }) => {
        infos = bibles ?? [];
      })
      .catch((error) => {
        console.warn("Bible", "The host's Bibles could not be listed", error);
        infos = [];
        failed = true;
      })
      .finally(announce);
  };

  const readOutline = async (id: string): Promise<BibleText | null> => {
    const info = infos?.find((item) => item.id === id);
    if (!info) return null;
    const { books } = await requestMessageControl(send, { op: "outline", bible: id });
    return {
      ...info,
      books: (books ?? []).map(({ number, short, long, verses }) => ({
        number,
        short,
        long,
        chapters: verses.map((count) => Array<string>(Math.max(0, Math.min(1000, count))).fill("")),
      })),
    };
  };

  return {
    list: () => infos,
    failed: () => failed,
    retry: () => {
      if (!failed) return;
      infos = null;
      failed = asked = false;
      askList();
      announce();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      askList();
      return () => listeners.delete(listener);
    },
    open: (id) => {
      let bible = opened.get(id);
      if (!bible) {
        bible = readOutline(id);
        opened.set(id, bible);
        // Asked again the next time
        bible.catch(() => opened.delete(id));
      }
      return bible;
    },
    remote: {
      chapter: (bible, book, chapter) => {
        const key = `${book}:${chapter}:${bible.id}`;
        const known = chapters.get(key);
        if (known) return known;
        const read = readMessagePages(send, { op: "chapter", bible: bible.id, book, chapter }, ({ verses }) => verses);
        chapters.set(key, read);
        read.catch(() => chapters.delete(key));
        return read;
      },
      search: async (bible, query, signal) => {
        let total = 0;
        const found = await readMessagePages(
          send,
          { op: "search", bible: bible.id, query: query.slice(0, 200) },
          ({ hits }) => hits,
          (_, answer) => {
            total = answer.total ?? 0;
            return !signal.aborted;
          }
        );
        const hits = found.flatMap(({ book, ...hit }): BibleSearchHit[] => {
          const target = bible.books.find(({ number }) => number === book);
          return target ? [{ ...hit, book: target }] : [];
        });
        return { hits, total };
      },
    },
  };
}
