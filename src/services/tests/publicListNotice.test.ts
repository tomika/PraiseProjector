import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudApi } from "../../../common/cloudApi";
import { staysPublicWhenSaved, unpublishedListNote, unpublishedListSongs } from "../publicListNotice";

const entries = [
  { songId: "a", title: "Alpha", rev: "1" },
  { songId: "b", title: "Beta", rev: "2" },
  { songId: "a", title: "Alpha", rev: "3" },
  { songId: "c", title: "Gamma" },
];

test("names each song listed in a version its audience does not see, once", async (t) => {
  const fetch = t.mock.method(cloudApi, "fetchUnpublishedListVersions", async () => [
    { songId: "a", rev: "1" },
    { songId: "a", rev: "3" },
  ]);
  assert.deepEqual(await unpublishedListSongs("leader", entries), ["Alpha"]);
  const args = fetch.mock.calls[0].arguments as unknown[];
  assert.equal(args[0], "leader");
  assert.deepEqual(
    (args[1] as { rev: string }[]).map((song) => song.rev),
    ["1", "2", "3"],
    "a row without a version is not asked about"
  );
});

test("a failed check (offline, an older server) names nothing", async (t) => {
  t.mock.method(cloudApi, "fetchUnpublishedListVersions", async () => {
    throw new Error("404");
  });
  assert.deepEqual(await unpublishedListSongs("leader", entries), []);
});

test("only a list under its day's label stays public when saved over", () => {
  assert.equal(staysPublicWhenSaved("2026.12.27", new Date(2026, 11, 27, 12)), true);
  assert.equal(staysPublicWhenSaved("Christmas", new Date(2026, 11, 27, 12)), false);
});

test("a list without versions is not checked", async (t) => {
  const fetch = t.mock.method(cloudApi, "fetchUnpublishedListVersions", async () => []);
  assert.deepEqual(await unpublishedListSongs("leader", [{ songId: "c", title: "Gamma" }]), []);
  assert.equal(fetch.mock.callCount(), 0);
});

test("the note names the songs, a long list shortened; none without songs", () => {
  const t = (() => "Songs: {0}.") as Parameters<typeof unpublishedListNote>[1];
  assert.equal(unpublishedListNote([], t), "");
  assert.equal(unpublishedListNote(["A $& B"], t), "Songs: A $& B.");
  assert.equal(
    unpublishedListNote(
      Array.from({ length: 10 }, (_, i) => `S${i}`),
      t
    ),
    "Songs: S0, S1, S2, S3, S4, S5, S6, S7, … (+2)."
  );
});
