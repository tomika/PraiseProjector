import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStoreFixture } from "../../../../tests/support/clientViewStoreFixture";
import { clientViewTodoBadge } from "../ClientViewStore";

type Fixture = Awaited<ReturnType<typeof createStoreFixture>>;
let fixture: Fixture | undefined;
afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

async function setup(options: Parameters<typeof createStoreFixture>[0] = {}) {
  fixture = await createStoreFixture({ songs: [{ songId: "s1", title: "One" }], display: { songId: "s1", transpose: 0, capo: 0 }, ...options });
  return fixture;
}

function resize(f: Fixture, width: number, height: number) {
  f.env.window.innerWidth = width;
  f.env.window.innerHeight = height;
  f.env.window.dispatchEvent(new Event("resize"));
}

test("turning from the side-by-side layout to portrait closes the options panel by default", async () => {
  const f = await setup();
  assert.equal(f.state().optionsOpen, true, "a wide pane opens the panel on first load");
  resize(f, 600, 900);
  assert.equal(f.state().optionsOpen, false);
});

test("the panel stays open on the turn to portrait when the setting is off", async () => {
  const f = await setup({ settings: { clientViewCloseOptionsOnPortrait: false } });
  resize(f, 600, 900);
  assert.equal(f.state().optionsOpen, true);
});

test("only the turn from wide to portrait closes the panel", async () => {
  const f = await setup({ window: { width: 600, height: 900 } });
  f.store.toggleOptions(true);
  resize(f, 620, 900);
  assert.equal(f.state().optionsOpen, true, "a portrait resize leaves an opened overlay alone");
  resize(f, 1280, 860);
  assert.equal(f.state().optionsOpen, true);
});

test("a height-only resize (soft keyboard closing) does not close the panel", async () => {
  const f = await setup({ window: { width: 800, height: 1100 } });
  f.store.toggleOptions(true);
  resize(f, 800, 700);
  assert.equal(f.state().optionsOpen, true);
  resize(f, 800, 1100);
  assert.equal(f.state().optionsOpen, true);
});

test("the blind's grip advances closed → button rows → whole panel → closed", async () => {
  const f = await setup({ window: { width: 600, height: 900 } });
  const stage = () => (f.state().optionsOpen ? "full" : f.state().optionsStrip ? "strip" : "closed");
  assert.equal(stage(), "closed");
  f.store.advanceOptionsStage();
  assert.equal(stage(), "strip");
  f.store.advanceOptionsStage();
  assert.equal(stage(), "full");
  f.store.advanceOptionsStage();
  assert.equal(stage(), "closed");
  f.store.setOptionsStage("strip");
  f.store.toggleOptions(false);
  assert.equal(stage(), "closed", "the close button rolls the button rows up too");
});

test("a tap on the rolled-up grip opens the whole panel in landscape by default", async () => {
  const f = await setup();
  const stage = () => (f.state().optionsOpen ? "full" : f.state().optionsStrip ? "strip" : "closed");
  f.store.toggleOptions(false);
  f.store.advanceOptionsStage();
  assert.equal(stage(), "full");
  resize(f, 600, 900);
  f.store.toggleOptions(false);
  f.store.advanceOptionsStage();
  assert.equal(stage(), "strip", "portrait still opens only the button rows");
});

test("the grip tap setting can open only the button rows or always the whole panel", async () => {
  const stage = (f: Fixture) => (f.state().optionsOpen ? "full" : f.state().optionsStrip ? "strip" : "closed");
  const strip = await setup({ settings: { clientViewOptionsGripTap: "strip" } });
  strip.store.toggleOptions(false);
  strip.store.advanceOptionsStage();
  assert.equal(stage(strip), "strip", "landscape opens only the button rows");
  strip.dispose();
  fixture = undefined;
  const full = await setup({ window: { width: 600, height: 900 }, settings: { clientViewOptionsGripTap: "full" } });
  full.store.advanceOptionsStage();
  assert.equal(stage(full), "full", "portrait opens the whole panel");
  full.store.advanceOptionsStage();
  assert.equal(stage(full), "closed");
});

test("the attention dot only stands for what the panel shows", async () => {
  const f = await setup();
  const syncing = { ...f.state(), syncStatus: { ...f.state().syncStatus, localChangeCount: 2 } };
  assert.equal(clientViewTodoBadge(syncing, true), "upload", "the full view switch carries the sync state");
  assert.equal(clientViewTodoBadge(syncing, false), null, "without the full view nothing here can sync");
  const found = { ...syncing, mode: "App" as const, lockedToSession: false, sessionsFoundBadge: true };
  assert.equal(clientViewTodoBadge(found, false), "other", "a found session shows on the Sessions item");
  assert.equal(clientViewTodoBadge({ ...found, lockedToSession: true }, false), null, "no Sessions item, no session dot");
});
