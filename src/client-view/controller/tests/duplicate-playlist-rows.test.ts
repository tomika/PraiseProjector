/**
 * One song may be listed more than once in a playlist (A, B, A, C). Prev/next,
 * the shown row and the hotkey cursor go by rows then, not by the song's first row.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { PlaylistEntry } from "../../../../common/pp-types";
import { createStoreFixture, tick } from "../../../../tests/support/clientViewStoreFixture";
import type { ProjectRequest } from "../../api/ClientApi";
import { cursorRowIndex, preselectionPlan, shownPlaylistRow } from "../preselectionCommands";

type Fixture = Awaited<ReturnType<typeof createStoreFixture>>;
let fixture: Fixture | null = null;
afterEach(() => {
  fixture?.dispose();
  fixture = null;
});

const PLAYLIST: PlaylistEntry[] = [
  { songId: "a", title: "A", instructions: "first time" },
  { songId: "b", title: "B" },
  { songId: "a", title: "A", transpose: 2, capo: 3, instructions: "second time" },
  { songId: "c", title: "C" },
];

async function setup() {
  fixture = await createStoreFixture({
    songs: [
      { songId: "a", title: "A" },
      { songId: "b", title: "B" },
      { songId: "c", title: "C" },
    ],
    playlist: PLAYLIST,
    hostEcho: true,
    capabilities: { canEditWorkingPlaylist: true, canControlDisplay: true },
  });
  return fixture;
}

const lastProjection = (f: Fixture) => f.fake.callsTo("display.project").at(-1)?.[0] as ProjectRequest | undefined;

async function showRow(f: Fixture, row: number) {
  await f.store.selectPlaylistEntry(f.state().playlist[row]);
  await tick();
}

test("prev/next walk the rows around the second listing of a song", async () => {
  const f = await setup();
  await showRow(f, 2);
  assert.equal(lastProjection(f)?.playlistIndex, 2, "the picked row is projected with its index");
  assert.equal(lastProjection(f)?.instructions, "second time", "with that row's own values");
  assert.equal(shownPlaylistRow(f.state()), 2);
  assert.equal(f.store.neighbourEntry(true)?.songId, "c");
  assert.equal(f.store.neighbourEntry(false)?.songId, "b");

  await f.store.nextSong();
  await tick();
  assert.deepEqual([lastProjection(f)?.songId, lastProjection(f)?.playlistIndex], ["c", 3]);
  assert.equal(f.store.neighbourEntry(true), undefined, "the last row");

  await f.store.prevSong();
  await tick();
  assert.deepEqual([lastProjection(f)?.songId, lastProjection(f)?.playlistIndex], ["a", 2], "back to the second listing, not the first");

  await f.store.prevSong();
  await tick();
  await f.store.prevSong();
  await tick();
  assert.deepEqual([lastProjection(f)?.songId, lastProjection(f)?.playlistIndex], ["a", 0]);
  assert.equal(lastProjection(f)?.instructions, "first time");
});

test("a display without a row (an older host) still navigates from the song's first row", async () => {
  const f = await setup();
  await showRow(f, 2);
  f.fake.emitDisplay({ ...f.fake.projected, playlistIndex: undefined });
  await tick();
  assert.equal(shownPlaylistRow(f.state()), 0);
  assert.equal(f.store.neighbourEntry(true)?.songId, "b");
});

test("the capo changes with the playlist row, even when the song is the same", async () => {
  const f = await setup();
  await showRow(f, 0);
  assert.equal(f.state().capo, 0);
  await showRow(f, 2);
  assert.equal(f.state().capo, 3);
  assert.equal(f.state().display.capo, 3);
  await showRow(f, 0);
  assert.equal(f.state().capo, 0);
});

test("the hotkey cursor steps over rows and starts from the shown row", async () => {
  const f = await setup();
  await showRow(f, 2);
  f.store.setListMode("playlist");
  f.store.toggleOptions(false);
  await f.store.hotkeyToggleOptions();
  assert.equal(f.state().hotkeyRowIndex, 2, "the cursor opens on the shown row, not on the song's first row");
  assert.equal(preselectionPlan(f.state(), { action: "preselected-song", op: "show" }), null, "the shown row itself: nothing to show");

  f.store.hotkeyMoveSongSelection(false);
  f.store.hotkeyMoveSongSelection(false);
  assert.equal(cursorRowIndex(f.state()), 0);
  const plan = preselectionPlan(f.state(), { action: "preselected-song", op: "show" });
  assert.equal(plan?.kind, "show", "the first listing is another row to show");

  f.store.hotkeyMoveSongSelection(true);
  f.store.hotkeyMoveSongSelection(true);
  f.store.hotkeyMoveSongSelection(true);
  assert.deepEqual([f.state().hotkeySongId, cursorRowIndex(f.state())], ["c", 3]);
});
