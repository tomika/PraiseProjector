import type { PlannedPicture } from "../../../../common/image-fingerprint";
import { formattedMessage, isFormattedMessage, parseMessageDocument, plainMessage, type MessageDocument } from "../../../../common/message-document";
import { setMessagePicture } from "../../../../common/message-pictures";
import { readPersistedSettings } from "../../../services/settingsStore";

/** The messages used lately on this device, newest first; the pinned ones stay. */

export interface MessageHistoryEntry {
  message: string;
  document?: MessageDocument;
  /** Time of the last use (ms). */
  at: number;
  pinned?: true;
}

const KEY = "pp-message-history";
/** `Settings.messageHistoryLimit`: how many messages are kept beside the pinned ones. */
export const DEFAULT_MESSAGE_HISTORY_LIMIT = 30;
export const MESSAGE_HISTORY_LIMIT_MIN = 10;
export const MESSAGE_HISTORY_LIMIT_MAX = 200;
/** A text corrected this soon takes the place of the one before the correction. */
const REVISION_MS = 10 * 60 * 1000;
const EVENT = "pp-message-history-changed";

function isRevision(before: string, after: string): boolean {
  const longest = Math.max(before.length, after.length);
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  let end = 0;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return start + end >= longest * 0.6;
}

/**
 * What makes two messages the same: their letters and numbers. Case, accents, blanks and
 * punctuation do not count, except that numbers stay apart ("Jn 1,12" is not "Jn 11,2").
 */
export function messageKey(message: string): string {
  const words: readonly string[] =
    message
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  const key = words.map((word, i) => (i > 0 && /\p{N}$/u.test(words[i - 1]) && /^\p{N}/u.test(word) ? " " : "") + word).join("");
  // Only signs: they are the message
  return key || message.trim();
}

/** A stored limit as a usable number. */
export function messageHistoryLimit(stored: unknown): number {
  if (typeof stored !== "number" || !Number.isFinite(stored)) return DEFAULT_MESSAGE_HISTORY_LIMIT;
  return Math.min(MESSAGE_HISTORY_LIMIT_MAX, Math.max(MESSAGE_HISTORY_LIMIT_MIN, Math.round(stored)));
}

/**
 * Adds or renews an entry; it takes the place of those with the same text (`messageKey`), with its new wording and formatting.
 * The oldest ones above `limit` go, the pinned ones do not count.
 */
export function withMessage(
  entries: readonly MessageHistoryEntry[],
  message: string,
  document: MessageDocument | undefined,
  at: number,
  limit = DEFAULT_MESSAGE_HISTORY_LIMIT
) {
  const text = message.replace(/\r\n?/g, "\n").trim();
  if (!text) return [...entries];
  const key = messageKey(text);
  const same = new Set(entries.filter((entry) => messageKey(entry.message) === key));
  const [latest] = entries;
  const corrected =
    !same.size && latest && !latest.pinned && at - latest.at < REVISION_MS && isRevision(latest.message.trim(), text) ? latest : undefined;
  const next: MessageHistoryEntry = { message, ...(document && { document }), at, ...([...same].some(({ pinned }) => pinned) && { pinned: true }) };
  let unpinned = 0;
  return [next, ...entries.filter((entry) => !same.has(entry) && entry !== corrected)].filter((entry) => entry.pinned || ++unpinned <= limit);
}

export interface MessageHistoryMerge {
  /** Messages new in the list. */
  readonly messagesAdded: number;
  /** New ones too old for the limit of the list. */
  readonly messagesLeftOut: number;
}

/** Puts the messages of another device among these: the later use of a text wins, a star of either stays. */
export function mergeMessageHistories(
  entries: readonly MessageHistoryEntry[],
  incoming: readonly MessageHistoryEntry[],
  limit: number
): MessageHistoryMerge & { entries: MessageHistoryEntry[] } {
  const keyOf = ({ message }: MessageHistoryEntry) => messageKey(message);
  const merged = new Map<string, MessageHistoryEntry>();
  const add = (entry: MessageHistoryEntry, stays: (known: MessageHistoryEntry) => boolean) => {
    const known = merged.get(keyOf(entry));
    const { pinned: _, ...latest } = known && stays(known) ? known : entry;
    merged.set(keyOf(entry), { ...latest, ...((known?.pinned || entry.pinned) && { pinned: true }) });
  };
  for (const entry of entries) add(entry, (known) => known.at >= entry.at);
  for (const entry of incoming) add(entry, (known) => known.at > entry.at);
  let unpinned = 0;
  const kept = [...merged.values()].sort((a, b) => b.at - a.at).filter((entry) => entry.pinned || ++unpinned <= limit);
  const before = new Set(entries.map(keyOf));
  const fresh = new Set(incoming.map(keyOf).filter((key) => !before.has(key)));
  const messagesAdded = kept.filter((entry) => fresh.has(keyOf(entry))).length;
  return { entries: kept, messagesAdded, messagesLeftOut: fresh.size - messagesAdded };
}

export function parseMessageHistory(stored: string | null): MessageHistoryEntry[] {
  try {
    const list: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.flatMap((item: Partial<MessageHistoryEntry> | null): MessageHistoryEntry[] => {
      if (typeof item?.message !== "string" || !item.message.trim()) return [];
      const document = parseMessageDocument(item.document);
      return [{ message: item.message, ...(document && { document }), at: Number(item.at) || 0, ...(item.pinned === true && { pinned: true }) }];
    });
  } catch {
    return [];
  }
}

let cachedText: string | null = null;
let cached: MessageHistoryEntry[] = [];

/** The list; the same array until it changes. */
export function readMessageHistory(): MessageHistoryEntry[] {
  const text = localStorage.getItem(KEY);
  if (text !== cachedText) {
    cachedText = text;
    cached = parseMessageHistory(text);
  }
  return cached;
}

function store(entries: readonly MessageHistoryEntry[]): void {
  localStorage.setItem(KEY, JSON.stringify(entries));
  window.dispatchEvent(new Event(EVENT));
}

function write(entries: readonly MessageHistoryEntry[]): void {
  try {
    store(entries);
  } catch (error) {
    console.warn("Preview", "Message history not saved", error);
  }
}

const storedLimit = () => messageHistoryLimit(readPersistedSettings().messageHistoryLimit);

export function rememberMessage(message: string, document?: MessageDocument): void {
  if (!message.trim()) return;
  write(withMessage(readMessageHistory(), message, document, Date.now(), storedLimit()));
}

/** Throws when the list cannot be stored. */
export function mergeIntoMessageHistory(incoming: readonly MessageHistoryEntry[]): MessageHistoryMerge {
  if (!incoming.length) return { messagesAdded: 0, messagesLeftOut: 0 };
  const { entries, ...result } = mergeMessageHistories(readMessageHistory(), incoming, storedLimit());
  store(entries);
  return result;
}

export function toggleMessagePin(entry: MessageHistoryEntry): void {
  write(readMessageHistory().map((item) => (item.message === entry.message ? { ...item, pinned: item.pinned ? undefined : true } : item)));
}

export function forgetMessage(entry: MessageHistoryEntry): void {
  write(readMessageHistory().filter((item) => item.message !== entry.message));
}

export function historyDocument(entry: MessageHistoryEntry): MessageDocument {
  return formattedMessage(entry.message, entry.document) ?? plainMessage(entry.message);
}

/** The entry with this background picture behind all of its text, or with none. */
export function withEntryPicture({ document: _, ...entry }: MessageHistoryEntry, document: MessageDocument, picture: PlannedPicture | null) {
  const next = setMessagePicture(document, picture);
  return isFormattedMessage(next) ? { ...entry, document: next } : entry;
}

export function setHistoryPicture(entry: MessageHistoryEntry, picture: PlannedPicture | null): void {
  write(readMessageHistory().map((item) => (item.message === entry.message ? withEntryPicture(item, historyDocument(item), picture) : item)));
}

export function subscribeMessageHistory(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
