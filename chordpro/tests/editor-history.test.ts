import assert from "node:assert/strict";
import test from "node:test";
import { ChordProAbc, ChordProDocument, getChordSystem } from "../chordpro_base";
import { ChordProEditor, type ChordProSelectionState } from "../chordpro_editor";

function editingSong(source: string, line = 0, column = 0) {
  const system = getChordSystem("S");
  const chordPro = new ChordProDocument(system, source);
  const selectionStates: ChordProSelectionState[] = [];
  // The ordinary key handlers and undo history without constructing a renderer.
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
    multiChordChangeEnabled: true,
    currentShift: 0,
    draw() {
      Reflect.get(ChordProEditor.prototype, "reportSelectionState").call(this);
    },
    requestDomCaretScroll() {},
    onSelectionChange: (state: ChordProSelectionState) => selectionStates.push(state),
  });
  // applyState replaces the document, so it is always read from the editor.
  const doc = () => Reflect.get(editor, "chordPro") as ChordProDocument;
  const key = (key: string, modifiers: KeyboardEventInit = {}) =>
    editor.onKeyDown({ key, code: key, preventDefault() {}, ...modifiers } as KeyboardEvent);
  const type = (text: string) => {
    for (const ch of text) {
      key(ch);
      editor.onKeyPressed({ key: ch, preventDefault() {} } as KeyboardEvent);
    }
  };
  const shiftRight = (count: number) => {
    for (let i = 0; i < count; ++i) key("ArrowRight", { shiftKey: true });
  };
  return {
    editor,
    doc,
    key,
    type,
    shiftRight,
    selectionStates,
    code: () => editor.chordProCode,
    texts: () => doc().lines.map((l) => l.text),
    undoSteps: () => (Reflect.get(editor, "undoBuffer") as unknown[]).length,
    caret: () => ({ target: Reflect.get(editor, "actionTarget"), column: Reflect.get(editor, "cursorPos") }),
  };
}

test("lines with a score or a grid row cannot become comments", () => {
  for (const source of ["one\n{start_of_abc}\nX:1\nK:C\nC|\n{end_of_abc}\ntwo", "one\n{start_of_grid}\n| C . G . |\n{end_of_grid}\ntwo"]) {
    const song = editingSong(source);
    const original = song.code();
    song.key("ArrowDown", { shiftKey: true });
    song.key("ArrowDown", { shiftKey: true });
    assert.deepEqual(song.selectionStates.at(-1), { commentBlocked: true });
    song.key("k", { altKey: true });
    assert.equal(song.code(), original);
    assert.equal(song.undoSteps(), 0);
    assert.ok(song.doc().lines.some((line) => line instanceof ChordProAbc || line.isGrid));
  }

  const lyrics = editingSong("one\ntwo");
  lyrics.key("ArrowDown", { shiftKey: true });
  lyrics.key("k", { altKey: true });
  assert.equal(lyrics.code(), "{comment_italic:one}\ntwo");
});

test("a title made from several lines joins them with single spaces", () => {
  const song = editingSong("First  line\nSecond line");
  song.key("a", { ctrlKey: true });
  song.key("t", { altKey: true });
  assert.equal(song.doc().getMeta("title"), "First line Second line");
  assert.match(new ChordProDocument(getChordSystem("S"), song.code()).getMeta("title"), /^First line Second line$/);
});

test("inserting a chord and typing over its placeholder is one undo step", () => {
  const song = editingSong("lyrics", 0, 2);
  song.key("Insert");
  assert.equal(song.undoSteps(), 1);
  song.type("Am");
  assert.equal(song.texts()[0], "ly[Am]rics");
  assert.equal(song.undoSteps(), 1);
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), "lyrics");
  song.key("y", { ctrlKey: true });
  assert.equal(song.code(), "ly[Am]rics");
});

test("transposing from the keyboard is undoable, and a typed plus sign is only text", () => {
  const song = editingSong("[C]one", 0, 3);
  song.key("ArrowUp", { altKey: true });
  assert.equal(song.code(), "[C#]one");
  song.key("+", { shiftKey: true, code: "NumpadAdd" } as KeyboardEventInit);
  assert.equal(song.code(), "[D]one");
  song.key("z", { ctrlKey: true });
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), "[C]one");

  // Shift+3 types "+" on a Hungarian keyboard.
  song.key("+", { shiftKey: true, code: "Digit3" } as KeyboardEventInit);
  song.editor.onKeyPressed({ key: "+", preventDefault() {} } as KeyboardEvent);
  assert.equal(song.code(), "[C]one+");
});

test("undoing a section label edit returns the caret to the label", () => {
  const song = editingSong("{start_of_verse:Verse}\none\n{end_of_verse}");
  song.editor.applyState({ data: song.code(), cursorTarget: { line: 0, tag: "start_of_verse" }, cursorPos: 5 });
  song.type("X");
  assert.match(song.code(), /start_of_verse:VerseX/);
  song.key("z", { ctrlKey: true });
  assert.match(song.code(), /start_of_verse:Verse\}/);
  assert.deepEqual(song.editor.createState().cursorTarget, { line: 0, tag: "start_of_verse" });
  assert.equal(song.editor.createState().cursorPos, 5);
});

test("Ctrl+B neither changes the history nor clears redo", () => {
  const song = editingSong("one", 0, 3);
  song.type("!");
  song.key("z", { ctrlKey: true });
  song.key("b", { ctrlKey: true });
  assert.equal(song.undoSteps(), 0);
  song.key("y", { ctrlKey: true });
  assert.equal(song.code(), "one!");
});

test("Left and Right without Shift end a selection at its start or end", () => {
  const song = editingSong("abcd", 0, 1);
  song.shiftRight(2);
  song.key("ArrowLeft");
  assert.equal(song.caret().column, 1);
  assert.equal(song.editor.getSelectedText("lyrics"), "");

  song.shiftRight(2);
  song.key("ArrowRight");
  assert.equal(song.caret().column, 3);
  assert.equal(song.editor.getSelectedText("lyrics"), "");
});

test("a selection reaching the end of the song ends with Right, and typing then keeps it", () => {
  const song = editingSong("one\ntwo", 1, 1);
  song.shiftRight(2);
  song.key("ArrowRight");
  song.type("!");
  assert.deepEqual(song.texts(), ["one", "two!"]);

  const all = editingSong("one\ntwo");
  all.key("a", { ctrlKey: true });
  all.key("ArrowRight");
  all.type("!");
  assert.deepEqual(all.texts(), ["one", "two!"]);

  const down = editingSong("one\ntwo", 1, 0);
  down.shiftRight(2);
  down.key("ArrowDown");
  down.type("!");
  assert.deepEqual(down.texts(), ["one", "two!"]);
});

test("a selection in a chord name or a section label ends at its edge with Left and Right", () => {
  const song = editingSong("{start_of_verse:Verse}\none\n{end_of_verse}");
  song.editor.applyState({ data: song.code(), cursorTarget: { line: 0, tag: "start_of_verse" }, cursorPos: 1 });
  song.shiftRight(3);
  song.key("ArrowRight");
  assert.equal(song.caret().column, 4);
  song.key("ArrowLeft", { shiftKey: true });
  song.key("ArrowLeft", { shiftKey: true });
  song.key("ArrowLeft");
  assert.equal(song.caret().column, 2);
});

test("typing is undone word by word and a pause starts a new undo step", (t) => {
  const song = editingSong("", 0, 0);
  song.type("hello world");
  assert.equal(song.undoSteps(), 2);
  song.key("z", { ctrlKey: true });
  // The trailing space of a line does not survive the ChordPro round trip.
  assert.equal(song.code(), "hello");
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), "");

  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const paused = editingSong("", 0, 0);
  paused.type("ab");
  now += 5000;
  paused.type("cd");
  paused.key("Backspace");
  paused.key("Backspace");
  assert.equal(paused.code(), "ab");
  paused.key("z", { ctrlKey: true });
  assert.equal(paused.code(), "abcd");
  paused.key("z", { ctrlKey: true });
  assert.equal(paused.code(), "ab");
  paused.key("z", { ctrlKey: true });
  assert.equal(paused.code(), "");
});

test("moving the caret ends a typing run", () => {
  const song = editingSong("", 0, 0);
  song.type("ab");
  song.key("ArrowLeft");
  song.key("ArrowRight");
  song.type("cd");
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), "ab");
});

const scoreSong = "one\n{start_of_abc}\nX:1\nK:C\nCDEF\n{end_of_abc}\ntwo";

test("changing or clearing the section of a selection with a score leaves the score alone", () => {
  for (const [key, section] of [
    ["c", /\{start_of_chorus/],
    ["v", /\{start_of_verse/],
    ["b", /\{start_of_bridge/],
    ["g", /\{start_of_grid/],
    ["x", null],
  ] as const) {
    const song = editingSong(scoreSong);
    song.key("ArrowDown", { shiftKey: true });
    song.key("ArrowDown", { shiftKey: true });
    song.key("ArrowRight", { shiftKey: true });
    song.key(key, { altKey: true });
    const reloaded = new ChordProDocument(getChordSystem("S"), song.code());
    const score = reloaded.lines[1];
    assert.ok(score instanceof ChordProAbc, key);
    assert.equal(score.getAbc(), "X:1\nK:C\nCDEF", key);
    if (section) assert.match(song.code(), section);
  }
});

test("an empty selection changes no section", () => {
  const song = editingSong("one two", 0, 3);
  song.key("ArrowRight", { shiftKey: true });
  song.key("ArrowLeft", { shiftKey: true });
  song.key("c", { altKey: true });
  assert.equal(song.code(), "one two");
  assert.equal(song.undoSteps(), 0);

  // One selected character is enough for the whole line.
  song.key("ArrowRight", { shiftKey: true });
  song.key("c", { altKey: true });
  assert.match(song.code(), /^\{start_of_chorus[^}]*\}\none two\n\{end_of_chorus\}$/);
});

test("the context menu's chord insertion and transposition are the keyboard's undoable actions", () => {
  const song = editingSong("[C]lyrics", 0, 2);
  assert.equal(song.editor.insertChordAtCaret(), true);
  song.type("Am");
  assert.equal(song.code(), "[C]ly[Am]rics");
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), "[C]lyrics");

  assert.equal(song.editor.transposeSong(1), true);
  assert.equal(song.code(), "[C#]lyrics");
  assert.equal(song.editor.transposeSong(-1), true);
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), "[C#]lyrics");
  song.key("z", { ctrlKey: true });
  assert.equal(song.code(), "[C]lyrics");
});

test("undoing a transposition restores the transposition shift too", () => {
  const song = editingSong("[C]one");
  song.editor.transposeSong(2);
  assert.equal(Reflect.get(song.editor, "currentShift"), 2);
  song.key("z", { ctrlKey: true });
  assert.equal(Reflect.get(song.editor, "currentShift"), 0);
  song.key("y", { ctrlKey: true });
  assert.equal(Reflect.get(song.editor, "currentShift"), 2);
});

test("transposing a song without chords or key keeps the history", () => {
  const song = editingSong("one", 0, 3);
  song.type("!");
  song.key("z", { ctrlKey: true });
  assert.equal(song.editor.transposeSong(1), false);
  assert.equal(Reflect.get(song.editor, "currentShift"), 0);
  assert.equal(song.undoSteps(), 0);
  song.key("y", { ctrlKey: true });
  assert.equal(song.code(), "one!");
});

test("Up into a chord name ends the lyric selection", () => {
  const song = editingSong("ab[G]cd");
  song.shiftRight(2);
  song.key("ArrowUp");
  song.type("X");
  assert.equal(song.doc().lines[0].lyrics, "abcd");
  assert.equal(song.doc().lines[0].chords[0].text, "XG");
});

test("undo keeps the marks of the song", () => {
  const song = editingSong("one\ntwo", 0, 3);
  song.doc().lines[1].marked = -1;
  song.type("!");
  song.key("z", { ctrlKey: true });
  assert.ok(song.doc().lines[1].marked);
  song.key("y", { ctrlKey: true });
  assert.ok(song.doc().lines[1].marked);
});

test("a chord inserted while lyrics are selected goes to the caret and ends the selection", () => {
  const song = editingSong("abcd");
  song.shiftRight(2);
  song.key("Insert");
  song.type("X");
  assert.deepEqual(song.texts(), ["ab[X]cd"]);
});

test("one selected character changes the section of just its line", () => {
  const song = editingSong("{start_of_verse:V}\none\ntwo\nthree\n{end_of_verse}", 1, 1);
  const original = song.code();
  song.shiftRight(1);
  song.editor.tagSelection("start_of_chorus", "R");
  assert.equal(
    song.code(),
    "{start_of_verse:V}\none\n{end_of_verse}\n{start_of_chorus:R}\ntwo\n{end_of_chorus}\n{start_of_verse:V}\nthree\n{end_of_verse}"
  );
  song.editor.undo();
  assert.equal(song.code(), original);
});

test("setting the section a selection already has keeps the history", () => {
  const song = editingSong("{start_of_verse:V}\none\n{end_of_verse}", 0, 3);
  song.type("!");
  song.key("z", { ctrlKey: true });
  song.key("Home", { shiftKey: true });
  song.editor.tagSelection("start_of_verse", "V");
  assert.equal(song.undoSteps(), 0);
  song.key("y", { ctrlKey: true });
  assert.equal(song.code(), "{start_of_verse:V}\none!\n{end_of_verse}");
});
