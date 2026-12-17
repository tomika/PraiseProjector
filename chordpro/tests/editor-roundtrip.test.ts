import assert from "node:assert/strict";
import test from "node:test";
import { ChordProAbc, ChordProDocument, getChordSystem } from "../chordpro_base";
import { ChordProEditor } from "../chordpro_editor";

/** Short songs with every kind of line boundary the editor knows. */
const songs = [
  "aa\nbb\ncc",
  "[C]ab[G]\n[D]cd",
  "a\n{start_of_verse}\n[C]\n{end_of_verse}",
  "{start_of_verse}\na\nb\n{end_of_verse}\n{comment:cue}\n{start_of_verse}\nc\nd\n{end_of_verse}",
  "{start_of_verse:A}\na\nb\n{end_of_verse}\nout\n{start_of_verse:A}\nc\nd\n{end_of_verse}",
  "{start_of_verse:A}\na\nb\n{end_of_verse}\n\n{start_of_verse:A}\nc\nd\n{end_of_verse}",
  "a\n# note\n{comment:Hi}\nb",
  "a\n{comment_italic:Go now}\nb",
  "ab\n# note\n{start_of_grid}\n| C |\n| G |\n{end_of_grid}\ncd",
  "alma [G]körte[D] barack\n[C]szilva\n[Am]vége[E]",
  "Bevezetés\n{start_of_chorus:Refrén}\nElső [C]sor\nMásodik sor\n{end_of_chorus}\n{comment:cue}\n{start_of_verse:V}\nv1\n{end_of_verse}",
  "alma\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\n{start_of_abc}\nX:2\nK:G\nGABc\n{end_of_abc}\nvége",
  "intro\n{start_of_grid}\n| C . G . |\n{end_of_grid}\nvé[F]ge",
  "{start_of_chorus:C}\nc1\nc2\n{end_of_chorus}\n{start_of_chorus:C}\nd1\nd2\n{end_of_chorus}",
  "[C][Am]\n\nab[F]\n{start_of_verse:V}\n{comment_italic:x}\nv[G]1\n{end_of_verse}",
  "{start_of_verse:A}\n[C]a1[G]\n{end_of_verse}\n{start_of_verse:A}\n[D]b1\nb2[E]\n{end_of_verse}\n{start_of_grid}\n| C |\n{end_of_grid}\n{start_of_abc}\nX:1\nK:C\nC\n{end_of_abc}",
  "{start_of_chorus:R}\n{comment:be}\nr[A]1\n\nr2\n{end_of_chorus}\nki[B]",
  "alma\n[C][G]",
  "[C]alma[G]",
  "[C][Am][F]",
  "{start_of_grid}\n| C |\n| G |\n{end_of_grid}\nvége",
  "{start_of_grid}\n| C |\n| G |\n{end_of_grid}\n{start_of_grid}\n| D |\n| E |\n{end_of_grid}",
  "{start_of_verse:Verse}\nElső sor\nMásodik sor\n{end_of_verse}\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}",
  "Első sor\n# Szerzői megjegyzés\nMásodik sor\nHarmadik sor",
  "# fej\n{start_of_chorus:R}\n# belső\nr1\nr[C]2\n{end_of_chorus}\n# kotta előtt\n{start_of_abc}\nX:1\nK:C\nC\n{end_of_abc}\n# vég\nzáró",
  "{start_of_verse:V}\n\nv1\n\n{end_of_verse}\n\n{start_of_chorus:R}\nr1\n\n{end_of_chorus}\n{start_of_grid}\n\n| C |\n{end_of_grid}",
];

function editor(source: string) {
  const system = getChordSystem("S");
  const chordPro = new ChordProDocument(system, source);
  const copied: string[] = [];
  const editor: ChordProEditor = Object.assign(Object.create(ChordProEditor.prototype), {
    system,
    chordPro,
    actionTarget: chordPro.lines[0],
    cursorPos: 0,
    documentRevision: 0,
    selectionStart: null,
    selectionEnd: null,
    metaInputs: new Map(),
    maxUndoSize: 50,
    undoBuffer: [],
    redoBuffer: [],
    currentShift: 0,
    draw() {},
    requestDomCaretScroll() {},
    onLog() {},
    onCopy: async (_plain: string, chordpro: string) => {
      copied.push(chordpro);
    },
  });
  return { editor, copied };
}

/** Every caret position of a song: each column of each line, a score only before it, and the end of the song. */
function positions(source: string) {
  const doc = new ChordProDocument(getChordSystem("S"), source);
  const list: [number, number][] = [];
  doc.lines.forEach((line, l) => {
    const length = line instanceof ChordProAbc ? 0 : line.lyrics.length;
    for (let c = 0; c <= length; ++c) list.push([l, c]);
  });
  list.push([doc.lines.length, 0]);
  return list;
}

function select(editor: ChordProEditor, Selection: new (line: number, col: number) => object, from: [number, number], to: [number, number]) {
  const lines = (Reflect.get(editor, "chordPro") as ChordProDocument).lines;
  Reflect.set(editor, "actionTarget", lines[Math.min(to[0], lines.length - 1)]);
  Reflect.set(editor, "cursorPos", to[0] < lines.length ? to[1] : lines[lines.length - 1].lyrics.length);
  Reflect.set(editor, "selectionStart", new Selection(...from));
  Reflect.set(editor, "selectionEnd", new Selection(...to));
}

/** The song's text, a score as an empty line, and the offset of a caret position in it. */
function textOf(doc: ChordProDocument) {
  const lines = doc.lines.map((line) => (line instanceof ChordProAbc ? "" : line.lyrics));
  const text = lines.join("\n");
  const offset = ([l, c]: [number, number]) =>
    l >= lines.length ? text.length : lines.slice(0, l).reduce((sum, line) => sum + line.length + 1, 0) + c;
  return { text, offset };
}

function selectionClass() {
  const { editor: probe } = editor("ab");
  probe.onKeyDown({ key: "ArrowRight", code: "ArrowRight", shiftKey: true, preventDefault() {} } as KeyboardEvent);
  return (Reflect.get(probe, "selectionStart") as object).constructor as new (line: number, col: number) => object;
}

test("cutting any selection and pasting it back at the caret gives the original song", async () => {
  const Selection = selectionClass();
  const failures: string[] = [];
  for (const source of songs) {
    const original = editor(source).editor.chordProCode;
    const all = positions(source);
    for (let i = 0; i < all.length; ++i)
      for (let j = i + 1; j < all.length; ++j) {
        const { editor: song, copied } = editor(source);
        select(song, Selection, all[i], all[j]);
        const doc = Reflect.get(song, "chordPro") as ChordProDocument;
        const before = textOf(doc);
        const [start, column] = all[i];
        const end = Math.min(all[j][0], doc.lines.length - 1);
        // Removing the start of a section moves its opener to the first surviving line.
        const crossesSection = doc.lines.slice(start + 1, end + 1).some((line) => line.startsSection);
        const canKeepBreak = start !== end && column > 0 && (crossesSection || !doc.lines[start].canJoinWith(doc.lines[end]));
        const removed = before.text.slice(before.offset(all[i]), before.offset(all[j]));
        const cut = await song.cutSelected();
        // The cut removes exactly the selected text; only a line break that cannot go may stay.
        const after = textOf(doc).text;
        const prefix = before.text.slice(0, before.offset(all[i]));
        const suffix = before.text.slice(before.offset(all[j]));
        const correctText = after === prefix + suffix || (canKeepBreak && after === prefix + "\n" + suffix);
        if (!correctText || cut === (song.chordProCode === original))
          failures.push(`${JSON.stringify(source.split("\n")[0])} ${all[i]}–${all[j]} cut ${cut}: ${JSON.stringify(song.chordProCode)}`);
        // Only a selection of nothing but line breaks that must stay is left in place.
        if (!cut) {
          if (/[^\n]/.test(removed) || copied.length)
            failures.push(`${JSON.stringify(source.split("\n")[0])} ${all[i]}–${all[j]} not cut ${JSON.stringify(copied.at(-1))}`);
          continue;
        }
        const paste = Reflect.get(song, "_paste") as (text: string, isChordPro: boolean) => boolean;
        paste.call(song, copied[copied.length - 1], true);
        if (song.chordProCode !== original)
          failures.push(
            `${JSON.stringify(source.split("\n")[0])} ${all[i]}–${all[j]} ${JSON.stringify(copied.at(-1))}\n   → ${JSON.stringify(song.chordProCode)}`
          );
      }
  }
  assert.deepEqual(failures.slice(0, 15), [], `${failures.length} failures`);
});

test("copying any selection and pasting it over the same selection keeps the song", async () => {
  const Selection = selectionClass();
  const failures: string[] = [];
  for (const source of songs) {
    const original = editor(source).editor.chordProCode;
    const all = positions(source);
    for (let i = 0; i < all.length; ++i)
      for (let j = i + 1; j < all.length; ++j) {
        const { editor: song, copied } = editor(source);
        select(song, Selection, all[i], all[j]);
        if (!(await song.copySelected())) continue;
        select(song, Selection, all[i], all[j]);
        const paste = Reflect.get(song, "_paste") as (text: string, isChordPro: boolean) => boolean;
        paste.call(song, copied[copied.length - 1], true);
        if (song.chordProCode !== original)
          failures.push(
            `${JSON.stringify(source.split("\n")[0])} ${all[i]}–${all[j]} ${JSON.stringify(copied.at(-1))}\n   → ${JSON.stringify(song.chordProCode)}`
          );
      }
  }
  assert.deepEqual(failures.slice(0, 15), [], `${failures.length} failures`);
});

test("undo restores the song and redo restores the cut caret for pasting", async () => {
  const Selection = selectionClass();
  const failures: string[] = [];
  for (const source of songs) {
    const original = editor(source).editor.chordProCode;
    const all = positions(source);
    for (let i = 0; i < all.length; ++i)
      for (let j = i + 1; j < all.length; ++j) {
        const { editor: song, copied } = editor(source);
        select(song, Selection, all[i], all[j]);
        if (!(await song.cutSelected())) continue;
        song.undo();
        if (song.chordProCode !== original) failures.push(`${JSON.stringify(source.split("\n")[0])} ${all[i]}–${all[j]}`);
        song.redo();
        const paste = Reflect.get(song, "_paste") as (text: string, isChordPro: boolean) => boolean;
        paste.call(song, copied[copied.length - 1], true);
        if (song.chordProCode !== original) failures.push([source, all[i], all[j], song.chordProCode].map((part) => JSON.stringify(part)).join(" "));
      }
  }
  assert.deepEqual(failures.slice(0, 15), [], `${failures.length} failures`);
});
