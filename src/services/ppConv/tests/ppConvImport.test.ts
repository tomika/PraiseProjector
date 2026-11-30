import assert from "node:assert/strict";
import { test } from "node:test";
import { zipSync } from "fflate";
import type { PpConvJob, PpConvOperation, PpConvResult } from "../ppConvClient";
import {
  estimateRemainingSeconds,
  PDF_TEXT_METHOD,
  ppConvImportMethods,
  ppConvInputSuffixes,
  ppConvResultFiles,
  readConvertedChordProBatch,
} from "../ppConvImport";

test("the remaining time follows the progress since the job started running", () => {
  assert.equal(estimateRemainingSeconds(0, 30_000, 25), 90);
  assert.equal(estimateRemainingSeconds(10_000, 70_000, 75), 20);
  // Too early, no progress yet, or finished: nothing to tell.
  assert.equal(estimateRemainingSeconds(0, 1_000, 50), null);
  assert.equal(estimateRemainingSeconds(0, 30_000, 0), null);
  assert.equal(estimateRemainingSeconds(0, 30_000, 100), null);
});

const encoder = new TextEncoder();
const IMAGES = [".bmp", ".gif", ".jpeg", ".jpg", ".png", ".tif", ".tiff", ".webp"];
const SCORE = [".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".gif", ".pdf"];
const OPERATIONS: PpConvOperation[] = [
  { id: "auto", input: [...new Set([...IMAGES, ...SCORE])], outputs: [".chp", ".zip", ".mxl"] },
  { id: "chords", input: IMAGES, outputs: [".chp"] },
  { id: "chords-split", input: IMAGES, outputs: [".zip"] },
  { id: "score", input: SCORE, outputs: [".mxl"] },
];

test("pictures offer the service's operations, automatic recognition first", () => {
  assert.deepEqual(ppConvImportMethods("Song.JPG", OPERATIONS), ["auto", "chords", "chords-split", "score"]);
  // A .webp is no score input, but automatic recognition still chooses between the chord readings.
  assert.deepEqual(ppConvImportMethods("shot.webp", OPERATIONS), ["auto", "chords", "chords-split"]);
  // Without an automatic operation the first one that takes the picture is the default.
  assert.deepEqual(ppConvImportMethods("a.png", OPERATIONS.slice(1)), ["chords", "chords-split", "score"]);
});

test("a PDF goes to the service by default, the text import stays a choice", () => {
  assert.deepEqual(ppConvImportMethods("hymn.pdf", OPERATIONS), ["auto", PDF_TEXT_METHOD, "score"]);
  assert.deepEqual(ppConvImportMethods("hymn.pdf", OPERATIONS.slice(3)), [PDF_TEXT_METHOD, "score"]);
  assert.deepEqual(ppConvImportMethods("hymn.pdf", OPERATIONS.slice(1, 3)), []);
  // A service that also reads PDF song sheets offers its chord readings for them.
  const withPdfChords = OPERATIONS.map((operation) =>
    operation.id.startsWith("chords") ? { ...operation, input: [...operation.input, ".pdf"] } : operation
  );
  assert.deepEqual(ppConvImportMethods("hymn.pdf", withPdfChords), ["auto", PDF_TEXT_METHOD, "chords", "chords-split", "score"]);
});

test("documents and unknown files are not sent to the service", () => {
  for (const name of ["song.chp", "song.txt", "song.docx", "score.mxl", "noext", "clip.svg"]) {
    assert.deepEqual(ppConvImportMethods(name, OPERATIONS), [], name);
  }
  assert.deepEqual(ppConvImportMethods("a.png", []), []);
});

test("the file chooser lists every accepted suffix once", () => {
  assert.deepEqual(ppConvInputSuffixes(OPERATIONS), [".bmp", ".gif", ".jpeg", ".jpg", ".pdf", ".png", ".tif", ".tiff", ".webp"]);
});

const JOB = { id: "j", state: "done" } as PpConvJob;

function result(kind: PpConvResult["kind"], data: ArrayBuffer): PpConvResult {
  return { kind, name: `result.${kind}`, data, job: JOB };
}

test("results continue as files named after the picture", async () => {
  const chp = ppConvResultFiles(result("chp", encoder.encode("{title: Tűz}\n[C]sor").slice().buffer), "Tűz.jpg");
  assert.deepEqual(
    chp.map((file) => file.name),
    ["Tűz.chp"]
  );
  assert.equal(await chp[0].text(), "{title: Tűz}\n[C]sor");

  const mxl = ppConvResultFiles(result("mxl", new Uint8Array([80, 75, 3, 4]).buffer), "score.png");
  assert.deepEqual(
    mxl.map((file) => file.name),
    ["score.mxl"]
  );

  const zip = zipSync({ "song-01.chp": encoder.encode("{title: A}"), "song-02.chp": encoder.encode("{title: B}") }).slice().buffer;
  const songs = ppConvResultFiles(result("zip", zip), "page.png");
  assert.deepEqual(
    songs.map((file) => file.name),
    ["page (1).chp", "page (2).chp"]
  );
  assert.deepEqual(await Promise.all(songs.map((file) => file.text())), ["{title: A}", "{title: B}"]);

  const single = zipSync({ "song-01.chp": encoder.encode("{title: A}") }).slice().buffer;
  assert.deepEqual(
    ppConvResultFiles(result("zip", single), "page.png").map((file) => file.name),
    ["page.chp"]
  );

  assert.throws(() => ppConvResultFiles(result("chp", new ArrayBuffer(0)), "a.png"));
  assert.throws(() => ppConvResultFiles(result("chp", encoder.encode("  \n").slice().buffer), "a.png"));
  assert.throws(() => ppConvResultFiles(result("chp", new Uint8Array([0xff, 0xfe, 0x00]).buffer), "a.png"));
});

test("split output keeps song order across ZIP folders and preserves lyrics", async () => {
  const first = "{title: Tűz}\n[C]első sor";
  const second = "{title: Second}\n" + "[G]more lyrics\n".repeat(500);
  const archive = zipSync({
    "songs/": new Uint8Array(),
    "songs/song-02.CHP": encoder.encode(first),
    "readme.txt": encoder.encode("Notes"),
    "../song-01.chp": [encoder.encode(second), { level: 0 }],
  }).slice().buffer;

  const files = readConvertedChordProBatch(archive);
  assert.deepEqual(
    files.map((file) => file.name),
    ["song-02.CHP", "song-01.chp"]
  );
  assert.deepEqual(await Promise.all(files.map((file) => file.text())), [first, second]);
});

test("split output rejects a missing ZIP directory, archives without songs and oversized entries", () => {
  const valid = zipSync({ "song.chp": encoder.encode("{title: Song}") });
  assert.throws(() => readConvertedChordProBatch(valid.slice(0, -22).buffer));
  assert.throws(() => readConvertedChordProBatch(zipSync({ "notes.txt": encoder.encode("Song") }).slice().buffer));
  assert.throws(() => readConvertedChordProBatch(zipSync({ "song.chp": new Uint8Array([0xff]) }).slice().buffer));

  const archive = zipSync({ "song.chp": encoder.encode("x".repeat(256 * 1024 + 1)) }).slice().buffer;
  assert.throws(() => readConvertedChordProBatch(archive), /archive entry size/);
  // Local ZIP headers carry the claimed uncompressed size at byte 22.
  new DataView(archive).setUint32(22, 1, true);
  assert.throws(() => readConvertedChordProBatch(archive), /exceeds the import limit/);
});
