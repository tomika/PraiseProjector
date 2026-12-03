/**
 * Where a word may be split into syllables, by song language.
 *
 * - Hungarian: built-in rules (`hungarian.ts`). With the optional pattern
 *   module installed, the patterns may move a break within its consonant
 *   cluster (compounds: "meg-áld", "Szent-lé-lek"); where they are silent
 *   (single-letter syllables, long digraphs) the rules stand.
 * - Other languages: the installed pattern module, otherwise no syllabifier
 *   (`null`), and the caller keeps its own fallback.
 */
import { hungarianRuleBreaks } from "./hungarian";
import { liangBreaks, type LiangPatterns } from "./liang";
import type { SyllableBreak } from "./types";

export type { SyllableBreak } from "./types";

const installed = new Map<string, LiangPatterns>();
const caches = new Map<string, Map<string, readonly SyllableBreak[] | null>>();
const listeners = new Set<() => void>();
let revision = 0;
const CACHE_LIMIT = 20000;
let loader: ((language: string) => void) | null = null;
const requested = new Set<string>();

/**
 * Lets the app load a stored pattern module lazily: called once per language
 * the first time one of its words is syllabified without patterns in memory.
 */
export function setHyphenationLoader(load: ((language: string) => void) | null) {
  loader = load;
  requested.clear();
}

/** Installs (or with `null` removes) the pattern module of a song language. */
export function setHyphenationPatterns(language: string, patterns: LiangPatterns | null) {
  if (patterns) installed.set(language, patterns);
  else {
    // A language that was asked for relays out too: its module may have arrived meanwhile.
    const wasRequested = requested.delete(language);
    if (!installed.delete(language) && !wasRequested) return;
  }
  caches.delete(language);
  revision += 1;
  for (const listener of [...listeners]) listener();
}

export function hasHyphenationPatterns(language: string) {
  return installed.has(language);
}

/** Changes whenever a module is installed or removed: part of layout cache keys. */
export function hyphenationRevision() {
  return revision;
}

export function subscribeHyphenation(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function compute(language: string, word: string): readonly SyllableBreak[] | null {
  const patterns = installed.get(language);
  if (language === "hu") {
    const rules = hungarianRuleBreaks(word);
    if (!patterns) return rules.map(({ offset, insert }) => (insert ? { offset, insert } : { offset }));
    const suggested = liangBreaks(patterns, word);
    return rules.map(({ offset, insert, low, high }) => {
      const moved = suggested.find((candidate) => candidate >= low && candidate <= high);
      if (moved == null || moved === offset) return insert ? { offset, insert } : { offset };
      return { offset: moved };
    });
  }
  return patterns ? liangBreaks(patterns, word).map((offset) => ({ offset })) : null;
}

/**
 * Syllable breaks of one word (letters only, no spaces or punctuation), in
 * order, or `null` when the language has no syllabifier.
 */
export function syllableBreaks(language: string | undefined, word: string): readonly SyllableBreak[] | null {
  if (!language || !word || word.normalize("NFC") !== word) return null;
  if (loader && !installed.has(language) && !requested.has(language)) {
    requested.add(language);
    loader(language);
  }
  let cache = caches.get(language);
  if (!cache) caches.set(language, (cache = new Map()));
  const cached = cache.get(word);
  if (cached !== undefined) return cached;
  const result = compute(language, word);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(word, result);
  return result;
}
