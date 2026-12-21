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
  assert.equal(songRev(text), createHash("sha256").update(normalizeSongRevText(text), "utf8").digest("hex").slice(0, 32));
  assert.match(songRev(text), /^[0-9a-f]{32}$/);
});

test("line breaks, empty lines, blanks and source comments make no new revision", () => {
  const base = "{title:a}\n[G]line one\nline two";
  assert.equal(normalizeSongRevText("\uFEFF{title: A}\r\n\r\n[G]Line one  \rLine two\t\n\n"), base);
  assert.equal(normalizeSongRevText("# group_id: 1234\n{title: A}\n[G]Line one\n# a note\nLine two\n# notes: mark"), base);
  assert.equal(songRev("{title: A}\r\n[G]Line  one \r\n  Line two\r\n"), songRev(base));
  assert.notEqual(songRev("{title: A}\n[D]Line one\nLine two"), songRev(base));
  assert.notEqual(songRev("{title: A}\n[G]Line one\nLine three"), songRev(base));
});

test("letter case and punctuation of the lyrics, the title and the comments do not count", () => {
  const base = songRev("{title: Áldjad lelkem}\n{c: Refrén 2x}\n[G]Áldjad, lelkem, [D]az Urat!\n„Ő” – a [Em]szent.");
  assert.equal(songRev("{t: Áldjad, lelkem!}\n{comment: refrén, 2x:}\n[G]áldjad lelkem [D]az urat\nŐ a [Em]szent"), base);
  assert.notEqual(songRev("{title: Áldjad lelkem}\n{c: Refrén 2x}\n[G]Áldjad, lelkem, az [D]Urat!\n„Ő” – a [Em]szent."), base);
});

test("chords, directive values, scores, grids and tabs count as written", () => {
  assert.notEqual(songRev("[Bm7(5#,9#)]Szó"), songRev("[Bm7(5#9#)]Szó"));
  assert.notEqual(songRev("[D/F#]Szó"), songRev("[D/F]Szó"));
  assert.notEqual(songRev("{key: F#}\nSzó"), songRev("{key: F}\nSzó"));
  assert.notEqual(songRev("{start_of_abc}\nK:C\nC, D|\n{end_of_abc}"), songRev("{start_of_abc}\nK:C\nC D|\n{end_of_abc}"));
  assert.notEqual(songRev("{start_of_grid}\n| G . | D . |\n{end_of_grid}"), songRev("{start_of_grid}\n| G . D . |\n{end_of_grid}"));
  assert.notEqual(songRev("{sot}\ne|--3--|\n{eot}"), songRev("{sot}\ne|-3--|\n{eot}"));
  assert.equal(
    normalizeSongRevText("{start_of_abc}\n# not a comment here\nK:C\n{end_of_abc}\nSzó, szó"),
    "{start_of_abc}\n# not a comment here\nK:C\n{end_of_abc}\nszó szó"
  );
});
