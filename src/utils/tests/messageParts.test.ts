import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMessage, messageDocument, messageText, plainMessage, type MessageDivision } from "../../../common/message-document";
import { verseMark } from "../../../common/message-reference";
import type { MessageFontMeasurer } from "../messageLayout";
import { divideMessage, samePlace, wholeMessageMinimumSize } from "../messageParts";

/** Every character is as wide as its font size, and a line of size 10 is 11.5 high. */
const measurer: MessageFontMeasurer = {
  width: (text, font) => text.length * font.size,
  extent: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};
const font = { size: 10, bold: false, italic: false };
const divide = (
  document: ReturnType<typeof plainMessage>,
  columns: number,
  lines: number,
  { minimumScale = 1, division = "auto" as MessageDivision, reference = "whole" as "whole" | "part", natural = true } = {}
) =>
  divideMessage(document, { font, width: columns * 10, height: lines * 11.5 + 1, minimumScale, division, reference, natural }, measurer).map(
    messageText
  );

test("an automatic division keeps the font size set, a whole message takes a smaller one", () => {
  const message = plainMessage("egy\nkét\nhár");
  assert.deepEqual(divide(message, 10, 3), ["egy\nkét\nhár"]);
  assert.deepEqual(divide(message, 10, 2, { minimumScale: 0.6 }), ["egy\nkét", "hár"]);
  assert.deepEqual(divide(message, 10, 2, { minimumScale: 0.6, division: "whole" }), ["egy\nkét\nhár"]);
});

test("a whole message is divided only where the smallest font cannot hold it, into as few parts as that font allows", () => {
  const message = plainMessage("a\nb\nc\nd\ne\nf\ng\nh");
  assert.deepEqual(divide(message, 10, 2, { minimumScale: 0.5, division: "whole" }), ["a\nb\nc\nd", "e\nf\ng\nh"]);
  assert.equal(divide(message, 10, 2, { minimumScale: 0.5 }).length, 4);
});

test("the smallest font of a whole message follows the picture, not the font size set", () => {
  assert.equal(wholeMessageMinimumSize(121, 1920, 1080), 32.4);
  assert.equal(wholeMessageMinimumSize(748, 1920, 1080), 32.4);
  assert.equal(wholeMessageMinimumSize(121, 1080, 1920), 32.4);
  // A smaller font set is kept, and a small picture has a lower limit
  assert.equal(wholeMessageMinimumSize(20, 1920, 1080), 20);
  assert.equal(wholeMessageMinimumSize(50, 160, 90), 6);
});

test("a whole message set in a very large font may be reduced below a tenth of it", () => {
  const message = plainMessage(Array(20).fill("a").join("\n"));
  assert.equal(divide(message, 10, 1, { minimumScale: 0.05, division: "whole" }).length, 1);
});

test("the text fills the parts evenly, line by line", () => {
  const text = "aaaa bbbb cccc dddd eeee ffff";
  assert.deepEqual(divide(plainMessage(text), 4, 5, { natural: false }), ["aaaa bbbb cccc", "dddd eeee ffff"]);
  assert.deepEqual(divide(plainMessage(text), 4, 2, { natural: false }), ["aaaa bbbb", "cccc dddd", "eeee ffff"]);
  // Short verses share a picture
  const verses = messageDocument([1, 2, 3, 4].map((number) => ({ runs: [{ superscript: true, text: `${number}` }, { text: "aaa." }] })));
  assert.deepEqual(divide(verses, 5, 3), ["1aaa.\n2aaa.", "3aaa.\n4aaa."]);
});

test("a part ends with a sentence or a paragraph when one ends near its end", () => {
  assert.deepEqual(divide(plainMessage("aaaa bbbb ccc. dddd eeee ffff gggg"), 4, 4), ["aaaa bbbb ccc.", "dddd eeee ffff gggg"]);
  assert.deepEqual(divide(plainMessage("aaaa bbbb cccc\ndddd eeee ffff gggg"), 4, 4), ["aaaa bbbb cccc", "dddd eeee ffff gggg"]);
  assert.deepEqual(divide(plainMessage("a. bbbb cccc dddd eeee ffff gggg hhhh"), 4, 4), ["a. bbbb cccc dddd", "eeee ffff gggg hhhh"]);
});

test("every verse can be a part of its own, also when all would fit", () => {
  const verse = (number: string, text: string) => [{ superscript: true as const, text: number }, { text }];
  const reference = { repeat: true as const, runs: [{ text: "(ref)" }] };
  const document = messageDocument([{ runs: [...verse("1", "aa bb "), ...verse("2", "cc "), ...verse("3", "dd ee ff gg hh")] }, reference]);
  assert.deepEqual(divide(document, 60, 10, { division: "verse" }), ["1aa bb\n(ref)", "2cc\n(ref)", "3dd ee ff gg hh\n(ref)"]);
  assert.deepEqual(divide(document, 60, 10), ["1aa bb 2cc 3dd ee ff gg hh\n(ref)"]);
  // A verse too long for a picture is divided further
  assert.equal(divide(document, 5, 3, { division: "verse" }).length, 4);
  assert.deepEqual(divide(plainMessage("egy\n\nkettő"), 60, 10, { division: "verse" }), ["egy", "kettő"]);
});

test("another division goes on at the same text", () => {
  const parts = (...texts: string[]) => texts.map((text) => messageDocument([{ runs: [{ text }] }, { repeat: true, runs: [{ text: "(ref)" }] }]));
  const byVerse = parts("aa bb", "cc", "dd ee", "ff");
  const filled = parts("aa bb cc", "dd ee ff");
  assert.deepEqual(
    [0, 1, 2, 3].map((selected) => samePlace(byVerse, selected, filled)),
    [0, 0, 1, 1]
  );
  assert.deepEqual(
    [0, 1].map((selected) => samePlace(filled, selected, byVerse)),
    [0, 2]
  );
});

test("a verse number stays with its verse", () => {
  const verse = (number: string, text: string) => [{ superscript: true as const, text: number }, { text }];
  const document = messageDocument([{ runs: [...verse("1", "aaaa bbb "), ...verse("2", "cccc dddd "), ...verse("3", "eeee")] }]);
  const parts = divide(document, 5, 3);
  assert.deepEqual(
    parts.map((part) => part.trim()),
    ["1aaaa bbb", "2cccc dddd", "3eeee"]
  );
});

test("the repeated paragraphs at the end stand under every part", () => {
  const document = messageDocument([
    { runs: [{ text: "aaaa bbbb cccc" }] },
    { runs: [{ text: "dddd" }] },
    { repeat: true, runs: [{ text: "(ref)" }] },
  ]);
  assert.deepEqual(divide(document, 5, 4), ["aaaa bbbb cccc\n(ref)", "dddd\n(ref)"]);
  // One further up is text like any other
  const inside = messageDocument([{ repeat: true, runs: [{ text: "aaaa" }] }, { runs: [{ text: "bbbb" }] }]);
  assert.deepEqual(divide(inside, 5, 1), ["aaaa", "bbbb"]);
});

test("every size of picture ends and loses no word", () => {
  const text =
    "Mert úgy szerette Isten e világot, hogy az ő egyszülött Fiát adta. Hogy valaki hiszen ő benne;\nel ne vesszen: hanem örök élete legyen.";
  const words = (value: string) => value.replace(/\s+/g, "");
  for (let columns = 1; columns <= 40; columns += 3) {
    for (let lines = 0; lines <= 12; lines++) {
      const parts = divide(plainMessage(text), columns, lines);
      assert.equal(words(parts.join("")), words(text), `${columns}x${lines}`);
      assert.ok(parts.every((part) => part.trim()));
    }
  }
});

test("a very long message is divided in time that grows only with its length", () => {
  let measured = 0;
  const counting: MessageFontMeasurer = { ...measurer, width: (text, base) => (measured++, measurer.width(text, base)) };
  const text = Array.from({ length: 4000 }, (_, index) => (index % 12 === 11 ? "vége." : "szavak")).join(" ");
  const parts = divideMessage(
    plainMessage(text),
    { font, width: 400, height: 116, minimumScale: 0.7, division: "auto", reference: "whole", natural: true },
    counting
  );
  assert.ok(parts.length > 50);
  assert.ok(measured < 60_000, String(measured));
});

test("the reference under a part names its verses, and verses divide a text without numbers", () => {
  const mark = (verse: number) => verseMark("K/43", { chapter: 3, verse });
  const passage = { text: "Jn 3,1–4", book: "Jn", source: "K/43", ranges: [{ from: { chapter: 3, verse: 1 }, to: { chapter: 3, verse: 4 } }] };
  const document = messageDocument([
    { runs: [1, 2, 3, 4].flatMap((verse) => [{ verse: mark(verse), text: "aaaa" }, { text: " " }]) },
    { repeat: true, reference: passage, runs: [{ text: "Jn 3,1–4 (K)" }] },
    { repeat: true, runs: [{ text: "own" }] },
  ]);
  const text = (reference: "whole" | "part", division: MessageDivision, lines: number) => divide(document, 12, lines, { reference, division });
  assert.deepEqual(text("part", "auto", 3), ["aaaa aaaa\nJn 3,1–2 (K)\nown", "aaaa aaaa\nJn 3,3–4 (K)\nown"]);
  assert.deepEqual(text("whole", "auto", 3), ["aaaa aaaa\nJn 3,1–4 (K)\nown", "aaaa aaaa\nJn 3,1–4 (K)\nown"]);
  assert.deepEqual(
    text("part", "verse", 9),
    [1, 2, 3, 4].map((verse) => `aaaa\nJn 3,${verse} (K)\nown`)
  );
  assert.deepEqual(text("part", "auto", 9), [messageText(document)]);
});

test("another picture behind the text starts another part, a message kept whole stays in one", () => {
  const picture = { reference: `1${"a".repeat(70)}`, name: "a.jpg" };
  const message = formatMessage(plainMessage("egy\nkét\nhár"), 4, 7, { picture });
  assert.deepEqual(divide(message, 10, 5), ["egy", "két", "hár"]);
  assert.deepEqual(divide(message, 10, 5, { division: "verse" }), ["egy", "két", "hár"]);
  assert.deepEqual(divide(message, 10, 5, { division: "whole" }), ["egy\nkét\nhár"]);
});
