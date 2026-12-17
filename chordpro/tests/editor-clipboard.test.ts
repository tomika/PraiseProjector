import assert from "node:assert/strict";
import test from "node:test";
import { ChordProAbc, ChordProDocument, getChordSystem } from "../chordpro_base";
import { ChordProEditor } from "../chordpro_editor";
import * as clipboard from "../clipboard";

type ClipboardStub = {
  read?: () => Promise<{ types: string[]; getType: (type: string) => Promise<Blob> }[]>;
  readText?: () => Promise<string>;
};

/** Installs a stand-in for `navigator.clipboard` for the duration of one test. */
function useClipboard(t: { after: (fn: () => void) => void }, stub: ClipboardStub) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
  Object.defineProperty(globalThis.navigator, "clipboard", { value: stub, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis.navigator, "clipboard", descriptor);
    else Reflect.deleteProperty(globalThis.navigator, "clipboard");
  });
}

const item = (payload: Record<string, string>) => ({
  types: Object.keys(payload),
  getType: async (type: string) => new Blob([payload[type]], { type }),
});

function editingSong(source: string, line = 0, column = 0) {
  const system = getChordSystem("S");
  const chordPro = new ChordProDocument(system, source);
  const copied: { plain: string; chordpro: string }[] = [];
  // The ordinary key handlers and clipboard paths without a renderer; the
  // clipboard write is captured instead of reaching the system clipboard.
  const editor: ChordProEditor = Object.assign(Object.create(ChordProEditor.prototype), {
    system,
    chordPro,
    actionTarget: chordPro.lines[line],
    cursorPos: column,
    documentRevision: 0,
    selectionStart: null,
    selectionEnd: null,
    metaInputs: new Map(),
    maxUndoSize: 50,
    undoBuffer: [],
    redoBuffer: [],
    draw() {},
    requestDomCaretScroll() {},
    onLog() {},
    onCopy: async (plain: string, chordpro: string) => {
      copied.push({ plain, chordpro });
    },
  });
  // applyState replaces the document, so it is always read from the editor.
  const doc = () => Reflect.get(editor, "chordPro") as ChordProDocument;
  const key = (key: string, modifiers: KeyboardEventInit = {}) =>
    editor.onKeyDown({ key, code: key, preventDefault() {}, ...modifiers } as KeyboardEvent);
  const place = (target: number, col: number) => {
    Reflect.set(editor, "actionTarget", doc().lines[target]);
    Reflect.set(editor, "cursorPos", col);
    Reflect.set(editor, "selectionStart", null);
    Reflect.set(editor, "selectionEnd", null);
  };
  // ChordProSelection is private to the editor: take its class from a Shift+Arrow
  // selection, made in a song with text when this one starts without any.
  if (!chordPro.lines[0]?.lyrics) Reflect.set(editor, "chordPro", new ChordProDocument(system, "ab"));
  place(0, 0);
  key("ArrowRight", { shiftKey: true });
  const Selection = (Reflect.get(editor, "selectionStart") as object).constructor as new (line: number, col: number) => object;
  Reflect.set(editor, "chordPro", chordPro);
  place(line, column);
  const select = (fromLine: number, fromCol: number, toLine: number, toCol: number) => {
    place(toLine, toCol);
    Reflect.set(editor, "selectionStart", new Selection(fromLine, fromCol));
    Reflect.set(editor, "selectionEnd", new Selection(toLine, toCol));
  };
  const paste = (text: string, isChordPro = true, textOnly = false) => Reflect.get(editor, "_paste").call(editor, text, isChordPro, textOnly);
  const copy = async () => {
    assert.equal(await editor.copySelected(), true);
    return copied[copied.length - 1];
  };
  return {
    editor,
    doc,
    key,
    place,
    select,
    paste,
    copy,
    copied,
    texts: () => doc().lines.map((l) => l.text),
    code: () => editor.chordProCode,
    caret: () => ({
      line: (Reflect.get(editor, "actionTarget") as { getLineIndex(): number }).getLineIndex(),
      column: Reflect.get(editor, "cursorPos"),
    }),
  };
}

test("an internally copied pair of lines is pasted like text: the rest of the line follows the last one", async () => {
  const song = editingSong("X\nY\nab[G]cd");
  song.select(0, 0, 1, 1);
  const { chordpro, plain } = await song.copy();
  assert.equal(chordpro, "X\nY");
  assert.equal(plain, "X\nY");
  song.place(2, 2);
  song.paste(chordpro);
  assert.deepEqual(song.texts(), ["X", "Y", "abX", "Y[G]cd"]);
  assert.deepEqual(song.caret(), { line: 3, column: 1 });
});

test("a copied line break is pasted only when it was selected", async () => {
  const song = editingSong("X\nY\nabcd");
  song.select(0, 0, 2, 0);
  const { chordpro, plain } = await song.copy();
  assert.equal(chordpro, "X\nY\n");
  assert.equal(plain, "X\nY\n");
  song.place(2, 2);
  song.paste(chordpro);
  assert.deepEqual(song.texts(), ["X", "Y", "abX", "Y", "cd"]);
});

test("Select All copies no line break after the last line", async () => {
  const song = editingSong("one\ntwo");
  song.key("a", { ctrlKey: true });
  const { chordpro, plain } = await song.copy();
  assert.equal(chordpro, "one\ntwo");
  assert.equal(plain, "one\ntwo");
});

test("a copied score is pasted as a score of its own and survives pasting over a selection", async () => {
  const song = editingSong("intro\n{start_of_abc}\nX:1\nK:C\nC|\n{end_of_abc}\nabcd");
  song.select(1, 0, 2, 0);
  const { chordpro } = await song.copy();
  assert.match(chordpro, /^\{start_of_abc\}\nX:1\nK:C\nC\|\n\{end_of_abc\}\n$/);

  song.select(2, 1, 2, 3);
  song.paste(chordpro);
  const lines = song.doc().lines;
  assert.ok(lines[1] instanceof ChordProAbc);
  assert.ok(lines[3] instanceof ChordProAbc);
  assert.deepEqual(
    lines.map((l) => (l instanceof ChordProAbc ? "abc" : l.text)),
    ["intro", "abc", "a", "abc", "d"]
  );
  assert.equal(song.code().match(/X:1\nK:C\nC\|/g)?.length, 2);
  song.key("z", { ctrlKey: true });
  assert.equal(song.code().match(/X:1\nK:C\nC\|/g)?.length, 1);
  assert.deepEqual(song.texts().slice(-1), ["abcd"]);
});

test("a copied grid row stays a grid row", async () => {
  const song = editingSong("{start_of_grid}\n| C . G . |\n| Am . F . |\n{end_of_grid}\nlyrics");
  song.select(0, 0, 0, song.doc().lines[0].lyrics.length);
  const { chordpro } = await song.copy();
  assert.equal(chordpro, "{start_of_grid}\n| C . G . |\n{end_of_grid}");
  song.place(2, 6);
  song.paste(chordpro);
  const lines = song.doc().lines;
  assert.equal(lines.length, 4);
  assert.ok(lines[3].isGrid);
  assert.equal(lines[3].lyrics, "| C . G . |");
});

test("a whole copied chorus keeps its section, a fragment of it joins the target section", async () => {
  const source = "{start_of_verse:Verse}\nv1\nv2\n{end_of_verse}\n{start_of_chorus:Chorus}\n[C]c1\nc2\n{end_of_chorus}";
  const song = editingSong(source);
  song.select(2, 0, 4, 2);
  const whole = await song.copy();
  assert.equal(whole.chordpro, "{start_of_chorus:Chorus}\n[C]c1\nc2\n{end_of_chorus}");
  song.place(1, 2);
  song.paste(whole.chordpro);
  assert.match(
    song.code(),
    /\{start_of_verse:Verse\}\nv1\nv2\n\{end_of_verse\}\n\{start_of_chorus:Chorus\}\n\[C\]c1\nc2\n\{end_of_chorus\}\n\{start_of_chorus:Chorus\}/
  );

  const partial = editingSong(source);
  partial.select(2, 0, 3, 1);
  const fragment = await partial.copy();
  assert.equal(fragment.chordpro, "[C]c1\nc");
  partial.place(0, 2);
  partial.paste(fragment.chordpro);
  assert.match(partial.code(), /^\{start_of_verse:Verse\}\nv1\[C\]c1\nc\nv2\n\{end_of_verse\}/);
});

test("pasting a section of the same name inside it splits the section instead of merging into the copy", async () => {
  const song = editingSong("{start_of_chorus:Chorus}\nc1\nc2\n{end_of_chorus}");
  song.select(0, 0, 1, 2);
  const { chordpro } = await song.copy();
  song.place(0, 2);
  song.paste(chordpro);
  assert.equal(
    song.code(),
    "{start_of_chorus:Chorus}\nc1\n{end_of_chorus}\n{start_of_chorus:Chorus}\nc1\nc2\n{end_of_chorus}\n{start_of_chorus:Chorus}\nc2\n{end_of_chorus}"
  );
});

test("a copied comment stays a comment and joins the section it is pasted into", async () => {
  const song = editingSong("{comment:cue}\n{start_of_verse:Verse}\none\ntwo\n{end_of_verse}");
  song.select(0, 0, 0, 3);
  const { chordpro } = await song.copy();
  assert.equal(chordpro, "{comment:cue}");
  song.place(1, 3);
  song.paste(chordpro);
  assert.equal(song.code(), "{comment:cue}\n{start_of_verse:Verse}\none\n{comment:cue}\ntwo\n{end_of_verse}");

  // Part of a comment is text.
  song.select(0, 1, 0, 3);
  assert.equal((await song.copy()).chordpro, "ue");
});

test("copying takes only the chords inside the selection, and a line's end chords with its end", async () => {
  const song = editingSong("[C]alma [G]körte[D] barack\n[Am]vége[E]");
  song.select(0, 1, 0, 3);
  assert.equal((await song.copy()).chordpro, "lm");
  song.select(0, 5, 0, 10);
  assert.equal((await song.copy()).chordpro, "[G]körte");
  song.select(1, 0, 1, 4);
  assert.equal((await song.copy()).chordpro, "[Am]vége[E]");
  song.select(0, 10, 1, 2);
  assert.equal((await song.copy()).chordpro, "[D] barack\n[Am]vé");
  song.select(0, 11, 1, 2);
  assert.equal((await song.copy()).chordpro, "barack\n[Am]vé");
});

test("pasted chords keep the line's chord order", () => {
  for (const isChordPro of [true, false]) {
    const song = editingSong("ab[G]cd", 0, 1);
    song.paste("[C]X", isChordPro);
    assert.equal(song.texts()[0], "a[C]Xb[G]cd");
    assert.deepEqual(
      song.doc().lines[0].chords.map((c) => [c.text, c.pos]),
      [
        ["C", 1],
        ["G", 3],
      ]
    );
  }
});

test("a cut whose clipboard write fails keeps the selection's text", async () => {
  const song = editingSong("abcd");
  song.select(0, 1, 0, 3);
  song.editor.onCopy = async () => {
    throw new Error("clipboard denied");
  };
  assert.equal(await song.editor.cutSelected(), false);
  assert.deepEqual(song.texts(), ["abcd"]);

  song.editor.onCopy = async () => {};
  assert.equal(await song.editor.cutSelected(), true);
  assert.deepEqual(song.texts(), ["ad"]);
});

test("an empty clipboard pastes nothing and leaves the selection", async (t) => {
  useClipboard(t, { read: async () => [item({ "text/plain": "" })] });
  const song = editingSong("abcd");
  song.select(0, 1, 0, 3);
  await song.editor.paste();
  assert.deepEqual(song.texts(), ["abcd"]);
  assert.equal(Reflect.get(song.editor, "undoBuffer").length, 0);
  assert.equal(song.editor.getSelectedText("lyrics"), "bc");
});

test("a paste is dropped when the caret moved while the clipboard was read", async (t) => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => (release = resolve));
  useClipboard(t, {
    read: async () => {
      await ready;
      return [item({ "text/plain": "X" })];
    },
  });
  const song = editingSong("abcd", 0, 1);
  const pasting = song.editor.paste();
  song.key("ArrowRight");
  release();
  await pasting;
  assert.deepEqual(song.texts(), ["abcd"]);
});

test("Paste as Plain Text reads the plain text and drops chord markers on every line", async (t) => {
  let readItems = 0;
  useClipboard(t, {
    read: async () => {
      ++readItems;
      return [item({ "text/html": "<b>x</b>" })];
    },
    readText: async () => "[C]one\n[G]two",
  });
  const song = editingSong("ab", 0, 1);
  await song.editor.paste(true);
  assert.equal(readItems, 0);
  assert.equal(song.code(), "aone\ntwob");
});

test("normal paste prefers ChordPro, then plain text, and uses an HTML payload only as text", async (t) => {
  let items = [item({ "text/html": "<b>alma</b>", "text/plain": "plain" })];
  useClipboard(t, { read: async () => items });
  assert.deepEqual(await clipboard.readBestText(), { text: "plain", isChordPro: false });
  items = [item({ "text/html": "<p><b>alma</b> &amp; körte</p><p>szilva<br>barack</p>" })];
  assert.deepEqual(await clipboard.readBestText(), { text: "alma & körte\nszilva\nbarack", isChordPro: false });
  items = [item({ "text/plain": "plain", "web text/chordpro": "[C]x", "web application/x-praiseprojector-chord-system": "G" })];
  assert.deepEqual(await clipboard.readBestText(), { text: "[C]x", isChordPro: true, system: "G" });
});

test("pasting into a section label inserts the text as one line of the label", () => {
  const song = editingSong("{start_of_verse:Verse 1}\none\n{end_of_verse}");
  song.editor.applyState({ data: song.code(), cursorTarget: { line: 0, tag: "start_of_verse" }, cursorPos: 0 });
  song.key("a", { ctrlKey: true });
  song.paste("Refrén\n2", false);
  assert.equal(song.code(), "{start_of_verse:Refrén 2}\none\n{end_of_verse}");
  assert.equal(Reflect.get(song.editor, "cursorPos"), 8);
});

test("a comment pasted at the start of a section joins it without merging it into the previous one of the same name", () => {
  const song = editingSong("{start_of_verse:V}\na\n{end_of_verse}\n{start_of_verse:V}\nb\n{end_of_verse}", 1, 0);
  song.paste("{comment:x}");
  assert.equal(song.code(), "{start_of_verse:V}\na\n{end_of_verse}\n{start_of_verse:V}\n{comment:x}\nb\n{end_of_verse}");
});

test("Copy All pastes back without an extra empty line", async () => {
  const song = editingSong("{title:T}\none\ntwo", 1, 3);
  await song.editor.copyAll();
  song.paste(song.copied.at(-1)!.chordpro);
  assert.deepEqual(song.texts(), ["one", "twoone", "two"]);
});

test("text taken from HTML keeps the line breaks of preformatted text only", () => {
  assert.equal(clipboard.htmlToText("<p>one\ntwo</p><pre>[C]three\nfour</pre>"), "one two\n[C]three\nfour");
});

const typeInto = (song: ReturnType<typeof editingSong>, text: string) => {
  for (const ch of text) {
    song.key(ch);
    song.editor.onKeyPressed({ key: ch, preventDefault() {} } as KeyboardEvent);
  }
};

test("a cut, or a copy pasted over its selection, gives the original line back; typing over it keeps the word's chord", async () => {
  const source = "alma [G]körte barack";
  const cut = editingSong(source);
  cut.select(0, 5, 0, 10);
  assert.equal(await cut.editor.cutSelected(), true);
  assert.equal(cut.copied.at(-1)?.chordpro, "[G]körte");
  assert.deepEqual(cut.texts(), ["alma  barack"]);
  cut.place(0, 5);
  cut.paste(cut.copied.at(-1)!.chordpro);
  assert.deepEqual(cut.texts(), [source]);

  const over = editingSong(source);
  over.select(0, 5, 0, 10);
  const { chordpro } = await over.copy();
  over.select(0, 5, 0, 10);
  over.paste(chordpro);
  assert.deepEqual(over.texts(), [source]);

  // A line's end chords go with a cut that reaches its end.
  const end = editingSong("a[C]b[G]\nnext");
  end.select(0, 0, 0, 2);
  assert.equal(await end.editor.cutSelected(), true);
  assert.equal(end.copied.at(-1)?.chordpro, "a[C]b[G]");
  end.paste(end.copied.at(-1)!.chordpro);
  assert.deepEqual(end.texts(), ["a[C]b[G]", "next"]);

  const typed = editingSong(source);
  typed.select(0, 5, 0, 10);
  typeInto(typed, "X");
  assert.deepEqual(typed.texts(), ["alma [G]X barack"]);
});

test("a score pasted right after another one stays a separate score after a reload", async () => {
  const song = editingSong("intro\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nafter");
  song.select(1, 0, 2, 0);
  const { chordpro } = await song.copy();
  song.place(2, 0);
  song.paste(chordpro);
  const code = song.code();
  assert.equal(code.match(/\{start_of_abc\}/g)?.length, 2);
  const reloaded = new ChordProDocument(getChordSystem("S"), code);
  assert.equal(reloaded.lines.filter((line) => line instanceof ChordProAbc).length, 2);
});

test("with a plain text clipboard a cut keeps its ChordPro text and pastes back whole", async (t) => {
  let stored = "";
  useClipboard(t, {
    writeText: async (text: string) => {
      stored = text;
    },
    readText: async () => stored,
  } as ClipboardStub);
  const cases: [string, number, number, number, number][] = [
    ["[C]alma [G]körte\nnext", 0, 0, 0, 10],
    ["[C][Am][F]\nnext", 0, 0, 1, 0],
    ["intro\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nnext", 1, 0, 2, 0],
    ["{start_of_chorus:Chorus}\nc1\nc2\n{end_of_chorus}\nnext", 0, 0, 2, 0],
  ];
  for (const [source, fromLine, fromCol, toLine, toCol] of cases) {
    const song = editingSong(source);
    song.editor.onCopy = null;
    const original = song.code();
    song.select(fromLine, fromCol, toLine, toCol);
    assert.equal(await song.editor.cutSelected(), true, source);
    assert.notEqual(song.code(), original, source);
    assert.ok(stored.length > 0, source);
    // Other programs get the ChordPro text; this one pastes it back as it was.
    assert.equal(stored, song.copied.at(-1)?.chordpro ?? stored);
    await song.editor.paste();
    assert.equal(song.code(), original, source);
  }

  // Paste as Plain Text still pastes only the text.
  const song = editingSong("[C]alma [G]körte\nnext");
  song.editor.onCopy = null;
  song.select(0, 0, 0, 10);
  await song.editor.cutSelected();
  assert.equal(stored, "[C]alma [G]körte");
  await song.editor.paste(true);
  assert.deepEqual(song.texts(), ["alma körte", "next"]);
});

test("a selected score is cut, typed over and undone as one whole", async () => {
  const source = "intro\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nabcd";
  const song = editingSong(source);
  const original = song.code();
  song.select(1, 0, 2, 0);
  assert.equal(await song.editor.cutSelected(), true);
  assert.ok(!song.doc().lines.some((line) => line instanceof ChordProAbc));
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), original);

  song.select(1, 0, 2, 0);
  typeInto(song, "X");
  assert.deepEqual(song.texts(), ["intro", "Xabcd"]);

  // The line break before a score cannot be removed: nothing is cut.
  const edge = editingSong(source);
  edge.select(0, 5, 1, 0);
  assert.equal(edge.editor.eraseSelection(), false);
  edge.select(0, 5, 1, 0);
  assert.equal(await edge.editor.cutSelected(), false);
  assert.equal(edge.copied.length, 0);
  assert.equal(edge.editor.getSelectedText("lyrics"), "\n");
  assert.equal(edge.code(), original);
  assert.equal(Reflect.get(edge.editor, "undoBuffer").length, 0);
});

test("chords pasted into a grid row become chord names of the row", () => {
  const song = editingSong("{start_of_grid}\n| |\n{end_of_grid}", 0, 2);
  song.paste("[C] [G]");
  assert.equal(song.doc().lines[0].lyrics, "| C G|");
  const reloaded = new ChordProDocument(getChordSystem("S"), song.code());
  assert.equal(reloaded.lines[0].lyrics, "| C G|");
});

test("a chord name takes a pasted chord with or without its brackets", () => {
  for (const [text, isChordPro] of [
    ["[Am]", false],
    ["[Am]", true],
    ["Am", false],
  ] as const) {
    const song = editingSong("[C]one");
    Reflect.set(song.editor, "actionTarget", song.doc().lines[0].chords[0]);
    Reflect.set(song.editor, "cursorPos", 1);
    Reflect.set(song.editor, "selectionStart", 0);
    Reflect.set(song.editor, "selectionEnd", 1);
    song.paste(text, isChordPro);
    assert.equal(song.doc().lines[0].chords[0].text, "Am", `${text} ${isChordPro}`);
  }
});

test("the legacy clipboard path does not reuse the text of an earlier paste", (t) => {
  const song = editingSong("abcd");
  const textarea = { value: "earlier", select() {} };
  Reflect.set(song.editor, "clipboardTextArea", textarea);
  Reflect.set(song.editor, "systemPasteContent", "earlier");
  for (const [name, value] of [
    ["window", {}],
    ["document", { execCommand: () => false }],
  ] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  assert.equal(Reflect.get(song.editor, "readLegacyClipboard").call(song.editor), "");
});

test("cutting across lines, chords and a score and pasting back gives the original song", async () => {
  const cases: [string, number, number, number, number][] = [
    ["a[C]b\nlast[E]\nnext", 0, 1, 1, 4],
    ["a[C]b\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nlast[E]\nnext", 0, 1, 2, 2],
    ["[C]one\n[G]two[D]", 0, 2, 1, 3],
    ["{start_of_chorus:C}\n[C]one\n[G]two\n{end_of_chorus}\nx", 0, 0, 1, 3],
  ];
  for (const [source, a, b, c, d] of cases) {
    const song = editingSong(source);
    const original = song.code();
    song.select(a, b, c, d);
    assert.equal(await song.editor.cutSelected(), true, source);
    song.place(a, b);
    song.paste(song.copied.at(-1)!.chordpro);
    assert.equal(song.code(), original, `${source} via ${JSON.stringify(song.copied.at(-1)!.chordpro)}`);
  }
});

test("a chord right after the selection stays after it: cut and paste, paste over, typing over", async () => {
  const source = "alma [G]körte[D] barack";
  const cut = editingSong(source);
  cut.select(0, 5, 0, 10);
  await cut.editor.cutSelected();
  cut.paste(cut.copied.at(-1)!.chordpro);
  assert.deepEqual(cut.texts(), [source]);

  const over = editingSong(source);
  over.select(0, 5, 0, 10);
  const { chordpro } = await over.copy();
  over.select(0, 5, 0, 10);
  over.paste(chordpro);
  assert.deepEqual(over.texts(), [source]);

  // Typing keeps the word's chord before the new text and the next chord after it.
  const typed = editingSong(source);
  typed.select(0, 5, 0, 10);
  typeInto(typed, "XY");
  assert.deepEqual(typed.texts(), ["alma [G]XY[D] barack"]);
});

test("replacing whole lines keeps the line break that was not selected", async () => {
  const song = editingSong("alma\nkörte\nszilva");
  song.select(0, 0, 1, 5);
  const { chordpro } = await song.copy();
  song.select(0, 0, 1, 5);
  song.paste(chordpro);
  assert.deepEqual(song.texts(), ["alma", "körte", "szilva"]);

  song.select(0, 0, 1, 5);
  typeInto(song, "X");
  assert.deepEqual(song.texts(), ["X", "szilva"]);
});

test("text typed or pasted at a score goes into a lyric line before it", async () => {
  const source = "Első sor\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nUtolsó sor";
  const typed = editingSong(source);
  typed.key("ArrowDown", { shiftKey: true });
  typeInto(typed, "X");
  assert.match(typed.code(), /^X\n\{start_of_abc\}\nX:1\nK:C\nCDEF\n\{end_of_abc\}\nUtolsó sor$/);

  const cut = editingSong(source);
  const original = cut.code();
  cut.select(0, 0, 1, 0);
  await cut.editor.cutSelected();
  assert.ok(cut.doc().lines[0] instanceof ChordProAbc);
  cut.paste(cut.copied.at(-1)!.chordpro);
  assert.equal(cut.code(), original);

  // Enter before a score opens a line above it.
  const enter = editingSong(source, 1, 0);
  enter.key("Enter");
  assert.match(enter.code(), /^Első sor\n\n\{start_of_abc\}/);
});

test("Backspace on a line break that cannot be removed deletes nothing else", () => {
  const song = editingSong("alma\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nvége", 1, 0);
  const original = song.code();
  song.key("ArrowLeft", { shiftKey: true });
  assert.equal(song.editor.getSelectedText("lyrics"), "\n");
  song.key("Backspace");
  assert.equal(song.code(), original);
  assert.equal(Reflect.get(song.editor, "undoBuffer").length, 0);
});

test("a whole line cut at a section boundary is pasted back outside the next section", async () => {
  for (const source of [
    "Bevezetés\n{start_of_chorus:Refrén}\nElső sor\nMásodik sor\n{end_of_chorus}",
    "Bevezetés\n{comment:cue}\nElső sor",
    "Bevezetés\n{start_of_grid}\n| C . G . |\n{end_of_grid}",
  ]) {
    const song = editingSong(source);
    const original = song.code();
    song.select(0, 0, 1, 0);
    await song.editor.cutSelected();
    song.paste(song.copied.at(-1)!.chordpro);
    assert.equal(song.code(), original, source);
  }

  // Inside another section a copied whole line still joins that section.
  const inside = editingSong("{start_of_verse:V}\nv1\nv2\n{end_of_verse}\n{start_of_chorus:R}\nr1\nr2\n{end_of_chorus}");
  inside.select(0, 0, 1, 0);
  const { chordpro } = await inside.copy();
  inside.place(3, 0);
  inside.paste(chordpro);
  assert.match(inside.code(), /\{start_of_chorus:R\}\nr1\nv1\nr2\n\{end_of_chorus\}$/);
});

test("the plain text clipboard record survives CRLF line breaks and is dropped once the clipboard changed", async (t) => {
  let stored = "";
  useClipboard(t, {
    writeText: async (text: string) => {
      stored = text;
    },
    readText: async () => stored.replace(/\n/g, "\r\n"),
  } as ClipboardStub);
  const song = editingSong("intro\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nnext");
  song.editor.onCopy = null;
  const original = song.code();
  song.select(1, 0, 2, 0);
  await song.editor.cutSelected();
  await song.editor.paste();
  assert.equal(song.code(), original);

  // Copy "[C]alma", then another program's "körte" is pasted, then its "alma" is copied.
  const other = editingSong("[C]alma\nx");
  other.editor.onCopy = null;
  other.select(0, 0, 0, 4);
  await other.editor.copySelected();
  assert.equal(stored, "alma");
  stored = "körte";
  other.place(1, 1);
  await other.editor.paste();
  stored = "alma";
  other.place(1, 0);
  await other.editor.paste();
  assert.deepEqual(other.texts(), ["[C]alma", "almaxkörte"]);
});

test("Select All and Delete leave one plain empty line and the metadata; a whole song cut pastes back whole", async () => {
  for (const source of ["[C]alma[G]", "[C]alma", "[C][Am][F]", "alma\n[C][G]", "{start_of_verse:V}\n# megjegyzés\nv[D]1\n{end_of_verse}"]) {
    const song = editingSong("{title:Dal}\n" + source);
    song.key("a", { ctrlKey: true });
    song.key("Delete");
    assert.deepEqual(song.texts(), [""], source);
    assert.equal(song.code(), "{title:Dal}", source);
  }

  const song = editingSong("{title:Dal}\nalma\n[C][G]");
  const original = song.code();
  song.key("a", { ctrlKey: true });
  await song.editor.cutSelected();
  assert.equal(song.code(), "{title:Dal}");
  song.paste(song.copied.at(-1)!.chordpro);
  assert.equal(song.code(), original);
});

test("source comments stay before their line through cut and paste, and Enter at the line's start", async () => {
  const source = "Első sor\n# Szerzői megjegyzés\nMásodik sor\nHarmadik sor";
  for (const [from, to] of [
    [1, 2],
    [0, 1],
  ]) {
    const song = editingSong(source);
    const original = song.code();
    song.select(from, 0, to, 0);
    await song.editor.cutSelected();
    song.paste(song.copied.at(-1)!.chordpro);
    assert.equal(song.code(), original, `${from}–${to}`);
  }

  // Part of a line, or the whole line without its line break, leaves the comment with the line.
  const part = editingSong(source);
  part.select(1, 2, 1, 6);
  assert.equal((await part.copy()).chordpro, "sodi");
  part.select(1, 0, 1, 11);
  assert.equal((await part.copy()).chordpro, "Második sor");

  const enter = editingSong(source, 1, 0);
  enter.key("Enter");
  assert.equal(enter.code(), "Első sor\n\n# Szerzői megjegyzés\nMásodik sor\nHarmadik sor");
});

test("grid rows copied from a grid join the grid they are pasted into and stand alone among lyrics", async () => {
  const source = "{start_of_grid}\n| C |\n| G |\n{end_of_grid}\nvége";
  const song = editingSong(source);
  const original = song.code();
  song.select(0, 0, 0, 5);
  await song.editor.cutSelected();
  song.paste(song.copied.at(-1)!.chordpro);
  assert.equal(song.code(), original);

  const inside = editingSong(source);
  inside.select(0, 0, 0, 5);
  const { chordpro } = await inside.copy();
  inside.place(1, 0);
  inside.paste(chordpro);
  assert.equal(inside.code(), "{start_of_grid}\n| C |\n| C |\n| G |\n{end_of_grid}\nvége");

  const among = editingSong(source);
  among.select(0, 0, 0, 5);
  among.place(2, 4);
  among.paste(chordpro);
  assert.equal(among.code(), "{start_of_grid}\n| C |\n| G |\n{end_of_grid}\nvége\n{start_of_grid}\n| C |\n{end_of_grid}");

  // A row that opened the second of two neighbouring grids opens it again.
  const two = editingSong("{start_of_grid}\n| C |\n{end_of_grid}\n{start_of_grid}\n| D |\n| E |\n{end_of_grid}");
  const twoOriginal = two.code();
  two.select(1, 0, 2, 0);
  await two.editor.cutSelected();
  two.paste(two.copied.at(-1)!.chordpro);
  assert.equal(two.code(), twoOriginal);
});

test("the last line of a section before a score is pasted back into its section", async () => {
  const song = editingSong("{start_of_verse:Verse}\nElső sor\nMásodik sor\n{end_of_verse}\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}");
  const original = song.code();
  song.select(1, 0, 2, 0);
  await song.editor.cutSelected();
  song.paste(song.copied.at(-1)!.chordpro);
  assert.equal(song.code(), original);
});

test("correcting a typo keeps the next chord after the corrected text", () => {
  const typed = editingSong("alma [G]körte[D] barack");
  typed.select(0, 5, 0, 10);
  typeInto(typed, "XY");
  typed.key("Backspace");
  assert.deepEqual(typed.texts(), ["alma [G]X[D] barack"]);
  typeInto(typed, "Z");
  assert.deepEqual(typed.texts(), ["alma [G]XZ[D] barack"]);

  // Delete pulls the next chord to the caret: it stays on its own letter.
  const deleted = editingSong("abc[D]d", 0, 2);
  deleted.key("Delete");
  typeInto(deleted, "X");
  assert.deepEqual(deleted.texts(), ["abX[D]d"]);
});

test("replacing the character before a chord keeps the chord with the following text in either direction", () => {
  for (const key of ["Backspace", "Delete"]) {
    const song = editingSong("abc[D]def", 0, key === "Backspace" ? 3 : 2);
    song.key(key);
    typeInto(song, "X");
    assert.equal(song.code(), "abX[D]def");
  }
});

test("undoing typing after a cut restores the insertion point between chords", async () => {
  const song = editingSong("[C]ab[G]\n[D]cd");
  const original = song.code();
  song.select(0, 2, 1, 0);
  assert.equal(await song.editor.cutSelected(), true);
  typeInto(song, "X");
  assert.equal(song.code(), "[C]ab[G]X[D]cd");
  song.editor.undo();
  song.paste(song.copied[0].chordpro);
  assert.equal(song.code(), original);
});

test("an empty line inserted between scores can be removed in either direction", () => {
  const source = "{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\n{start_of_abc}\nX:2\nK:G\nGABc\n{end_of_abc}";
  for (const key of ["Backspace", "Delete"]) {
    const song = editingSong(source, 1, 0);
    const original = song.code();
    song.key("Enter");
    const spaced = song.code();
    assert.equal(song.doc().lines.length, 3);
    song.key(key);
    assert.equal(song.code(), original);
    assert.deepEqual(song.caret(), { line: 1, column: 0 });
    song.editor.undo();
    assert.equal(song.code(), spaced);
    song.editor.redo();
    assert.equal(song.code(), original);
  }
});

test("Enter at a score moves the caret to the new empty line before it", () => {
  const source = "Első sor\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\nUtolsó sor";
  const typed = editingSong(source, 1, 0);
  typed.key("Enter");
  assert.deepEqual(typed.caret(), { line: 1, column: 0 });
  typeInto(typed, "Y");
  assert.match(typed.code(), /^Első sor\nY\n\{start_of_abc\}/);

  const removed = editingSong(source, 1, 0);
  const original = removed.code();
  removed.key("Enter");
  removed.key("Backspace");
  assert.equal(removed.code(), original);
});

test("pasting what was there already over a selection keeps the redo history", async () => {
  const song = editingSong("alma körte", 0, 4);
  typeInto(song, "X");
  song.editor.undo();
  assert.deepEqual(song.texts(), ["alma körte"]);
  song.select(0, 5, 0, 10);
  const { chordpro } = await song.copy();
  song.select(0, 5, 0, 10);
  song.paste(chordpro);
  assert.equal(Reflect.get(song.editor, "redoBuffer").length, 1);
  song.editor.redo();
  assert.deepEqual(song.texts(), ["almaX körte"]);
});
