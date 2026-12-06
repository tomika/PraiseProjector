import { ChordProChordBase, getChordSystem } from "../chordpro/chordpro_base";

/**
 * Port of C# ChordMap class from SongImporterForm
 * Maps original chord notations to normalized forms
 */
export class ChordMap {
  private map: Map<string, string> = new Map();

  /**
   * Add or update a chord mapping
   */
  set(original: string, normalized: string): void {
    this.map.set(original, normalized);
  }

  /**
   * Get normalized form of a chord
   */
  get(original: string): string | undefined {
    return this.map.get(original);
  }

  /**
   * Get all original chords
   */
  getOriginals(): string[] {
    return Array.from(this.map.keys());
  }

  /**
   * Get all normalized chords
   */
  getNormalized(): string[] {
    return Array.from(this.map.values());
  }

  /**
   * Get count of mappings
   */
  get count(): number {
    return this.map.size;
  }

  /**
   * Clear all mappings
   */
  clear(): void {
    this.map.clear();
  }

  /**
   * Get all entries as array of [original, normalized] pairs
   */
  getEntries(): Array<[string, string]> {
    return Array.from(this.map.entries());
  }
}

export type ChordDetectionMode = -1 | 0 | 1;

export type ChordMapBuildResult = {
  map: ChordMap | null;
  hMode: ChordDetectionMode;
  lcMollMode: ChordDetectionMode;
};

/**
 * Chord normalization utilities
 */
export class ChordNormalizer {
  private static readonly mollPattern = /m(?!aj)(?:oll)?/i;
  private static readonly chordPattern = /^(#?)([a-h])(#|b|[ei]?sz?)?(m|moll?)?((?:maj|sus|add|b|#|[0-9])*)$/i;
  /** Any other modifier is kept as written when the app reads it: "7(b9)", "m7(5#,9#)", "6/9".
   *  The "s" of "As"/"Es" never takes the first letter of "sus": "Bsus4(b9)" is B + sus4(b9). */
  private static readonly extendedChordPattern = /^(#?)([a-h])(#|b|[ei]?sz?(?!us))?(m(?!aj)|moll?)?(\S.*)$/i;
  private static readonly chordTrimmingPattern = /^[ \n\t\r,|.]+|[ \n\t\r,|.]+$/g;

  /**
   * The chord and its basses. A slash starts a bass only outside the chord's own
   * parentheses and before a note that no degree follows: "C7(b9/b13)", "C6/9" and
   * "C7/b9" are one chord, "C7(b9)/E" and "(Am/C)" have a bass.
   */
  static splitBass(chord: string): string[] {
    const parts: string[] = [];
    // A chord wrapped in parentheses, "(Am/C)", has its slashes one level deeper.
    const outside = chord.startsWith("(") ? 1 : 0;
    let depth = 0;
    let start = 0;
    for (let i = 0; i < chord.length; i++) {
      const c = chord[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "/" && depth <= outside && /^\s*#?[a-h](?![0-9])/i.test(chord.slice(i + 1))) {
        parts.push(chord.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(chord.slice(start));
    return parts;
  }

  static extractMainNotes(chord: string): string[] {
    const notes: string[] = [];

    for (const segment of this.splitBass(chord)) {
      let token = segment.trim();
      if (token.startsWith("(")) token = token.substring(1).trim();
      if (token.startsWith("#")) token = token.substring(1).trim();

      if (token.length > 1) {
        const second = token.substring(1, 2);
        notes.push(second === "b" || second === "#" ? token.substring(0, 2) : token.substring(0, 1));
      } else if (token.length === 1) {
        notes.push(token);
      }
    }

    return notes;
  }

  static tryDetermineHMode(chords: Iterable<string>): ChordDetectionMode {
    let hasH = false;
    let hasB = false;
    let hasBb = false;

    for (const chord of chords) {
      for (const segment of this.extractMainNotes(chord)) {
        const token = segment.trim().toLowerCase();
        if (token === "bb") hasBb = true;
        else if (token === "b") hasB = true;
        if (token === "h") hasH = true;
      }
    }

    if ((hasBb && hasH) || hasB) return -1;
    if (hasH || !hasB) return 1;
    if (hasBb) return 0;
    return -1;
  }

  static tryDetermineLCMollMode(chords: Iterable<string>): ChordDetectionMode {
    let hasUpper = false;
    let hasLower = false;
    let hasExplicitMoll = false;

    for (const chord of chords) {
      const explicitMoll = this.mollPattern.test(chord);
      if (explicitMoll) hasExplicitMoll = true;

      for (const segment of this.extractMainNotes(chord)) {
        const token = segment.trim();
        if (!token) continue;

        const firstChar = token.substring(0, 1);
        if (firstChar.toUpperCase() === firstChar) hasUpper = true;
        else if (!explicitMoll) hasLower = true;
      }
    }

    if (hasUpper && hasLower) {
      return hasExplicitMoll ? -1 : 1;
    }

    return 0;
  }

  /** The editor reads "C" + the modifier whole, as a known chord: what the importer keeps, the editor understands. */
  private static appReadsModifier(modifier: string): boolean {
    const parsed = new ChordProChordBase(getChordSystem("S"), `C${modifier}`);
    return !parsed.prefix && !parsed.suffix && !parsed.bassNote && parsed.chordInfo !== null;
  }

  private static trimChordToken(chord: string): string {
    return chord.replace(this.chordTrimmingPattern, "");
  }

  private static normalizeSingleChord(chord: string, sourceUsesH: boolean, lowercaseMoll: boolean, bassOnly: boolean): string {
    const token = this.trimChordToken(chord);
    let match = this.chordPattern.exec(token);
    let extended = false;
    if (!match && !bassOnly) {
      match = this.extendedChordPattern.exec(token);
      extended = true;
    }
    if (!match) return "";

    const accidentalPrefix = match[1] ?? "";
    const note = match[2] ?? "";
    const shift = match[3] ?? "";
    let mode = match[4] ?? "";
    let modifiers = match[5] ?? "";
    // A capital M alone means major, as in the app: CM7 is C major seventh.
    if (mode === "M") {
      mode = "";
      modifiers = `M${modifiers}`;
    }

    let normalized = note.toUpperCase();
    const shiftValue = shift.toLowerCase();

    if (accidentalPrefix || shiftValue === "#" || shiftValue.startsWith("is")) normalized += "#";
    else if (shiftValue === "b" || shiftValue.startsWith("es") || shiftValue.startsWith("s")) normalized += "b";

    if (!sourceUsesH) {
      if (normalized === "Bb") normalized = "B";
      else if (normalized === "B") normalized = "H";
    }

    if (/^moll?/i.test(mode)) mode = "m";
    else if (lowercaseMoll && note === note.toLowerCase()) mode = `m${mode}`;

    if (extended && !this.appReadsModifier(mode + modifiers)) return "";
    return bassOnly ? normalized : `${normalized}${mode}${modifiers}`;
  }

  /**
   * Normalize chord according to the original importer rules.
   */
  static normalize(chord: string, sourceUsesH: boolean, lowercaseMoll: boolean): string {
    let workingChord = chord;
    let prefix = "";
    let suffix = "";

    if (workingChord.startsWith("(")) {
      prefix = "(";
      workingChord = workingChord.substring(1);
    }

    // Only an unmatched parenthesis wraps the chord: "Bm7(#5)" keeps its own.
    const count = (c: string) => workingChord.split(c).length - 1;
    if (workingChord.endsWith(")") && count(")") > count("(")) {
      suffix = ")";
      workingChord = workingChord.substring(0, workingChord.length - 1);
    }

    let result = "";
    let bassOnly = false;

    for (const segment of this.splitBass(workingChord)) {
      if (result) result += "/";
      const normalizedSegment = this.normalizeSingleChord(segment, sourceUsesH, lowercaseMoll, bassOnly);
      if (!normalizedSegment) return "";
      result += normalizedSegment;
      bassOnly = true;
    }

    return `${prefix}${result}${suffix}`;
  }

  /**
   * Build chord map from a set of chords
   */
  static buildChordMap(chords: Set<string>, useH: boolean, lcMoll: boolean): ChordMap {
    const result = this.createChordMap(chords, useH ? 1 : 0, lcMoll ? 1 : 0);
    return result.map ?? new ChordMap();
  }

  static createChordMap(chords: Set<string>, hMode: ChordDetectionMode, lcMollMode: ChordDetectionMode): ChordMapBuildResult {
    const resolvedHMode = hMode < 0 ? this.tryDetermineHMode(chords) : hMode;
    const resolvedLcMollMode = lcMollMode < 0 ? this.tryDetermineLCMollMode(chords) : lcMollMode;

    const map = new ChordMap();

    if (resolvedHMode < 0 || resolvedLcMollMode < 0) {
      for (const chord of chords) {
        map.set(chord, chord);
      }

      return {
        map,
        hMode: resolvedHMode,
        lcMollMode: resolvedLcMollMode,
      };
    }

    for (const chord of chords) {
      // What it cannot read stays as written: an empty value is the user's deletion.
      const normalized = this.normalize(chord, resolvedHMode > 0, resolvedLcMollMode > 0);
      map.set(chord, normalized || chord);
    }

    return {
      map,
      hMode: resolvedHMode,
      lcMollMode: resolvedLcMollMode,
    };
  }

  /**
   * Quick test if a string could be a chord
   * Port of rxChordQuickTest regex from C#
   */
  static couldBeChord(text: string): boolean {
    // C#: ^([a-h0-9m/()-+](#|b|sz?|isz?)?(sus|add[0-9]+|maj|aug)?)+$ — the same strings
    // without "b" and "add9" read two ways ("b" is also a note, "add9" also letters and a
    // digit): a text that fails to match no longer takes exponential time.
    const pattern = /^([a-h0-9m/()+-](#|sz?|isz?)?(sus|maj|aug)?)+$/i;
    // Or a chord the app reads, as written: "Bm7(5#,9#)", "C7(b9)", but not "a," or "Hm,".
    return pattern.test(text) || (text === ChordNormalizer.trimChordToken(text) && ChordNormalizer.normalize(text, true, false) !== "");
  }

  /**
   * Count possible chords in a string (separated by whitespace)
   */
  static possibleChordCount(text: string): number {
    let count = 0;

    for (const { text: part } of ChordNormalizer.chordLineTokens(text)) {
      if (ChordNormalizer.couldBeChord(part)) {
        count++;
      }
    }

    return count;
  }

  /**
   * The words of a chord line with their columns. A chord's own parenthesis keeps its
   * spaces when it closes: "C7(b9 #11)" is one word, "C7(b9 #11" and "(intro: G" are not.
   */
  static chordLineTokens(line: string): { text: string; pos: number }[] {
    const tokens: { text: string; pos: number }[] = [];
    let start = -1;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === "(" && start >= 0) {
        let depth = 0;
        let close = -1;
        for (let j = i; j < line.length && close < 0; j++) {
          if (line[j] === "(") depth++;
          else if (line[j] === ")" && --depth === 0) close = j;
        }
        if (close > 0) {
          i = close;
          continue;
        }
      }
      if (/\s/.test(c)) {
        if (start >= 0) tokens.push({ text: line.slice(start, i), pos: start });
        start = -1;
      } else if (start < 0) start = i;
    }
    if (start >= 0) tokens.push({ text: line.slice(start), pos: start });
    return tokens;
  }
}
