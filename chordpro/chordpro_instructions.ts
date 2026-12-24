// Instruction list model used by the ChordPro editor (instructions side pane,
// rendering pipeline) and by Song.ts (electron section list, projector preview).
// Extracted from chordpro_editor.ts so non-editor consumers can use it without
// pulling the full editor surface.

import { ChordProAbc, ChordProDocument, ChordProLine, ChordProSectionInfo } from "./chordpro_base";
import { isAbcjsLoaded } from "./abcjs-lazy";
import {
  formatInstructionPictures,
  isInstructionData,
  picturesOfInstructions,
  readInstructionPictures,
  withPicture,
  type PictureUse,
  type PlannedPicture,
  type SectionPlace,
} from "./instruction-pictures";
import { parseTransitionInstruction, splitInstructionLines, type TransitionInstruction } from "./transition-instruction";
import { parseTextColourInstruction, textColourToHex, TextColourState, type TextColourDirective } from "./text-colour";

export type InstructionItem = {
  value: string;
  textColour?: TextColourDirective;
  lineColours?: readonly (string | undefined)[];
  multiplier?: number;
  transpose?: number;
  info?: ChordProSectionInfo;
};

export interface InstructionColourRange {
  /** Zero-based logical lyric rows in the arranged song. The end is exclusive. */
  readonly from: number;
  readonly to: number;
  readonly colour: string;
}

const colourRangePrefix = "# pp-colour-ranges/1 ";
const maxColourPasses = 1000;

export function isInstructionColourLine(line: ChordProLine): boolean {
  return !line.isComment && !line.isInstrumental && line.textColourTarget !== "tab" && !!line.lyrics.trim();
}

function sameColours(a: readonly (string | undefined)[] = [], b: readonly (string | undefined)[] = []): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function compactColours(colours: (string | undefined)[]): (string | undefined)[] | undefined {
  while (colours.length && !colours.at(-1)) colours.pop();
  return colours.length ? colours : undefined;
}

function readColourRanges(line: string): InstructionColourRange[] | undefined {
  if (!line.startsWith(colourRangePrefix)) return;
  try {
    const data: unknown = JSON.parse(line.slice(colourRangePrefix.length));
    if (!Array.isArray(data)) return;
    return data.flatMap((entry) => {
      if (!Array.isArray(entry) || entry.length !== 3) return [];
      const [from, to, colour] = entry;
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to || typeof colour !== "string") return [];
      if (!/^(?:#[\da-f]{3}|#[\da-f]{6}|[a-z]+)$/i.test(colour)) return [];
      return [{ from, to, colour }];
    });
  } catch {
    return;
  }
}

/** Detects saved instruction colours without resolving sections against the song. */
export function hasInstructionTextColours(text: string): boolean {
  if (!text) return false;
  let ranges: InstructionColourRange[] = [];
  for (const rawLine of splitInstructionLines(text)) {
    const line = rawLine.trim();
    ranges = readColourRanges(line) ?? ranges;
    const argument = parseTextColourInstruction(line)?.argument;
    if (argument && textColourToHex(argument)) return true;
  }
  return ranges.some(({ colour }) => textColourToHex(colour) !== undefined);
}

/** One time a section sounds: its name, and which time it is (1-based). */
export interface SectionPass {
  readonly section: string;
  readonly pass: number;
}

/** One occurrence of a section that an instruction item shows (see `Instructions.itemOccurrences`). */
export type SectionOccurrence = {
  /** Index among the section's distinct occurrences (`Instructions.sectionBlocks`). */
  readonly index: number;
  readonly lines: readonly ChordProLine[];
  /** How many times the item plays this occurrence. */
  readonly multiplier: number;
  /** Which time the section's name sounds (1-based), and how many times further each repeat is. */
  readonly pass: number;
  readonly step: number;
};

export const INSTRUCTION_TRANSPOSE_MIN = -11;
export const INSTRUCTION_TRANSPOSE_MAX = 11;

/** Clamps a transpose value into the supported [-11, +11] range and returns
 *  `undefined` for 0 so the item drops back to its untransposed form. */
export function clampTranspose(value: number | undefined): number | undefined {
  if (value == null || !isFinite(value) || value === 0) return undefined;
  if (value < INSTRUCTION_TRANSPOSE_MIN) return INSTRUCTION_TRANSPOSE_MIN;
  if (value > INSTRUCTION_TRANSPOSE_MAX) return INSTRUCTION_TRANSPOSE_MAX;
  return Math.trunc(value);
}

/** Formats a transpose shift as a signed integer suffix (" +2" / " -3"). */
export function formatTransposeSuffix(transpose: number | undefined): string {
  if (!transpose) return "";
  return " " + (transpose > 0 ? "+" : "-") + Math.abs(transpose);
}

/** One lazily built ABC expansion shared by a whole lookup pass. The document
 *  caches the expansion itself, but validating that cache serializes the whole
 *  song, so a loop over many unresolved (comment) lines must not repeat it. */
export function lazyAbcExpansion(doc: ChordProDocument): () => ChordProDocument {
  let expanded: ChordProDocument | undefined;
  return () => (expanded ??= doc.expandAbc());
}

export class Instructions {
  constructor(readonly items: InstructionItem[] = []) {}
  transitionVisible?: (item: TransitionInstruction) => boolean;
  private colourDocument?: ChordProDocument;
  private rawColours: readonly (string | undefined)[] = [];
  private pendingColourRanges: readonly InstructionColourRange[] = [];
  /** The pictures planned for the projection (instruction-pictures.ts). */
  pictures: readonly PictureUse[] = [];
  /** The app's data lines this version does not know, kept as they are. */
  private unknownData: readonly string[] = [];

  get hasOnlyTransitionAnnotations(): boolean {
    const nonempty = this.items.filter((item) => item.value.trim());
    return nonempty.length > 0 && nonempty.every((item) => parseTransitionInstruction(item.value));
  }

  get hasOnlyAnnotations(): boolean {
    const items = this.items.filter((item) => item.value.trim());
    const hasData = this.hasColourRanges || this.pictures.length > 0 || this.unknownData.length > 0;
    return (items.length > 0 || hasData) && items.every((item) => item.textColour || parseTransitionInstruction(item.value));
  }

  textColours(): readonly (string | undefined)[] {
    const state = new TextColourState();
    return this.items.map(({ textColour }) => {
      if (textColour) state.apply(textColour);
      return state.colour("text");
    });
  }

  static canMerge(a: InstructionItem, b: InstructionItem | undefined): b is InstructionItem & { multiplier: number } {
    return (
      a.multiplier != null &&
      b?.multiplier != null &&
      Instructions.itemKey(a) === Instructions.itemKey(b) &&
      (a.transpose ?? 0) === (b.transpose ?? 0) &&
      sameColours(a.lineColours, b.lineColours)
    );
  }

  /** The sections as they sound one after the other, numbered like the display plan's
   *  `instructionPass`, and how many times each (by its lower-case name) sounds. */
  sectionPasses(doc: ChordProDocument): { list: SectionPass[]; counts: Map<string, number> } {
    const counts = new Map<string, number>();
    const list = Instructions.itemOccurrences(doc, this.items).flatMap((blocks, index) => {
      if (!blocks?.length) return [];
      const item = this.items[index];
      const section = item.info?.instructionName() ?? item.value;
      const key = section.toLocaleLowerCase();
      const before = counts.get(key) ?? 0;
      const multiplier = item.multiplier ?? 1;
      counts.set(key, before + multiplier);
      return Array.from({ length: Math.min(multiplier, maxColourPasses) }, (_, time) => ({ section, pass: before + time + 1 }));
    });
    return { list, counts };
  }

  private colourPasses(doc: ChordProDocument) {
    return Instructions.itemOccurrences(doc, this.items).flatMap((blocks, index) => {
      if (!blocks?.length) return [];
      const item = this.items[index];
      return Array.from({ length: Math.min(item.multiplier ?? 1, maxColourPasses) }, (_, pass) => ({
        item,
        length: blocks[pass % blocks.length].lines.filter(isInstructionColourLine).length,
      }));
    });
  }

  static expandedColourPasses(blocks: readonly SectionOccurrence[], count: number): readonly SectionOccurrence[] {
    if (!blocks.length) return blocks;
    return Array.from({ length: Math.min(count, maxColourPasses) }, (_, pass) => ({ ...blocks[pass % blocks.length], multiplier: 1 }));
  }

  get hasColourRanges(): boolean {
    return this.pendingColourRanges.length > 0 || this.rawColours.length > 0 || this.items.some((item) => item.lineColours?.length);
  }

  rawLineColour(index: number): string | undefined {
    return this.rawColours[index];
  }

  colourRanges(doc = this.colourDocument): InstructionColourRange[] {
    if (this.pendingColourRanges.length) return [...this.pendingColourRanges];
    if (!doc || !this.hasColourRanges) return [];
    const passes = this.colourPasses(doc);
    const colours = passes.length
      ? passes.flatMap(({ item, length }) => Array.from({ length }, (_, row) => item.lineColours?.[row]))
      : this.rawColours;
    const ranges: InstructionColourRange[] = [];
    for (let from = 0; from < colours.length; ) {
      const colour = colours[from];
      let to = from + 1;
      while (to < colours.length && colours[to] === colour) ++to;
      if (colour) ranges.push({ from, to, colour });
      from = to;
    }
    return ranges;
  }

  /** Rebinds ranges to the current passes before the editor can reorder them. */
  private bindColourRanges(doc: ChordProDocument, ranges: readonly InstructionColourRange[], fallbacks?: Map<InstructionItem, string>) {
    const passes = this.colourPasses(doc);
    const rawLength = doc.lines.filter(isInstructionColourLine).length;
    const length = passes.length ? passes.reduce((sum, pass) => sum + pass.length, 0) : rawLength;
    if (ranges.some((range) => range.to > length)) {
      this.pendingColourRanges = ranges;
      return;
    }
    this.pendingColourRanges = [];
    const colours: (string | undefined)[] = Array.from({ length });
    if (fallbacks) {
      let offset = 0;
      for (const { item, length: rows } of passes) {
        colours.fill(fallbacks.get(item), offset, offset + rows);
        offset += rows;
      }
    }
    for (const { from, to, colour } of ranges) colours.fill(colour, from, to);
    if (!passes.length) {
      this.rawColours = compactColours(colours) ?? [];
      return;
    }
    this.rawColours = [];
    let offset = 0;
    const replacements = new Map<InstructionItem, InstructionItem[]>();
    for (const { item, length: rows } of passes) {
      const pattern = compactColours(colours.slice(offset, offset + rows));
      offset += rows;
      const items = replacements.get(item) ?? [];
      const last = items.at(-1);
      if (last && sameColours(last.lineColours, pattern)) last.multiplier!++;
      else items.push({ ...item, multiplier: 1, lineColours: pattern });
      replacements.set(item, items);
    }
    this.items.splice(
      0,
      this.items.length,
      ...this.items.flatMap((item) => {
        const group = replacements.get(item);
        if (!group) return [item];
        // Preserve the item's identity whenever its first pass survives.
        group[0].multiplier! += Math.max(0, item.multiplier! - maxColourPasses);
        Object.assign(item, group[0]);
        return [item, ...group.slice(1)];
      })
    );
  }

  /** A copy showing `ranges` instead of these colours; this list is left alone (the preview of a colour drag). */
  withColourRanges(doc: ChordProDocument, ranges: readonly InstructionColourRange[]): Instructions {
    const copy = new Instructions(this.items.map((item) => ({ ...item })));
    copy.transitionVisible = this.transitionVisible;
    copy.setColourRanges(doc, ranges);
    return copy;
  }

  setColourRanges(doc: ChordProDocument, ranges: readonly InstructionColourRange[]) {
    this.colourDocument = doc;
    this.bindColourRanges(doc, ranges);
    this.normalize();
  }

  prepareColourEditing(doc: ChordProDocument) {
    this.colourDocument = doc;
    if (this.pendingColourRanges.length && (isAbcjsLoaded() || !doc.lines.some((line) => line instanceof ChordProAbc)))
      this.bindColourRanges(doc, this.pendingColourRanges);
    if (!this.items.some((item) => item.textColour)) return;
    const colours = this.textColours();
    const fallbacks = new Map<InstructionItem, string>();
    this.items.forEach((item, index) => {
      const colour = colours[index];
      if (colour) fallbacks.set(item, colour);
    });
    const ranges = this.colourRanges(doc);
    this.bindColourRanges(doc, ranges, fallbacks);
    if (!this.items.some((item) => item.multiplier != null) && !ranges.length) {
      const colour = colours.at(-1);
      if (colour) this.rawColours = doc.lines.filter(isInstructionColourLine).map(() => colour);
    }
    this.items.splice(0, this.items.length, ...this.items.filter((item) => !item.textColour));
    this.normalize();
  }

  private static itemKey(item: InstructionItem) {
    return item.info ? item.info.instructionName() : item.value;
  }

  static findSection(doc: ChordProDocument, tag: string, abcExpansion = lazyAbcExpansion(doc)): ChordProSectionInfo | undefined {
    if (!tag) return undefined;
    const probe = new ChordProSectionInfo("start_of_chorus:" + tag);
    const target = probe.instructionName().toLocaleLowerCase();
    if (!target) return undefined;
    let baseFallback: ChordProSectionInfo | undefined;
    const targetBase = probe.baseTag.toLocaleLowerCase();
    for (const si of doc.sectionInfo.values()) {
      const info = si.info;
      const sectionName = info.instructionName();
      if (!sectionName) continue;
      if (sectionName.toLocaleLowerCase() === target) return info;
      if (!baseFallback && targetBase && info.baseTag.toLocaleLowerCase() === targetBase) baseFallback = info;
    }
    for (const line of doc.lines) {
      const parent = line.abcSource?.getSectionInfo();
      if (parent?.instructionName().toLocaleLowerCase() === target) return parent;
    }
    const expanded = abcExpansion();
    if (expanded !== doc)
      for (const section of expanded.sectionInfo.values()) if (section.info.instructionName().toLocaleLowerCase() === target) return section.info;
    // A not-yet-loaded ABC may later expose this exact verse. Preserve the text
    // instead of silently reducing "Verse 2" to its parent "Verse".
    if (
      baseFallback?.name === "start_of_abc" &&
      !doc.lines.some(
        (line) =>
          line instanceof ChordProAbc && line.getSectionInfo() === baseFallback && isAbcjsLoaded() && line.toChordPro().every((row) => row.isGrid)
      )
    )
      return undefined;
    return baseFallback;
  }

  /** Rebind deferred ABC names after the lazy parser becomes available. Existing
   * instruction objects keep their identity for highlighting and DOM reuse. */
  resolveAbcSections(doc: ChordProDocument, abcExpansion = lazyAbcExpansion(doc)) {
    for (const item of this.items) {
      if (item.multiplier != null || item.textColour || !item.value.trim() || parseTransitionInstruction(item.value)) continue;
      const probe = new ChordProSectionInfo("start_of_chorus:" + item.value.trim());
      const info = Instructions.findSection(doc, probe.instructionName(), abcExpansion);
      if (!info) continue;
      item.info = info;
      item.value = info.instructionName();
      item.multiplier = Math.max(1, probe.multiplier ?? 1);
      item.transpose = clampTranspose(probe.transpose ?? info.transpose);
    }
    if (this.pendingColourRanges.length && isAbcjsLoaded()) {
      this.colourDocument = abcExpansion();
      this.bindColourRanges(this.colourDocument, this.pendingColourRanges);
    }
  }

  /** The instructions editor exposes the parts of a legacy whole-score entry.
   * Repeating the whole score repeats the entire part sequence, preserving the
   * existing performance order instead of repeating each verse in place. */
  expandAbcSections(doc: ChordProDocument) {
    if (this.hasColourRanges) return;
    const expanded = doc.expandAbc();
    const items: InstructionItem[] = [];
    for (const item of this.items) {
      if (item.info?.name !== "start_of_abc" || item.multiplier == null) {
        items.push(item);
        continue;
      }
      const parts: ChordProSectionInfo[] = [];
      let previous: ChordProLine | undefined;
      for (const line of expanded.lines) {
        if (!line.abcSource || !Instructions.matchesSection(line, item)) continue;
        const info = line.getSectionInfo();
        if (!previous || previous.abcSource !== line.abcSource || previous.getSectionInfo() !== info) parts.push(info);
        previous = line;
      }
      if (
        !parts.length ||
        parts.length * item.multiplier > 1000 ||
        (parts.length === 1 && parts[0].instructionName() === item.value) ||
        // An unlabelled score without lyrics has no part to name: only the whole one can be asked for
        parts.some((part) => !part.instructionName())
      ) {
        // Preserve unusually large aggregate repeats without allocating an
        // unbounded number of editor controls from one imported instruction.
        items.push(item);
        continue;
      }
      for (let repeat = 0; repeat < item.multiplier; ++repeat)
        for (const part of parts) items.push(Instructions.createSectionItem(expanded, part.instructionName(), 1, item.transpose));
    }
    this.items.splice(0, this.items.length, ...items);
    this.normalize();
  }

  static createSectionItem(doc: ChordProDocument, tag: string, multiplier = 1, transpose?: number): InstructionItem {
    const info = Instructions.findSection(doc, tag);
    const item: InstructionItem = info ? { value: info.instructionName(), multiplier, info } : { value: tag, multiplier };
    const t = clampTranspose(transpose);
    if (t !== undefined) item.transpose = t;
    return item;
  }

  static matchesSection(line: ChordProLine, item: InstructionItem) {
    if (line.isComment || item.multiplier == null) return false;
    const parent = line.abcSource?.getSectionInfo().instructionName().toLocaleLowerCase();
    if (parent && parent === (item.info?.instructionName() ?? item.value).toLocaleLowerCase()) return true;
    if (item.info) {
      const targetTag = item.info.instructionName().toLocaleLowerCase();
      const lineTag = line.getTagInfo().tag.toString().toLocaleLowerCase();
      if (lineTag === targetTag) return true;
      const lineInfo = line.getSectionInfo();
      if (lineInfo === item.info) return true;
      return lineInfo.instructionName().toLocaleLowerCase() === targetTag;
    }
    return line.getTagInfo().tag.toString().toLocaleLowerCase() === item.value.toLocaleLowerCase();
  }

  /**
   * The distinct occurrences of the section an item names, in document order: each
   * `{start_of_…}` block of it, or the converted parts of one ABC block. A name can
   * have several: unlabelled blocks of a kind all answer to `verse`, and a label may
   * be written out again. An occurrence with the same text as an earlier one is a
   * repeat of it, so it counts once.
   */
  static sectionBlocks(doc: ChordProDocument, item: InstructionItem): ChordProLine[][] {
    const blocks = new Map<unknown, ChordProLine[]>();
    let occurrence = 0;
    let previous: ChordProSectionInfo | undefined;
    for (const line of doc.lines) {
      const info = line.getSectionInfo();
      if (previous && (info.key !== previous.key || line.startsSection === info.name)) ++occurrence;
      previous = info;
      if (!Instructions.matchesSection(line, item)) continue;
      const id = line.abcSource ?? occurrence;
      const block = blocks.get(id);
      if (block) block.push(line);
      else blocks.set(id, [line]);
    }
    const distinct = new Map<string, ChordProLine[]>();
    for (const block of blocks.values()) {
      const text = block.map((line) => (line instanceof ChordProAbc ? line.getAbc() : line.text)).join("\n");
      if (!distinct.has(text)) distinct.set(text, block);
    }
    return [...distinct.values()];
  }

  /** Tells the place of each line of a document read in its own order (its n-th block of the name). */
  static placesInOrder(): (line: ChordProLine) => SectionPlace {
    const passes = new Map<string, number>();
    let previous: ChordProSectionInfo | undefined;
    return (line) => {
      const info = line.getSectionInfo();
      const name = info.instructionName();
      const key = name.toLocaleLowerCase();
      if (info.key !== previous?.key || line.startsSection === info.name) passes.set(key, (passes.get(key) ?? 0) + 1);
      previous = info;
      return { name, pass: passes.get(key) ?? 1, step: 1 };
    };
  }

  /**
   * The occurrences each item shows, null for a free-text item. The n-th mention of
   * a section shows its n-th occurrence ({@link sectionBlocks}), wrapping around, and
   * an item repeated m times takes m mentions; so the default instructions show every
   * block of a shared name once, in order. Each shown occurrence (`index` into
   * `sectionBlocks`) carries how many of those mentions it takes: `verse 3x` over
   * three different verses plays each once, `Chorus 3x` over one chorus plays it 3x.
   */
  static itemOccurrences(doc: ChordProDocument, items: readonly InstructionItem[]): (SectionOccurrence[] | null)[] {
    const blocksByName = new Map<string, ChordProLine[][]>();
    const mentions = new Map<string, number>();
    return items.map((item) => {
      if (item.multiplier == null) return null;
      const name = Instructions.itemKey(item).toLocaleLowerCase();
      const blocks = blocksByName.get(name) ?? Instructions.sectionBlocks(doc, item);
      blocksByName.set(name, blocks);
      const first = mentions.get(name) ?? 0;
      const count = Math.max(1, item.multiplier);
      mentions.set(name, first + count);
      const shown: SectionOccurrence[] = [];
      for (let i = 0; i < Math.min(count, blocks.length); ++i) {
        const index = (first + i) % blocks.length;
        shown.push({
          index,
          lines: blocks[index],
          multiplier: Math.floor((count - 1 - i) / blocks.length) + 1,
          pass: first + i + 1,
          step: blocks.length,
        });
      }
      return shown;
    });
  }

  format() {
    this.normalize();
    const lines = this.items.map((x) => {
      const base = x.info ? x.info.instructionName() : x.value;
      const mult = (x.multiplier ?? 0) > 1 ? " " + x.multiplier + "x" : "";
      return base + mult + formatTransposeSuffix(x.transpose);
    });
    const ranges = this.colourRanges();
    if (ranges.length) lines.push(colourRangePrefix + JSON.stringify(ranges.map(({ from, to, colour }) => [from, to, colour])));
    if (this.pictures.length) lines.push(formatInstructionPictures(this.pictures));
    lines.push(...this.unknownData);
    return lines.join("\n");
  }
  /**
   * Reads one instruction line — or a comment line, which the song's default
   * instructions read the same way. A line naming a section becomes a section
   * item (multiplier set); anything else stays free text (`{ value }` only).
   */
  static parseItem(line: string, doc: ChordProDocument, abcExpansion = lazyAbcExpansion(doc)): InstructionItem {
    const trimmedLine = line.trim();
    const item: InstructionItem = { value: trimmedLine };
    const textColour = parseTextColourInstruction(trimmedLine);
    if (textColour) return { ...item, textColour };
    if (!trimmedLine || parseTransitionInstruction(trimmedLine)) return item;
    const probe = new ChordProSectionInfo("start_of_chorus:" + trimmedLine);
    const canonical = probe.instructionName();
    const section = Instructions.findSection(doc, canonical || trimmedLine, abcExpansion);
    if (section) {
      item.info = section;
      item.value = section.instructionName();
      item.multiplier = probe.multiplier ?? 1;
      if (item.multiplier < 1) item.multiplier = 1;
      // Inherit transpose from the section tag (e.g. `{soc: Chorus +2}`) when
      // the instruction line doesn't specify one explicitly. This keeps tag
      // transposes effective even with custom user-supplied instructions.
      const t = clampTranspose(probe.transpose ?? section.transpose);
      if (t !== undefined) item.transpose = t;
    }
    return item;
  }

  /**
   * The lines of an instruction text that name no section of `doc`: free text,
   * or a section the song does not have (any more). Empty lines, `#` annotations,
   * colour switches and chord transitions are not counted. While a score's
   * parser is not loaded its parts cannot be told yet: nothing is reported.
   */
  static unresolvedLines(data: string, doc: ChordProDocument): string[] {
    if (!isAbcjsLoaded() && doc.lines.some((line) => line instanceof ChordProAbc)) return [];
    const abcExpansion = lazyAbcExpansion(doc);
    const lines: string[] = [];
    for (const line of splitInstructionLines(data)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || parseTransitionInstruction(trimmed)) continue;
      const item = Instructions.parseItem(trimmed, doc, abcExpansion);
      if (item.multiplier == null && !item.textColour) lines.push(trimmed);
    }
    return lines;
  }

  /**
   * The section a comment line names, read exactly as the default instructions
   * read it (so `{c: Chorus softly}` names the Chorus too), or null for free
   * text. The single rule for "this comment is a section reference".
   */
  static commentReference(line: ChordProLine, doc: ChordProDocument, abcExpansion = lazyAbcExpansion(doc)): InstructionItem | null {
    if (!line.isComment) return null;
    const item = Instructions.parseItem(line.text, doc, abcExpansion);
    return item.multiplier != null ? item : null;
  }

  /**
   * A comment that plainly names a section (`{c: Chorus 2x}`, no words of its
   * own), written inside another section, where no comment is an instruction:
   * the editor marks it. A note that only mentions a section (`{c: Chorus
   * softly}`) is not marked there.
   */
  static isMisplacedReference(line: ChordProLine, doc: ChordProDocument, abcExpansion = lazyAbcExpansion(doc)) {
    if (!line.isComment || !line.getSectionInfo().name) return false;
    const item = Instructions.commentReference(line, doc, abcExpansion);
    if (!item) return false;
    const probe = new ChordProSectionInfo("start_of_chorus:" + line.text.trim());
    return probe.variant == null || probe.instructionName().toLocaleLowerCase() === item.value.toLocaleLowerCase();
  }

  /**
   * The song's built-in "default" instructions: one entry per comment line (raw
   * text) and one per distinct section block (in `ChordProSectionInfo.normalized()`
   * form, or the directive name for an unlabelled standard section). A comment
   * inside a section is never read as a {@link commentReference section
   * reference}. This seeds the editor's instructions pane, and readonly views
   * and `Song.ts` use it when no explicit instructions are supplied.
   */
  static defaultsFor(doc: ChordProDocument): string {
    const abcExpansion = lazyAbcExpansion(doc);
    const lines: string[] = [];
    for (let i = 0; i < doc.lines.length; ++i) {
      const line = doc.lines[i];
      if (line.isComment) {
        if (!line.getSectionInfo().name || !Instructions.commentReference(line, doc, abcExpansion)) lines.push(line.text);
        continue;
      }
      const info = line.getSectionInfo();
      const instructionName = info.normalizedInstructionName() || line.abcSource?.getSectionInfo().normalizedInstructionName();
      if (instructionName) {
        // A block written right after another of the same name is its own entry.
        while (i + 1 < doc.lines.length && doc.lines[i + 1].getSectionInfo() === info && doc.lines[i + 1].startsSection !== info.name) ++i;
        lines.push(instructionName);
      }
    }
    return lines.join("\n");
  }

  /**
   * An instruction text with a place given another picture, or with null none; its other
   * lines stay as they are. Without instructions the song's default ones are written out
   * beside the picture: a line of pictures alone would mean the song's own order, and
   * versions that do not know the line would show no section. They go with the last picture.
   */
  static withPicture(text: string, doc: ChordProDocument, section: string, pass: number, picture: PlannedPicture | null): string {
    const uses = withPicture(picturesOfInstructions(text), section, pass, picture);
    const defaults = Instructions.defaultsFor(doc);
    const lines = splitInstructionLines(text.trim() ? text : defaults).filter((line) => !readInstructionPictures(line.trim()));
    if (uses.length) return [...lines, formatInstructionPictures(uses)].join("\n");
    const rest = lines.join("\n");
    return rest.trim() === defaults.trim() ? "" : rest;
  }

  parse(data: string, doc: ChordProDocument) {
    this.items.splice(0, this.items.length);
    this.rawColours = [];
    this.pendingColourRanges = [];
    this.pictures = [];
    const unknownData: string[] = [];
    this.colourDocument = doc;
    const abcExpansion = lazyAbcExpansion(doc);
    for (const line of splitInstructionLines(data)) {
      const data = line.trim();
      const ranges = readColourRanges(data);
      const pictures = ranges ? undefined : readInstructionPictures(data);
      if (ranges) this.pendingColourRanges = ranges;
      else if (pictures) this.pictures = pictures;
      else if (isInstructionData(data)) unknownData.push(data);
      else this.items.push(Instructions.parseItem(line, doc, abcExpansion));
    }
    this.unknownData = unknownData;
    if (this.pendingColourRanges.length && (isAbcjsLoaded() || !doc.lines.some((line) => line instanceof ChordProAbc))) {
      this.colourDocument = abcExpansion();
      this.bindColourRanges(this.colourDocument, this.pendingColourRanges);
    }
    this.normalize();
  }
  normalize(index?: number) {
    let normalized_index = index ?? -1;
    for (let i = 0; i < this.items.length; ++i) {
      const item = this.items[i];
      if (item.multiplier != null) {
        let next: InstructionItem | undefined;
        while (Instructions.canMerge(item, (next = this.items[i + 1]))) {
          item.multiplier += next.multiplier;
          this.items.splice(i + 1, 1);
          if (normalized_index >= i + 1) --normalized_index;
        }
      }
    }
    return normalized_index >= 0 ? normalized_index : undefined;
  }
  insertBefore(item: InstructionItem, before: InstructionItem, normalize = true) {
    const i = this.items.indexOf(before);
    this.items.splice(i, 0, item);
    return normalize ? this.normalize(i) : i;
  }
  insertAfter(item: InstructionItem, after: InstructionItem, normalize = true) {
    const i = this.items.indexOf(after);
    this.items.splice(i + 1, 0, item);
    return normalize ? this.normalize(i + 1) : i + 1;
  }
  deleteItem(item: InstructionItem, normalize = true) {
    const i = this.items.indexOf(item);
    if (i >= 0) this.items.splice(i, 1);
    if (normalize) this.normalize();
  }
  add(item: InstructionItem, normalize = true) {
    this.items.push(item);
    if (normalize) this.normalize();
    return this.items.length - 1;
  }
}
