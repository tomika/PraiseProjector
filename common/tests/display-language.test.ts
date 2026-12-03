import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudApiService } from "../cloudApi";
import { compareDisplays, getEmptyDisplay } from "../pp-utils";

test("a cloud display update carries the song's language, and the query returns it", async (context) => {
  const api = new CloudApiService();
  const bodies: Record<string, string>[] = [];
  const display = { ...getEmptyDisplay(), songId: "song", song: "Amen", language: "en" };
  context.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "https://test.invalid");
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, string>);
    return new Response(url.pathname === "/display_query" ? JSON.stringify(display) : "DONE");
  });
  await api.sendDisplayUpdate(display);
  assert.equal(bodies.at(-1)!.language, "en");
  // An older display without a language sends none, so the server keeps its own.
  await api.sendDisplayUpdate({ ...display, language: undefined, from: 1, to: 2 });
  assert.equal("language" in bodies.at(-1)!, false);
  assert.equal((await api.fetchDisplayQuery(display)).display.language, "en");
});

test("a change of the song's language alone is a display change", () => {
  const display = { ...getEmptyDisplay(), songId: "song", language: "hu" };
  assert.equal(compareDisplays(display, { ...display }), true);
  assert.equal(compareDisplays(display, { ...display, language: "en" }), false);
  assert.equal(compareDisplays({ ...display, language: undefined }, { ...display, language: undefined }), true);
});
