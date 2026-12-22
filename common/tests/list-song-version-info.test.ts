import assert from "node:assert/strict";
import { test } from "node:test";
import { isUnreachableListVersionMark, listSongVersionInfoOf, listVersionMark, type ListVersionMark } from "../list-song-version-info";

const revision = { unresolved: ["Chorus 2"] };

test("an answer's info: a served version without a kind counts as published", () => {
  assert.deepEqual(listSongVersionInfoOf({ songId: "s", rev: "r", title: "", text: "x", system: "G", language: "" }), { kind: "published" });
  assert.deepEqual(listSongVersionInfoOf({ songId: "s", rev: "r", have: true, kind: "private", detail: "draft", own: true, created: "2023-02-01" }), {
    kind: "private",
    detail: "draft",
    own: true,
    created: "2023-02-01",
  });
  assert.deepEqual(listSongVersionInfoOf({ songId: "s", rev: "r", kind: "unavailable" }), { kind: "unavailable" });
});

test("a row is marked when another version is shown, when the list's is shown, or by what is known of an unknown song", () => {
  assert.equal(listVersionMark(null, undefined, "none", true), null, "the same version");
  assert.equal(listVersionMark(null, undefined, "none", false), null, "an unknown song nothing is known of");
  assert.deepEqual(listVersionMark(null, { kind: "private" }, "none", false), { kind: "private", unknown: false, unresolved: [], state: "none" });
  assert.deepEqual(listVersionMark(revision, undefined, "none", true), {
    kind: "unavailable",
    unknown: true,
    unresolved: ["Chorus 2"],
    state: "none",
  });
  assert.deepEqual(listVersionMark(revision, { kind: "published", created: "2023-02-01" }, "held", true), {
    kind: "published",
    unknown: false,
    created: "2023-02-01",
    unresolved: ["Chorus 2"],
    state: "held",
  });
  assert.deepEqual(listVersionMark(null, { kind: "private", detail: "rejected" }, "shown", true), {
    kind: "private",
    unknown: false,
    detail: "rejected",
    unresolved: [],
    state: "shown",
  });
});

test("a mark the reader can do nothing with: withheld or unavailable, with no text at hand", () => {
  const mark = (over: Partial<ListVersionMark>): ListVersionMark => ({ kind: "published", unknown: false, unresolved: [], state: "none", ...over });
  assert.equal(isUnreachableListVersionMark(mark({ kind: "private" })), true, "withheld from this reader");
  assert.equal(isUnreachableListVersionMark(mark({ kind: "unavailable" })), true);
  assert.equal(isUnreachableListVersionMark(mark({ kind: "unavailable", unknown: true })), true, "not downloaded yet");
  assert.equal(isUnreachableListVersionMark(mark({})), false, "a published version");
  assert.equal(isUnreachableListVersionMark(mark({ kind: "private", own: true })), false, "the reader's own");
  assert.equal(isUnreachableListVersionMark(mark({ kind: "private", state: "held" })), false, "held: it can be compared");
  assert.equal(isUnreachableListVersionMark(mark({ kind: "private", state: "shown" })), false);
});
