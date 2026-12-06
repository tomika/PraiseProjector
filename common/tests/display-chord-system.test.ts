import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudApiService } from "../cloudApi";
import { getEmptyDisplay } from "../pp-utils";
import { suggestRequestCodec, syncUploadRequestCodec } from "../pp-codecs";

test("cloud projection sends G song text using the legacy request format", async (context) => {
  const api = new CloudApiService();
  const updates: Record<string, string>[] = [];
  const song = { ...getEmptyDisplay(), songId: "song", song: "[B]Amen", system: "G" } as const;
  context.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    if (new URL(input, "https://test.invalid").pathname === "/display_query") return new Response(JSON.stringify(song));
    updates.push(JSON.parse(String(init?.body)));
    return new Response("DONE");
  });
  await api.sendDisplayUpdate(song);
  assert.equal(updates[0].song, "[B]Amen");
  assert.equal("system" in updates[0], false);
  assert.equal((await api.fetchDisplayQuery(song)).display.system, "G");
});

test("song uploads accept the legacy G marker or its omission and reject other notation before writing", () => {
  const suggestion = { id: "song", version: 1, song: "[B]Amen" };
  const sync = { version: 1, clientId: "client", profiles: [] };
  const upload = { songId: "song", songdata: { text: "[B]Amen" } };
  assert.equal(suggestRequestCodec.decode(suggestion)._tag, "Right");
  assert.equal(syncUploadRequestCodec.decode({ ...sync, songs: [upload] })._tag, "Right");
  for (const [system, expected] of [
    ["G", "Right"],
    ["", "Right"],
    [null, "Right"],
    ["S", "Left"],
    ["other", "Left"],
  ] as const) {
    assert.equal(suggestRequestCodec.decode({ ...suggestion, system })._tag, expected);
    assert.equal(syncUploadRequestCodec.decode({ ...sync, songs: [{ ...upload, songdata: { ...upload.songdata, system } }] })._tag, expected);
  }
});

test("a cloud display is read as G even when an older server reports S", async (context) => {
  const api = new CloudApiService();
  const display = { ...getEmptyDisplay(), songId: "local-only", song: "[H]Amen", system: "S" } as const;
  context.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(display)));
  assert.equal((await api.fetchDisplayQuery(display)).display.system, "G");
});
