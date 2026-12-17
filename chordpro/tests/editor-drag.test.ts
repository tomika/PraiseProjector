import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { ChordProEditor } from "../chordpro_editor";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { layoutSong } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry } from "../render/display-plan";
import { buildGeometryIndex, type Point } from "../render/dom-interaction";
import type { DomEditingInput } from "../render/dom-song-renderer";
import type { TextMeasurer } from "../render/text-measurer";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map(({ id, text }) => ({ id, size: { width: text.length * 10, height: 10 } })),
};

function editingSong(source: string, contentWidth?: number) {
  const system = getChordSystem("G");
  const doc = new ChordProDocument(system, source);
  const display = defaultDisplayProperties();
  const identities = new DisplayIdentityRegistry();
  const render = () => {
    const plan = buildDisplayPlan({
      document: doc,
      identities,
      system,
      display,
      directives: defaultStyles(display.lyricsFont),
      chordFormat: 0,
      showTitle: false,
      showMeta: false,
      showTags: true,
      abbreviateTags: false,
      readOnly: false,
    });
    const tagWidths = new Map(plan.occurrences.map(({ id, tag }) => [id, (tag?.text.length ?? 0) * 10]));
    const layout = layoutSong(plan, measurer, {
      tagWidths,
      overlayRevMoveCost: 1,
      overlayFwdMoveCost: 1,
      widthPolicy: contentWidth ? "FIT_WIDTH" : "FIT_PAGE",
      contentWidth,
    });
    // The chord strip's column: 24px wide, below a 4px band where no strip is drawn.
    return buildGeometryIndex(plan, layout, 24, { left: 0, top: 4, right: 24, bottom: layout.height + 20 });
  };
  let geometry = render();
  const undoBuffer: unknown[] = [];
  const editor: ChordProEditor = Object.assign(Object.create(ChordProEditor.prototype), {
    system,
    chordPro: doc,
    displayProps: display,
    suppressNextClickTs: true,
    metaInputs: new Map(),
    maxUndoSize: 10,
    undoBuffer,
    redoBuffer: [],
    domRenderer: {
      getGeometryIndex: () => geometry,
      measureTextWidth: (text: string) => text.length * 10,
    },
    normalizeClientPos: (x: number, y: number) => ({ x, y }),
    isMetaInputTarget: () => false,
    getActiveMetaInput: () => null,
    focus() {},
    draw() {
      geometry = render();
    },
  });
  const event = ({ x, y }: Point) => ({ button: 0, clientX: x, clientY: y, stopPropagation() {} }) as MouseEvent;
  const preview = () => (Reflect.get(editor, "createDomEditingInput").call(editor) as DomEditingInput).drag;
  return { editor, doc, geometry: () => geometry, undoBuffer, event, preview };
}

test("moving an existing chord keeps the target row's caret stops stable until release", () => {
  const { editor, doc, geometry, undoBuffer, event, preview } = editingSong("[C]source\n[G]ab[D]cdefgh");
  const original = doc.generateDocument();
  const chordBox = geometry().chords[0];
  const targetRow = geometry().occurrences[1].rows![0];
  const destination = (column: number) => ({ x: targetRow.left + targetRow.caretStops[column].pos + 1, y: targetRow.top + 2 });
  editor.onMouseDown(event({ x: chordBox.left + 1, y: chordBox.top + 1 }));

  for (const column of [1, 3, 5]) {
    editor.onMouseMove(event(destination(column)));
    assert.deepEqual(geometry().occurrences[1].rows![0], targetRow);
    assert.equal(doc.generateDocument(), original);
    assert.equal(undoBuffer.length, 0);
    const drag = preview();
    assert.ok(drag?.kind === "chord");
    assert.equal(drag.marker?.x, targetRow.left + targetRow.caretStops[column].pos);
  }

  editor.onMouseUp(event(destination(5)));
  assert.equal(doc.lines[0].text, "source");
  assert.equal(doc.lines[1].text, "[G]ab[D]cde[C]fgh");
  assert.equal(undoBuffer.length, 1);
  assert.equal(preview(), null);
});

test("a chord from the template strip is only added on release", () => {
  const { editor, doc, geometry, undoBuffer, event, preview } = editingSong("lyrics");
  const row = geometry().occurrences[0].rows![0];
  const target = event({ x: row.left + row.caretStops[2].pos, y: row.top + 2 });
  Reflect.get(editor, "beginTemplateDrag").call(editor, "Am", event({ x: 5, y: row.top + 2 }));
  editor.onMouseMove(target);
  assert.ok(preview()?.marker);
  assert.equal(doc.lines[0].chords.length, 0);
  assert.deepEqual(geometry().occurrences[0].rows![0], row);

  editor.onMouseUp(target);
  assert.equal(doc.lines[0].text, "ly[Am]rics");
  assert.equal(undoBuffer.length, 1);
});

test("the chord drop marker and anchor use the visual row of a wrapped lyric", () => {
  const { editor, doc, geometry, event, preview } = editingSong("[C]one two three four five six", 100);
  const chordBox = geometry().chords[0];
  const row = geometry().occurrences[0].rows?.[1];
  assert.ok(row);
  const stop = row.caretStops[1];
  const target = event({ x: row.left + stop.pos + 1, y: row.top + 2 });
  editor.onMouseDown(event({ x: chordBox.left + 1, y: chordBox.top + 1 }));
  editor.onMouseMove(target);
  const marker = preview()?.marker;
  const { lyricsLineHeight, chordBorder, chordLyricSep } = defaultDisplayProperties();
  assert.equal(marker?.y, row.lyricsTop + lyricsLineHeight / 2 - 2 * chordBorder - chordLyricSep);
  assert.deepEqual(geometry().occurrences[0].rows?.[1], row);

  editor.onMouseUp(target);
  assert.equal(doc.lines[0].chords[0].pos, stop.sourceOffset);
});

test("section labels drop in the tag column at a section boundary and preserve both sections", () => {
  const { editor, doc, geometry, undoBuffer, event, preview } = editingSong(
    "{start_of_verse:Verse}\nFirst\nSecond\n{end_of_verse}\n{start_of_chorus:Chorus}\nThird\nFourth\nFifth\n{end_of_chorus}"
  );
  const [verse, , chorus, chorusMiddle] = geometry().occurrences;
  assert.ok(verse.tag && chorus.tag);
  const grab = event({ x: verse.tag.left + 1, y: verse.tag.top + 1 });
  const labelX = chorus.tag.left + 1;
  const boundary = event({ x: labelX, y: chorus.tag.top + 1 });
  const interior = event({ x: labelX, y: (chorusMiddle.top + chorusMiddle.bottom) / 2 });

  editor.onMouseDown(grab);
  editor.onMouseMove(boundary);
  assert.equal(preview()?.marker?.y, chorus.top);
  assert.equal(doc.lines.length, 5);
  editor.onMouseMove(interior);
  assert.equal(preview()?.marker, null);
  editor.onMouseMove(boundary);
  editor.onMouseUp(interior);
  assert.equal(doc.lines.length, 5);
  assert.equal(undoBuffer.length, 0);

  Reflect.set(editor, "suppressNextClickTs", true);
  editor.onMouseDown(grab);
  editor.onMouseMove(boundary);
  editor.onMouseUp(boundary);
  assert.deepEqual(
    doc.lines.map((line) => line.text),
    ["First", "Second", "Verse", "Third", "Fourth", "Fifth"]
  );
  assert.equal(doc.lines[2].isComment, true);
  assert.match(doc.generateDocument(), /Second\n\{end_of_verse\}\n\{comment:Verse\}\n\{start_of_chorus:Chorus\}\nThird/);
  assert.equal(undoBuffer.length, 1);
});

test("section labels can be dropped before the first section and after the last", () => {
  const section = "{start_of_verse:Verse}\nFirst\nLast\n{end_of_verse}";
  for (const withComments of [false, true]) {
    const source = withComments ? "{comment:Opening}\n" + section + "\n{comment:Closing}" : section;
    for (const placement of ["before", "after"] as const) {
      const { editor, doc, geometry, event, preview } = editingSong(source);
      const original = doc.generateDocument();
      const firstIndex = withComments ? 1 : 0;
      const [first, last] = geometry().occurrences.slice(firstIndex);
      assert.ok(first.tag);
      const x = first.tag.left + 1;
      const markerY = placement === "before" ? first.top : last.bottom;
      const drop = event({ x, y: markerY + (placement === "before" ? -1 : 1) });

      editor.onMouseDown(event({ x, y: first.tag.top + 1 }));
      editor.onMouseMove(drop);
      assert.equal(preview()?.marker?.y, markerY);
      assert.equal(doc.generateDocument(), original);

      editor.onMouseUp(drop);
      const expected =
        placement === "before"
          ? original.replace("{start_of_verse:Verse}", "{comment:Verse}\n{start_of_verse:Verse}")
          : original.replace("{end_of_verse}\n", "{end_of_verse}\n{comment:Verse}\n");
      assert.equal(doc.generateDocument(), expected);
    }
  }
});

test("a released chord does what its drag preview showed: move, delete over the strip, or nothing", () => {
  const { editor, doc, geometry, undoBuffer, event, preview } = editingSong("[C]one\n{comment:cue}\ntwo");
  const comment = geometry().occurrences.find((occurrence) => occurrence.occurrence.source.isComment)!;
  const lastRow = geometry().occurrences.at(-1)!.rows![0];
  const outcome = () => {
    const drag = preview();
    return drag?.kind === "chord" ? drag.outcome : undefined;
  };
  const dragTo = (point: Point) => {
    const chordBox = geometry().chords[0];
    editor.onMouseDown(event({ x: chordBox.left + 1, y: chordBox.top + 1 }));
    editor.onMouseMove(event(point));
    const shown = outcome();
    editor.onMouseUp(event(point));
    return shown;
  };

  // On a comment nothing happens, and the chord stays where it was.
  assert.equal(dragTo({ x: comment.contentLeft + 5, y: comment.top + 2 }), "none");
  assert.equal(doc.lines[0].text, "[C]one");
  assert.equal(undoBuffer.length, 0);

  // Left of the song but above the strip's column, nothing happens either.
  assert.equal(dragTo({ x: 5, y: 2 }), "none");
  assert.equal(doc.lines[0].text, "[C]one");

  // A move shows its marker.
  assert.equal(dragTo({ x: lastRow.left + lastRow.caretStops[2].pos + 1, y: lastRow.top + 2 }), "move");
  assert.equal(doc.lines.at(-1)!.text, "tw[C]o");
  assert.equal(undoBuffer.length, 1);

  // Anywhere in the strip's column, below the song too, the chord is removed.
  assert.equal(dragTo({ x: 5, y: geometry().height + 10 }), "delete");
  assert.equal(doc.lines.at(-1)!.text, "two");
  assert.equal(undoBuffer.length, 2);
});

test("a chord from the strip released over the strip adds nothing", () => {
  const { editor, doc, geometry, undoBuffer, event, preview } = editingSong("[C]lyrics");
  const row = geometry().occurrences[0].rows![0];
  Reflect.get(editor, "beginTemplateDrag").call(editor, "Am", event({ x: 5, y: row.top + 2 }));
  editor.onMouseMove(event({ x: 6, y: row.top + 20 }));
  const drag = preview();
  assert.equal(drag?.kind === "chord" ? drag.outcome : undefined, "none");
  editor.onMouseUp(event({ x: 6, y: row.top + 20 }));
  assert.equal(doc.lines[0].text, "[C]lyrics");
  assert.equal(undoBuffer.length, 0);
});
