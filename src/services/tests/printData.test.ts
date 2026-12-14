import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePrintData, printNetShift, resolvePrintRoute } from "../printData.ts";

test("the former print data shape is still accepted", () => {
  const data = normalizePrintData({ songText: "{title: A}\n[C]Hi", songTitle: "A", chordSystem: "S" });
  assert.deepEqual(data, { songText: "{title: A}\n[C]Hi", songTitle: "A", chordSystem: "S", transpose: 0, capo: 0, source: "full" });
});

test("print data is checked field by field", () => {
  assert.equal(normalizePrintData(null), null);
  assert.equal(normalizePrintData({ songText: "   " }), null);
  assert.equal(normalizePrintData({ songText: 5 }), null);
  const data = normalizePrintData({
    songText: "x",
    songTitle: 7,
    chordSystem: "Q",
    language: "hu",
    transpose: 99,
    capo: -3,
    instructions: "V1 C",
    instructionsMode: "instructions",
    source: "client",
  });
  assert.deepEqual(data, {
    songText: "x",
    songTitle: "",
    chordSystem: "G",
    language: "hu",
    transpose: 48,
    capo: 0,
    instructions: "V1 C",
    instructionsMode: "instructions",
    source: "client",
  });
  assert.equal(normalizePrintData({ songText: "x", instructionsMode: "loud" })?.instructionsMode, undefined);
});

test("the displayed shift is the transposition less the capo", () => {
  assert.equal(printNetShift({ transpose: 3, capo: 2 }), 1);
  assert.equal(printNetShift({ transpose: -1, capo: 0 }), -1);
});

test("printing is offered in Electron and web bundles with the route, never in the Android WebView", () => {
  assert.equal(resolvePrintRoute({ electronPrint: true, hostDevice: true, webPrintRoute: false }), "electron");
  assert.equal(resolvePrintRoute({ electronPrint: false, hostDevice: true, webPrintRoute: true }), null);
  assert.equal(resolvePrintRoute({ electronPrint: false, hostDevice: false, webPrintRoute: true }), "web");
  assert.equal(resolvePrintRoute({ electronPrint: false, hostDevice: false, webPrintRoute: false }), null);
});
