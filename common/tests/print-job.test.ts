import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePrintJob, parsePrintPdf, safePdfFileName } from "../print-job.ts";

const job = { pageSize: { widthMicrons: 210000, heightMicrons: 297000 }, landscape: false };

test("a well-formed print job passes", () => {
  assert.deepEqual(parsePrintJob(job), job);
  assert.deepEqual(parsePrintJob({ ...job, landscape: true, extra: 1 }), { ...job, landscape: true });
});

test("malformed print jobs are refused", () => {
  assert.equal(parsePrintJob(null), null);
  assert.equal(parsePrintJob({ ...job, landscape: "no" }), null);
  assert.equal(parsePrintJob({ ...job, pageSize: { widthMicrons: 10, heightMicrons: 297000 } }), null);
  assert.equal(parsePrintJob({ ...job, pageSize: { widthMicrons: 210000, heightMicrons: 1e12 } }), null);
  assert.equal(parsePrintJob({ ...job, pageSize: "A4" }), null);
  assert.equal(parsePrintJob({ ...job, pageSize: { widthMicrons: NaN, heightMicrons: 297000 } }), null);
});

test("the PDF file name cannot leave the chosen folder", () => {
  assert.equal(safePdfFileName("My Song"), "My Song.pdf");
  assert.equal(safePdfFileName("a.pdf"), "a.pdf");
  assert.equal(safePdfFileName("..\\..\\evil"), "evil.pdf");
  assert.equal(safePdfFileName("../x/y: z?"), "x y z.pdf");
  assert.equal(safePdfFileName(""), "song.pdf");
  assert.equal(parsePrintPdf({ ...job, suggestedName: 5 })?.suggestedName, "song.pdf");
  assert.equal(parsePrintPdf({ landscape: true }), null);
});
