import assert from "node:assert/strict";
import { test } from "node:test";
import { zipSync } from "fflate";
import type { PpConvJob, PpConvOperation, PpConvResult } from "../ppConvClient";
import {
  estimateRemainingSeconds,
  PDF_TEXT_METHOD,
  ppConvImportMethods,
  ppConvInputSuffixes,
  ppConvRecordingAccept,
  ppConvResultFiles,
  readConvertedChordProBatch,
  RemainingTimeEstimator,
} from "../ppConvImport";

test("the remaining time follows the progress since the job started running", () => {
  assert.equal(estimateRemainingSeconds(0, 30_000, 25), 90);
  assert.equal(estimateRemainingSeconds(10_000, 70_000, 75), 20);
  // Too early, no progress yet, or finished: nothing to tell.
  assert.equal(estimateRemainingSeconds(0, 1_000, 50), null);
  assert.equal(estimateRemainingSeconds(0, 30_000, 0), null);
  assert.equal(estimateRemainingSeconds(0, 30_000, 100), null);
});

test("the shown remaining time counts down every second between progress reports", () => {
  const estimator = new RemainingTimeEstimator();
  assert.equal(estimator.observe(0, 0), null);
  assert.equal(estimator.advance(1_000), null);
  assert.equal(estimator.observe(30_000, 25), 90);
  // No new report: the work went on, so the estimate shrinks instead of growing with the elapsed time.
  assert.equal(estimator.advance(31_000), 89);
  assert.equal(estimator.advance(40_000), 80);
  assert.equal(estimator.advance(40_000), 80);
  assert.equal(estimator.advance(39_000), 80);
  // The first estimate also appears without a new report once there is enough elapsed time.
  const late = new RemainingTimeEstimator();
  late.observe(0, 10);
  assert.equal(late.advance(1_000), null);
  assert.equal(late.advance(2_000), 18);
  // A finished job has nothing left to tell.
  assert.equal(late.observe(3_000, 100), null);
  assert.equal(late.advance(4_000), null);
});

test("a new progress report moves the shown remaining time gradually", () => {
  const estimator = new RemainingTimeEstimator();
  estimator.observe(0, 0);
  estimator.observe(30_000, 25);
  assert.equal(estimator.advance(40_000), 80);
  // The report says the job is slower than thought (raw estimate 93 s): no jump at the report ...
  assert.equal(estimator.observe(40_000, 30), 80);
  // ... the value drifts towards it by a second or two at a time, then counts down again.
  let previous = 80;
  const shown = [1, 2, 3, 4, 5, 10, 20].map((second) => estimator.advance(40_000 + second * 1_000) ?? 0);
  for (const [index, value] of shown.entries()) {
    const seconds = index < 5 ? 1 : index === 5 ? 5 : 10;
    assert.ok(Math.abs(value - previous) <= 2 * seconds, `${shown}`);
    previous = value;
  }
  assert.ok(Math.max(...shown) > 80 && Math.max(...shown) < 93 && shown[6] < shown[5], `${shown}`);
  // A much shorter estimate is followed within a fifth of the shown value per second, and soon reached.
  const fast = new RemainingTimeEstimator();
  fast.observe(0, 0);
  fast.observe(50_000, 10);
  const before = fast.advance(51_000) ?? 0;
  fast.observe(51_000, 80);
  const after = fast.advance(52_000) ?? 0;
  assert.ok(after < before && before - after <= before * 0.2, `${before} -> ${after}`);
  assert.ok((fast.advance(75_000) ?? 99) <= 12, `${fast.advance(75_000)}`);
});

test("a job that starts slowly and finishes fast does not keep a high estimate to the end", () => {
  const estimator = new RemainingTimeEstimator();
  estimator.observe(0, 0);
  // 50 % in the first 200 s, then the other half in 50 s; progress is reported every 5 s.
  const percentAt = (second: number) => Math.floor(second < 200 ? (second / 200) * 50 : 50 + ((second - 200) / 50) * 50);
  let reported = 0;
  const shown = new Map<number, number | null>();
  for (let second = 1; second < 250; second++) {
    const percent = percentAt(second);
    shown.set(
      second,
      second % 5 === 0 && percent !== reported ? estimator.observe(second * 1_000, (reported = percent)) : estimator.advance(second * 1_000)
    );
  }
  // Counting from the average pace alone it would still show 27 s at 90 % (240 s) and 11 s at 99 %.
  assert.ok((shown.get(240) ?? 99) <= 17 && (shown.get(240) ?? 0) >= 10, `${shown.get(240)}`);
  assert.ok((shown.get(245) ?? 99) <= 9, `${shown.get(245)}`);
  assert.ok((shown.get(249) ?? 99) <= 4, `${shown.get(249)}`);
  // It still never grows between two reports on the way.
  for (let second = 231; second < 249; second++) {
    if (second % 5 !== 0) assert.ok((shown.get(second + 1) ?? 0) <= (shown.get(second) ?? 0), `${second}`);
  }
});

test("the countdown slows near zero while the progress is still far from complete", () => {
  const stalled = new RemainingTimeEstimator();
  stalled.observe(0, 0);
  assert.equal(stalled.observe(60_000, 50), 60);
  // 50 % at 60 s: no report for two more minutes. It never reaches zero meanwhile.
  const shown: number[] = [];
  for (let second = 61; second <= 180; second++) shown.push(stalled.advance(second * 1_000) ?? 0);
  assert.equal(Math.min(...shown), 1);
  // Away from zero it counts down by one a second, close to zero it is much slower.
  assert.equal(shown[0], 59);
  assert.equal(shown[29], 30);
  assert.ok(shown[99] > shown[119] - 1 && shown[59] - shown[119] <= 10, `${shown.slice(40)}`);
  // Near the end of the job the same countdown reaches zero at the pace of the clock.
  const nearEnd = new RemainingTimeEstimator();
  nearEnd.observe(0, 0);
  nearEnd.observe(60_000, 95);
  assert.equal(nearEnd.advance(63_000), 1);
});

test("the shown remaining time stays steady while progress arrives in steps", () => {
  const estimator = new RemainingTimeEstimator();
  estimator.observe(0, 0);
  // A job of 200 s whose progress is reported every 7 s as a whole percentage.
  let reported = 0;
  let last: number | null = null;
  let biggestMove = 0;
  for (let second = 1; second <= 190; second++) {
    const percent = Math.floor((second / 200) * 100);
    const shown =
      second % 7 === 0 && percent !== reported ? estimator.observe(second * 1_000, (reported = percent)) : estimator.advance(second * 1_000);
    if (shown !== null && last !== null) biggestMove = Math.max(biggestMove, Math.abs(shown - last));
    if (shown !== null) last = shown;
  }
  assert.ok(biggestMove <= 4, `moved ${biggestMove} s in one second`);
  assert.ok(last !== null && last >= 1 && last <= 20, `${last}`);
});

test("the service's own estimate shows at once and is followed without jumps", () => {
  // A waiting job: only the service can tell (it knows the jobs ahead), and the value counts down.
  const estimator = new RemainingTimeEstimator();
  assert.equal(estimator.advance(0), null);
  assert.equal(estimator.follow(0, 120), 120);
  assert.equal(estimator.advance(10_000), 110);
  // Running: a much higher estimate moves the shown value gradually, not at the report.
  assert.equal(estimator.observe(10_000, 5, 300), 110);
  const later = estimator.advance(20_000) ?? 0;
  assert.ok(later > 110 && later < 300, `${later}`);
  // A report without the service's estimate goes on from the shown value.
  const without = estimator.observe(21_000, 6);
  assert.ok(without !== null && Math.abs(without - later) <= 20, `${without}`);
  // A running job's first report with an estimate shows it before the progress could tell.
  assert.equal(new RemainingTimeEstimator().observe(0, 0, 90), 90);
  assert.equal(new RemainingTimeEstimator().observe(0, 0), null);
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

test("the audio operation enables recordings beyond the suffixes pp-conv advertises", () => {
  const operations = [...OPERATIONS, { id: "audio-song", input: [".mp3", ".wav", ".flac", ".m4a", ".caf"], outputs: [".chp"] }];
  for (const [name, mimeType] of [
    ["song.FLAC", ""],
    ["song.MP4", "application/octet-stream"],
    ["song.webm", ""],
    ["song.caf", ""],
    ["recording", "audio/opus"],
    ["recording", "video/quicktime"],
  ]) {
    assert.deepEqual(ppConvImportMethods(name, operations, mimeType), ["audio-song"], name);
    assert.deepEqual(ppConvImportMethods(name, OPERATIONS, mimeType), [], name);
  }
  assert.deepEqual(ppConvImportMethods("song.bin", operations, "application/octet-stream"), []);
  assert.deepEqual(ppConvImportMethods("song.pdf", operations), ["auto", PDF_TEXT_METHOD, "score"]);
  assert.deepEqual(ppConvRecordingAccept(OPERATIONS), []);
  for (const accept of ["audio/*", "video/*", ".mp4", ".caf"]) assert.ok(ppConvRecordingAccept(operations).includes(accept));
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
