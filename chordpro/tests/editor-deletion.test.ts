import assert from "node:assert/strict";
import test from "node:test";
import { ChordProAbc, ChordProDocument, getChordSystem } from "../chordpro_base";
import { ChordProEditor } from "../chordpro_editor";

function editingSong(source: string, line: number, column: number) {
  const system = getChordSystem("S");
  const chordPro = new ChordProDocument(system, source);
  // Use the ordinary key handlers and undo history without constructing a renderer.
  const editor: ChordProEditor = Object.assign(Object.create(ChordProEditor.prototype), {
    system,
    chordPro,
    actionTarget: chordPro.lines[line],
    cursorPos: column,
    documentRevision: 0,
    selectionStart: null,
    selectionEnd: null,
    metaInputs: new Map(),
    maxUndoSize: 10,
    undoBuffer: [],
    redoBuffer: [],
    draw() {},
    requestDomCaretScroll() {},
  });
  const key = (key: string, modifiers: KeyboardEventInit = {}) =>
    editor.onKeyDown({ key, code: key, preventDefault() {}, ...modifiers } as KeyboardEvent);
  return { editor, chordPro, key, text: () => chordPro.lines.map((line) => line.text), revision: () => Reflect.get(editor, "documentRevision") };
}

test("Backspace and Delete join lines in the same section at the same caret position", () => {
  for (const [direction, line, column] of [
    ["Backspace", 1, 0],
    ["Delete", 0, 3],
  ] as const) {
    const song = editingSong("{start_of_verse:Verse}\n[C]one\n[G]two\n{end_of_verse}", line, column);
    song.key(direction);
    assert.deepEqual(song.text(), ["[C]one[G]two"]);
    assert.equal(song.chordPro.lines[0].chords[1].line, song.chordPro.lines[0]);
    assert.equal(song.editor.createState().cursorPos, 3);
    song.key("z", { ctrlKey: true });
    assert.equal(song.editor.createState().cursorTarget, line);
    assert.equal(song.editor.createState().cursorPos, column);
    assert.match(song.editor.chordProCode, /\[C\]one\n\[G\]two/);
    song.key("y", { ctrlKey: true });
    assert.match(song.editor.chordProCode, /\[C\]one\[G\]two/);
  }
});

test("Backspace and Delete join across section boundaries and leave the rest of each section intact", () => {
  for (const [next, expectedBoundary] of [
    ["{start_of_verse:Verse}", "start_of_verse"],
    ["{start_of_chorus:Chorus}", "start_of_chorus"],
    ["", undefined],
  ] as const) {
    const source = `{start_of_verse:Verse}\n[C]one\n{end_of_verse}\n${next ? next + "\n" : ""}[G]two\nthree`;
    for (const [direction, line, column] of [
      ["Delete", 0, 3],
      ["Backspace", 1, 0],
    ] as const) {
      const song = editingSong(source, line, column);
      const original = song.editor.chordProCode;
      song.key(direction);
      assert.deepEqual(song.text(), ["[C]one[G]two", "three"]);
      assert.equal(song.chordPro.lines[0].getTagInfo().key, "start_of_verse:Verse");
      assert.equal(song.chordPro.lines[1].startsSection, expectedBoundary);
      assert.equal(song.chordPro.lines[0].chords[1].pos, 3);
      assert.equal(song.editor.createState().cursorTarget, 0);
      assert.equal(song.editor.createState().cursorPos, 3);
      song.key("z", { ctrlKey: true });
      assert.equal(song.editor.chordProCode, original);
      assert.equal(song.editor.createState().cursorTarget, line);
      assert.equal(song.editor.createState().cursorPos, column);
      song.key("y", { ctrlKey: true });
      assert.match(song.editor.chordProCode, /\[C\]one\[G\]two\n/);
    }
  }
});

test("deleting just the selected break joins two sections without dropping a chord-only line", () => {
  const song = editingSong("{start_of_verse:Verse}\n[C]\n{end_of_verse}\n{start_of_chorus:Chorus}\n[G]two\n{end_of_chorus}", 0, 0);
  song.key("ArrowRight", { shiftKey: true });
  song.key("Delete");
  assert.deepEqual(song.text(), ["[C][G]two"]);
  assert.equal(song.chordPro.lines[0].getTagInfo().key, "start_of_verse:Verse");
  assert.equal(song.editor.createState().cursorPos, 0);
});

test("removing an empty first line keeps its explicit section boundary on the surviving line", () => {
  const source = "{start_of_verse:Verse}\none\n{end_of_verse}\n{start_of_verse:Verse}\n\ntwo\n{end_of_verse}";
  for (const [direction, line, column, expectedLine, expectedColumn] of [
    ["Backspace", 2, 0, 1, 0],
    ["Delete", 0, 3, 0, 3],
  ] as const) {
    const song = editingSong(source, line, column);
    song.key(direction);
    assert.deepEqual(song.text(), ["one", "two"]);
    assert.equal(song.chordPro.lines[1].startsSection, "start_of_verse");
    assert.match(song.editor.chordProCode, /one\n\{end_of_verse\}\n\{start_of_verse:Verse\}\ntwo/);
    assert.equal(song.editor.createState().cursorTarget, expectedLine);
    assert.equal(song.editor.createState().cursorPos, expectedColumn);
  }
});

test("Delete before and Backspace after a comment join it to the neighboring lyrics", () => {
  const source = "{start_of_verse:Verse}\n[C]one\n{end_of_verse}\n{comment_italic:[G]cue}\n{start_of_chorus:Chorus}\n[D]two\nthree\n{end_of_chorus}";
  for (const [direction, line, column, expected, target, section] of [
    ["Delete", 0, 3, ["[C]one[G]cue", "[D]two", "three"], 0, "start_of_verse:Verse"],
    ["Backspace", 2, 0, ["[C]one", "[G]cue[D]two", "three"], 1, "start_of_chorus:Chorus"],
  ] as const) {
    for (const selectFirst of [false, true]) {
      const song = editingSong(source, line, column);
      const original = song.editor.chordProCode;
      if (selectFirst) song.key(direction === "Delete" ? "ArrowRight" : "ArrowLeft", { shiftKey: true });
      song.key(direction);
      assert.deepEqual(song.text(), expected);
      const joined = song.chordPro.lines[target];
      assert.equal(joined.getTagInfo().key, section);
      assert.equal(joined.chords.length, 2);
      assert.ok(joined.chords.every((chord) => chord.line === joined));
      assert.equal(song.chordPro.lines[2].startsSection, undefined);
      assert.equal(song.editor.createState().cursorTarget, target);
      assert.equal(song.editor.createState().cursorPos, 3);
      song.key("z", { ctrlKey: true });
      assert.equal(song.editor.chordProCode, original);
    }
  }
});

test("joined comment text that starts with a hash survives a ChordPro round trip", () => {
  const song = editingSong("{comment:#cue}\n[D]two", 1, 0);
  song.key("Backspace");
  const reloaded = new ChordProDocument(song.chordPro.system, song.editor.chordProCode);
  assert.equal(reloaded.lines[0].lyrics, "#cuetwo");
  assert.equal(reloaded.lines[0].chords[0].pos, 4);
});

test("joining a comment with the following lyrics preserves formatting and source notes on the lyric line", () => {
  const song = editingSong("{comment_box:cue}\n# source note\n{textcolour:red}\n[D]two", 1, 0);
  song.key("Backspace");
  assert.deepEqual(song.text(), ["cue[D]two"]);
  assert.equal(song.editor.chordProCode, "# source note\n{textcolour:red}\ncue[D]two");
});

test("deleting next to an ABC score preserves the score", () => {
  const song = editingSong("one\n{start_of_abc}\nX:1\nK:C\nC|\n{end_of_abc}\ntwo", 0, 3);
  const original = song.editor.chordProCode;
  song.key("Delete");
  song.key("ArrowDown");
  song.key("ArrowDown");
  song.key("Home");
  song.key("Backspace");
  assert.equal(song.editor.chordProCode, original);
});

test("deleting a selected line break that cannot be joined leaves no empty undo step", () => {
  const song = editingSong("one\n{start_of_abc}\nX:1\nK:C\nC|\n{end_of_abc}", 0, 3);
  const original = song.editor.chordProCode;
  song.key("ArrowRight", { shiftKey: true });
  song.key("Delete");
  assert.equal(song.editor.chordProCode, original);
  assert.equal(Reflect.get(song.editor, "undoBuffer").length, 0);
});

test("empty comments can be removed from either side or by selecting the break, and can be restored", () => {
  for (const [direction, line, column, select] of [
    ["Delete", 0, 3, false],
    ["Backspace", 1, 0, false],
    ["Delete", 1, 0, false],
    ["Backspace", 2, 0, false],
    ["Delete", 0, 3, true],
  ] as const) {
    const song = editingSong("one\n{comment_italic:}\ntwo", line, column);
    if (select) song.key("ArrowRight", { shiftKey: true });
    song.key(direction);
    assert.deepEqual(song.text(), ["one", "two"]);
    song.key("z", { ctrlKey: true });
    assert.equal(song.editor.createState().data, "one\n{comment_italic}\ntwo");
  }
});

test("an empty comment at a document edge can be deleted without taking the next blank lyric line with it", () => {
  for (const [source, line, direction, expected] of [
    ["{comment:}\n\nnext", 0, "Backspace", ["", "next"]],
    ["previous\n\n{comment:}", 2, "Delete", ["previous", ""]],
    ["{comment:}", 0, "Delete", [""]],
  ] as const) {
    const song = editingSong(source, line, 0);
    song.key(direction);
    assert.deepEqual(song.text(), expected);
    assert.ok(song.chordPro.lines.every((row) => !row.isComment));
  }
});

test("backspace, delete and deleting the selected break agree on either side of a grid", () => {
  const grid = "{start_of_grid:Intro}\n| E |\n| C |\n{end_of_grid}";
  const verse = "{start_of_verse:Verse}\n[D]one\ntwo\n{end_of_verse}";
  for (const [source, column, expected, cursor] of [
    [`${grid}\n${verse}`, 5, ["| E |", "| [C] |[D]one", "two"], 4],
    [`${verse}\n${grid}`, 3, ["[D]one", "two| [E] |", "| C |"], 3],
  ] as const) {
    for (const [direction, backward, select] of [
      ["Delete", false, false],
      ["Backspace", true, false],
      ["Delete", false, true],
      ["Backspace", true, true],
    ] as const) {
      const song = editingSong(source, backward ? 2 : 1, backward ? 0 : column);
      const original = song.editor.chordProCode;
      if (select) song.key(backward ? "ArrowLeft" : "ArrowRight", { shiftKey: true });
      song.key(direction);
      assert.deepEqual(song.text(), expected);
      assert.ok(!song.chordPro.lines[1].isGrid);
      assert.equal(song.chordPro.lines[1].getTagInfo().key, "start_of_verse:Verse");
      assert.equal(song.chordPro.lines[2].startsSection, source.startsWith(grid) ? undefined : "start_of_grid");
      assert.equal(song.editor.createState().cursorTarget, 1);
      assert.equal(song.editor.createState().cursorPos, cursor);
      song.key("z", { ctrlKey: true });
      assert.equal(song.editor.chordProCode, original);
    }
  }
});

test("joining two grid rows keeps their grid notation", () => {
  const song = editingSong("{start_of_grid}\n| C |\n| G |\n{end_of_grid}", 0, 5);
  song.key("Delete");
  assert.deepEqual(song.text(), ["| C || G |"]);
  assert.equal(song.chordPro.lines[0].isGrid, true);
  assert.equal(song.chordPro.lines[0].chords.length, 0);
});

test("multi-line deletion preserves unselected chords and each surviving section", () => {
  const song = editingSong("{start_of_verse:Verse}\n[C]a[D]b\n{end_of_verse}\n{start_of_chorus:Chorus}\n[E]c[F]d\n{end_of_chorus}", 0, 1);
  for (let step = 0; step < 3; ++step) song.key("ArrowRight", { shiftKey: true });
  song.key("Delete");
  assert.deepEqual(song.text(), ["[C]a", "[F]d"]);
  assert.deepEqual(
    song.chordPro.lines.map((line) => line.getTagInfo().key),
    ["start_of_verse:Verse", "start_of_chorus:Chorus"]
  );
  assert.equal(song.editor.createState().cursorTarget, 0);
  assert.equal(song.editor.createState().cursorPos, 1);
});

test("selecting backwards over a line break and pressing Enter splits the surviving line", () => {
  const song = editingSong("ab\ncd", 1, 1);
  for (let step = 0; step < 3; ++step) song.key("ArrowLeft", { shiftKey: true });
  song.key("Enter");
  assert.deepEqual(song.text(), ["a", "d"]);
  assert.equal(song.editor.createState().cursorTarget, 1);
  assert.equal(song.editor.createState().cursorPos, 0);
});

test("deleting through the end of a line preserves the following unselected line break", () => {
  const song = editingSong("aa\nb\ncc", 0, 1);
  for (let step = 0; step < 3; ++step) song.key("ArrowRight", { shiftKey: true });
  song.key("Delete");
  assert.deepEqual(song.text(), ["a", "cc"]);
});

test("deleting a selected line break before a section's empty first line preserves its boundary", () => {
  const song = editingSong("{start_of_verse:Verse}\none\n{end_of_verse}\n{start_of_verse:Verse}\n\ntwo\n{end_of_verse}", 0, 3);
  song.key("ArrowRight", { shiftKey: true });
  song.key("Delete");
  assert.deepEqual(song.text(), ["one", "two"]);
  assert.equal(song.chordPro.lines[1].startsSection, "start_of_verse");
});

test("select all and Delete clear lyrics, end chords and scores without removing song metadata", () => {
  const song = editingSong("{title:Song}\n[C]one\n{start_of_abc}\nX:1\nK:C\nC|\n{end_of_abc}\ntwo[G]", 0, 2);
  assert.ok(song.chordPro.lines[1] instanceof ChordProAbc);
  song.key("a", { ctrlKey: true });
  assert.match(song.editor.getSelectedText("lyrics"), /two/);
  assert.match(song.editor.getSelectedText(), /two\[G\]/);
  song.key("Delete");
  assert.deepEqual(song.text(), [""]);
  assert.equal(song.editor.chordProCode, "{title:Song}");
  assert.equal(song.editor.createState().cursorPos, 0);
  song.key("z", { ctrlKey: true });
  assert.match(song.editor.chordProCode, /X:1\nK:C\nC\|/);
});

test("undo restores a leading blank line and its caret position", () => {
  const song = editingSong("\none", 1, 0);
  song.key("Backspace");
  assert.deepEqual(song.text(), ["one"]);
  assert.equal(song.revision(), 1);
  song.key("z", { ctrlKey: true });
  assert.equal(song.editor.createState().data, "\none");
  assert.equal(song.editor.createState().cursorTarget, 1);
  assert.equal(song.revision(), 2);
});
