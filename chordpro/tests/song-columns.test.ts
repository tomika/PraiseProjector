import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { columnGap, layoutSong, type SongLayoutOptions } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence } from "../render/display-plan";
import { buildGeometryIndex, computeHighlightDecoration, hitTestOccurrence, isTagColumnPoint } from "../render/dom-interaction";
import { effectiveColumns } from "../render/dom-song-renderer";
import type { TextMeasurer } from "../render/text-measurer";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

const SONG = `{start_of_verse: Verse 1}
[C]First line
[G]and more
second
{end_of_verse}
{start_of_chorus: Chorus}
[F]Hi there
[C]chorus two
chorus three
{end_of_chorus}`;

function plan(text = SONG) {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, text);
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

function options(result: ReturnType<typeof plan>): SongLayoutOptions {
  const visible = result.occurrences.filter((occurrence) => occurrence.tag?.visible);
  return {
    tagWidths: new Map(visible.map((occurrence) => [occurrence.id, occurrence.tag!.text.length * 10])),
    overlayRevMoveCost: 1,
    overlayFwdMoveCost: 1,
  };
}

test("one column lays the song out exactly as without columns", () => {
  const songPlan = plan();
  const plain = layoutSong(songPlan, measurer, options(songPlan));
  assert.deepEqual(layoutSong(songPlan, measurer, { ...options(songPlan), columns: 1 }), plain);
  assert.equal(plain.columns, undefined);
});

test("two natural-width columns split at the section and sit side by side", () => {
  const songPlan = plan();
  const single = layoutSong(songPlan, measurer, options(songPlan));
  const layout = layoutSong(songPlan, measurer, { ...options(songPlan), columns: 2 });
  const display = songPlan.display;
  const gap = columnGap(display);

  assert.equal(layout.columns?.length, 2);
  const [first, second] = layout.columns!;
  assert.deepEqual([first.start, first.end, second.start, second.end], [0, 3, 3, 6]);
  assert.ok(layout.occurrences[second.start].source.tag?.visible, "the second column starts with the chorus");
  // One column is as wide as the single-column song's body.
  assert.equal(layout.columnWidth, single.width - 2 * display.horizontalMargin);
  assert.equal(second.left, layout.columnWidth! + gap);
  assert.equal(layout.width, Math.ceil(2 * display.horizontalMargin + 2 * layout.columnWidth! + gap));
  const tallest = Math.max(first.height, second.height);
  assert.equal(layout.height, Math.ceil(2 * display.verticalMargin + tallest));
  assert.equal(
    first.height + second.height,
    single.occurrences.reduce((total, entry) => total + entry.height, 0)
  );
});

test("a constrained width is shared by the columns and their gap", () => {
  const songPlan = plan();
  const layout = layoutSong(songPlan, measurer, { ...options(songPlan), columns: 2, widthPolicy: "FIT_WIDTH", contentWidth: 1000 });
  const display = songPlan.display;
  const column = (1000 - 2 * display.horizontalMargin - columnGap(display)) / 2;
  assert.equal(layout.width, 1000);
  assert.equal(layout.columnWidth, column);
  assert.equal(layout.bodyWidth, column - layout.tagLaneWidth - layout.tagGap);
});

test("the geometry places each column's occurrences from the body top, shifted by the column", () => {
  const songPlan = plan();
  const layout = layoutSong(songPlan, measurer, { ...options(songPlan), columns: 2 });
  const geometry = buildGeometryIndex(songPlan, layout);
  const [first, second] = layout.columns!;
  const top = geometry.occurrences[first.start];
  const chorus = geometry.occurrences[second.start];

  assert.equal(chorus.column, 1);
  assert.equal(chorus.top, top.top);
  assert.equal(chorus.contentLeft - top.contentLeft, second.left);
  assert.equal(geometry.columns?.length, 2);

  // A point in the second column hits the chorus, not the verse level with it.
  const inChorus = { x: chorus.contentLeft + 5, y: chorus.bottom - 1 };
  assert.equal(hitTestOccurrence(geometry, inChorus)?.id, chorus.id);
  const inVerse = { x: top.contentLeft + 5, y: chorus.bottom - 1 };
  assert.equal(hitTestOccurrence(geometry, inVerse)?.id, top.id);

  // Each column has its own tag lane.
  const columns = geometry.columns!;
  assert.equal(isTagColumnPoint(geometry, { x: columns[1].tagBoundary - 1, y: inChorus.y }), true);
  assert.equal(isTagColumnPoint(geometry, { x: inChorus.x, y: inChorus.y }), false);
});

test("a highlight spanning both columns gets one band per column", () => {
  const songPlan = plan();
  const layout = layoutSong(songPlan, measurer, { ...options(songPlan), columns: 2 });
  const geometry = buildGeometryIndex(songPlan, layout);
  const decoration = computeHighlightDecoration(geometry, { from: 0, to: 1000 }, undefined, 0.5);

  assert.ok(decoration);
  assert.equal(decoration.bands.length, 2);
  const [left, right] = decoration.bands;
  assert.equal(left.left, geometry.columns![0].highlightLeft);
  assert.equal(right.left, geometry.columns![1].highlightLeft);
  assert.ok(left.left + left.width <= right.left, "the bands do not overlap");
  assert.equal(left.top, right.top);
});

test("columns apply only to plain read-only views without a score", () => {
  const songPlan = plan();
  const columns = { count: 2, breakAt: "section" as const };
  const readOnly = { readOnly: true, differential: false, columns };
  assert.deepEqual(effectiveColumns(readOnly, songPlan), columns);
  assert.equal(effectiveColumns({ ...readOnly, readOnly: false }, songPlan), null);
  assert.equal(effectiveColumns({ ...readOnly, differential: true }, songPlan), null);
  assert.equal(effectiveColumns({ ...readOnly, columns: { count: 1, breakAt: "section" } }, songPlan), null);

  const score = plan(`${SONG}\n{start_of_abc}\nX:1\nK:C\nCDEF|\n{end_of_abc}`);
  assert.ok(score.occurrences.some((occurrence) => occurrence.kind === "abc"));
  assert.equal(effectiveColumns(readOnly, score), null);
});

test("a paged layout fills its pages: the column that does not fit starts on the next page", () => {
  const songPlan = plan();
  const single = layoutSong(songPlan, measurer, options(songPlan));
  const display = songPlan.display;
  const verse = single.occurrences.slice(0, 3).reduce((total, entry) => total + entry.height, 0);
  // The verse fits the first page, the chorus does not.
  const pageHeight = 2 * display.verticalMargin + verse + 1;
  const layout = layoutSong(songPlan, measurer, { ...options(songPlan), pageHeight, widthPolicy: "FIT_WIDTH", contentWidth: 600 });

  assert.equal(layout.pages, 2);
  const [first, second] = layout.columns!;
  assert.deepEqual([first.start, first.end, first.top ?? 0], [0, 3, 0]);
  assert.equal(second.start, 3);
  assert.equal(second.left, first.left);
  const bodyTop = display.verticalMargin + layout.metaHeight;
  assert.equal(bodyTop + (second.top ?? 0), pageHeight + display.verticalMargin);
  assert.ok(layout.height <= 2 * pageHeight);

  // The geometry follows the column onto its page.
  const geometry = buildGeometryIndex(songPlan, layout);
  assert.equal(geometry.occurrences[second.start].top, pageHeight + display.verticalMargin);
});

test("a paged layout keeps two columns side by side on one page", () => {
  const songPlan = plan();
  const layout = layoutSong(songPlan, measurer, {
    ...options(songPlan),
    columns: 2,
    pageHeight: 10000,
    widthPolicy: "FIT_WIDTH",
    contentWidth: 1000,
  });
  assert.equal(layout.pages, 1);
  const [first, second] = layout.columns!;
  assert.deepEqual([first.start, first.end, second.start, second.end], [0, 3, 3, 6]);
  assert.equal(second.top ?? 0, 0);
  assert.ok(second.left > 0);
});

test("pages apply to one column and to a song showing a score, in one column", () => {
  const songPlan = plan();
  const paged = { count: 1, breakAt: "section" as const, paging: { pageHeight: 500 } };
  const readOnly = { readOnly: true, differential: false, columns: paged };
  assert.deepEqual(effectiveColumns(readOnly, songPlan), paged);
  assert.equal(effectiveColumns({ ...readOnly, readOnly: false }, songPlan), null);

  const score = plan(`${SONG}\n{start_of_abc}\nX:1\nK:C\nCDEF|\n{end_of_abc}`);
  assert.deepEqual(effectiveColumns({ ...readOnly, columns: { ...paged, count: 3 } }, score), paged);
});
