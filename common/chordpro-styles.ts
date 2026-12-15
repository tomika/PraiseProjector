/**
 * ChordPro styling contract — shared across the Electron main process, the renderer,
 * the browser client and the backend.
 *
 * Only the wire/settings shape lives here. The factories that build concrete styles
 * (`defaultDisplayProperties`, `defaultStyles`, `createDefaultChordProStylesSettings`,
 * `normalizeChordProStyles`) need a localizer, font names and dark-mode context, so they
 * stay in `chordpro/chordpro_styles.ts` and re-export these types for their own callers.
 *
 * Keeping the types here is what allows `common/` to stay dependency-free: `cloudApi.ts`
 * and `electron/webserver.ts` need the shape, not the behavior.
 */

export type ChordProDisplayProperties = {
  horizontalMargin: number;
  verticalMargin: number;
  tagFont: string;
  tagColor: string;
  tagLyricsGap: number;
  chordFont: string;
  chordLineHeight: number;
  chordTextColor: string;
  unknownChordTextColor: string;
  chordBorder: number;
  lyricsFont: string;
  lyricsLineHeight: number;
  lyricsTextColor: string;
  chordLyricSep: number;
  sectionBreakColor: string;
  highlightColor: string;
  chordBoxColor: string;
  cursorColor: string;
  backgroundColor: string;
  lineColor: string;
  selectedTextBg: string;
  selectedTextFg: string;
  commentBg: string;
  commentFg: string;
  commentBorder: string;
  guitarChordSize: {
    width: number;
    height: number;
  };
  pianoChordSize: {
    width: number;
    height: number;
  };
  markUnderscoreColor: string;
  /**
   * How readily a word is stretched (gaps opened inside it) so that its chords
   * stay exactly above their letters, instead of moving the chords: 0 never
   * stretches, 100 stretches whenever it helps. See `wordStretchWeight`.
   */
  wordStretch: number;
  /**
   * How a chord meets its letter, 0–100: 0 puts the chord's left edge at the
   * letter's left edge, 100 the centre of the chord's first character above
   * the letter's centre.
   */
  chordAlign: number;
  /**
   * Whether a chord reaching over the letters of a neighbouring word costs
   * extra (so space opens between the words instead).
   */
  avoidWordOverhang: boolean;
  /**
   * The chip behind a section label, separately for labels shown above their
   * rows (`inlineTagChip*`) and labels in the lane beside them (`laneTagChip*`):
   * whether it is drawn, background colour, border colour, border width and
   * corner radius in pixels, and the opacity (0–100) of background and border
   * together; the label's text stays opaque. Read-only views only.
   */
  inlineTagChipShow: boolean;
  inlineTagChipBg: string;
  inlineTagChipBorderColor: string;
  inlineTagChipBorderWidth: number;
  inlineTagChipRadius: number;
  inlineTagChipOpacity: number;
  laneTagChipShow: boolean;
  laneTagChipBg: string;
  laneTagChipBorderColor: string;
  laneTagChipBorderWidth: number;
  laneTagChipRadius: number;
  laneTagChipOpacity: number;
  /**
   * Labels above their rows only: the space above the label (the section
   * separation, 10 px before these fields existed) and the visible space
   * between the label and its section's first row, in pixels, scaled with the
   * fonts. A first row without chords also gets an automatic clearance for its
   * accents (see `song-layout.ts`), so the gap looks alike with and without
   * chords. Read-only views only.
   */
  inlineTagSpaceBefore: number;
  inlineTagSpaceAfter: number;
};

/** The section-label chip fields of one placement; see `tagChipStyle`. */
export type TagChipPlacement = "inline" | "lane";

export interface TagChipStyle {
  readonly show: boolean;
  readonly bg: string;
  readonly borderColor: string;
  readonly borderWidth: number;
  readonly radius: number;
  readonly opacity: number;
}

/** The chip style of one label placement, read from the flat display fields. */
export function tagChipStyle(display: ChordProDisplayProperties, placement: TagChipPlacement): TagChipStyle {
  const inline = placement === "inline";
  const bg = (inline ? display.inlineTagChipBg : display.laneTagChipBg) ?? "grey";
  return {
    show: (inline ? display.inlineTagChipShow : display.laneTagChipShow) ?? inline,
    bg,
    // No visible frame by default: the border takes the background colour.
    borderColor: (inline ? display.inlineTagChipBorderColor : display.laneTagChipBorderColor) ?? bg,
    borderWidth: (inline ? display.inlineTagChipBorderWidth : display.laneTagChipBorderWidth) ?? 1,
    radius: (inline ? display.inlineTagChipRadius : display.laneTagChipRadius) ?? 5,
    opacity: (inline ? display.inlineTagChipOpacity : display.laneTagChipOpacity) ?? 100,
  };
}

export type ChordProDirectiveStyle = {
  prefix?: string;
  font?: string;
  fg?: string;
  bg?: string;
  height?: number;
  align?: string;
  indent?: number;
  hidden?: boolean;
};

export type ChordProDirectiveStyles = Record<string, ChordProDirectiveStyle>;

export type ChordProThemeStyles = {
  display: ChordProDisplayProperties;
  directives: ChordProDirectiveStyles;
};

export type ChordProStylesSettings = {
  light: ChordProThemeStyles;
  dark: ChordProThemeStyles;
};
