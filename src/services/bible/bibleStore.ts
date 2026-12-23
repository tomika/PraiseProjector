import localforage from "localforage";
import type { BibleInfo, BibleText } from "../../../common/bible";
import { sha256Hex } from "../../../common/sha256";
import { PRAISEPROJECTOR_WEBSITE_URL } from "../../../common/site-urls";
import { readBibleModules } from "./bibleModule";

/**
 * The Bibles of this device (IndexedDB). They stay here: most translations are protected, so an
 * imported text is never synchronized, shared with other devices or put into a backup.
 */

const store = localforage.createInstance({ name: "pp-bibles", storeName: "bibles" });
const INFO = "info:";
const TEXT = "text:";

/** null until the list has been read. */
let installed: readonly BibleInfo[] | null = null;
let loading: Promise<void> | null = null;
/** The last opened Bible: a text is several megabytes, so only one is kept in memory. */
let opened: BibleText | null = null;
const listeners = new Set<() => void>();

function setInstalled(next: readonly BibleInfo[]): void {
  installed = [...next].sort((a, b) => a.title.localeCompare(b.title));
  for (const listener of [...listeners]) listener();
}

function readInstalled(): Promise<void> {
  loading ??= (async () => {
    const keys = (await store.keys()).filter((key) => key.startsWith(INFO));
    const infos = await Promise.all(keys.map((key) => store.getItem<BibleInfo>(key)));
    setInstalled(infos.filter((info) => info !== null));
  })().catch((error) => {
    console.warn("Bible", "Could not read the installed Bibles", error);
    loading = null;
    if (!installed) setInstalled([]);
  });
  return loading;
}

export function installedBibles(): readonly BibleInfo[] | null {
  return installed;
}

export function subscribeBibles(listener: () => void): () => void {
  listeners.add(listener);
  void readInstalled();
  return () => listeners.delete(listener);
}

export async function openBible(id: string): Promise<BibleText | null> {
  if (opened?.id === id) return opened;
  const bible = await store.getItem<BibleText>(TEXT + id);
  if (bible) opened = bible;
  return bible;
}

export async function removeBible(id: string): Promise<void> {
  await readInstalled();
  await store.removeItem(INFO + id);
  await store.removeItem(TEXT + id);
  if (opened?.id === id) opened = null;
  setInstalled((installed ?? []).filter((info) => info.id !== id));
}

/** Stores the Bibles of a module file; one with the same abbreviation is replaced. */
export async function importBibles(bytes: Uint8Array, fileName: string): Promise<BibleInfo[]> {
  const bibles = readBibleModules(bytes, fileName);
  await readInstalled();
  const infos: BibleInfo[] = [];
  for (const bible of bibles) {
    const { id, abbreviation, title, language, rightToLeft } = bible;
    const info: BibleInfo = { id, abbreviation, title, language, rightToLeft };
    // The text first: an entry in the list must always open
    await store.setItem(TEXT + id, bible);
    await store.setItem(INFO + id, info);
    opened = bible;
    infos.push(info);
  }
  setInstalled([...(installed ?? []).filter(({ id }) => !infos.some((info) => info.id === id)), ...infos]);
  return infos;
}

export interface BibleDownload {
  readonly id: string;
  readonly title: string;
  readonly file: string;
  readonly size: number;
  readonly sha256: string;
}

/** Public domain texts offered from the project's own site. */
export const BIBLE_DOWNLOADS: readonly BibleDownload[] = [
  {
    id: "karoli",
    title: "Károli Gáspár, 1908",
    file: "karoli-1908.zip",
    size: 1953040,
    sha256: "3593124646aac94e6391da2228ebec02d95bfa2559855f177aa677c2caaa3255",
  },
];

export class BibleDownloadError extends Error {
  constructor(readonly reason: "network" | "integrity") {
    super(reason);
  }
}

export async function downloadBible(download: BibleDownload, signal?: AbortSignal): Promise<BibleInfo[]> {
  let bytes: Uint8Array;
  try {
    const response = await fetch(`${PRAISEPROJECTOR_WEBSITE_URL}/bibles/${download.file}`, { signal, credentials: "omit" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn("Bible", `Could not download ${download.file}`, error);
    throw new BibleDownloadError("network");
  }
  if (sha256Hex(bytes) !== download.sha256) throw new BibleDownloadError("integrity");
  return importBibles(bytes, download.file);
}
