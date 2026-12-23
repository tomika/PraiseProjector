/** The shared channel through which the tutorial host and the MCP spotlight open detail surfaces. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { detailSurfaceOf, openTutorialDetailSurface, registerTutorialDetailSurfaceOpener } from "../tutorialDetailSurfaces";
import { tutorialStep, tutorialText } from "../tutorialDefinitionHelpers";

test("a detail surface opens through the opener of its own view and returns its cleanup", () => {
  const calls: string[] = [];
  const unregisterFull = registerTutorialDetailSurfaceOpener("full", (surface) => {
    calls.push(`full:${surface}`);
    return () => calls.push("full:closed");
  });
  try {
    assert.equal(openTutorialDetailSurface("client", "sessions"), undefined);
    const cleanup = openTutorialDetailSurface("full", "sessions");
    assert.equal(typeof cleanup, "function");
    cleanup?.();
    assert.deepEqual(calls, ["full:sessions", "full:closed"]);
  } finally {
    unregisterFull();
  }
  assert.equal(openTutorialDetailSurface("full", "sessions"), undefined);
});

test("withdrawing a replaced opener keeps the newer registration", () => {
  const unregisterOld = registerTutorialDetailSurfaceOpener("client", () => () => undefined);
  let opened = 0;
  const unregisterNew = registerTutorialDetailSurfaceOpener("client", () => {
    opened += 1;
  });
  try {
    // A view instance mounted later can register before the earlier one's effect cleanup runs.
    unregisterOld();
    openTutorialDetailSurface("client", "sessions");
    assert.equal(opened, 1);
  } finally {
    unregisterNew();
  }
});

test("a surface belongs to the details of its own step", () => {
  const text = tutorialText("", "", "", "");
  const inner = tutorialStep("inner", null, text);
  const window = tutorialStep("window", null, text, { detailSurface: "message-editor", details: [inner] });
  const plain = tutorialStep("plain", null, text, { details: [window] });
  const sessions = tutorialStep("sessions", null, text, { detailSurface: "sessions", details: [inner] });
  const none = { surface: undefined, replacesPrepare: false };
  assert.deepEqual(detailSurfaceOf([]), none);
  assert.deepEqual(detailSurfaceOf([sessions]), none);
  assert.deepEqual(detailSurfaceOf([sessions, inner]), { surface: "sessions", replacesPrepare: true });
  assert.deepEqual(detailSurfaceOf([plain, window]), none);
  assert.deepEqual(detailSurfaceOf([plain, window, inner]), { surface: "message-editor", replacesPrepare: false });
});
