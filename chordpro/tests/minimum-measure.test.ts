import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { layoutSong, type SongLayoutOptions } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence } from "../render/display-plan";
import type { TextMeasurer } from "../render/text-measurer";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

const SONG = `{start_of_verse: A long verse label}
[C]First line of the verse
{end_of_verse}`;

function songPlan() {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, SONG);
  const display = defaultDisplayProperties();
  return buildDisplayPlan({
    document,
    identities: new DisplayIdentityRegistry(),
    system,
    display,
    directives: defaultStyles(display.lyricsFont),
    chordFormat: 0,
    showTitle: false,
    showMeta: false,
    showTags: true,
    abbreviateTags: false,
    readOnly: true,
    sequence: projectDisplaySequence({ document, readOnly: true, instructionsMode: "" }),
  });
}

function options(plan: ReturnType<typeof songPlan>, minimumMeasure?: number): SongLayoutOptions {
  const visible = plan.occurrences.filter((occurrence) => occurrence.tag?.visible);
  return {
    tagWidths: new Map(visible.map((occurrence) => [occurrence.id, occurrence.tag!.text.length * 10])),
    overlayRevMoveCost: 1,
    overlayFwdMoveCost: 1,
    widthPolicy: "FIT_WIDTH",
    // Narrower than the tag lane: no line width is left beside it.
    contentWidth: 60,
    ...(minimumMeasure !== undefined ? { minimumMeasure } : {}),
  };
}

test("a box without line width leaves the layout pending", () => {
  const plan = songPlan();
  assert.equal(layoutSong(plan, measurer, options(plan)).pending, true);
});

test("a minimum measure lays the song out one word per row in a box without line width", () => {
  const plan = songPlan();
  const layout = layoutSong(plan, measurer, options(plan, 1));
  assert.equal(layout.pending, false);
  const rows = layout.occurrences.flatMap((occurrence) => occurrence.rows ?? []);
  assert.equal(rows.length, 5);
  assert.ok(layout.width > 60);
});
