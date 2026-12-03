/**
 * Rule-based Hungarian syllabification (no dictionary, no external data).
 *
 * - The consonant digraphs cs, dz, dzs, gy, ly, ny, sz, ty, zs are one sound;
 *   their long forms (ccs, ddz, ddzs, ggy, lly, nny, ssz, tty, zzs) are split
 *   with the letter doubled: "asszony" → "asz-szony" (the "z" is display-only).
 * - Between two vowels, a lone consonant starts the next syllable (V-CV); of
 *   more consonants only the last one does (VC-CV, VCC-CV). Two neighbouring
 *   vowels belong to different syllables (fi-ú).
 * - A consonant-final verbal prefix before a vowel ends its own syllable
 *   (meg-áld, el-indul, át-ölel), as do a few compounds frequent in songs.
 *   Elsewhere a compound boundary that the rules miss is left to the optional
 *   pattern module (see `syllables.ts`).
 */
import { isVowel } from "../stringTools";
import type { SyllableBreak } from "./types";

/** A syllable break plus the range of offsets its consonant cluster allows. */
export interface RuleBreak extends SyllableBreak {
  /** Offset right after the vowel before the cluster. */
  readonly low: number;
  /** Offset of the vowel after the cluster. */
  readonly high: number;
}

const DIGRAPHS = ["dzs", "cs", "dz", "gy", "ly", "ny", "sz", "ty", "zs"];
const HUNGARIAN_VOWELS = new Set("aáeéiíoóöőuúüű");

/** Consonant-final prefixes; vowel-final ones already end a syllable. */
const PREFIXES = ["ellen", "szét", "meg", "fel", "föl", "túl", "át", "el"];

/** Word starts that look like a prefix before a vowel but are not one. */
const NOT_PREFIXED = [
  /^megint/,
  /^el(ev|eg|ég|em(?!el|észt)|eje|ef|einte|eink|ő|öl|ől|é(?!r|nek))/,
  /^fel(e$|ek$|ed|eb|ez|em$|ét|eség|el|et|ejt|é(?!r)|ül$|ől)/,
  /^föl(é|ö|e$)/,
  /^átok/,
  /^ellené/,
];

/** Compounds frequent in songs, "|" at the boundary the rules would miss. */
const COMPOUNDS = ["menny|orsz", "szent|ír", "szent|aty", "úr|asztal", "vég|ítél", "örök|élet", "köz|ség"].map((entry) => ({
  start: entry.replace("|", ""),
  at: entry.indexOf("|"),
}));

const isHungarianVowel = (ch: string) => HUNGARIAN_VOWELS.has(ch) || isVowel(ch);

interface Sound {
  readonly start: number;
  readonly end: number;
  readonly vowel: boolean;
  /** Long digraph: the letters that its first half gains when split. */
  readonly tail?: string;
}

function sounds(word: string, lower: string): Sound[] {
  const result: Sound[] = [];
  let i = 0;
  while (i < lower.length) {
    const ch = lower[i];
    const long = lower[i + 1] === ch ? DIGRAPHS.find((digraph) => digraph[0] === ch && lower.startsWith(digraph, i + 1)) : undefined;
    if (long) {
      const end = i + 1 + long.length;
      result.push({ start: i, end, vowel: false, tail: word.slice(i + 2, end) });
      i = end;
      continue;
    }
    const digraph = DIGRAPHS.find((candidate) => lower.startsWith(candidate, i));
    if (digraph) {
      result.push({ start: i, end: i + digraph.length, vowel: false });
      i += digraph.length;
      continue;
    }
    result.push({ start: i, end: i + 1, vowel: isHungarianVowel(ch) });
    i += 1;
  }
  return result;
}

/** Breaks of a word part that has no forced boundary inside. */
function ruleBreaks(word: string, lower: string, base: number, out: RuleBreak[]) {
  const list = sounds(word, lower);
  let previousVowel = -1;
  list.forEach((sound, index) => {
    if (!sound.vowel) return;
    if (previousVowel >= 0) {
      const low = list[previousVowel].end;
      const high = sound.start;
      if (index === previousVowel + 1) out.push({ offset: base + high, low: base + low, high: base + high });
      else {
        const last = list[index - 1];
        if (last.tail) out.push({ offset: base + last.start + 1, insert: last.tail, low: base + low, high: base + high });
        else out.push({ offset: base + last.start, low: base + low, high: base + high });
      }
    }
    previousVowel = index;
  });
}

/** Offset of a forced prefix or compound boundary at the start of `lower`, if any. */
function forcedBoundary(lower: string): number | undefined {
  for (const compound of COMPOUNDS) if (lower.startsWith(compound.start)) return compound.at;
  if (NOT_PREFIXED.some((pattern) => pattern.test(lower))) return undefined;
  for (const prefix of PREFIXES) {
    if (!lower.startsWith(prefix)) continue;
    const rest = lower.slice(prefix.length);
    if (rest.length >= 2 && HUNGARIAN_VOWELS.has(rest[0])) return prefix.length;
    // "meg|gyógyít": the prefix's last letter and the digraph after it only look like a long digraph.
    const last = prefix[prefix.length - 1];
    const digraph = DIGRAPHS.find((candidate) => candidate[0] === last && rest.startsWith(candidate));
    if (digraph && [...rest.slice(digraph.length)].some((ch) => HUNGARIAN_VOWELS.has(ch))) return prefix.length;
  }
  return undefined;
}

/**
 * Syllable breaks of one Hungarian word (letters only), in order, with the
 * cluster range of each. Single-letter syllables count (Á-men, fi-ú).
 */
export function hungarianRuleBreaks(word: string): RuleBreak[] {
  let lower = "";
  for (const ch of word) {
    const low = ch.toLowerCase();
    lower += low.length === ch.length ? low : ch;
  }
  const out: RuleBreak[] = [];
  let base = 0;
  for (;;) {
    const part = lower.slice(base);
    const at = forcedBoundary(part);
    if (at == null) {
      ruleBreaks(word.slice(base), part, base, out);
      return out;
    }
    ruleBreaks(word.slice(base, base + at), part.slice(0, at), base, out);
    // The consonants around the boundary form one cluster: a pattern module may still move it.
    let low = at;
    while (low > 0 && !isHungarianVowel(part[low - 1])) low -= 1;
    let high = at;
    while (high < part.length && !isHungarianVowel(part[high])) high += 1;
    out.push({ offset: base + at, low: base + low, high: base + high });
    base += at;
  }
}
