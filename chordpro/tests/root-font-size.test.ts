import assert from "node:assert/strict";
import test from "node:test";
import { rootFontSizePx } from "../root-font-size";

/**
 * A document whose computed style is counted, standing in for a forced style
 * recalculation. `computed` and the inline size can change; `changeVisibility`
 * fires its visibilitychange listeners.
 */
function fakeDocument(inline: string, computed: string) {
  const state = { computed, reads: 0 };
  const listeners: (() => void)[] = [];
  const documentElement = { style: { fontSize: inline } };
  const doc = {
    documentElement,
    defaultView: {
      getComputedStyle: () => {
        state.reads += 1;
        return { fontSize: state.computed };
      },
    },
    addEventListener: (type: string, listener: () => void) => {
      if (type === "visibilitychange") listeners.push(listener);
    },
  } as unknown as Document;
  const changeVisibility = () => listeners.forEach((listener) => listener());
  return { doc, documentElement, state, changeVisibility };
}

test("an inline px root size computes the root's style once", () => {
  const { doc, state } = fakeDocument("18px", "18px");
  assert.equal(rootFontSizePx(doc), 18);
  assert.equal(rootFontSizePx(doc), 18);
  assert.equal(rootFontSizePx(doc), 18);
  assert.equal(state.reads, 1);
});

test("a text zoom is kept: the root's computed size, read again only for a new inline size", () => {
  const { doc, documentElement, state } = fakeDocument("16px", "20.8px");
  assert.equal(rootFontSizePx(doc), 20.8);
  assert.equal(rootFontSizePx(doc), 20.8);
  assert.equal(state.reads, 1);

  documentElement.style.fontSize = "18px";
  state.computed = "23.4px";
  assert.equal(rootFontSizePx(doc), 23.4);
  assert.equal(rootFontSizePx(doc), 23.4);
  assert.equal(state.reads, 2);
});

test("a page hidden or shown reads the computed size again, the text zoom may have changed", () => {
  const { doc, state, changeVisibility } = fakeDocument("16px", "16px");
  assert.equal(rootFontSizePx(doc), 16);
  state.computed = "20px";
  assert.equal(rootFontSizePx(doc), 16);
  changeVisibility();
  assert.equal(rootFontSizePx(doc), 20);
  assert.equal(rootFontSizePx(doc), 20);
  assert.equal(state.reads, 2);
});

test("an inline px root size without a computed style is used as it is", () => {
  const doc = { documentElement: { style: { fontSize: "18px" } }, defaultView: null } as unknown as Document;
  assert.equal(rootFontSizePx(doc), 18);
  const { doc: unstyled } = fakeDocument("18px", "");
  assert.equal(rootFontSizePx(unstyled), 18);
});

test("a root without an inline px size falls back to its computed style every time", () => {
  for (const inline of ["", "15pt", "0px"]) {
    const { doc, state } = fakeDocument(inline, "20px");
    assert.equal(rootFontSizePx(doc), 20, inline);
    assert.equal(rootFontSizePx(doc), 20, inline);
    assert.equal(state.reads, 2, inline);
  }
  assert.equal(rootFontSizePx(fakeDocument("", "").doc), 16);
  assert.equal(rootFontSizePx(undefined), 16);
});
