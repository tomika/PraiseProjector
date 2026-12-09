import assert from "node:assert/strict";
import test from "node:test";
import { DomTextMeasurer } from "../render/dom-text-measurer";

/** Just enough of a document for the measurer's constructor, with a controllable font set. */
function fakeDocument(status: FontFaceSetLoadStatus) {
  let settle: () => void = () => {};
  const ready = status === "loading" ? new Promise<void>((resolve) => (settle = resolve)) : Promise.resolve();
  const element = () => ({ className: "", setAttribute() {}, appendChild() {}, remove() {} });
  const doc = {
    createElement: element,
    body: element(),
    documentElement: { style: { fontSize: "16px" } },
    defaultView: null,
    fonts: { status, ready, addEventListener() {}, removeEventListener() {} },
  } as unknown as Document;
  return { doc, settle };
}

const microtasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("a measurer started with every font loaded keeps its measurements", async () => {
  let invalidated = 0;
  const measurer = new DomTextMeasurer(fakeDocument("loaded").doc, () => invalidated++);
  const revision = measurer.styleRevision;
  await microtasks();
  assert.equal(invalidated, 0);
  assert.equal(measurer.styleRevision, revision);
});

test("a measurer started while fonts load re-measures once they are ready", async () => {
  let invalidated = 0;
  const { doc, settle } = fakeDocument("loading");
  const measurer = new DomTextMeasurer(doc, () => invalidated++);
  const revision = measurer.styleRevision;
  settle();
  await microtasks();
  assert.equal(invalidated, 1);
  assert.ok(measurer.styleRevision > revision);
});
