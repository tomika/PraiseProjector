import assert from "node:assert/strict";
import { test } from "node:test";
import { messageDocument, plainMessage } from "../../../common/message-document";
import { layoutMessage, type MessageFontMeasurer } from "../messageLayout";

/** Every character is as wide as its font size. */
const measurer: MessageFontMeasurer = {
  width: (text, font) => text.length * font.size,
  extent: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};
const base = { size: 10, bold: false, italic: false };
const texts = (layout: ReturnType<typeof layoutMessage>) => layout.lines.map((line) => line.fragments.map(({ text }) => text).join("|"));

test("words wrap at the width, and the blank at a wrap is dropped", () => {
  const layout = layoutMessage(plainMessage("aaa bbb ccc\n\nd"), base, 70, measurer);
  assert.deepEqual(texts(layout), ["aaa bbb", "ccc", "", "d"]);
  assert.equal(layout.brokenWord, false);
  assert.equal(layout.height, 4 * 11.5);
});

test("a word of several runs is not divided between lines", () => {
  const document = messageDocument([{ runs: [{ text: "aa b" }, { bold: true, text: "bb" }, { text: "b cc" }] }]);
  assert.deepEqual(texts(layoutMessage(document, base, 60, measurer)), ["aa", "b|bb|b", "cc"]);
});

test("a larger part makes its line higher, a superscript stays inside it", () => {
  const document = messageDocument([{ runs: [{ superscript: true, text: "1" }, { text: "a" }, { size: 2, text: "b" }] }, { runs: [{ text: "c" }] }]);
  const [first, second] = layoutMessage(document, base, 500, measurer).lines;
  assert.equal(first.height, 23);
  assert.equal(second.top, 23);
  assert.deepEqual(
    first.fragments.map(({ x, width, rise }) => [x, width, rise]),
    [
      [0, 6, 4],
      [6, 10, 0],
      [16, 20, 0],
    ]
  );
});

test("a word wider than the line is broken and reported", () => {
  const layout = layoutMessage(plainMessage("a bbbbb"), base, 30, measurer);
  assert.deepEqual(texts(layout), ["a", "bbb", "bb"]);
  assert.equal(layout.brokenWord, true);
});

test("marks add to the projection's own bold and italic", () => {
  const layout = layoutMessage(messageDocument([{ runs: [{ italic: true, text: "a" }] }]), { ...base, bold: true }, 100, measurer);
  assert.deepEqual(layout.lines[0].fragments[0].font, { size: 10, bold: true, italic: true });
});
