import type { PlannedPicture } from "../../../common/image-fingerprint";
import { isFormattedMessage, messageText, parseMessageDocument, type MessageDocument } from "../../../common/message-document";
import { historyDocument, withEntryPicture } from "./messageHistory";
import { storedList } from "./storedList";

/**
 * Messages put together under a name, in an order set by hand (a planned sermon). A category holds
 * copies of its own: what happens to the earlier messages does not change them, and the same message
 * may stand in several categories, or twice in one. Kept on this device.
 */

export interface MessageCategoryEntry {
  id: string;
  message: string;
  document?: MessageDocument;
  /** When it was put here or changed (ms). */
  at: number;
}

export interface MessageCategory {
  id: string;
  name: string;
  createdAt: number;
  changedAt: number;
  /** The `changedAt` it was last taken to or from another device with: equal while nothing has changed here since. */
  sharedAt?: number;
  /** In their order. */
  entries: MessageCategoryEntry[];
}

export const MESSAGE_CATEGORY_NAME_LENGTH = 80;

const newId = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export const categoryName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, MESSAGE_CATEGORY_NAME_LENGTH).trim();

export function newCategoryEntry(document: MessageDocument): MessageCategoryEntry {
  return { id: newId(), message: messageText(document), ...(isFormattedMessage(document) && { document }), at: Date.now() };
}

/** A changed copy; its order and the other entries stay. */
export const withEntries = (category: MessageCategory, entries: readonly MessageCategoryEntry[]): MessageCategory => ({
  ...category,
  entries: [...entries],
});

/** The entry with this id put before the one now at `to` (counted without it). */
export function moveEntry(category: MessageCategory, id: string, to: number): MessageCategory {
  const moved = category.entries.find((entry) => entry.id === id);
  if (!moved) return category;
  const others = category.entries.filter((entry) => entry !== moved);
  const at = Math.max(0, Math.min(others.length, to));
  if (category.entries.indexOf(moved) === at) return category;
  return withEntries(category, [...others.slice(0, at), moved, ...others.slice(at)]);
}

export function replaceEntry(category: MessageCategory, id: string, document: MessageDocument): MessageCategory {
  return withEntries(
    category,
    category.entries.map((entry) => (entry.id === id ? { ...newCategoryEntry(document), id } : entry))
  );
}

export function setEntryPicture(category: MessageCategory, id: string, picture: PlannedPicture | null): MessageCategory {
  return withEntries(
    category,
    category.entries.map((entry) => (entry.id === id ? { ...withEntryPicture(entry, historyDocument(entry), picture), id } : entry))
  );
}

/** Applies a change to one category and marks the time; the same list when nothing changes. */
export function changedCategories(
  categories: readonly MessageCategory[],
  id: string,
  change: (category: MessageCategory) => MessageCategory,
  now: number
): readonly MessageCategory[] {
  const before = categories.find((category) => category.id === id);
  const after = before && change(before);
  if (!after || after === before) return categories;
  // Later than before in any case, also when the clock has been set back
  const changedAt = Math.max(now, before.changedAt + 1);
  return categories.map((category) => (category === before ? { ...after, changedAt } : category));
}

export interface MessageCategoryMerge {
  /** Categories new here, or replaced by their newer version. */
  readonly categoriesTaken: number;
  /** The names of those that came as a second one beside a version changed here. */
  readonly categoriesBeside: readonly string[];
}

/** Takes over the categories of another device. What was changed here since is never lost. */
export function mergeMessageCategories(
  categories: readonly MessageCategory[],
  incoming: readonly MessageCategory[]
): MessageCategoryMerge & { categories: MessageCategory[] } {
  const merged = [...categories];
  const categoriesBeside: string[] = [];
  let categoriesTaken = 0;
  const has = (id: string) => merged.some((category) => category.id === id);
  for (const item of incoming) {
    const taken: MessageCategory = { ...item, sharedAt: item.changedAt };
    const at = merged.findIndex(({ id }) => id === item.id);
    if (at < 0) {
      merged.push(taken);
      categoriesTaken++;
      continue;
    }
    const known = merged[at];
    // The same version, the one changed here, or one older than that taken away from here
    if (item.changedAt === known.changedAt || (known.sharedAt !== undefined && item.changedAt <= known.sharedAt)) continue;
    if (known.sharedAt === known.changedAt) {
      merged[at] = taken;
      categoriesTaken++;
      continue;
    }
    // Named by its version, so that the same file read again brings no third one
    const id = `${item.id}~${item.changedAt.toString(36)}`;
    if (has(id)) continue;
    const names = new Set(merged.map(({ name }) => name));
    let number = 2;
    while (names.has(`${item.name} (${number})`)) number++;
    const name = `${item.name} (${number})`;
    merged.push({ ...taken, id, name });
    categoriesBeside.push(name);
  }
  return { categories: newestFirst(merged), categoriesTaken, categoriesBeside };
}

const newestFirst = (categories: readonly MessageCategory[]) => [...categories].sort((a, b) => b.createdAt - a.createdAt);

/** Reads stored or foreign data; what is no category or message is left out. */
export function readMessageCategories(value: unknown): MessageCategory[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const fresh = (id: unknown): id is string => typeof id === "string" && !!id && !ids.has(id) && !!ids.add(id);
  return newestFirst(
    value.flatMap((item: Record<string, unknown> | null): MessageCategory[] => {
      const name = typeof item?.name === "string" ? categoryName(item.name) : "";
      if (!item || !name || !fresh(item.id)) return [];
      const entryIds = new Set<string>();
      const entries = (Array.isArray(item.entries) ? item.entries : []).flatMap((entry: Record<string, unknown> | null): MessageCategoryEntry[] => {
        if (typeof entry?.message !== "string" || !entry.message.trim()) return [];
        const id = typeof entry.id === "string" && entry.id && !entryIds.has(entry.id) ? entry.id : newId();
        entryIds.add(id);
        const document = parseMessageDocument(entry.document);
        return [{ id, message: entry.message, ...(document && { document }), at: Number(entry.at) || 0 }];
      });
      const createdAt = Number(item.createdAt) || 0;
      const sharedAt = Number(item.sharedAt) || 0;
      return [{ id: item.id, name, createdAt, changedAt: Number(item.changedAt) || createdAt, ...(sharedAt > 0 && { sharedAt }), entries }];
    })
  );
}

function parseStored(stored: string | null): MessageCategory[] {
  try {
    return readMessageCategories(JSON.parse(stored ?? "[]"));
  } catch {
    return [];
  }
}

const list = storedList("pp-message-categories", parseStored);

/** The newest category first; the same array until something changes. */
export const messageCategories = list.read;
export const subscribeMessageCategories = list.subscribe;

/** These changes throw when they cannot be stored. */
export function addMessageCategory(name: string, documents: readonly MessageDocument[] = []): MessageCategory {
  const now = Date.now();
  const category = { id: newId(), name: categoryName(name), createdAt: now, changedAt: now, entries: documents.map(newCategoryEntry) };
  list.store([category, ...list.read()]);
  return category;
}

export function changeMessageCategory(id: string, change: (category: MessageCategory) => MessageCategory): void {
  const before = list.read();
  const after = changedCategories(before, id, change, Date.now());
  if (after !== before) list.store(after);
}

export function deleteMessageCategory(id: string): void {
  list.store(list.read().filter((category) => category.id !== id));
}

export function addToMessageCategory(id: string, document: MessageDocument): void {
  changeMessageCategory(id, (category) => withEntries(category, [...category.entries, newCategoryEntry(document)]));
}

const SHOWN_KEY = "pp-message-category";
const FILLED_KEY = "pp-message-category-filled";

function remember(key: string, id: string): void {
  try {
    localStorage.setItem(key, id);
    list.changed();
  } catch {
    // Only a convenience
  }
}

// Their changes are announced like those of the categories
/** The category last looked at in the list of the messages; "" for the earlier messages. */
export const shownCategory = (): string => localStorage.getItem(SHOWN_KEY) ?? "";
export const rememberShownCategory = (id: string): void => remember(SHOWN_KEY, id);
export const rememberFilledCategory = (id: string): void => remember(FILLED_KEY, id);

/** Where the next message goes unless told otherwise: the category last put into, the one last looked at, or the newest. */
export function categoryToFill(categories: readonly MessageCategory[]): MessageCategory | undefined {
  const known = [localStorage.getItem(FILLED_KEY), shownCategory()].flatMap((key) => categories.find(({ id }) => id === key) ?? []);
  return known[0] ?? categories[0];
}

/** These versions have been taken away to another device. */
export function markCategoriesShared(shared: readonly MessageCategory[]): void {
  const versions = new Map(shared.map(({ id, changedAt }) => [id, changedAt]));
  list.store(list.read().map((category) => (versions.has(category.id) ? { ...category, sharedAt: versions.get(category.id) } : category)));
}

export function mergeIntoMessageCategories(incoming: readonly MessageCategory[]): MessageCategoryMerge {
  if (!incoming.length) return { categoriesTaken: 0, categoriesBeside: [] };
  const { categories, ...result } = mergeMessageCategories(list.read(), incoming);
  list.store(categories);
  return result;
}
