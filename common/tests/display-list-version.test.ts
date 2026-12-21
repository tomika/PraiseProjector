import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDisplayListVersion } from "../display-list-version";
import { PpdControlHost, type PpdPeer, type PpdWireMessage } from "../ppd-control";
import { songRev } from "../song-rev";

const text = "{title: Song}\n[G]Old words";
const rev = songRev(text);

test("a row's version choice reads as an object or its JSON text, and keeps only the named version's text", () => {
  assert.deepEqual(parseDisplayListVersion({ rev, shown: true, text, system: "G", language: "hu" }), {
    rev,
    shown: true,
    text,
    system: "G",
    language: "hu",
  });
  assert.deepEqual(parseDisplayListVersion(JSON.stringify({ rev, shown: false, text })), { rev, shown: false });
  assert.deepEqual(
    parseDisplayListVersion({ rev, shown: true, text: "{title: Other}\n[G]Other words" }),
    { rev, shown: true },
    "another text is dropped"
  );
  assert.equal(parseDisplayListVersion(undefined), undefined);
  assert.equal(parseDisplayListVersion(""), undefined);
  assert.equal(parseDisplayListVersion("{"), undefined);
  assert.equal(parseDisplayListVersion({ rev: "", shown: true }), undefined);
  assert.equal(parseDisplayListVersion({ rev }), undefined);
});

test("a PPD host gives the versions of its list songs to the peers that may lead only", async () => {
  const peer: PpdPeer = { deviceId: "tablet", address: "10.0.0.2", transport: "udp" };
  let allowed = false;
  const requests: unknown[] = [];
  const control = new PpdControlHost(
    {
      getHostId: () => "host",
      isLeaderAllowed: () => allowed,
      requestHighlightAccess: () => false,
      applyDisplayUpdate: () => undefined,
      applyHighlight: () => undefined,
      getSongData: () => undefined,
      handleListSongVersions: (_peer, request) => {
        requests.push(request);
        return request && typeof request === "object" ? [{ songId: "song-1", rev, title: "Song", text, system: "G", language: "" }] : null;
      },
    },
    () => "control-token"
  );
  let count = 0;
  const ask = async (token: string | undefined, versions: unknown) => {
    let result: PpdWireMessage | undefined;
    await control.handle(
      { op: "command", version: 2, requestId: `request-${count++}`, token, command: "list_song_versions", versions } as PpdWireMessage,
      peer,
      (message) => {
        result = message;
      }
    );
    return result;
  };
  const request = { leaderId: "", songs: [{ songId: "song-1", rev }] };

  assert.equal(control.sessionMessage(peer).capabilities?.includes("list-song-versions.fetch"), true);
  assert.equal((await ask(undefined, request))?.status, "denied", "a follower that may not lead gets nothing");
  assert.equal(requests.length, 0);

  allowed = true;
  const token = control.sessionMessage(peer).token;
  assert.equal((await ask("other", request))?.status, "denied");
  const answer = await ask(token, request);
  assert.equal(answer?.status, "ok");
  assert.deepEqual(answer?.versions, [{ songId: "song-1", rev, title: "Song", text, system: "G", language: "" }]);
  assert.equal((await ask(token, "bad"))?.status, "invalid");
});
