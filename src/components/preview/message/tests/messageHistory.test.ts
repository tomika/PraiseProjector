import assert from "node:assert/strict";
import { test } from "node:test";
import { messageDocument, plainMessage } from "../../../../../common/message-document";
import { parseMessageHistory, withEntryPicture, withMessage, type MessageHistoryEntry } from "../messageHistory";

test("the newest message comes first, a known one only moves", () => {
  let list: MessageHistoryEntry[] = [];
  list = withMessage(list, "egy", undefined, 1);
  list = withMessage(list, "kettő", undefined, 2);
  const bold = messageDocument([{ runs: [{ bold: true, text: "egy" }] }]);
  list = withMessage(list, "egy\n", bold, 3);
  assert.deepEqual(list, [
    { message: "egy\n", document: bold, at: 3 },
    { message: "kettő", at: 2 },
  ]);
  assert.deepEqual(withMessage(list, " \n", undefined, 4), list);
});

test("the list is limited, but a pinned message stays", () => {
  let list: MessageHistoryEntry[] = [{ message: "fontos", at: 0, pinned: true }];
  for (let i = 1; i <= 50; i++) list = withMessage(list, `${i}`, undefined, i);
  assert.equal(list.length, 31);
  assert.equal(list[0].message, "50");
  assert.equal(list[30].message, "fontos");
  assert.equal(withMessage(list, "fontos", undefined, 60)[0].pinned, true);
});

test("a text corrected soon after takes the place of the wrong one", () => {
  const list = withMessage([], "A nyári tábor augusztus 12-én kezdődik", undefined, 1000);
  assert.deepEqual(
    withMessage(list, "A nyári tábor augusztus 14-én kezdődik", undefined, 60_000).map(({ at }) => at),
    [60_000]
  );
  assert.equal(withMessage(list, "A nyári tábor augusztus 14-én kezdődik", undefined, 3_600_000).length, 2);
  assert.equal(withMessage(list, "Egészen más közlemény", undefined, 60_000).length, 2);
  assert.equal(withMessage([{ ...list[0], pinned: true }], "A nyári tábor augusztus 14-én kezdődik", undefined, 60_000).length, 2);
});

test("a damaged stored list gives what can be read", () => {
  assert.deepEqual(parseMessageHistory("{"), []);
  assert.deepEqual(parseMessageHistory('[null, 3, {"message": ""}, {"message": "a", "at": "x", "document": 5}]'), [{ message: "a", at: 0 }]);
});

test("an earlier message can be given a picture and lose it", () => {
  const picture = { reference: `1${"a".repeat(70)}`, name: "a.jpg" };
  const entry: MessageHistoryEntry = { message: "egy", at: 1, pinned: true };
  const pictured = withEntryPicture(entry, plainMessage("egy"), picture);
  assert.deepEqual(pictured, { ...entry, document: messageDocument([{ runs: [{ picture, text: "egy" }] }]) });
  assert.deepEqual(parseMessageHistory(JSON.stringify([pictured])), [pictured]);
  assert.deepEqual(withEntryPicture(pictured, plainMessage("egy", { picture }), null), entry);
});
