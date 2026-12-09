import assert from "node:assert/strict";
import test from "node:test";
import { rootFontSizePx } from "../root-font-size";

/** A document whose computed style is counted, standing in for a forced style recalculation. */
function fakeDocument(inline: string, computed: string) {
  const reads = { computed: 0 };
  const documentElement = { style: { fontSize: inline } };
  const doc = {
    documentElement,
    defaultView: {
      getComputedStyle: () => {
        reads.computed += 1;
        return { fontSize: computed };
      },
    },
  } as unknown as Document;
  return { doc, reads };
}

test("an inline px root size is read without computing the root's style", () => {
  const { doc, reads } = fakeDocument("18px", "20px");
  assert.equal(rootFontSizePx(doc), 18);
  assert.equal(reads.computed, 0);
});

test("a root without an inline px size falls back to its computed style", () => {
  for (const inline of ["", "15pt", "0px"]) {
    const { doc, reads } = fakeDocument(inline, "20px");
    assert.equal(rootFontSizePx(doc), 20, inline);
    assert.equal(reads.computed, 1, inline);
  }
  assert.equal(rootFontSizePx(fakeDocument("", "").doc), 16);
  assert.equal(rootFontSizePx(undefined), 16);
});
