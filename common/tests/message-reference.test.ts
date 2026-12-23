import assert from "node:assert/strict";
import { test } from "node:test";
import { messageText, parseMessageDocument, replaceInMessage, plainMessage, type MessageDocument, type MessageParagraph } from "../message-document";
import { hasReference, referenceForVerses, referenceModes, verseMark, versesOf, withoutReferences } from "../message-reference";

const at = (chapter: number, verse: number) => ({ chapter, verse });
const reference: MessageParagraph = {
  repeat: true,
  reference: {
    text: "Jn 3,16–4,2.5",
    book: "Jn",
    source: "K/43",
    ranges: [
      { from: at(3, 16), to: at(4, 2) },
      { from: at(4, 5), to: at(4, 5) },
    ],
  },
  runs: [{ italic: true, text: "Jn 3,16–4,2.5 (K)" }],
};
const verses = (...positions: [number, number][]): MessageDocument => ({
  version: 1,
  paragraphs: [{ runs: positions.map(([chapter, verse]) => ({ verse: verseMark("K/43", at(chapter, verse)), text: "a" })) }],
});
const named = (...positions: [number, number][]) => {
  const result = referenceForVerses(reference, versesOf(verses(...positions)));
  return result && messageText({ version: 1, paragraphs: [result] });
};

test("a reference names the verses on show", () => {
  assert.equal(named([3, 16]), "Jn 3,16 (K)");
  assert.equal(named([3, 17], [3, 18]), "Jn 3,17–18 (K)");
  assert.equal(named([3, 36], [4, 1]), "Jn 3,36–4,1 (K)");
  assert.equal(named([4, 1], [4, 2], [4, 5]), "Jn 4,1–2.5 (K)");
  assert.equal(named([3, 16], [4, 2], [4, 5]), "Jn 3,16–4,2.5 (K)");
  assert.equal(named([5, 1]), null);
  assert.equal(named(), null);
});

test("the paragraph keeps its look, and English references their form", () => {
  const result = referenceForVerses({ ...reference, reference: { ...reference.reference!, english: true } }, versesOf(verses([3, 17], [4, 5])))!;
  assert.deepEqual(result.runs, [{ italic: true, text: "Jn 3:17,4:5 (K)" }]);
  assert.equal(result.repeat, true);
});

test("a reference can be left out; a line rewritten to something else is none any more", () => {
  const document: MessageDocument = { version: 1, paragraphs: [...verses([3, 16]).paragraphs, reference] };
  assert.equal(messageText(withoutReferences(document)), "a");
  const rewritten = replaceInMessage(document, 2, 19, plainMessage("Isten hozott!"));
  assert.equal(rewritten.paragraphs[1].reference, reference.reference);
  assert.equal(hasReference(rewritten), false);
  assert.equal(withoutReferences(rewritten), rewritten);
});

test("a reference the licence of the text asks for cannot be left out", () => {
  const required: MessageParagraph = { ...reference, reference: { ...reference.reference!, required: true } };
  const document: MessageDocument = { version: 1, paragraphs: [...verses([3, 16]).paragraphs, required] };
  assert.equal(withoutReferences(document), document);
  assert.deepEqual(referenceModes(document), ["whole", "part"]);
  assert.deepEqual(parseMessageDocument(JSON.parse(JSON.stringify(document))), document);

  const mixed: MessageDocument = { version: 1, paragraphs: [...document.paragraphs, reference] };
  assert.deepEqual(withoutReferences(mixed), document);
  assert.deepEqual(referenceModes(mixed), ["whole", "part", "off"]);
  assert.deepEqual(referenceModes(plainMessage("a")), []);
});
