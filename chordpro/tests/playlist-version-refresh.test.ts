import assert from "node:assert/strict";
import { test } from "node:test";
import { shownSongVersion, type ShownSongVersion } from "../playlist-entry-revision";
import { applyVersionRefresh, continuesPlaylist, isPlaylistPlace, planVersionRefresh } from "../playlist-version-refresh";

const text = (title: string, words: string) => `{title:${title}}\n{start_of_verse:Verse 1}\n${words}\n{end_of_verse}\n`;
const versions: Record<string, ShownSongVersion> = Object.fromEntries(
  ["a", "b", "c", "d"].map((id) => [id, shownSongVersion(text(id, `new ${id}`), "G")])
);
const old = (id: string) => shownSongVersion(text(id, `old ${id}`), "G").Rev;

const entries = [
  { songId: "a", title: "Same", rev: versions.a.Rev },
  { songId: "b", title: "Changed", rev: old("b"), instructions: "Verse 1" },
  { songId: "c", title: "Unresolved", rev: old("c"), instructions: "Verse 1\nBridge 9" },
  { songId: "d", title: "Chosen", rev: old("d") },
  { songId: "x", title: "Unknown", rev: "whatever" },
  { songId: "b", title: "No rev" },
];
const plan = () =>
  planVersionRefresh(
    entries,
    (entry) => versions[entry.songId],
    (entry) => entry.songId === "d"
  );

test("only a known song's older version is refreshed; unresolved instructions and a chosen list version keep theirs", () => {
  const { rows, review } = plan();
  assert.deepEqual(rows, [{ index: 1, songId: "b", rev: old("b"), currentRev: versions.b.Rev }]);
  assert.deepEqual(review, ["Unresolved"]);
});

test("the plan changes only the rows that are still the planned ones", () => {
  const withRev = (entry: (typeof entries)[number], rev: string) => ({ ...entry, rev });
  const next = applyVersionRefresh(entries, plan().rows, withRev);
  assert.equal(next[1].rev, versions.b.Rev);
  assert.equal(entries[1].rev, old("b"), "the original entry is not touched");
  assert.deepEqual(
    next.filter((_, index) => index !== 1),
    entries.filter((_, index) => index !== 1)
  );
  const moved = [entries[1], entries[0]];
  assert.deepEqual(applyVersionRefresh(moved, plan().rows, withRev), moved);
});

test("a save goes back to its place only for the same leader and day", () => {
  const source = { leaderId: "l", scheduledAt: new Date(2026, 11, 20, 10).getTime() };
  assert.equal(isPlaylistPlace(source, "l", new Date(2026, 11, 20)), true);
  assert.equal(isPlaylistPlace(source, "l", new Date(2026, 11, 27)), false);
  assert.equal(isPlaylistPlace(source, "other", new Date(2026, 11, 20)), false);
  assert.equal(isPlaylistPlace(source, "l", null), false);
  assert.equal(isPlaylistPlace(null, "l", new Date(2026, 11, 20)), false);
});

test("an edited list continues, another one does not", () => {
  const list = (ids: string) => [...ids].map((songId) => ({ songId }));
  assert.equal(continuesPlaylist(list("abc"), list("cab")), true);
  assert.equal(continuesPlaylist(list("abc"), list("abcd")), true);
  assert.equal(continuesPlaylist(list("abca"), list("abc")), true);
  assert.equal(continuesPlaylist(list("abc"), list("abd")), false);
  assert.equal(continuesPlaylist(list("abc"), list("a")), false);
  assert.equal(continuesPlaylist([], list("a")), false);
  assert.equal(continuesPlaylist(list("a"), []), false);
});
