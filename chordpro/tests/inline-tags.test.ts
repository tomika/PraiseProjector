import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { defaultDisplayProperties, defaultStyles, normalizeChordProStyles } from "../chordpro_styles";
import { tagChipStyle } from "../../common/chordpro-styles";
import { commentChipInset } from "../layout/song-layout";
import { layoutSong, type SongLayoutOptions } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence } from "../render/display-plan";
import { buildGeometryIndex, hitTestOccurrence, isTagColumnPoint } from "../render/dom-interaction";
import { flowOptionsApply } from "../render/dom-song-renderer";
import type { TextMeasurer } from "../render/text-measurer";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

const SONG = `{start_of_verse: Verse 1}
[C]First line
[G]and more
{end_of_verse}
{start_of_chorus: A very long chorus label}
[F]Hi
{end_of_chorus}`;

function plan(inlineTags: boolean, showTags = true, tagChips = false) {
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
    showTags,
    abbreviateTags: false,
    inlineTags,
    tagChips,
    readOnly: true,
    sequence: projectDisplaySequence({ document, readOnly: true, instructionsMode: "" }),
  });
}

function options(result: ReturnType<typeof plan>, tagHeight = 10): SongLayoutOptions {
  const visible = result.occurrences.filter((occurrence) => occurrence.tag?.visible);
  return {
    tagWidths: new Map(visible.map((occurrence) => [occurrence.id, occurrence.tag!.text.length * 10])),
    tagHeights: new Map(visible.map((occurrence) => [occurrence.id, tagHeight])),
    overlayRevMoveCost: 1,
    overlayFwdMoveCost: 1,
  };
}

test("inline labels need no lane and give the lyrics the full wrap width", () => {
  const lane = plan(false);
  const inline = plan(true);
  assert.equal(lane.tagPlacement, undefined);
  assert.equal(inline.tagPlacement, "inline");

  const laneLayout = layoutSong(lane, measurer, { ...options(lane), widthPolicy: "FIT_WIDTH", contentWidth: 400 });
  const inlineLayout = layoutSong(inline, measurer, { ...options(inline), widthPolicy: "FIT_WIDTH", contentWidth: 400 });
  assert.ok(laneLayout.tagLaneWidth > 0);
  assert.equal(inlineLayout.tagLaneWidth, 0);
  assert.equal(inlineLayout.tagGap, 0);
  assert.equal(inlineLayout.bodyWidth - laneLayout.bodyWidth, laneLayout.tagLaneWidth + laneLayout.tagGap);
});

test("an inline label adds a band of at least one lyric line above its section's first row", () => {
  const lane = plan(false);
  const inline = plan(true);
  const lineHeight = inline.display.lyricsLineHeight;
  const laneLayout = layoutSong(lane, measurer, options(lane));
  const inlineLayout = layoutSong(inline, measurer, options(inline));

  laneLayout.occurrences.forEach((laneOccurrence, index) => {
    const occurrence = inlineLayout.occurrences[index];
    const band = occurrence.source.tag?.visible ? lineHeight : 0;
    assert.equal(occurrence.labelHeight ?? 0, band);
    assert.equal(occurrence.tagSeparation, laneOccurrence.tagSeparation + band);
    assert.equal(occurrence.height, laneOccurrence.height + band);
  });
  assert.equal(inlineLayout.height - laneLayout.height, 2 * lineHeight);

  // A label font taller than a lyric line grows the band to fit it.
  const tall = layoutSong(inline, measurer, options(inline, lineHeight + 7));
  assert.equal(tall.occurrences[0].labelHeight, lineHeight + 7);
});

test("an inline label wider than its lyrics widens the natural song", () => {
  const inline = plan(true);
  const layout = layoutSong(inline, measurer, options(inline));
  const chorus = layout.occurrences.find((occurrence) => occurrence.source.text === "Hi")!;
  assert.equal(chorus.contentWidth, chorus.tagWidth);
  assert.ok(layout.width >= 2 * inline.display.horizontalMargin + chorus.tagWidth);
});

test("the inline label band selects its section like the tag column", () => {
  const inline = plan(true);
  const layout = layoutSong(inline, measurer, options(inline));
  const geometry = buildGeometryIndex(inline, layout);
  const first = geometry.occurrences[0];
  assert.ok(first.labelBand && first.tag && first.rows?.length);
  // The label starts at the content edge and sits right above the first row.
  assert.equal(first.tag.left, first.contentLeft);
  assert.equal(first.labelBand.bottom, first.rows[0].top);
  assert.equal(geometry.tagBoundary, first.contentLeft);

  const onLabel = { x: first.contentLeft + 50, y: first.labelBand.top + 1 };
  assert.ok(isTagColumnPoint(geometry, onLabel));
  assert.equal(hitTestOccurrence(geometry, onLabel)?.id, first.id);
  const onLyrics = { x: first.contentLeft + 50, y: first.rows[0].lyricsTop + 1 };
  assert.equal(isTagColumnPoint(geometry, onLyrics), false);
  // The second line has no label, so its whole height is lyrics.
  const second = geometry.occurrences[1];
  assert.equal(second.labelBand, undefined);
  assert.equal(isTagColumnPoint(geometry, { x: second.contentLeft + 5, y: second.top + 1 }), false);
});

test("inline placement changes nothing while tags are hidden", () => {
  const hiddenLane = plan(false, false);
  const hiddenInline = plan(true, false);
  assert.deepEqual(layoutSong(hiddenInline, measurer, options(hiddenInline)), layoutSong(hiddenLane, measurer, options(hiddenLane)));
});

test("only plain read-only views honour the flow options", () => {
  assert.equal(flowOptionsApply({ readOnly: true, differential: false }), true);
  assert.equal(flowOptionsApply({ readOnly: false, differential: false }), false);
  assert.equal(flowOptionsApply({ readOnly: true, differential: true }), false);
  assert.equal(flowOptionsApply({ readOnly: true, differential: false, instructionsPane: "preview" }), false);
});

test("a label above its lines gets a frameless rounded chip by default, one in the column none", () => {
  for (const dark of [false, true]) {
    const display = defaultDisplayProperties(dark);
    assert.equal(tagChipStyle(display, "inline").show, true);
    assert.equal(tagChipStyle(display, "lane").show, false);
    assert.equal(tagChipStyle(display, "lane").borderColor, tagChipStyle(display, "lane").bg);
    assert.equal(tagChipStyle(display, "lane").radius, 5);
    const inline = tagChipStyle(display, "inline");
    assert.equal(inline.borderColor, inline.bg);
    assert.equal(inline.radius, 5);
    assert.equal(tagChipStyle({ ...display, inlineTagChipBorderColor: undefined, inlineTagChipBg: "navy" } as never, "inline").borderColor, "navy");
  }
});

test("older saved styles gain the chip fields, and out-of-range values are clamped", () => {
  const styles = normalizeChordProStyles({
    light: { display: { laneTagChipShow: true, laneTagChipRadius: 99, inlineTagChipOpacity: -5, inlineTagChipBorderWidth: 2.4 } },
  });
  const light = styles.light.display;
  assert.equal(light.laneTagChipShow, true);
  assert.equal(light.laneTagChipRadius, 30);
  assert.equal(light.inlineTagChipOpacity, 0);
  assert.equal(light.inlineTagChipBorderWidth, 2);
  assert.equal(styles.dark.display.laneTagChipShow, false);
  assert.equal(styles.dark.display.inlineTagChipShow, true);
});

test("a label on a chip counts the chip's inset in its width, in the column too", () => {
  const plain = plan(false);
  const chipped = plan(false, true, true);
  assert.equal(chipped.tagChips, true);
  const inset = commentChipInset(chipped.display);
  const plainLayout = layoutSong(plain, measurer, options(plain));
  const chippedLayout = layoutSong(chipped, measurer, options(chipped));
  assert.equal(chippedLayout.tagLaneWidth, plainLayout.tagLaneWidth + 2 * inset);
  assert.equal(chippedLayout.occurrences[0].tagWidth, plainLayout.occurrences[0].tagWidth + 2 * inset);
});
