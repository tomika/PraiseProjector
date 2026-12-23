import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMessage, formattedMessage, messageDocument, messageText, plainMessage } from "../message-document";
import { byPicture, keepCommonPicture, messagePictures, pictureOfMessage, setMessagePicture } from "../message-pictures";

const picture = (digit: string) => ({ reference: `1${digit.repeat(70)}`, name: `${digit}.jpg` });
const A = picture("a");
const B = picture("b");

const passage = messageDocument([
  { runs: [{ text: "Saját sor" }] },
  {
    runs: [
      { superscript: true, verse: "K/43/3/16", text: "16" },
      { verse: "K/43/3/16", text: "első" },
      { text: " " },
      { superscript: true, verse: "K/43/3/17", text: "17" },
      { verse: "K/43/3/17", text: "másik" },
    ],
  },
  { repeat: true, runs: [{ text: "Jn 3,16–17" }] },
]);

test("a picture is part of the stored message", () => {
  const document = formatMessage(plainMessage("Egy\nkettő"), 0, 9, { picture: A });
  const stored = JSON.parse(JSON.stringify(document)) as unknown;
  assert.deepEqual(formattedMessage("Egy\nkettő", stored), document);
  assert.deepEqual(messagePictures(document), [A]);
  const foreign = { version: 1, paragraphs: [{ runs: [{ text: "Egy", picture: { reference: "nonsense", name: "x" } }] }] };
  assert.equal(formattedMessage("Egy", foreign), undefined);
});

test("a picture can be given to the whole message or to one of its parts", () => {
  assert.deepEqual(messagePictures(setMessagePicture(passage, A)), [A]);
  const parts = [plainMessage("Saját sor"), plainMessage("16első"), plainMessage("17másik")];
  const second = setMessagePicture(passage, A, { parts, index: 1 });
  const third = setMessagePicture(second, B, { parts, index: 2 });
  assert.deepEqual(
    byPicture(third).map((piece) => [messageText(piece).split("\n").find(Boolean)?.trim(), pictureOfMessage(piece)?.name]),
    [
      ["Saját sor", undefined],
      ["16első", "a.jpg"],
      ["17másik", "b.jpg"],
      ["Jn 3,16–17", undefined],
    ]
  );
  assert.deepEqual(messagePictures(setMessagePicture(third, null, { parts, index: 1 })), [B]);
  assert.deepEqual(setMessagePicture(third, null), passage);
  // What is repeated under the parts has no picture of its own to show
  const replaced = setMessagePicture(setMessagePicture(passage, A), B, { parts: [plainMessage("Saját sor 16első 17másik")], index: 0 });
  assert.deepEqual(messagePictures(replaced), [B]);
});

test("the text is cut where the picture changes, a verse number staying with its verse", () => {
  const second = messageText(passage).indexOf("másik");
  const first = messageText(passage).indexOf("16");
  const document = formatMessage(formatMessage(passage, first, first + 6, { picture: A }), second, second + 5, { picture: B });
  const pieces = byPicture(document);
  assert.deepEqual(
    pieces.slice(0, 2).map((piece) => messageText(piece).trim()),
    ["Saját sor", "16első"]
  );
  assert.ok(messageText(pieces[2]).startsWith("17másik"));
  assert.deepEqual(pieces.slice(0, 3).map(pictureOfMessage), [undefined, A, B]);
});

test("text added to a message with one picture gets it, among several it does not", () => {
  const one = formatMessage(plainMessage("egy"), 0, 3, { picture: A });
  assert.deepEqual(messagePictures(keepCommonPicture(one, plainMessage("új"))), [A]);
  const two = formatMessage(formatMessage(plainMessage("egy két"), 0, 3, { picture: A }), 4, 7, { picture: B });
  assert.deepEqual(messagePictures(keepCommonPicture(two, plainMessage("új"))), []);
  assert.deepEqual(messagePictures(keepCommonPicture(plainMessage("egy"), plainMessage("új"))), []);
});
