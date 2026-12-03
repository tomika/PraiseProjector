/**
 * Optional hyphenation pattern modules on this device: download on the user's
 * request, SHA-256 check, IndexedDB storage, and lazy loading into the
 * syllabifier (`common/hyphenation/syllables.ts`) the first time a song of the
 * module's language is laid out. One module per song language.
 */
import localforage from "localforage";
import { parseLiangPatterns } from "../../../common/hyphenation/liang";
import {
  HYPHENATION_MODULES,
  HYPHENATION_PATTERNS_COMMIT,
  hyphenationModuleById,
  hyphenationModuleFileUrl,
  type HyphenationModule,
} from "../../../common/hyphenation/modules";
import { setHyphenationLoader, setHyphenationPatterns } from "../../../common/hyphenation/syllables";
import { getSHA256Hash } from "../../../common/pp-utils";

interface StoredModule {
  readonly id: string;
  readonly commit: string;
  /** File name → file text. */
  readonly files: Readonly<Record<string, string>>;
}

const store = localforage.createInstance({ name: "pp-hyphenation", storeName: "modules" });
const KEY_PREFIX = "module:";

let installedIds: readonly string[] = [];
let installedLoaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

function setInstalled(ids: readonly string[]) {
  installedIds = HYPHENATION_MODULES.filter((module) => ids.includes(module.id)).map((module) => module.id);
  emit();
}

function readInstalled(): Promise<void> {
  installedLoaded ??= store
    .keys()
    .then((keys) => setInstalled(keys.filter((key) => key.startsWith(KEY_PREFIX)).map((key) => key.slice(KEY_PREFIX.length))))
    .catch((error) => console.warn("Hyphenation", "Could not read the installed modules", error));
  return installedLoaded;
}

export function installedHyphenationModuleIds(): readonly string[] {
  return installedIds;
}

export function subscribeHyphenationModules(listener: () => void): () => void {
  listeners.add(listener);
  void readInstalled();
  return () => listeners.delete(listener);
}

function register(module: HyphenationModule, stored: StoredModule) {
  let patterns = "";
  let exceptions = "";
  for (const entry of module.files) {
    const text = stored.files[entry.name] ?? "";
    if (entry.kind === "patterns") patterns += `\n${text}`;
    else exceptions += `\n${text}`;
  }
  setHyphenationPatterns(module.language, parseLiangPatterns(patterns, exceptions));
}

async function loadLanguage(language: string) {
  await readInstalled();
  const id = installedIds.find((candidate) => hyphenationModuleById(candidate)?.language === language);
  const module = id ? hyphenationModuleById(id) : undefined;
  if (!module) return;
  try {
    const stored = await store.getItem<StoredModule>(KEY_PREFIX + module.id);
    if (stored) register(module, stored);
  } catch (error) {
    console.warn("Hyphenation", `Could not load the ${module.id} module`, error);
  }
}

let started = false;
/** Other windows of the app (e.g. the projector) share the storage but not the memory. */
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("pp-hyphenation-modules") : null;

function announce(language: string) {
  channel?.postMessage({ language });
}

/** Lets the syllabifier load installed modules on demand. Idempotent. */
export function startHyphenationModules() {
  if (started) return;
  started = true;
  setHyphenationLoader((language) => {
    // Never inside a layout pass: the patterns arrive later and trigger a relayout.
    setTimeout(() => void loadLanguage(language), 0);
  });
  channel?.addEventListener("message", (event: MessageEvent<{ language?: unknown }>) => {
    const language = event.data?.language;
    if (typeof language !== "string") return;
    installedLoaded = null;
    // Dropping the patterns lets the next layout of that language load the current module.
    setHyphenationPatterns(language, null);
  });
}

export class HyphenationDownloadError extends Error {
  constructor(
    message: string,
    readonly reason: "network" | "integrity" | "storage"
  ) {
    super(message);
  }
}

/** Downloads, checks and stores a module, replacing another module of the same language. */
export async function installHyphenationModule(id: string, signal?: AbortSignal): Promise<void> {
  const module = hyphenationModuleById(id);
  if (!module) throw new Error(`Unknown hyphenation module ${id}`);
  const files: Record<string, string> = {};
  for (const entry of module.files) {
    let text: string;
    try {
      const response = await fetch(hyphenationModuleFileUrl(entry.name), { signal, cache: "no-store", credentials: "omit" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      text = await response.text();
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new HyphenationDownloadError(`${entry.name}: ${String(error)}`, "network");
    }
    if ((await getSHA256Hash(text)) !== entry.sha256) throw new HyphenationDownloadError(`${entry.name}: checksum mismatch`, "integrity");
    files[entry.name] = text;
  }
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  await readInstalled();
  const replaced = installedIds.filter((other) => other !== id && hyphenationModuleById(other)?.language === module.language);
  try {
    await store.setItem<StoredModule>(KEY_PREFIX + id, { id, commit: HYPHENATION_PATTERNS_COMMIT, files });
    for (const other of replaced) await store.removeItem(KEY_PREFIX + other);
  } catch (error) {
    throw new HyphenationDownloadError(String(error), "storage");
  }
  setInstalled([...installedIds.filter((other) => !replaced.includes(other)), id]);
  register(module, { id, commit: HYPHENATION_PATTERNS_COMMIT, files });
  announce(module.language);
}

export async function removeHyphenationModule(id: string): Promise<void> {
  const module = hyphenationModuleById(id);
  try {
    await store.removeItem(KEY_PREFIX + id);
  } catch (error) {
    throw new HyphenationDownloadError(String(error), "storage");
  }
  setInstalled(installedIds.filter((other) => other !== id));
  if (!module) return;
  setHyphenationPatterns(module.language, null);
  announce(module.language);
}
