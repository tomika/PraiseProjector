import type { MessageAlign, MessageDocument, MessageRun } from "../../common/message-document";

/** Word wrapping of a formatted message (pure: text is measured by the caller). */

export interface MessageFont {
  size: number;
  bold: boolean;
  italic: boolean;
}

export interface MessageFontMeasurer {
  width(text: string, font: MessageFont): number;
  /** Extent above and below the baseline. */
  extent(font: MessageFont): { ascent: number; descent: number };
}

export interface MessageFragment {
  text: string;
  /** From the left edge of its line. */
  x: number;
  width: number;
  font: MessageFont;
  /** How far the baseline of a superscript is raised. */
  rise: number;
  underline: boolean;
  colour?: string;
}

export interface MessageLine {
  align?: MessageAlign;
  /** Text offsets of the line in the message (a blank at a wrap belongs to neither line). */
  from: number;
  to: number;
  fragments: MessageFragment[];
  width: number;
  /** From the top of the block. */
  top: number;
  height: number;
  baseline: number;
}

export interface MessageLayout {
  lines: MessageLine[];
  height: number;
  /** A word was too wide for a line and had to be broken. */
  brokenWord: boolean;
}

const SUPERSCRIPT_SIZE = 0.6;
const SUPERSCRIPT_RISE = 0.4;
/** Extra space of a line, as `TextMeasurer.getLineHeight` adds it to a plain text. */
const LINE_GAP = 0.15;

type Atom = { text: string; run: MessageRun; at: number };

/** Lays out the message; `maxHeight` ends it early, soon after the text has become higher than that. */
export function layoutMessage(
  document: MessageDocument,
  base: MessageFont,
  maxWidth: number,
  measurer: MessageFontMeasurer,
  maxHeight = Infinity
): MessageLayout {
  const lines: MessageLine[] = [];
  let top = 0;
  let brokenWord = false;

  const fontOf = (run: MessageRun): MessageFont => ({
    size: base.size * (run.size ?? 1) * (run.superscript ? SUPERSCRIPT_SIZE : 1),
    bold: base.bold || !!run.bold,
    italic: base.italic || !!run.italic,
  });
  const widthOf = (atoms: readonly Atom[]) => atoms.reduce((sum, { text, run }) => sum + measurer.width(text, fontOf(run)), 0);

  const addLine = (atoms: readonly Atom[], align: MessageAlign | undefined, emptyAt = 0) => {
    const fragments: MessageFragment[] = [];
    let width = 0;
    let size = 0;
    let ascent = 0;
    let descent = 0;
    for (let i = 0; i < atoms.length; ) {
      const { run } = atoms[i];
      let text = "";
      // The pieces of one run are measured and drawn together
      for (; i < atoms.length && atoms[i].run === run; i++) text += atoms[i].text;
      const font = fontOf(run);
      const lineSize = base.size * (run.size ?? 1);
      const rise = run.superscript ? lineSize * SUPERSCRIPT_RISE : 0;
      const extent = measurer.extent(font);
      const fragmentWidth = measurer.width(text, font);
      fragments.push({ text, x: width, width: fragmentWidth, font, rise, underline: !!run.underline, colour: run.colour });
      width += fragmentWidth;
      size = Math.max(size, lineSize);
      ascent = Math.max(ascent, extent.ascent + rise);
      descent = Math.max(descent, extent.descent - rise);
    }
    if (fragments.length === 0) {
      ({ ascent, descent } = measurer.extent(base));
      size = base.size;
    }
    const gap = size * LINE_GAP;
    const height = ascent + descent + gap;
    const last = atoms[atoms.length - 1];
    lines.push({
      align,
      from: atoms[0]?.at ?? emptyAt,
      to: last ? last.at + last.text.length : emptyAt,
      fragments,
      width,
      top,
      height,
      baseline: top + gap / 2 + ascent,
    });
    top += height;
  };

  let at = 0;
  for (const { runs, align } of document.paragraphs) {
    const paragraphAt = at;
    let line: Atom[] = [];
    let lineWidth = 0;
    let spaces: Atom[] = [];
    let word: Atom[] = [];

    const placeWord = () => {
      if (word.length === 0) return;
      const width = widthOf(word);
      const spaceWidth = line.length > 0 ? widthOf(spaces) : 0;
      if (line.length > 0 && lineWidth + spaceWidth + width > maxWidth) {
        addLine(line, align);
        line = [];
        lineWidth = 0;
      } else if (line.length > 0) {
        line.push(...spaces);
        lineWidth += spaceWidth;
      }
      spaces = [];
      if (width <= maxWidth) {
        line.push(...word);
        lineWidth += width;
      } else {
        brokenWord = true;
        for (const { text, run, at: wordAt } of word) {
          let characterAt = wordAt;
          for (const character of text) {
            const atom = { text: character, run, at: characterAt };
            characterAt += character.length;
            const characterWidth = widthOf([atom]);
            if (line.length > 0 && lineWidth + characterWidth > maxWidth) {
              addLine(line, align);
              line = [];
              lineWidth = 0;
            }
            line.push(atom);
            lineWidth += characterWidth;
          }
        }
      }
      word = [];
    };

    for (const run of runs) {
      for (const text of run.text.split(/([ \t]+)/)) {
        if (!text) continue;
        if (text[0] === " " || text[0] === "\t") {
          placeWord();
          spaces.push({ text, run, at });
        } else word.push({ text, run, at });
        if (top > maxHeight) return { lines, height: top, brokenWord };
        at += text.length;
      }
    }
    placeWord();
    addLine(line, align, paragraphAt);
    at++;
  }
  return { lines, height: top, brokenWord };
}
