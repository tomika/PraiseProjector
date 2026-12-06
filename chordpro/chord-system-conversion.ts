import { parseAbcSource } from "./abc-options";
import { ChordProChordBase, ChordProDocument, getChordSystem, rxChordProDirective, type ChordSystemCode } from "./chordpro_base";

export interface ChordNotationIssue {
  line: number;
  token: string;
}

interface Conversion {
  text: string;
  issues: ChordNotationIssue[];
}

export interface AbcChordEdit {
  start: number;
  before: number;
  after: number;
}

interface AbcConversionOptions {
  edits?: AbcChordEdit[];
  validateStandard?: boolean;
  /** Report every token that does not convert back to the same text (see {@link exactly}). */
  exact?: boolean;
}

type LabelConverter = (label: string, from: ChordSystemCode, to: ChordSystemCode, report: (token: string) => void) => string;

/** Preserve the written note when the target reads it at the same pitch. */
function convertNote(note: string, from: ChordSystemCode, to: ChordSystemCode): string | undefined {
  const source = getChordSystem(from);
  const target = getChordSystem(to);
  const pitch = source.stringToNote(note);
  if (pitch === null) return;
  if (target.stringToNote(note) === pitch) return note;

  const letter = note[0].toUpperCase();
  const accidental = note.slice(1);
  const spelling =
    from === "G"
      ? letter === "H"
        ? "B" + accidental
        : accidental === "#" || accidental === "♯"
          ? "B"
          : "Bb"
      : accidental === "b" || accidental === "♭"
        ? "B"
        : "H" + accidental;
  const translated = target.stringToNote(spelling) === pitch ? spelling : target.noteToString(pitch);
  return note[0] === letter ? translated : translated[0].toLowerCase() + translated.slice(1);
}

const systemSensitive = /^[\s(]*[BH]/i;
const sensitiveBass = /\/\s*[BH]/i;
const noteAtStart = /^([A-H][#b♯♭]?)/i;

/** Text that is not chord-shaped in `from` ("Bridge", "Coda" read the same in either
 * notation) may still be a chord written in the other one ("H" in standard notation). */
function inOtherNotation(label: string, from: ChordSystemCode): boolean {
  const other = new ChordProChordBase(getChordSystem(from === "G" ? "S" : "G"), label);
  return !!other.baseNote && (systemSensitive.test(other.chord) || sensitiveBass.test(other.chord));
}

/** A grid word the other notation's grid finder reads as chords, glued ones ("BH") included. */
function gridWordInOtherNotation(word: string, from: ChordSystemCode): boolean {
  let sensitive = inOtherNotation(word, from);
  getChordSystem(from === "G" ? "S" : "G").findAllChords(word, (chord) => {
    sensitive ||= systemSensitive.test(chord) || sensitiveBass.test(chord);
  });
  return sensitive;
}

function chordLabel(label: string, from: ChordSystemCode, to: ChordSystemCode, report: (token: string) => void): string {
  if (from === to || label.trimStart().startsWith("*")) return label;
  const source = getChordSystem(from);
  const parsed = new ChordProChordBase(source, label);
  if (!parsed.baseNote) {
    if (inOtherNotation(label, from)) report(label);
    return label;
  }
  const details = source.identifyChord(parsed.chord);
  // The parser keeps annotations ("(intro: Hm") outside the chord. A slash after
  // it may still be meant as a bass the parser does not know ("Hm7/Fis").
  if (!details || sensitiveBass.test(parsed.suffix)) {
    if (systemSensitive.test(parsed.chord) || sensitiveBass.test(parsed.chord + parsed.suffix)) report(label);
    return label;
  }
  // Use the parser's note boundaries while preserving case, wrappers and chord quality verbatim.
  const body = label.slice(parsed.prefix.length, label.length - parsed.suffix.length);
  const root = body.slice(0, parsed.baseNote.length);
  const bass = parsed.bassNote ? body.slice(-parsed.bassNote.length) : "";
  const translatedRoot = convertNote(root, from, to);
  const translatedBass = bass && convertNote(bass, from, to);
  const converted = translatedRoot + body.slice(root.length, body.length - bass.length) + translatedBass;
  const target = getChordSystem(to).identifyChord(converted);
  if (
    !translatedRoot ||
    translatedBass === undefined ||
    !target ||
    target.baseNote !== details.baseNote ||
    target.bassNote !== details.bassNote ||
    target.chordInfo !== details.chordInfo
  ) {
    report(label);
    return label;
  }
  return parsed.prefix + converted + parsed.suffix;
}

function keyLabel(label: string, from: ChordSystemCode, to: ChordSystemCode, report: (token: string) => void): string {
  const trimmed = label.trim();
  const note = noteAtStart.exec(trimmed)?.[0];
  if (from === to || !trimmed || !note || !systemSensitive.test(trimmed)) return label;
  const source = getChordSystem(from).getKey(trimmed);
  const root = convertNote(note, from, to);
  const result = root && root + trimmed.slice(note.length);
  const target = result && getChordSystem(to).getKey(result);
  if (source && result && target && target.signature === source.signature && target.scaleType === source.scaleType)
    return label.replace(trimmed, result);
  report(label);
  return label;
}

/** Opening a stored song in another notation must not change what the user leaves
 * alone. Saving converts the whole document back, so a spelling that does not return
 * to itself ("Bb" in German notation reads as A) would be rewritten by an unrelated
 * edit. Such a token is reported, and the editor keeps the stored notation. */
function exactly(convert: LabelConverter): LabelConverter {
  return (label, from, to, report) => {
    let reported = false;
    const result = convert(label, from, to, (token) => {
      reported = true;
      report(token);
    });
    if (reported || result === label || convert(result, to, from, () => {}) === label) return result;
    report(label);
    return label;
  };
}

const exactChordLabel = exactly(chordLabel);
const exactKeyLabel = exactly(keyLabel);

export function chordSymbolInSystem(label: string, from: ChordSystemCode, to: ChordSystemCode): string | undefined {
  let valid = true;
  const result = chordLabel(label, from, to, () => {
    valid = false;
  });
  return valid ? result : undefined;
}

/** A–G is the ABC interchange format used by the parser, renderer and MIDI. The
 * raw editor can show the same chord spelling as the surrounding song. */
export function convertAbcChordNotation(text: string, from: ChordSystemCode, to: ChordSystemCode, options: AbcConversionOptions = {}): Conversion {
  const issues: ChordNotationIssue[] = [];
  if (from === to && !options.validateStandard) return { text, issues };
  const { bodyStart } = parseAbcSource(text);
  const header = text.slice(0, bodyStart);
  const lineOffset = header.split("\n").length;
  let offset = bodyStart;
  const body = text
    .slice(bodyStart)
    .split("\n")
    .map((line, index) => {
      const start = offset;
      offset += line.length + 1;
      // ABC fields, inline fields, comments, escaped quotes and positioned annotations
      // have other meanings. Never read a chord out of them.
      if (/^\s*(?:[A-Za-z]:|%)/.test(line)) return line;
      return line.replace(
        /\\.|\[[A-Za-z]:[^\]\r\n]*\]|%[^\r\n]*|"((?:\\.|[^"\\\r\n])*)"/g,
        (original: string, label: string | undefined, column: number) => {
          if (label === undefined || /^[\^_<>@]/.test(label) || label.includes("\\")) return original;
          const report = (token: string) => issues.push({ line: lineOffset + index, token });
          const replacement = label
            .split(";")
            .map((symbol) => {
              const converted = (options.exact ? exactChordLabel : chordLabel)(symbol, from, to, report);
              if (to === "S" && options.validateStandard && isAmbiguousAbcChord(converted)) report(symbol);
              return converted;
            })
            .join(";");
          if (replacement.length !== label.length)
            options.edits?.push({ start: start + column + 1, before: label.length, after: replacement.length });
          return `"${replacement}"`;
        }
      );
    });
  return { text: header + body.join("\n"), issues };
}

function isAmbiguousAbcChord(label: string): boolean {
  const chord = label.trim().replace(/^\((.*)\)$/, "$1");
  // abcjs accompaniment reads a single accidental and an A–G root or bass.
  if (/(?:^|\/)[A-G][#b♯♭]{2}/i.test(chord)) return true;
  return /(?:^|\/)H/i.test(chord) && !!getChordSystem("G").identifyChord(chord);
}

export function mapAbcChordOffset(edits: readonly AbcChordEdit[], offset: number, toEditor: boolean): number {
  let shift = 0;
  for (const edit of edits) {
    const start = toEditor ? edit.start : edit.start + shift;
    if (offset <= start) break;
    const before = toEditor ? edit.before : edit.after;
    const after = toEditor ? edit.after : edit.before;
    if (offset < start + before) return toEditor ? start + shift + Math.min(offset - start, after) : edit.start + Math.min(offset - start, after);
    shift += edit.after - edit.before;
  }
  return toEditor ? offset + shift : offset - shift;
}

/** Convert only musical source tokens. `abcFrom` and `abcTo` describe the
 * embedded chord spelling, which is S in both the stored and visual documents. */
export function convertChordProNotation(
  text: string,
  from: ChordSystemCode,
  to: ChordSystemCode,
  abcFrom: ChordSystemCode = "S",
  abcTo: ChordSystemCode = "S",
  abcOptions: AbcConversionOptions = {}
): Conversion {
  const issues: ChordNotationIssue[] = [];
  if (from === to && abcFrom === abcTo && !abcOptions.validateStandard) return { text, issues };
  const label = abcOptions.exact ? exactChordLabel : chordLabel;
  const key = abcOptions.exact ? exactKeyLabel : keyLabel;
  const lines = text.split("\n");
  let grid = false;
  let tab = false;
  let abcStart: number | undefined;
  for (let index = 0; index <= lines.length; index++) {
    const line = lines[index];
    const directive = line && rxChordProDirective.exec(line.trimEnd());
    const name = directive ? ChordProDocument.directiveName(directive[1]) : undefined;
    if (abcStart !== undefined) {
      if (name === "end_of_abc" || line === undefined) {
        const start = abcStart;
        const score = convertAbcChordNotation(lines.slice(start, index).join("\n"), abcFrom, abcTo, abcOptions);
        issues.push(...score.issues.map((issue) => ({ ...issue, line: issue.line + start })));
        const converted = score.text.split("\n");
        for (let row = start; row < index; row++) lines[row] = converted[row - start];
        abcStart = undefined;
      }
      continue;
    }
    if (line === undefined || line.trimStart().startsWith("#")) continue;
    if (name === "start_of_abc") {
      abcStart = index + 1;
      continue;
    }
    const report = (token: string) => issues.push({ line: index + 1, token });
    if (directive && name) {
      if (name === "start_of_grid" || name === "end_of_grid") grid = name === "start_of_grid";
      if (name === "start_of_tab" || name === "end_of_tab") tab = name === "start_of_tab";
      // The parser accepts the value with or without a colon ("{key: H}", "{key H}").
      if (name === "key") lines[index] = line.replace(rxDirectiveValue, (_, prefix, value) => prefix + key(value, from, to, report));
      if (name === "define" || name === "chord") {
        lines[index] = line.replace(rxDirectiveFirstWord, (_, prefix, value) => prefix + label(value, from, to, report));
      }
    } else if (grid) {
      // The same chords the grid renders and transposes, glued ones ("DF#A") included.
      let converted = "";
      const chordAt = new Array<boolean>(line.length).fill(false);
      let at = 0;
      getChordSystem(from).findAllChords(line, (chord, prefix, suffix) => {
        at += prefix.length;
        chordAt.fill(true, at, (at += chord.length));
        converted += prefix + label(chord, from, to, report) + suffix;
      });
      // A word the finder reads only in part ("B7" of "B7/H" in standard notation)
      // or not at all ("H", "BH") may be written in the other notation: report it as
      // the bracketed form would be, instead of saving a half-converted chord.
      for (const word of line.matchAll(/[^\s|.,:%~()]+/g)) {
        const start = word.index;
        if (chordAt.slice(start, start + word[0].length).every(Boolean)) continue;
        if (gridWordInOtherNotation(word[0], from)) report(word[0]);
      }
      if (converted) lines[index] = converted;
    } else if (!tab) {
      lines[index] = line.replace(/\[([^\]\r\n]*)\]/g, (_token, bracketed: string) => `[${label(bracketed, from, to, report)}]`);
    }
  }
  return { text: lines.join("\n"), issues };
}

const directiveName = String.raw`^[ \t]*{[ \t]*[^ \t:}]+[ \t]*:?[ \t]*`;
const rxDirectiveValue = new RegExp(String.raw`(${directiveName})([^}]*)(?=})`);
const rxDirectiveFirstWord = new RegExp(String.raw`(${directiveName})([^\s}]+)`);
