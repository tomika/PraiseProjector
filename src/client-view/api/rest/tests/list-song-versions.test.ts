import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudApiError, cloudApi } from "../../../../../common/cloudApi";
import type { ListSongVersionsRequest, SongData } from "../../../../../common/pp-types";
import { songRev } from "../../../../../common/song-rev";
import { RestListSongVersions, type RestListSongVersionsSources } from "../listSongVersions";

const listText = "{title: Song}\n[G]Old words";
const ownText = "{title: Song}\n[G]New words";
const row = { songId: "song-1", rev: songRev(listText) };

const sources = (known: (songId: string) => SongData | undefined = () => undefined, extra: Partial<RestListSongVersionsSources> = {}) => ({
  known,
  servedByHost: () => false,
  ppdHost: () => null,
  ...extra,
});

function answering(context: { mock: { method: typeof test.mock.method } }) {
  const requests: ListSongVersionsRequest[] = [];
  context.mock.method(cloudApi, "fetchListSongVersions", async (request: ListSongVersionsRequest) => {
    requests.push(request);
    return request.songs.map(({ songId, rev }) => ({ songId, rev, title: "Song", text: listText, system: "G", language: "hu" }));
  });
  return requests;
}

test("a held version shows only beside another version of the song, and the row switches to it and back", async (context) => {
  const known = new Map<string, SongData>();
  const versions = new RestListSongVersions(sources((songId) => known.get(songId)));
  const requests = answering(context);
  let emitted = 0;
  versions.subscribe(() => emitted++);

  await versions.refresh("leader-1", [row, { songId: "song-2" }]);
  assert.deepEqual(requests, [{ leaderId: "leader-1", songs: [row], kinds: true }], "rows without a version are not asked about");
  assert.equal(emitted, 1);
  // The song is not loaded yet: nothing tells whether another version is shown.
  assert.equal(versions.get(row), undefined);

  known.set("song-1", { text: ownText, system: "G" });
  versions.noteLoaded("song-1", known.get("song-1"));
  assert.equal(versions.get(row)?.text, listText);
  assert.equal(versions.shown(row), false);
  assert.ok(versions.canSwitch(row));
  versions.setShown(row, true);
  assert.equal(versions.shown(row), true);
  versions.setShown(row, false);
  assert.equal(versions.shown(row), false);

  known.set("song-1", { text: listText, system: "G" });
  assert.equal(versions.get(row), undefined, "the same version shown needs no list version");

  await versions.refresh("leader-1", [row]);
  assert.equal(requests.length, 1, "a held version is not asked for again");
});

test("a song this view cannot see shows the list's version by itself, with no switch", async (context) => {
  const versions = new RestListSongVersions(sources());
  answering(context);
  await versions.refresh("leader-1", [row]);
  versions.noteLoaded("song-1", { text: "", system: "G" });
  assert.equal(versions.shown(row), true);
  assert.equal(versions.canSwitch(row), false);
  versions.setShown(row, false);
  assert.equal(versions.shown(row), true);
});

test("a backend without the route is not asked again; a refused or failed request keeps nothing new", async (context) => {
  const versions = new RestListSongVersions(sources());
  let calls = 0;
  context.mock.method(cloudApi, "fetchListSongVersions", async () => {
    calls++;
    throw new CloudApiError("http", "Not Found", { status: 404 });
  });
  await versions.refresh("leader-1", [row]);
  await versions.refresh("leader-1", [row]);
  assert.equal(calls, 1);

  const other = new RestListSongVersions(sources());
  context.mock.method(cloudApi, "fetchListSongVersions", async () => {
    throw new CloudApiError("http", "Forbidden", { status: 403 });
  });
  await other.refresh("leader-1", [row]);
  other.noteLoaded("song-1", undefined);
  assert.equal(other.shown(row), false);
});

test("a serving host is asked without a leader; a followed PPD host answers for the working list", async (context) => {
  const requests = answering(context);
  const plain = new RestListSongVersions(sources());
  await plain.refresh("", [row], { workingList: true });
  assert.equal(requests.length, 0, "the cloud needs the leader");

  const served = new RestListSongVersions(sources(undefined, { servedByHost: () => true }));
  await served.refresh("", [row], { workingList: true });
  assert.deepEqual(requests, [{ leaderId: "", songs: [row], kinds: true }]);

  const ppdRequests: ListSongVersionsRequest[] = [];
  const followed = new RestListSongVersions(
    sources(undefined, {
      ppdHost: () => async (request) => {
        ppdRequests.push(request);
        return request.songs.map(({ songId, rev }) => ({ songId, rev, title: "Song", text: listText, system: "G", language: "" }));
      },
    })
  );
  await followed.refresh("leader-1", [row], { workingList: true });
  assert.equal(ppdRequests.length, 1, "the followed host's list comes from that host");
  assert.equal(requests.length, 1, "not from the backend");
  followed.noteLoaded("song-1", undefined);
  assert.equal(followed.get(row)?.text, listText);

  await followed.refresh("leader-1", [{ songId: "song-3", rev: "abc" }]);
  assert.equal(requests.length, 2, "a leader's list still comes from the backend");
});

test("what the backend withholds is known by its kind, without a text", async (context) => {
  const known = new Map<string, SongData>([["song-1", { text: ownText, system: "G" }]]);
  const versions = new RestListSongVersions(sources((songId) => known.get(songId)));
  const other = { songId: "song-2", rev: "abc" };
  const requests: ListSongVersionsRequest[] = [];
  context.mock.method(cloudApi, "fetchListSongVersions", async (request: ListSongVersionsRequest) => {
    requests.push(request);
    return [
      { songId: "song-1", rev: row.rev, kind: "private" as const },
      {
        songId: "song-2",
        rev: "abc",
        title: "Other",
        text: listText,
        system: "G",
        language: "hu",
        kind: "published" as const,
        created: "2023-02-01T10:00:00.000Z",
      },
    ];
  });
  await versions.refresh("leader-1", [row, other]);
  assert.deepEqual(versions.info(row), { kind: "private" });
  assert.equal(versions.get(row), undefined);
  assert.deepEqual(versions.info(other), { kind: "published", created: "2023-02-01T10:00:00.000Z" });
  await versions.refresh("leader-1", [row, other]);
  assert.equal(requests.length, 1, "what was told is not asked for again");
  known.set("song-1", { text: listText, system: "G" });
  assert.equal(versions.info(row), undefined, "the version shown is the list's: nothing to tell");
});
