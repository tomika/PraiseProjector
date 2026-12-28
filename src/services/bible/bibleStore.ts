import localforage from "localforage";
import type { BibleInfo, BibleText } from "../../../common/bible";
import { sha256Hex } from "../../../common/sha256";
import { PRAISEPROJECTOR_WEBSITE_URL } from "../../../common/site-urls";
import { parseBibleCatalog, type BibleDownload } from "./bibleCatalog";
import { readBibleModules } from "./bibleModule";

/**
 * The Bibles of this device (IndexedDB). They stay here: most translations are protected, so an
 * imported text is never synchronized, stored on other devices or put into a backup. The clients
 * that lead this host's projection may read the chapter they open (messageControl/host.ts).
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

/** The Bibles of this device, read when they have not been yet. */
export async function loadInstalledBibles(): Promise<readonly BibleInfo[]> {
  await readInstalled();
  return installed ?? [];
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
    const { books: _books, ...info } = bible;
    const { id } = info;
    // The text first: an entry in the list must always open
    await store.setItem(TEXT + id, bible);
    await store.setItem(INFO + id, info);
    opened = bible;
    infos.push(info);
  }
  setInstalled([...(installed ?? []).filter(({ id }) => !infos.some((info) => info.id === id)), ...infos]);
  return infos;
}

export class BibleDownloadError extends Error {
  constructor(readonly reason: "network" | "integrity") {
    super(reason);
  }
}

const DOWNLOAD_FOLDER = `${PRAISEPROJECTOR_WEBSITE_URL}/bibles/`;

/** What the project's site offers now. */
export async function fetchBibleCatalog(signal?: AbortSignal): Promise<BibleDownload[]> {
  const response = await fetch(`${DOWNLOAD_FOLDER}catalog.json`, { signal, credentials: "omit" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const catalog = parseBibleCatalog(await response.json());
  if (!catalog) throw new Error("Not a catalog");
  return catalog;
}

export async function downloadBible(download: BibleDownload, signal?: AbortSignal): Promise<BibleInfo[]> {
  let bytes: Uint8Array;
  try {
    const response = await fetch(DOWNLOAD_FOLDER + download.file, { signal, credentials: "omit" });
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
