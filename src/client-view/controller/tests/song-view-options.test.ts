import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStoreFixture } from "../../../../tests/support/clientViewStoreFixture";
import { activeSongView } from "../ClientViewStore";

type Fixture = Awaited<ReturnType<typeof createStoreFixture>>;
let activeFixture: Fixture | null = null;
afterEach(() => {
  activeFixture?.dispose();
  activeFixture = null;
});
async function setup(displaySettings?: Record<string, unknown>) {
  const preferences = displaySettings ? { "client-view-state": JSON.stringify({ version: 3, displaySettings }) } : undefined;
  activeFixture = await createStoreFixture({ display: { songId: "s1", transpose: 0, capo: 0 }, ...(preferences ? { preferences } : {}) });
  return activeFixture;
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
  assert.equal(activeSongView(f.state().displaySettings), f.state().displaySettings.zoomView);
  f.store.setSongViewOption("wrapMode", "WRAP");
  assert.equal(f.state().displaySettings.zoomView.wrapMode, "WRAP");
  assert.equal(f.state().displaySettings.plainView.wrapMode, "NONE");

  f.store.setZoomMode(null);
  assert.equal(f.state().displaySettings.zoomSizingMode, "FIT_WIDTH", "zoom off remembers the sizing mode");
  assert.equal(activeSongView(f.state().displaySettings).maxColumns, 2);
});
