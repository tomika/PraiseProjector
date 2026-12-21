import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { sha256Hex, utf8Bytes } from "../sha256";
import { normalizeSongRevText, songRev } from "../song-rev";
import { getSHA256Hash } from "../pp-utils";

test("sha256Hex matches node:crypto for lengths around the block boundaries", () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const bytes = new Uint8Array(length).map((_, i) => (i * 31 + 7) & 0xff);
    assert.equal(sha256Hex(bytes), createHash("sha256").update(bytes).digest("hex"), `length ${length}`);
  }
});

test("getSHA256Hash agrees with node:crypto, and utf8Bytes with TextEncoder", async () => {
  const text = "Áldjad, lelkem — ő, ű 🎵";
  assert.equal(await getSHA256Hash(text), createHash("sha256").update(text, "utf8").digest("hex"));
  assert.deepEqual(utf8Bytes(text), new TextEncoder().encode(text));
});

test("songRev hashes the UTF-8 of the normalized text, 32 hex digits", () => {
  const text = "{title: Ő és ű}\n[C]Áldjad, lelkem";
  assert.equal(songRev(text), createHash("sha256").update(text, "utf8").digest("hex").slice(0, 32));
  assert.match(songRev(text), /^[0-9a-f]{32}$/);
});

test("line breaks, empty lines, trailing blanks, marks and the group id line make no new revision", () => {
  const base = "{title: A}\n[G]Line one\nLine two";
  assert.equal(normalizeSongRevText("\uFEFF{title: A}\r\n\r\n[G]Line one  \rLine two\t\n\n"), base);
  assert.equal(normalizeSongRevText("# group_id: 1234\n{title: A}\n[G]Line one\nLine two\n# notes: mark"), base);
  assert.equal(songRev("{title: A}\r\n[G]Line one \r\nLine two\r\n"), songRev(base));
  assert.notEqual(songRev("{title: A}\n[G]Line one\n Line two"), songRev(base));
  assert.notEqual(songRev("{title: A}\n[D]Line one\nLine two"), songRev(base));
});
