import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatMessage,
  formattedMessage,
  messageDocument,
  messageLength,
  messageMarksAt,
  messageText,
  parseMessageDocument,
  plainMessage,
  replaceInMessage,
  sameMessage,
  messageStyleAt,
  sliceMessage,
  styleMessage,
} from "../message-document";

const sample = messageDocument([
  { align: "center", runs: [{ bold: true, text: "John" }, { text: " 3" }] },
  { runs: [] },
  {
    runs: [
      { superscript: true, text: "16" },
      { colour: "#ff0000", text: "For God" },
    ],
  },
]);

test("the plain text has one line per paragraph", () => {
  assert.equal(messageText(sample), "John 3\n\n16For God");
  assert.deepEqual(plainMessage("a\r\nb").paragraphs, [{ runs: [{ text: "a" }] }, { runs: [{ text: "b" }] }]);
});

test("cutting any range out and putting it back changes nothing", () => {
  const length = messageLength(sample);
  for (let from = 0; from <= length; from++) {
    for (let to = from; to <= length; to++) {
      const cut = sliceMessage(sample, from, to);
      assert.equal(messageText(cut), messageText(sample).slice(from, to));
      const rest = replaceInMessage(sample, from, to, plainMessage(""));
      assert.equal(messageText(rest), messageText(sample).slice(0, from) + messageText(sample).slice(to));
      const restored = replaceInMessage(rest, from, from, cut);
      assert.equal(messageText(restored), messageText(sample));
      for (let at = 0; at < length; at++) {
        assert.deepEqual(messageMarksAt(restored, at, at + 1), messageMarksAt(sample, at, at + 1), `${from}-${to} at ${at}`);
      }
    }
  }
});

test("formatting a range splits and joins runs", () => {
  const bold = formatMessage(plainMessage("one two"), 4, 7, { bold: true });
  assert.deepEqual(bold.paragraphs[0].runs, [{ text: "one " }, { bold: true, text: "two" }]);
  assert.ok(sameMessage(formatMessage(bold, 0, 7, { bold: null }), plainMessage("one two")));
  assert.deepEqual(messageMarksAt(bold, 0, 7), {});
  assert.deepEqual(messageMarksAt(bold, 5, 7), { bold: true });
  assert.deepEqual(messageMarksAt(bold, 7, 7), { bold: true });
  assert.deepEqual(messageMarksAt(bold, 4, 4), {});
});

test("alignment belongs to every paragraph the range touches", () => {
  assert.equal(messageStyleAt(sample, 0, 3).align, "center");
  assert.equal(messageStyleAt(sample, 0, 7).align, null);
  const right = styleMessage(sample, 7, 9, { align: "right" });
  assert.deepEqual(
    right.paragraphs.map(({ align }) => align),
    ["center", "right", "right"]
  );
});

test("stored formatting counts only for its own text, and unknown data is left out", () => {
  const stored: unknown = JSON.parse(JSON.stringify(sample));
  assert.ok(sameMessage(formattedMessage("John 3\r\n\r\n16For God", stored)!, sample));
  assert.equal(formattedMessage("Another text", stored), undefined);
  assert.equal(formattedMessage("a", plainMessage("a")), undefined);
  assert.equal(parseMessageDocument({ version: 2, paragraphs: [] }), undefined);
  assert.deepEqual(
    parseMessageDocument({
      version: 1,
      paragraphs: [{ align: "x", runs: [{ text: "a", bold: 1, colour: "url(x)", size: 40 }, { text: 3 }, null] }, 5],
    }),
    { version: 1, paragraphs: [{ runs: [{ size: 3, text: "a" }] }, { runs: [] }] }
  );
});
