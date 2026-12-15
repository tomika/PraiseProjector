import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStoreFixture } from "../../../../tests/support/clientViewStoreFixture";
import { activeSongView, activeZoomFontSize } from "../ClientViewStore";

type Fixture = Awaited<ReturnType<typeof createStoreFixture>>;
let activeFixture: Fixture | null = null;
afterEach(() => {
  activeFixture?.dispose();
  activeFixture = null;
});
async function setup(displaySettings?: Record<string, unknown>, options: Parameters<typeof createStoreFixture>[0] = {}) {
  const preferences = displaySettings ? { "client-view-state": JSON.stringify({ version: 3, displaySettings }) } : undefined;
  activeFixture = await createStoreFixture({ display: { songId: "s1", transpose: 0, capo: 0 }, ...(preferences ? { preferences } : {}), ...options });
  return activeFixture;
}

const view = (f: Fixture) => activeSongView(f.state().displaySettings, f.state().songViewContext);

function resize(f: Fixture, width: number, height: number) {
  f.env.window.innerWidth = width;
  f.env.window.innerHeight = height;
  f.env.window.dispatchEvent(new Event("resize"));
}

function changeSettings(f: Fixture, patch: Record<string, unknown>) {
  const current = JSON.parse(f.env.window.localStorage.getItem("pp-settings") ?? "{}") as Record<string, unknown>;
  f.env.window.localStorage.setItem("pp-settings", JSON.stringify({ ...current, ...patch }));
  f.env.window.dispatchEvent(new Event("pp-settings-changed"));
}

test("the plain view starts like the classic view: everything shown, one column, no wrapping", async () => {
  const f = await setup();
  assert.deepEqual(f.state().displaySettings.plainView, {
    hideTitle: false,
    hideMeta: false,
    hideMusicMeta: false,
    metaLayout: "GRID",
    musicBesideTitle: false,
    hideMetaLabels: false,
    wrapMode: "NONE",
    tagMode: "VISIBLE",
    tagInline: false,
    maxColumns: 1,
    exactColumns: false,
    columnBreak: "SECTION",
    abcMode: "NOTATION",
  });
});

test("an older snapshot's flat zoom fields become the zoom view set", async () => {
  const f = await setup({
    maxText: true,
    zoomHideTitle: false,
    zoomHideMeta: true,
    zoomAbcMode: "HIDDEN",
    zoomTagMode: "HIDDEN",
    zoomTagInline: true,
    zoomAutoWrap: true,
    zoomReflow: true,
    zoomColumns: true,
    zoomColumnBreak: "LINE",
    zoomSizingMode: "MANUAL",
  });
  const settings = f.state().displaySettings;
  assert.deepEqual(settings.zoomView, {
    hideTitle: false,
    hideMeta: true,
    hideMusicMeta: true,
    metaLayout: "GRID",
    musicBesideTitle: false,
    hideMetaLabels: false,
    wrapMode: "REFLOW",
    tagMode: "HIDDEN",
    tagInline: true,
    maxColumns: 3,
    exactColumns: false,
    columnBreak: "LINE",
    abcMode: "CHORDS",
  });
  assert.equal(settings.zoomSizingMode, "MANUAL");
  assert.equal(settings.plainView.tagMode, "VISIBLE");
  assert.ok(!("zoomReflow" in settings) && !("zoomColumns" in settings), "the retired flat fields are dropped");
});

test("a stored view set is checked field by field and the column count is clamped", async () => {
  const f = await setup({
    plainView: { wrapMode: "SIDEWAYS", maxColumns: 9, exactColumns: true, hideTitle: true },
    zoomView: { maxColumns: 0, exactColumns: "yes" },
  });
  const settings = f.state().displaySettings;
  assert.equal(settings.plainView.wrapMode, "NONE");
  assert.equal(settings.plainView.maxColumns, 4);
  assert.equal(settings.plainView.exactColumns, true);
  assert.equal(settings.zoomView.exactColumns, false);
  assert.equal(settings.plainView.hideTitle, true);
  assert.equal(settings.zoomView.maxColumns, 1);
  assert.equal(settings.zoomView.tagMode, "ABBREV");
});

test("a view set saved before the key/time/tempo switch shows them as it showed the other metadata", async () => {
  const f = await setup({ plainView: { hideMeta: true }, zoomView: { hideMeta: false } });
  const settings = f.state().displaySettings;
  assert.equal(settings.plainView.hideMusicMeta, true);
  assert.equal(settings.zoomView.hideMusicMeta, false);
  const g = await setup({ plainView: { hideMeta: true, hideMusicMeta: false } });
  assert.equal(g.state().displaySettings.plainView.hideMusicMeta, false);
});

test("the meta layout and its switches are checked against the known values", async () => {
  const f = await setup({
    plainView: { metaLayout: "FLOW", musicBesideTitle: true, hideMetaLabels: "yes" },
    zoomView: { metaLayout: "DIAGONAL" },
  });
  const settings = f.state().displaySettings;
  assert.equal(settings.plainView.metaLayout, "FLOW");
  assert.equal(settings.plainView.musicBesideTitle, true);
  assert.equal(settings.plainView.hideMetaLabels, false);
  assert.equal(settings.zoomView.metaLayout, "GRID");
});

test("a view option changes the set of the current zoom state only", async () => {
  const f = await setup();
  f.store.setSongViewOption("maxColumns", 2);
  assert.equal(f.state().displaySettings.plainView.maxColumns, 2);
  assert.equal(f.state().displaySettings.zoomView.maxColumns, 1);

  f.store.setZoomMode("FIT_WIDTH");
  assert.equal(activeSongView(f.state().displaySettings, f.state().songViewContext), f.state().displaySettings.zoomView);
  f.store.setSongViewOption("wrapMode", "WRAP");
  assert.equal(f.state().displaySettings.zoomView.wrapMode, "WRAP");
  assert.equal(f.state().displaySettings.plainView.wrapMode, "NONE");

  f.store.setZoomMode(null);
  assert.equal(f.state().displaySettings.zoomSizingMode, "FIT_WIDTH", "zoom off remembers the sizing mode");
  assert.equal(activeSongView(f.state().displaySettings, f.state().songViewContext).maxColumns, 2);
});

test("split per zoom mode: each sizing mode has its own set, starting as a copy of the zoom set", async () => {
  const f = await setup({ zoomView: { wrapMode: "WRAP" } }, { settings: { clientViewSongViewPerMode: true } });
  f.store.setZoomMode("FIT_WIDTH");
  assert.equal(view(f).wrapMode, "WRAP", "a set not stored yet falls back to the zoom set");
  f.store.setSongViewOption("tagMode", "HIDDEN");
  const settings = f.state().displaySettings;
  assert.equal(settings.songViews.FIT_WIDTH?.tagMode, "HIDDEN");
  assert.equal(settings.songViews.FIT_WIDTH?.wrapMode, "WRAP", "the copy keeps the other options");
  assert.equal(settings.zoomView.tagMode, "ABBREV", "the shared zoom set is untouched");

  f.store.setZoomMode("FIT_PAGE");
  assert.equal(view(f).tagMode, "ABBREV");
  f.store.setZoomMode(null);
  f.store.setSongViewOption("hideTitle", true);
  assert.equal(f.state().displaySettings.plainView.hideTitle, true, "zoom off keeps using the plain set");

  changeSettings(f, { clientViewSongViewPerMode: false });
  f.store.setZoomMode("FIT_WIDTH");
  assert.equal(view(f).tagMode, "ABBREV", "turning the split off brings back the shared set");
  assert.equal(f.state().displaySettings.songViews.FIT_WIDTH?.tagMode, "HIDDEN", "and keeps the separate one");
  changeSettings(f, { clientViewSongViewPerMode: true });
  assert.equal(view(f).tagMode, "HIDDEN");
});

test("split per orientation: rotating switches the set, a soft keyboard does not", async () => {
  const f = await setup(undefined, { settings: { clientViewSongViewPerOrientation: true }, window: { width: 1280, height: 800 } });
  assert.equal(f.state().songViewContext.landscape, true);
  f.store.setSongViewOption("maxColumns", 3);
  assert.equal(f.state().displaySettings.songViews["OFF:LANDSCAPE"]?.maxColumns, 3);

  resize(f, 800, 1280);
  assert.equal(f.state().songViewContext.landscape, false);
  assert.equal(view(f).maxColumns, 1, "portrait falls back to the plain set");
  f.store.setSongViewOption("wrapMode", "REFLOW");
  assert.equal(f.state().displaySettings.songViews["OFF:PORTRAIT"]?.wrapMode, "REFLOW");

  // A keyboard opening over a focused search field only shrinks the height.
  const globals = globalThis as { document?: unknown };
  const previous = globals.document;
  const matchMedia = f.env.window.matchMedia;
  globals.document = { activeElement: { tagName: "INPUT", type: "search", isContentEditable: false } };
  f.env.window.matchMedia = (query: string) => ({ ...matchMedia(query), matches: query.includes("pointer: coarse") });
  try {
    resize(f, 800, 500);
    assert.equal(f.state().songViewContext.landscape, false, "still portrait while typing");
  } finally {
    globals.document = previous;
    f.env.window.matchMedia = matchMedia;
  }
  resize(f, 1280, 800);
  assert.equal(view(f).maxColumns, 3);
  assert.equal(view(f).wrapMode, "NONE");
});

test("split both ways: a sizing mode's orientation set falls back to the mode's, then the orientation's set", async () => {
  const f = await setup(undefined, { settings: { clientViewSongViewPerMode: true, clientViewSongViewPerOrientation: true } });
  f.store.setZoomMode("MANUAL");
  f.store.setSongViewOption("hideTitle", false);
  const settings = f.state().displaySettings;
  assert.deepEqual(Object.keys(settings.songViews), ["MANUAL:LANDSCAPE"]);
  assert.equal(settings.zoomView.hideTitle, true);
});

test("stored finer view sets are checked, unknown keys dropped", async () => {
  const f = await setup({ songViews: { FIT_PAGE: { wrapMode: "WRAP", maxColumns: 7 }, "OFF:PORTRAIT": { tagMode: "ABBREV" }, BOGUS: {} } });
  const songViews = f.state().displaySettings.songViews;
  assert.deepEqual(Object.keys(songViews).sort(), ["FIT_PAGE", "OFF:PORTRAIT"]);
  assert.equal(songViews.FIT_PAGE?.wrapMode, "WRAP");
  assert.equal(songViews.FIT_PAGE?.maxColumns, 4);
  assert.equal(songViews.FIT_PAGE?.hideTitle, true, "a zoom slot defaults like the zoom set");
  assert.equal(songViews["OFF:PORTRAIT"]?.hideTitle, false, "a zoom-off slot defaults like the plain set");
});

test("its own switch keeps the manual font size per orientation", async () => {
  const f = await setup({ zoomFontSize: 24 }, { settings: { clientViewZoomFontSizePerOrientation: true }, window: { width: 1280, height: 800 } });
  f.store.setManualZoomFontSize(30);
  assert.equal(activeZoomFontSize(f.state().displaySettings, f.state().songViewContext), 30);
  assert.equal(f.state().displaySettings.zoomFontSizes.LANDSCAPE, 30);
  assert.equal(f.state().displaySettings.zoomFontSize, 24, "the shared size is untouched");

  resize(f, 800, 1280);
  assert.equal(activeZoomFontSize(f.state().displaySettings, f.state().songViewContext), 24, "portrait falls back to the shared size");
  f.store.adjustManualZoomFontSize(-4);
  assert.equal(f.state().displaySettings.zoomFontSizes.PORTRAIT, 20);

  resize(f, 1280, 800);
  assert.equal(activeZoomFontSize(f.state().displaySettings, f.state().songViewContext), 30);
  assert.deepEqual(Object.keys(f.state().displaySettings.songViews), [], "the view sets are not split by it");
  changeSettings(f, { clientViewZoomFontSizePerOrientation: false });
  assert.equal(activeZoomFontSize(f.state().displaySettings, f.state().songViewContext), 24, "without the switch: the shared size");
});
