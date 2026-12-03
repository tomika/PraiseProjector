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
    return buildGeometryIndex(plan, layout, 24);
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
    assert.ok(drag);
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
