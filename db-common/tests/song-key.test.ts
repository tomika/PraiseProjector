import assert from "node:assert/strict";
import { test } from "node:test";
import { Song } from "../Song";

const chords = "[C]Glory [F]to the [G]King, [C]amen\n[Am]Holy [F]holy [G]Lord [C]God";

test("the playlist key column transposes a written key with the same spelling as an estimated one", () => {
  const written = new Song(`{title:Written}\n{key:C}\n${chords}`);
  const estimated = new Song(`{title:Estimated}\n${chords}`);
  assert.deepEqual(written.getKey(), { name: "C", estimated: false });
  assert.equal(estimated.getKey()?.estimated, true);
  for (const shift of [1, 6, -1, 13]) {
    assert.equal(written.getKey(shift)?.name, estimated.getKey(shift)?.name, `shift ${shift}`);
  }
  assert.equal(written.getKey(1)?.name, "Db");
});

test("an unreadable written key is shown untransposed only, otherwise the estimate stands in", () => {
  const song = new Song(`{title:Odd key}\n{key:c-dúr}\n${chords}`);
  assert.deepEqual(song.getKey(), { name: "c-dúr", estimated: false });
  assert.deepEqual(song.getKey(12), { name: "c-dúr", estimated: false });
  assert.deepEqual(song.getKey(2), { name: "D", estimated: true });
});
