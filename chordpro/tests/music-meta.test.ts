import assert from "node:assert/strict";
import test from "node:test";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { defaultDisplayProperties, defaultStyles } from "../chordpro_styles";
import { layoutSong, META_PART_GAP } from "../layout/song-layout";
import { buildDisplayPlan, DisplayIdentityRegistry, projectDisplaySequence, type MusicMetaPlacement } from "../render/display-plan";
import type { TextMeasurer } from "../render/text-measurer";
import type { MetaLayoutOptions } from "../layout/meta-layout";
import { analyzeDocumentKeys } from "../key-analysis";
import { UnicodeSymbol } from "../../common/symbols";

const measurer: TextMeasurer = {
  styleRevision: 0,
  measure: (requests) => requests.map((request) => ({ id: request.id, size: { width: request.text.length * 10, height: 10 } })),
};

const SONG = `{title: Song}
{subtitle: Sub}
{key: G}
{time: 3/4}
{tempo: 96}
{start_of_verse: Verse 1}
[G]Line
{end_of_verse}`;

function plan(
  musicMeta: MusicMetaPlacement | undefined,
  options: { showMeta?: boolean; readOnly?: boolean; song?: string; estimateKey?: boolean; metaLayout?: MetaLayoutOptions } = {}
) {
  const system = getChordSystem("G");
  const document = new ChordProDocument(system, options.song ?? SONG);
  const display = defaultDisplayProperties();
  const readOnly = options.readOnly ?? true;
  return buildDisplayPlan({
    document,
    identities: new DisplayIdentityRegistry(),
    system,
    display,
    directives: defaultStyles(display.lyricsFont),
    chordFormat: 0,
    showTitle: true,
    showMeta: options.showMeta ?? true,
    showTags: true,
    abbreviateTags: false,
    musicMeta,
    metaLayout: options.metaLayout,
    musicMetaKeyAnalysis: options.estimateKey ? analyzeDocumentKeys(document) : undefined,
    readOnly,
    sequence: projectDisplaySequence({ document, readOnly, instructionsMode: "" }),
  });
}

test("stacked keeps key and tempo among the other metadata rows", () => {
  const names = plan(undefined).meta.map((entry) => entry.name);
  assert.ok(names.includes("key"));
  assert.ok(names.includes("tempo"));
  assert.ok(!names.includes("music"));
});

test("corner puts key, time and tempo side by side in one right-aligned row under the title", () => {
  const meta = plan("corner").meta;
  assert.deepEqual(
    meta.map((entry) => entry.name),
    ["title", "music", "subtitle"]
  );
  const corner = meta[1];
  assert.equal(corner.align, "right");
  assert.deepEqual(
    corner.parts?.map((part) => part.name),
    ["key", "time", "tempo"]
  );
  // Bare values: no "Key:" prefix, a plain tempo gets a quarter note; time shows although its style is hidden.
  assert.match(corner.parts![0].text, /^G/);
  assert.equal(corner.parts![1].text, "3/4");
  assert.equal(corner.parts![2].text, "♩=96");
});

test("the corner row ignores the other-metadata switch", () => {
  const meta = plan("corner", { showMeta: false }).meta;
  assert.deepEqual(
    meta.map((entry) => entry.name),
    ["title", "music"]
  );
});

test("the corner block is pinned and places the metadata, at least stacked", () => {
  const result = plan("corner");
  assert.deepEqual(result.metaLayout, { mode: "stacked" });
  const corner = result.meta.find((entry) => entry.name === "music")!;
  assert.equal(corner.pinned, true);
  assert.equal(corner.side, "right");
  assert.equal(plan(undefined).metaLayout, undefined, "without a corner block the rows stay in flow");
});

test("the corner block shares the subtitle's row when both fit, and takes its own row otherwise", () => {
  const result = plan("corner");
  const wide = layoutSong(result, measurer, {
    tagWidths: new Map(),
    tagHeights: new Map(),
    overlayRevMoveCost: 1,
    overlayFwdMoveCost: 1,
    widthPolicy: "PRINT",
    contentWidth: 1000,
  });
  const title = result.meta.find((entry) => entry.name === "title")!;
  // One row whose height grows a little by aligning the 12px key's baseline with the 10px subtitle's.
  assert.ok(wide.metaHeight > title.height + 14 - 1e-9 && wide.metaHeight < title.height + 16, String(wide.metaHeight));
  const narrow = layoutSong(result, measurer, {
    tagWidths: new Map(),
    tagHeights: new Map(),
    overlayRevMoveCost: 1,
    overlayFwdMoveCost: 1,
    clipMetaToSongWidth: true,
  });
  assert.equal(narrow.metaHeight, title.height + 2 * 14, "a narrow song puts the block above the subtitle");
  const subtitle = narrow.meta.find((entry) => entry.id.endsWith(":subtitle"))!;
  const music = narrow.meta.find((entry) => entry.id.endsWith(":music"))!;
  assert.ok(music.y! + 14 <= subtitle.y!, "no overlap");
});

test("the corner block carries the capo; a zero capo is left out", () => {
  const withCapo = plan("corner", { song: `${SONG}\n{capo: 2}` }).meta.find((entry) => entry.name === "music")!;
  assert.deepEqual(
    withCapo.parts?.map((part) => part.name),
    ["key", "time", "tempo", "capo"]
  );
  assert.equal(withCapo.parts![3].text, "Capo\u00a02");
  const zero = plan("corner", { song: `${SONG}\n{capo: 0}` }).meta.find((entry) => entry.name === "music")!;
  assert.ok(!zero.parts?.some((part) => part.name === "capo"));
  const hidden = plan("hidden", { song: `${SONG}\n{capo: 2}` }).meta.map((entry) => entry.name);
  assert.ok(!hidden.includes("capo"), "hiding the block hides the capo too");
});

test("hideLabels drops the descriptive labels, keeps them for the accessible name and marks a copyright", () => {
  const song = `${SONG}\n{composer: Someone}\n{copyright: 2006 Hillsong}\n{capo: 2}`;
  const meta = plan(undefined, { song, metaLayout: { mode: "flow", hideLabels: true } }).meta;
  const byName = new Map(meta.map((entry) => [entry.name, entry] as const));
  assert.equal(byName.get("composer")!.text, "Someone");
  assert.equal(byName.get("composer")!.label, "Composer");
  assert.equal(byName.get("copyright")!.text, "©\u00a02006 Hillsong");
  assert.match(byName.get("key")!.text, /^Key:/, "a bare key would say nothing");
  assert.match(byName.get("capo")!.text, /^Capo:/);
});

test("a meta layout reads title, subtitle, then the rest", () => {
  const song = `{title: Song}\n{composer: Someone}\n{subtitle: Sub}\n[C]Line`;
  const names = plan(undefined, { song, metaLayout: { mode: "grid" } }).meta.map((entry) => entry.name);
  assert.deepEqual(names.slice(0, 2), ["title", "subtitle"]);
});

test("the single meta layout ranks the authors first and the copyright late", () => {
  const song = `{title: Song}\n{subtitle: Sub}\n{copyright: Hillsong}\n{composer: Someone}\n[C]Line`;
  const meta = plan(undefined, { song, metaLayout: { mode: "single" } }).meta;
  const rank = new Map(meta.map((entry) => [entry.name, entry.priority] as const));
  assert.ok(rank.get("composer")! < rank.get("subtitle")!);
  assert.ok(rank.get("subtitle")! < rank.get("copyright")!);
  assert.equal(plan(undefined, { song, metaLayout: { mode: "flow" } }).meta.find((entry) => entry.name === "composer")!.priority, undefined);
});

test("editing views ignore the meta layout", () => {
  const result = plan("corner", { readOnly: false, metaLayout: { mode: "grid" } });
  assert.equal(result.metaLayout, undefined);
});

test("hidden drops key, time and tempo but keeps the other metadata", () => {
  const names = plan("hidden").meta.map((entry) => entry.name);
  assert.deepEqual(names, ["title", "subtitle"]);
});

test("a song naming no key shows the estimated key with the robot mark", () => {
  const song = "{title: Song}\n{tempo: 80}\n[G]Line [C]of a [D]song [G]here\n[Em]and [C]more [D]of [G]it";
  const corner = plan("corner", { song, estimateKey: true }).meta.find((entry) => entry.name === "music")!;
  assert.equal(corner.parts![0].name, "key");
  assert.match(corner.parts![0].text, /^G/);
  assert.ok(corner.parts![0].text.endsWith(UnicodeSymbol.robot));
});

test("a song with none of the values gets no corner row", () => {
  const names = plan("corner", { song: "{title: Song}\n[C]Line" }).meta.map((entry) => entry.name);
  assert.deepEqual(names, ["title"]);
});

test("editing views keep the stacked metadata", () => {
  const names = plan("corner", { readOnly: false }).meta.map((entry) => entry.name);
  assert.ok(names.includes("key"));
  assert.ok(!names.includes("music"));
});

test("the corner row's width is its values plus the gaps between them", () => {
  const result = plan("corner");
  const layout = layoutSong(result, measurer, { tagWidths: new Map(), tagHeights: new Map(), overlayRevMoveCost: 1, overlayFwdMoveCost: 1 });
  const corner = result.meta.find((entry) => entry.name === "music")!;
  const expected = corner.parts!.reduce((sum, part) => sum + part.text.length * 10, 0) + 2 * META_PART_GAP;
  assert.equal(layout.meta.find((entry) => entry.id === corner.id)?.width, expected);
});
