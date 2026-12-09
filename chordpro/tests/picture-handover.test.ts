import assert from "node:assert/strict";
import test from "node:test";
import { DomSongRenderer } from "../render/dom-song-renderer";

function fakeRoot(classes: string[], visible: boolean) {
  const classList = new Set(classes);
  const attributes = new Map<string, string>();
  const root = {
    removed: false,
    inert: false,
    isConnected: true,
    style: { visibility: visible ? "visible" : "hidden" },
    classList: {
      add: (name: string) => classList.add(name),
      remove: (name: string) => classList.delete(name),
      contains: (name: string) => classList.has(name),
    },
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    attributes,
    remove() {
      root.removed = true;
    },
  };
  return root;
}

/** A renderer with just the state `dispose` touches, on `host`, whose timers are collected. */
function renderer(host: object, root: ReturnType<typeof fakeRoot>, timers: (() => void)[]) {
  const instance = Object.create(DomSongRenderer.prototype) as DomSongRenderer;
  Object.assign(instance, {
    host,
    root,
    doc: { defaultView: { setTimeout: (callback: () => void) => timers.push(callback) } },
    disposed: false,
    scheduledFrame: null,
    resizeObserver: null,
    measurer: { dispose() {} },
    snapshots: { dispose() {} },
    abcNodes: new Map(),
    diagramNodes: new Map(),
    metaRowNodes: new Map(),
  });
  return instance;
}

test("a replaced renderer leaves its committed picture, inert, for its successor", () => {
  const host = {};
  const timers: (() => void)[] = [];
  const picture = fakeRoot(["chp-dom-root"], true);
  renderer(host, picture, timers).dispose({ handOverPicture: true });
  assert.equal(picture.removed, false);
  assert.equal(picture.inert, true);
  assert.equal(picture.attributes.get("aria-hidden"), "true");
  assert.ok(picture.classList.contains("chp-dom-root-handed-over"));

  // The successor goes away without drawing (the view unmounts): nothing stands in any more.
  const successor = fakeRoot(["chp-dom-root", "chp-dom-root-successor"], false);
  renderer(host, successor, timers).dispose();
  assert.equal(successor.removed, true);
  assert.equal(picture.removed, true);
});

test("a picture no successor drew over is removed after the timeout", () => {
  const host = {};
  const timers: (() => void)[] = [];
  const picture = fakeRoot(["chp-dom-root"], true);
  renderer(host, picture, timers).dispose({ handOverPicture: true });
  assert.equal(timers.length, 1);
  timers[0]();
  assert.equal(picture.removed, true);
});

test("a successor replaced before it drew keeps the older picture standing in", () => {
  const host = {};
  const timers: (() => void)[] = [];
  const picture = fakeRoot(["chp-dom-root"], true);
  renderer(host, picture, timers).dispose({ handOverPicture: true });
  const successor = fakeRoot(["chp-dom-root", "chp-dom-root-successor"], false);
  renderer(host, successor, timers).dispose({ handOverPicture: true });
  assert.equal(successor.removed, true);
  assert.equal(picture.removed, false);
});

test("an uncommitted or plainly disposed renderer removes its root at once", () => {
  const timers: (() => void)[] = [];
  const hidden = fakeRoot(["chp-dom-root"], false);
  renderer({}, hidden, timers).dispose({ handOverPicture: true });
  assert.equal(hidden.removed, true);
  const shown = fakeRoot(["chp-dom-root"], true);
  renderer({}, shown, timers).dispose();
  assert.equal(shown.removed, true);
  assert.equal(timers.length, 0);
});
