/**
 * Liang's hyphenation algorithm over hyph-utf8 plain-text pattern files
 * (`hyph-xx.pat.txt`: one pattern per line; `hyph-xx.hyp.txt`: exception
 * words with hyphens). The pattern data is never bundled with the app: the
 * user downloads it as an optional module (see `modules.ts`).
 */

export interface LiangPatterns {
  /** Letters of a pattern → its inter-letter values as a digit string (letters + 1 long). */
  readonly patterns: ReadonlyMap<string, string>;
  readonly exceptions: ReadonlyMap<string, readonly number[]>;
  readonly maxLength: number;
  /** Fewest letters before the first and after the last break. */
  readonly leftMin: number;
  readonly rightMin: number;
}

const APOSTROPHE = /[’ʼ]/g;

/**
 * Syllables, not typesetting: a single first letter may stand alone (a-maz-ing),
 * but the patterns are trained for at least two letters at the end of a word.
 */
export function parseLiangPatterns(patternText: string, exceptionText = "", leftMin = 1, rightMin = 2): LiangPatterns {
  const patterns = new Map<string, string>();
  let maxLength = 0;
  for (const raw of patternText.split(/\s+/)) {
    const pattern = raw.trim().replace(APOSTROPHE, "'");
    if (!pattern || pattern.startsWith("%")) continue;
    let letters = "";
    let values = "";
    let pending = "0";
    for (const ch of pattern) {
      if (ch >= "0" && ch <= "9") pending = ch;
      else {
        values += pending;
        letters += ch;
        pending = "0";
      }
    }
    values += pending;
    if (!letters) continue;
    patterns.set(letters, values);
    maxLength = Math.max(maxLength, letters.length);
  }
  const exceptions = new Map<string, number[]>();
  for (const raw of exceptionText.split(/\s+/)) {
    const entry = raw.trim().replace(APOSTROPHE, "'").toLowerCase();
    if (!entry || entry.startsWith("%")) continue;
    const offsets: number[] = [];
    let word = "";
    for (const ch of entry) {
      if (ch === "-") offsets.push(word.length);
      else word += ch;
    }
    exceptions.set(word, offsets);
  }
  return { patterns, exceptions, maxLength, leftMin, rightMin };
}

/** Break offsets (UTF-16, inside the word) of one word made of letters. */
export function liangBreaks(data: LiangPatterns, word: string): number[] {
  if (word.normalize("NFC") !== word) return [];
  let lower = "";
  for (const ch of word) {
    const low = ch.toLowerCase();
    if (low.length !== ch.length) return [];
    lower += low;
  }
  lower = lower.replace(APOSTROPHE, "'");
  const exception = data.exceptions.get(lower);
  if (exception) return [...exception];

  const text = `.${lower}.`;
  const points = new Array<number>(text.length + 1).fill(0);
  for (let i = 0; i < text.length; ++i) {
    const limit = Math.min(text.length, i + data.maxLength);
    for (let j = i + 1; j <= limit; ++j) {
      const values = data.patterns.get(text.slice(i, j));
      if (!values) continue;
      for (let k = 0; k < values.length; ++k) {
        const value = values.charCodeAt(k) - 48;
        if (value > points[i + k]) points[i + k] = value;
      }
    }
  }
  // points[i + 1] is the value before word[i] (text has a leading dot).
  const breaks: number[] = [];
  for (let offset = data.leftMin; offset <= lower.length - data.rightMin; ++offset) if (points[offset + 1] % 2 === 1) breaks.push(offset);
  return breaks;
}
