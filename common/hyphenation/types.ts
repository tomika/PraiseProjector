/** A place inside a word where a syllable ends. */
export interface SyllableBreak {
  /** UTF-16 offset in the word: the syllable ends before this character. */
  readonly offset: number;
  /**
   * Display-only letters the left syllable gains when the word is split here,
   * e.g. "z" for "as|szony" → "asz-szony". Never part of the lyric text.
   */
  readonly insert?: string;
}
